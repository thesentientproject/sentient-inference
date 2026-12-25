package com.sentient.operator.network

import com.sentient.operator.data.AgentOption
import com.sentient.operator.data.ChatMessage
import com.sentient.operator.data.Protocol
import com.sentient.operator.data.ProviderConfig
import com.sentient.operator.data.ToolTrace
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

data class ResolvedProvider(
    val provider: ProviderConfig,
    val baseUrl: String,
    val apiKey: String,
    val model: String
)

data class AgentRunResult(
    val reply: String = "",
    val model: String = "",
    val steps: Int = 0,
    val toolTrace: List<ToolTrace> = emptyList()
)

data class AgentOptions(
    val skills: List<AgentOption> = emptyList(),
    val mcps: List<AgentOption> = emptyList()
)

/**
 * One OpenAI / Anthropic / Gemini client with a streaming path for each.
 * Requests are sent straight to the chosen provider (or to the Sentient
 * gateway, which does the provider routing itself).
 */
class ChatClient {

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    private val http = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(240, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var activeCall: Call? = null

    fun cancel() {
        val call = activeCall
        activeCall = null
        runCatching { call?.cancel() }
    }

    fun stream(
        resolved: ResolvedProvider,
        messages: List<ChatMessage>,
        temperature: Float,
        maxTokens: Int,
        stream: Boolean
    ): Flow<String> = callbackFlow {
        val request = buildChatRequest(resolved, messages, temperature, maxTokens, stream)
        val call = http.newCall(request)
        activeCall = call
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    val detail = response.body?.string()?.trim()?.take(600).orEmpty()
                    throw IOException(
                        "${resolved.provider.name} HTTP ${response.code}" +
                            if (detail.isNotEmpty()) ": $detail" else ""
                    )
                }
                if (stream) {
                    readStream(resolved.provider.protocol, response) { delta -> trySend(delta) }
                } else {
                    val raw = response.body?.string().orEmpty()
                    val text = parseFullResponse(resolved.provider.protocol, raw)
                    if (text.isNotBlank()) trySend(text)
                }
                close()
            }
        } catch (error: Exception) {
            close(error)
        } finally {
            if (activeCall === call) activeCall = null
        }
        awaitClose { }
    }.flowOn(Dispatchers.IO)

    suspend fun fetchModels(resolved: ResolvedProvider): List<String> = withContext(Dispatchers.IO) {
        val builder = Request.Builder().get()
        val url: String
        when (resolved.provider.protocol) {
            Protocol.GATEWAY, Protocol.OPENAI -> {
                url = joinUrl(resolved.baseUrl, resolved.provider.modelsPath)
                withAuth(builder, resolved)
            }
            Protocol.ANTHROPIC -> {
                url = joinUrl(resolved.baseUrl, resolved.provider.modelsPath)
                builder.header("x-api-key", resolved.apiKey)
                builder.header("anthropic-version", "2023-06-01")
            }
            Protocol.GEMINI -> {
                val base = resolved.baseUrl.trimEnd('/').removeSuffix("/v1beta")
                url = "$base/v1beta/models?key=" + encode(resolved.apiKey)
            }
        }
        builder.url(url)
        http.newCall(builder.build()).execute().use { response ->
            if (!response.isSuccessful) {
                val detail = response.body?.string()?.take(400).orEmpty()
                throw IOException("HTTP ${response.code} $detail".trim())
            }
            val raw = response.body?.string().orEmpty()
            parseModels(resolved.provider.protocol, raw)
        }
    }

    suspend fun checkConnection(resolved: ResolvedProvider, gatewayUrl: String): String =
        withContext(Dispatchers.IO) {
            if (resolved.provider.protocol == Protocol.GATEWAY) {
                val url = joinUrl(gatewayUrl, "/v1/status")
                val builder = Request.Builder().url(url).get()
                withAuth(builder, resolved)
                http.newCall(builder.build()).execute().use { response ->
                    val raw = response.body?.string().orEmpty()
                    if (!response.isSuccessful) {
                        throw IOException("Gateway HTTP ${response.code}: ${raw.take(200)}")
                    }
                    val json = runCatching { JSONObject(raw) }.getOrNull()
                    val status = json?.optString("status").orEmpty()
                    val version = json?.optString("version").orEmpty()
                    when {
                        status.isNotBlank() && version.isNotBlank() -> "Gateway online ($status · $version)"
                        status.isNotBlank() -> "Gateway online ($status)"
                        raw.isNotBlank() -> "Gateway responded (HTTP ${response.code})"
                        else -> "Gateway online"
                    }
                }
            } else {
                val models = fetchModels(resolved)
                "${resolved.provider.name} answered · ${models.size} models"
            }
        }

    // ------------------------------------------------------------ agent run

    suspend fun fetchAgentOptions(resolved: ResolvedProvider): AgentOptions =
        withContext(Dispatchers.IO) {
            val skills = getJsonArray(resolved, "/v1/skills", "skills")
                .filter { it.optBoolean("enabled", true) }
                .mapNotNull { item ->
                    val id = item.optString("id").orEmpty()
                    id.takeIf { it.isNotBlank() }?.let { AgentOption(it, item.optString("name").ifBlank { it }) }
                }
            val mcps = getJsonArray(resolved, "/v1/admin/mcps", "mcps")
                .filter { it.optBoolean("enabled", false) }
                .mapNotNull { item ->
                    val id = item.optString("id").orEmpty()
                    id.takeIf { it.isNotBlank() }?.let { AgentOption(it, item.optString("name").ifBlank { it }) }
                }
            AgentOptions(skills, mcps)
        }

    private fun getJsonArray(
        resolved: ResolvedProvider,
        path: String,
        key: String
    ): List<JSONObject> {
        val builder = Request.Builder().url(joinUrl(resolved.baseUrl.trim().trimEnd('/'), path)).get()
        withAuth(builder, resolved)
        http.newCall(builder.build()).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) throw IOException("$path HTTP ${response.code}: ${raw.take(300)}")
            val arr = runCatching { JSONObject(raw).optJSONArray(key) }.getOrNull() ?: return emptyList()
            return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
        }
    }

    suspend fun runAgent(
        resolved: ResolvedProvider,
        messages: List<ChatMessage>,
        skill: String?,
        useMcps: List<String>?,
        maxSteps: Int
    ): AgentRunResult = withContext(Dispatchers.IO) {
        val provider = resolved.provider
        if (provider.protocol != Protocol.GATEWAY) {
            throw IOException("Agent mode requires the Sentient Gateway protocol")
        }
        val base = resolved.baseUrl.trim().trimEnd('/')
        val url = joinUrl(base, "/v1/agent/run")
        val body = JSONObject()
            .put("model", resolved.model)
            .put("messages", openAiMessages(messages))
            .put("stream", false)
            .put("max_steps", maxSteps)
        if (!skill.isNullOrBlank()) body.put("skill", skill)
        if (!useMcps.isNullOrEmpty()) body.put("use_mcps", JSONArray(useMcps))

        val builder = Request.Builder()
            .url(url)
            .post(body.toString().toRequestBody(jsonMedia))
            .header("Accept", "application/json")
        withAuth(builder, resolved)

        http.newCall(builder.build()).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IOException("Agent HTTP ${response.code}: ${raw.take(600)}")
            }
            val json = runCatching { JSONObject(raw) }.getOrNull()
                ?: throw IOException("Agent returned invalid JSON")
            AgentRunResult(
                reply = json.optString("reply").orEmpty(),
                model = json.optString("model").orEmpty(),
                steps = json.optInt("steps", 0),
                toolTrace = parseToolTrace(json.optJSONArray("toolTrace"))
            )
        }
    }

    private fun parseToolTrace(arr: org.json.JSONArray?): List<ToolTrace> {
        if (arr == null) return emptyList()
        val out = mutableListOf<ToolTrace>()
        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            out.add(
                ToolTrace(
                    tool = item.optString("tool").orEmpty(),
                    durationMs = item.optLong("durationMs", -1L).takeIf { it >= 0 },
                    ok = item.optBoolean("ok", true)
                )
            )
        }
        return out
    }

    // ------------------------------------------------------------- requests

    private fun buildChatRequest(
        resolved: ResolvedProvider,
        messages: List<ChatMessage>,
        temperature: Float,
        maxTokens: Int,
        stream: Boolean
    ): Request {
        val provider = resolved.provider
        val baseUrl = resolved.baseUrl.trim().trimEnd('/')
        if (baseUrl.isEmpty()) throw IOException("No base URL for ${provider.name}")
        if (!baseUrl.startsWith("http://") && !baseUrl.startsWith("https://")) {
            throw IOException("Base URL must start with https://")
        }

        val builder = Request.Builder()
        val body: JSONObject

        when (provider.protocol) {
            Protocol.GATEWAY, Protocol.OPENAI -> {
                builder.url(joinUrl(baseUrl, provider.chatPath))
                body = JSONObject()
                    .put("model", resolved.model)
                    .put("messages", openAiMessages(messages))
                    .put("stream", stream)
                    .put("max_tokens", maxTokens)
                if (temperature in 0f..2f) body.put("temperature", temperature.toDouble())
                withAuth(builder, resolved)
            }

            Protocol.ANTHROPIC -> {
                builder.url(joinUrl(baseUrl, provider.chatPath))
                val system = messages.filter { it.role == "system" }
                    .joinToString("\n\n") { it.content }
                    .trim()
                body = JSONObject()
                    .put("model", resolved.model)
                    .put("max_tokens", maxTokens)
                    .put("stream", stream)
                    .put("messages", anthropicMessages(messages.filter { it.role != "system" }))
                if (temperature in 0f..2f) body.put("temperature", temperature.toDouble())
                if (system.isNotBlank()) body.put("system", system)
                builder.header("x-api-key", resolved.apiKey)
                builder.header("anthropic-version", "2023-06-01")
            }

            Protocol.GEMINI -> {
                val model = resolved.model.removePrefix("models/").ifBlank { "gemini-2.5-flash" }
                val base = baseUrl.removeSuffix("/v1beta")
                val key = encode(resolved.apiKey)
                val suffix = if (stream) {
                    ":streamGenerateContent?alt=sse&key=$key"
                } else {
                    ":generateContent?key=$key"
                }
                builder.url("$base/v1beta/models/$model$suffix")

                val contents = JSONArray()
                messages.filter { it.role != "system" }.forEach { message ->
                    val parts = JSONArray()
                    if (message.content.isNotBlank()) {
                        parts.put(JSONObject().put("text", message.content))
                    }
                    if (message.imageBase64 != null) {
                        parts.put(
                            JSONObject().put(
                                "inlineData",
                                JSONObject()
                                    .put("mimeType", message.imageMime ?: "image/jpeg")
                                    .put("data", message.imageBase64)
                            )
                        )
                    }
                    if (parts.length() == 0) parts.put(JSONObject().put("text", ""))
                    contents.put(
                        JSONObject()
                            .put("role", if (message.role == "assistant") "model" else "user")
                            .put("parts", parts)
                    )
                }
                body = JSONObject().put("contents", contents)
                val system = messages.filter { it.role == "system" }
                    .joinToString("\n\n") { it.content }
                    .trim()
                if (system.isNotBlank()) {
                    body.put(
                        "systemInstruction",
                        JSONObject().put("parts", JSONArray().put(JSONObject().put("text", system)))
                    )
                }
                body.put(
                    "generationConfig",
                    JSONObject()
                        .put("temperature", temperature.toDouble())
                        .put("maxOutputTokens", maxTokens)
                )
            }
        }

        return builder
            .post(body.toString().toRequestBody(jsonMedia))
            .header("Accept", if (stream) "text/event-stream" else "application/json")
            .build()
    }

    private fun withAuth(builder: Request.Builder, resolved: ResolvedProvider) {
        if (resolved.apiKey.isNotBlank()) {
            builder.header("Authorization", "Bearer ${resolved.apiKey}")
        }
    }

    private fun openAiMessages(messages: List<ChatMessage>): JSONArray {
        val array = JSONArray()
        messages.forEach { message ->
            val item = JSONObject().put("role", message.role)
            if (message.imageBase64 != null && message.role == "user") {
                val content = JSONArray()
                if (message.content.isNotBlank()) {
                    content.put(JSONObject().put("type", "text").put("text", message.content))
                }
                content.put(
                    JSONObject()
                        .put("type", "image_url")
                        .put(
                            "image_url",
                            JSONObject().put(
                                "url",
                                "data:${message.imageMime ?: "image/jpeg"};base64,${message.imageBase64}"
                            )
                        )
                )
                item.put("content", content)
            } else {
                item.put("content", message.content)
            }
            array.put(item)
        }
        return array
    }

    private fun anthropicMessages(messages: List<ChatMessage>): JSONArray {
        val array = JSONArray()
        messages.forEach { message ->
            val item = JSONObject().put("role", message.role)
            if (message.imageBase64 != null && message.role == "user") {
                val blocks = JSONArray()
                if (message.content.isNotBlank()) {
                    blocks.put(JSONObject().put("type", "text").put("text", message.content))
                }
                blocks.put(
                    JSONObject()
                        .put("type", "image")
                        .put(
                            "source",
                            JSONObject()
                                .put("type", "base64")
                                .put("media_type", message.imageMime ?: "image/jpeg")
                                .put("data", message.imageBase64)
                        )
                )
                item.put("content", blocks)
            } else {
                item.put("content", message.content)
            }
            array.put(item)
        }
        return array
    }

    // ------------------------------------------------------------ streaming

    private suspend fun readStream(
        protocol: Protocol,
        response: okhttp3.Response,
        onDelta: (String) -> Unit
    ) {
        val source = response.body?.source() ?: return
        var streamError: String? = null
        while (true) {
            val line = source.readUtf8Line() ?: break
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed.startsWith(":")) continue
            val payload = when {
                trimmed.startsWith("data:") -> trimmed.removePrefix("data:").trim()
                trimmed.startsWith("{") -> trimmed
                else -> continue
            }
            if (payload.isEmpty() || payload == "[DONE]") continue
            val json = runCatching { JSONObject(payload) }.getOrNull() ?: continue
            if (protocol == Protocol.ANTHROPIC && json.optString("type") == "error") {
                streamError = json.optJSONObject("error")?.optString("message")
                    ?: "Anthropic reported an error"
                break
            }
            val delta = extractDelta(protocol, json)
            if (!delta.isNullOrEmpty()) onDelta(delta)
        }
        if (streamError != null) throw IOException(streamError)
    }

    private fun extractDelta(protocol: Protocol, json: JSONObject): String? {
        return when (protocol) {
            Protocol.GATEWAY, Protocol.OPENAI -> {
                val choice = json.optJSONArray("choices")?.optJSONObject(0)
                val streamed = choice?.optJSONObject("delta")?.optString("content").orEmpty()
                when {
                    streamed.isNotEmpty() -> streamed
                    else -> choice?.optJSONObject("message")
                        ?.optString("content")
                        ?.takeIf { it.isNotEmpty() }
                }
            }

            Protocol.ANTHROPIC -> {
                if (json.optString("type") == "content_block_delta") {
                    json.optJSONObject("delta")?.optString("text")?.takeIf { it.isNotEmpty() }
                } else null
            }

            Protocol.GEMINI -> {
                val parts = json.optJSONArray("candidates")
                    ?.optJSONObject(0)
                    ?.optJSONObject("content")
                    ?.optJSONArray("parts")
                if (parts == null) null else buildString {
                    for (i in 0 until parts.length()) {
                        append(parts.optJSONObject(i)?.optString("text").orEmpty())
                    }
                }.takeIf { it.isNotEmpty() }
            }
        }
    }

    private fun parseFullResponse(protocol: Protocol, raw: String): String {
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return ""
        return when (protocol) {
            Protocol.GATEWAY, Protocol.OPENAI ->
                json.optJSONArray("choices")?.optJSONObject(0)
                    ?.optJSONObject("message")?.optString("content").orEmpty()

            Protocol.ANTHROPIC -> {
                val blocks = json.optJSONArray("content") ?: JSONArray()
                buildString {
                    for (i in 0 until blocks.length()) {
                        val block = blocks.optJSONObject(i)
                        if (block?.optString("type") == "text") append(block.optString("text"))
                    }
                }
            }

            Protocol.GEMINI -> {
                val parts = json.optJSONArray("candidates")
                    ?.optJSONObject(0)
                    ?.optJSONObject("content")
                    ?.optJSONArray("parts")
                if (parts == null) "" else buildString {
                    for (i in 0 until parts.length()) {
                        append(parts.optJSONObject(i)?.optString("text").orEmpty())
                    }
                }
            }
        }
    }

    // --------------------------------------------------------------- models

    private fun parseModels(protocol: Protocol, raw: String): List<String> {
        val json = runCatching { JSONObject(raw) }.getOrNull() ?: return emptyList()
        val ids = mutableListOf<String>()
        when (protocol) {
            Protocol.GATEWAY, Protocol.OPENAI, Protocol.ANTHROPIC -> {
                val data = json.optJSONArray("data") ?: JSONArray()
                for (i in 0 until data.length()) {
                    val id = data.optJSONObject(i)?.optString("id").orEmpty()
                    if (id.isNotBlank()) ids.add(id)
                }
            }

            Protocol.GEMINI -> {
                val models = json.optJSONArray("models") ?: JSONArray()
                for (i in 0 until models.length()) {
                    val model = models.optJSONObject(i) ?: continue
                    val methods = model.optJSONArray("supportedGenerationMethods")
                    val canChat = methods == null || (0 until methods.length())
                        .any { methods.optString(it) == "generateContent" }
                    if (!canChat) continue
                    val name = model.optString("name").removePrefix("models/")
                    if (name.isNotBlank()) ids.add(name)
                }
            }
        }
        return ids.map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .sorted()
    }

    // --------------------------------------------------------------- helpers

    private fun joinUrl(base: String, path: String): String {
        val cleanBase = base.trim().trimEnd('/')
        val cleanPath = path.trim().trimStart('/')
        if (cleanBase.isEmpty()) return path
        if (cleanPath.isEmpty()) return cleanBase
        if (cleanBase.endsWith("/v1") && cleanPath.startsWith("v1/")) {
            return "$cleanBase/${cleanPath.removePrefix("v1/")}"
        }
        if (cleanBase.endsWith("/v1beta") && cleanPath.startsWith("v1beta/")) {
            return "$cleanBase/${cleanPath.removePrefix("v1beta/")}"
        }
        return "$cleanBase/$cleanPath"
    }

    private fun encode(value: String): String = URLEncoder.encode(value, "UTF-8")
}
