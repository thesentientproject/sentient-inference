package com.sentient.operator.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Local persistence. Everything the user types stays on the device:
 * connection, provider keys, memories, conversation text and the activity log.
 */
class Store(context: Context) {

    private val prefs = context.applicationContext
        .getSharedPreferences("sentient_operator", Context.MODE_PRIVATE)

    // ---------------------------------------------------------------- settings

    fun loadSettings(): AppSettings {
        val defaults = AppSettings()
        return AppSettings(
            gatewayUrl = prefs.getString(KEY_GATEWAY, defaults.gatewayUrl) ?: defaults.gatewayUrl,
            token = SecureStore.decrypt(prefs.getString(KEY_TOKEN, "")),
            activeProviderId = prefs.getString(KEY_ACTIVE_PROVIDER, defaults.activeProviderId)
                ?: defaults.activeProviderId,
            modelByProvider = readModelMap(),
            providers = loadProviders(),
            temperature = prefs.getFloat(KEY_TEMPERATURE, defaults.temperature),
            maxTokens = prefs.getInt(KEY_MAX_TOKENS, defaults.maxTokens),
            systemPrompt = prefs.getString(KEY_SYSTEM_PROMPT, "") ?: "",
            personality = runCatching {
                Personality.valueOf(prefs.getString(KEY_PERSONALITY, Personality.NEUTRAL.name)!!)
            }.getOrDefault(Personality.NEUTRAL),
            streaming = prefs.getBoolean(KEY_STREAMING, defaults.streaming),
            useMemory = prefs.getBoolean(KEY_USE_MEMORY, defaults.useMemory),
            speakReplies = prefs.getBoolean(KEY_SPEAK_REPLIES, defaults.speakReplies),
            agentic = prefs.getBoolean(KEY_AGENTIC, defaults.agentic),
            agentSkill = prefs.getString(KEY_AGENT_SKILL, "") ?: "",
            agentMcps = readStringList(prefs.getString(KEY_AGENT_MCPS, "[]")),
            themeId = runCatching {
                AppThemeId.valueOf(prefs.getString(KEY_THEME, AppThemeId.AURORA.name)!!)
            }.getOrDefault(AppThemeId.AURORA),
            pairedDevice = loadPairedDevice()
        )
    }

    fun saveSettings(settings: AppSettings) {
        prefs.edit()
            .putString(KEY_GATEWAY, settings.gatewayUrl)
            .putString(KEY_TOKEN, SecureStore.encrypt(settings.token))
            .putString(KEY_ACTIVE_PROVIDER, settings.activeProviderId)
            .putString(KEY_MODEL_MAP, modelMapJson(settings.modelByProvider))
            .putFloat(KEY_TEMPERATURE, settings.temperature)
            .putInt(KEY_MAX_TOKENS, settings.maxTokens)
            .putString(KEY_SYSTEM_PROMPT, settings.systemPrompt)
            .putString(KEY_PERSONALITY, settings.personality.name)
            .putBoolean(KEY_STREAMING, settings.streaming)
            .putBoolean(KEY_USE_MEMORY, settings.useMemory)
            .putBoolean(KEY_SPEAK_REPLIES, settings.speakReplies)
            .putBoolean(KEY_AGENTIC, settings.agentic)
            .putString(KEY_AGENT_SKILL, settings.agentSkill)
            .putString(KEY_AGENT_MCPS, JSONArray(settings.agentMcps).toString())
            .putString(KEY_THEME, settings.themeId.name)
            .apply()
        savePairedDevice(settings.pairedDevice)
        saveProviders(settings.providers)
    }

    private fun loadPairedDevice(): PairedDeviceInfo? {
        val raw = prefs.getString(KEY_PAIRED_DEVICE, null) ?: return null
        return runCatching {
            val j = JSONObject(raw)
            val id = j.optString("deviceId")
            if (id.isBlank()) null else PairedDeviceInfo(
                deviceId = id,
                label = j.optString("label", "Android Device"),
                role = j.optString("role", "member"),
                workspaceId = j.optString("workspaceId", "default"),
                pairedAt = j.optLong("pairedAt", 0L)
            )
        }.getOrNull()
    }

    private fun savePairedDevice(device: PairedDeviceInfo?) {
        if (device == null) {
            prefs.edit().remove(KEY_PAIRED_DEVICE).apply()
            return
        }
        val j = JSONObject()
            .put("deviceId", device.deviceId)
            .put("label", device.label)
            .put("role", device.role)
            .put("workspaceId", device.workspaceId)
            .put("pairedAt", device.pairedAt)
        prefs.edit().putString(KEY_PAIRED_DEVICE, j.toString()).apply()
    }

    // --------------------------------------------------------- offline outbox

    fun loadOutbox(): List<QueuedAction> {
        val raw = prefs.getString(KEY_OUTBOX, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { i ->
                val j = array.optJSONObject(i) ?: return@mapNotNull null
                val id = j.optString("id")
                val approvalId = j.optString("approvalId")
                if (id.isBlank() || approvalId.isBlank()) null else QueuedAction(
                    id = id,
                    approvalId = approvalId,
                    runId = j.optString("runId"),
                    tool = j.optString("tool"),
                    decision = j.optString("decision", "deny"),
                    clientMutationId = j.optString("clientMutationId"),
                    createdAt = j.optLong("createdAt", 0L),
                    expiresAt = j.optLong("expiresAt", 0L)
                )
            }
        }.getOrDefault(emptyList())
    }

    fun saveOutbox(items: List<QueuedAction>) {
        val array = JSONArray()
        items.takeLast(50).forEach { q ->
            array.put(
                JSONObject()
                    .put("id", q.id)
                    .put("approvalId", q.approvalId)
                    .put("runId", q.runId)
                    .put("tool", q.tool)
                    .put("decision", q.decision)
                    .put("clientMutationId", q.clientMutationId)
                    .put("createdAt", q.createdAt)
                    .put("expiresAt", q.expiresAt)
            )
        }
        prefs.edit().putString(KEY_OUTBOX, array.toString()).apply()
    }

    // --------------------------------------------------------------- providers

    fun loadProviders(): List<ProviderConfig> {
        val raw = prefs.getString(KEY_PROVIDERS, null) ?: return ProviderCatalog.builtins
        val saved = runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { i ->
                array.optJSONObject(i)?.let(::providerFromJson)
            }
        }.getOrDefault(emptyList())

        if (saved.isEmpty()) return ProviderCatalog.builtins

        // Keep any new built-in providers that arrived with an app update.
        val ids = saved.map { it.id }.toSet()
        return saved + ProviderCatalog.builtins.filter { it.id !in ids }
    }

    fun saveProviders(providers: List<ProviderConfig>) {
        val array = JSONArray()
        providers.forEach { array.put(providerToJson(it)) }
        prefs.edit().putString(KEY_PROVIDERS, array.toString()).apply()
    }

    // ---------------------------------------------------------------- messages

    fun loadMessages(): List<ChatMessage> {
        val raw = prefs.getString(KEY_MESSAGES, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { i ->
                val json = array.optJSONObject(i) ?: return@mapNotNull null
                val content = json.optString("content")
                if (content.isBlank() && json.optString("role") != "assistant") return@mapNotNull null
                ChatMessage(
                    role = json.optString("role", "user"),
                    content = content,
                    createdAt = json.optLong("createdAt", 0L),
                    error = json.optBoolean("error", false),
                    toolTrace = readToolTrace(json.optJSONArray("toolTrace"))
                )
            }
        }.getOrDefault(emptyList())
    }

    fun saveMessages(messages: List<ChatMessage>) {
        val array = JSONArray()
        messages.takeLast(200).forEach { message ->
            array.put(
                JSONObject()
                    .put("role", message.role)
                    .put("content", message.content)
                    .put("createdAt", message.createdAt)
                    .put("error", message.error)
                    .put("toolTrace", writeToolTrace(message.toolTrace))
            )
        }
        prefs.edit().putString(KEY_MESSAGES, array.toString()).apply()
    }

    private fun writeToolTrace(traces: List<ToolTrace>): org.json.JSONArray {
        val array = org.json.JSONArray()
        traces.forEach { t ->
            array.put(
                org.json.JSONObject()
                    .put("tool", t.tool)
                    .put("durationMs", t.durationMs ?: org.json.JSONObject.NULL)
                    .put("ok", t.ok)
            )
        }
        return array
    }

    private fun readToolTrace(arr: org.json.JSONArray?): List<ToolTrace> {
        if (arr == null) return emptyList()
        return (0 until arr.length()).mapNotNull { i ->
            arr.optJSONObject(i)?.let { json ->
                val duration = json.optLong("durationMs", -1L)
                ToolTrace(
                    tool = json.optString("tool").orEmpty(),
                    durationMs = duration.takeIf { it >= 0 },
                    ok = json.optBoolean("ok", true)
                )
            }
        }
    }

    private fun readStringList(raw: String?): List<String> {
        if (raw.isNullOrBlank()) return emptyList()
        val arr = runCatching { JSONArray(raw) }.getOrNull() ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { v -> v.isNotBlank() } }
    }

    // ------------------------------------------------------------------ memory

    fun loadMemory(): List<MemoryFact> {
        val raw = prefs.getString(KEY_MEMORY, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { i ->
                val json = array.optJSONObject(i) ?: return@mapNotNull null
                val text = json.optString("text").trim()
                if (text.isEmpty()) null else MemoryFact(
                    id = json.optString("id"),
                    text = text,
                    createdAt = json.optLong("createdAt", 0L),
                    source = json.optString("source", "user")
                )
            }
        }.getOrDefault(emptyList())
    }

    fun saveMemory(memory: List<MemoryFact>) {
        val array = JSONArray()
        memory.takeLast(200).forEach { fact ->
            array.put(
                JSONObject()
                    .put("id", fact.id)
                    .put("text", fact.text)
                    .put("createdAt", fact.createdAt)
                    .put("source", fact.source)
            )
        }
        prefs.edit().putString(KEY_MEMORY, array.toString()).apply()
    }

    // -------------------------------------------------------------------- logs

    fun loadLogs(): List<LogEntry> {
        val raw = prefs.getString(KEY_LOGS, null) ?: return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { i ->
                val json = array.optJSONObject(i) ?: return@mapNotNull null
                LogEntry(
                    kind = json.optString("kind", "info"),
                    text = json.optString("text"),
                    at = json.optLong("at", 0L)
                )
            }
        }.getOrDefault(emptyList())
    }

    fun saveLogs(logs: List<LogEntry>) {
        val array = JSONArray()
        logs.takeLast(300).forEach { entry ->
            array.put(
                JSONObject()
                    .put("kind", entry.kind)
                    .put("text", entry.text)
                    .put("at", entry.at)
            )
        }
        prefs.edit().putString(KEY_LOGS, array.toString()).apply()
    }

    // ----------------------------------------------------------------- helpers

    private fun readModelMap(): Map<String, String> {
        val raw = prefs.getString(KEY_MODEL_MAP, null) ?: return emptyMap()
        return runCatching {
            val json = JSONObject(raw)
            val map = mutableMapOf<String, String>()
            json.keys().forEach { key ->
                val value = json.optString(key)
                if (value.isNotBlank()) map[key] = value
            }
            map
        }.getOrDefault(emptyMap())
    }

    private fun modelMapJson(map: Map<String, String>): String {
        val json = JSONObject()
        map.forEach { (key, value) -> json.put(key, value) }
        return json.toString()
    }

    private fun providerToJson(provider: ProviderConfig): JSONObject = JSONObject().apply {
        put("id", provider.id)
        put("name", provider.name)
        put("protocol", provider.protocol.name)
        put("baseUrl", provider.baseUrl)
        put("defaultModel", provider.defaultModel)
        put("apiKey", SecureStore.encrypt(provider.apiKey))
        put("chatPath", provider.chatPath)
        put("modelsPath", provider.modelsPath)
        put("builtin", provider.builtin)
        put(
            "capabilities",
            JSONObject().apply {
                put("vision", provider.capabilities.vision)
                put("reasoning", provider.capabilities.reasoning)
                put("tools", provider.capabilities.tools)
                put("streaming", provider.capabilities.streaming)
                put("quota", provider.capabilities.quota)
                put("imageGen", provider.capabilities.imageGen)
                put("webSearch", provider.capabilities.webSearch)
            }
        )
    }

    private fun providerFromJson(json: JSONObject): ProviderConfig? {
        val id = json.optString("id")
        if (id.isBlank()) return null
        val caps = json.optJSONObject("capabilities")
        return ProviderConfig(
            id = id,
            name = json.optString("name", id),
            protocol = runCatching {
                Protocol.valueOf(json.optString("protocol", Protocol.OPENAI.name))
            }.getOrDefault(Protocol.OPENAI),
            baseUrl = json.optString("baseUrl"),
            defaultModel = json.optString("defaultModel"),
            apiKey = SecureStore.decrypt(json.optString("apiKey")),
            chatPath = json.optString("chatPath", "/v1/chat/completions"),
            modelsPath = json.optString("modelsPath", "/v1/models"),
            builtin = json.optBoolean("builtin", false),
            capabilities = Capabilities(
                vision = caps?.optBoolean("vision", false) ?: false,
                reasoning = caps?.optBoolean("reasoning", false) ?: false,
                tools = caps?.optBoolean("tools", false) ?: false,
                streaming = caps?.optBoolean("streaming", true) ?: true,
                quota = caps?.optBoolean("quota", false) ?: false,
                imageGen = caps?.optBoolean("imageGen", false) ?: false,
                webSearch = caps?.optBoolean("webSearch", false) ?: false
            )
        )
    }

    private companion object {
        const val KEY_GATEWAY = "gateway_url"
        const val KEY_TOKEN = "token"
        const val KEY_ACTIVE_PROVIDER = "active_provider"
        const val KEY_MODEL_MAP = "model_map"
        const val KEY_TEMPERATURE = "temperature"
        const val KEY_MAX_TOKENS = "max_tokens"
        const val KEY_SYSTEM_PROMPT = "system_prompt"
        const val KEY_PERSONALITY = "personality"
        const val KEY_STREAMING = "streaming"
        const val KEY_USE_MEMORY = "use_memory"
        const val KEY_SPEAK_REPLIES = "speak_replies"
        const val KEY_AGENTIC = "agentic"
        const val KEY_AGENT_SKILL = "agent_skill"
        const val KEY_AGENT_MCPS = "agent_mcps"
        const val KEY_THEME = "theme"
        const val KEY_PROVIDERS = "providers"
        const val KEY_MESSAGES = "messages"
        const val KEY_MEMORY = "memory"
        const val KEY_LOGS = "logs"
        const val KEY_PAIRED_DEVICE = "paired_device"
        const val KEY_OUTBOX = "offline_outbox"
    }
}
