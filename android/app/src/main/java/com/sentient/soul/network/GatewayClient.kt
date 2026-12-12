package com.sentient.soul.network

import com.sentient.soul.data.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

class GatewayClient(
    private val getBaseUrl: () -> String,
    private val getToken: () -> String
) {
    private fun reqJson(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
        timeoutMs: Int = 20000
    ): JSONObject {
        val cleanBase = getBaseUrl().trim().trimEnd('/')
        val tok = getToken().trim()
        val url = URL("$cleanBase$path")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            setRequestProperty("Accept", "application/json")
            if (tok.isNotEmpty()) setRequestProperty("Authorization", "Bearer $tok")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (body != null) {
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                    it.write(body.toString())
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
            val json = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
            if (code !in 200..299) {
                val msg = json.optJSONObject("error")?.optString("message") ?: "HTTP $code"
                throw RuntimeException(msg)
            }
            return json
        } finally {
            conn.disconnect()
        }
    }

    suspend fun fetchCommandSnapshot(): GatewayCommandSnapshot = withContext(Dispatchers.IO) {
        val st = reqJson("/v1/status")
        val maint = runCatching { reqJson("/v1/admin/maintenance") }.getOrNull()
        val models = runCatching { reqJson("/v1/models") }.getOrNull()

        val prin = st.optJSONObject("principle")
        val tel = st.optJSONObject("telemetry") ?: JSONObject()
        val quota = st.optJSONObject("quota") ?: JSONObject()
        val mgr = st.optJSONObject("serverManager") ?: JSONObject()
        val sentinel = maint?.optJSONObject("maintenance")?.optJSONObject("bots")?.optJSONObject("sentinel")

        val byGroupObj = tel.optJSONObject("byGroup") ?: JSONObject()
        val groups = mutableListOf<GroupUsageStat>()
        val keys = byGroupObj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val g = byGroupObj.optJSONObject(k) ?: continue
            groups.add(
                GroupUsageStat(
                    name = k,
                    requests = g.optInt("requests", 0),
                    ok = g.optInt("ok", 0),
                    fail = g.optInt("fail", 0),
                    avgLatencyMs = g.optInt("avgLatencyMs", 0)
                )
            )
        }
        groups.sortByDescending { it.requests }

        val disArr = mgr.optJSONArray("disabledProviders") ?: JSONArray()
        val disabled = (0 until disArr.length()).map { disArr.optString(it) }.filter { it.isNotBlank() }

        val scanObj = st.optJSONObject("freeScan")
        val freeScan = scanObj?.let { parseFreeScan(it) }

        val bAge = sentinel?.optJSONObject("metrics")?.let { m ->
            if (m.isNull("backupAgeHours")) null else m.optDouble("backupAgeHours")
        }

        GatewayCommandSnapshot(
            principleName = prin?.optString("name", "100% Free AI for Free Use") ?: "100% Free AI for Free Use",
            principlePolicy = prin?.optString("policy", "Only verified free models active; paid/unsubscribed hidden.") ?: "",
            totalRequests = tel.optInt("totalRequests", 0),
            okRequests = tel.optInt("ok", 0),
            failRequests = tel.optInt("fail", 0),
            cacheHits = tel.optInt("cacheHits", 0),
            neuronsToday = quota.optInt("workersAiNeuronsToday", 0),
            neuronsSoftCap = quota.optInt("workersAiSoftCap", 8500),
            sentinelHealthScore = sentinel?.optInt("healthScore", 100) ?: 100,
            backupAgeHours = bAge,
            routingMode = mgr.optString("routingMode", "adaptive"),
            maintenanceMode = mgr.optBoolean("maintenanceMode", false),
            forceAutoMode = mgr.optBoolean("forceAutoMode", false),
            edgeCacheEnabled = mgr.optBoolean("edgeCacheEnabled", true),
            semanticCacheEnabled = mgr.optBoolean("semanticCacheEnabled", true),
            secretRedactionEnabled = mgr.optBoolean("secretRedactionEnabled", true),
            disabledProviders = disabled,
            groupStats = groups,
            freeScan = freeScan,
            visibleModelsCount = models?.optJSONArray("data")?.length() ?: 0
        )
    }

    suspend fun fetchProviders(): Pair<List<ProviderAdminItem>, FreeScanSummary?> = withContext(Dispatchers.IO) {
        val res = reqJson("/v1/admin/providers")
        val arr = res.optJSONArray("providers") ?: JSONArray()
        val list = (0 until arr.length()).map { i ->
            val p = arr.getJSONObject(i)
            val st = p.optJSONObject("status") ?: JSONObject()
            val kvKeys = p.optJSONArray("kvKeys") ?: JSONArray()
            ProviderAdminItem(
                id = p.optString("id"),
                label = p.optString("label", p.optString("id")),
                protocol = p.optString("protocol", "openai"),
                baseUrl = p.optString("baseUrl", ""),
                defaultModel = p.optString("defaultModel", ""),
                hasEnvKey = !p.isNull("envKey") && p.optString("envKey", "").isNotBlank(),
                isCustom = p.optBoolean("isCustom", false),
                keyless = p.optBoolean("keyless", false),
                binding = st.optBoolean("binding", false),
                visibleAsFree = p.optBoolean("visibleAsFree", false),
                subscriptionStatus = st.optString("subscriptionStatus", "active"),
                totalKeys = st.optInt("totalKeys", 0),
                availableKeys = st.optInt("availableKeys", 0),
                kvKeysCount = kvKeys.length(),
                liveCatalogModels = st.optInt("liveCatalogModels", 0),
                lastError = st.optString("lastError", "").takeIf { it != "null" } ?: ""
            )
        }
        val scan = res.optJSONObject("lastScan")?.let { parseFreeScan(it) }
        list to scan
    }

    suspend fun runFreeScan(): FreeScanSummary = withContext(Dispatchers.IO) {
        val res = reqJson("/v1/admin/providers/scan", "POST", JSONObject().put("probeKeys", true), timeoutMs = 30000)
        parseFreeScan(res.getJSONObject("report"))
    }

    suspend fun probeKey(
        provider: String,
        baseUrl: String,
        protocol: String,
        apiKey: String,
        model: String
    ): String = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            if (provider.isNotBlank()) put("provider", provider)
            if (baseUrl.isNotBlank()) put("baseUrl", baseUrl)
            put("protocol", protocol.ifBlank { "openai" })
            put("apiKey", apiKey)
            if (model.isNotBlank()) put("model", model)
        }
        val res = reqJson("/v1/admin/keys/probe", "POST", body, timeoutMs = 15000)
        val ok = res.optBoolean("ok", false)
        val status = res.optInt("status", 0)
        val lat = res.optInt("latencyMs", 0)
        val count = res.optInt("modelsCount", 0)
        val subOk = res.optBoolean("subscriptionOk", false)
        val err = res.optString("error", "").takeIf { it != "null" } ?: ""
        "ok=$ok · HTTP $status · ${lat}ms · subOk=$subOk · models=$count${if (err.isNotBlank()) "\n$err" else ""}"
    }

    suspend fun updateProviderKeys(provider: String, keys: List<String>) = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("provider", provider)
            put("keys", JSONArray(keys))
        }
        reqJson("/v1/admin/keys", "POST", body)
    }

    suspend fun upsertCustomProvider(
        id: String,
        label: String,
        baseUrl: String,
        protocol: String,
        defaultModel: String,
        keys: List<String>
    ) = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("id", id)
            put("label", label)
            put("baseUrl", baseUrl)
            put("protocol", protocol)
            put("defaultModel", defaultModel)
            put("supportsTools", true)
            put("keys", JSONArray(keys))
        }
        reqJson("/v1/admin/providers", "POST", body)
    }

    suspend fun deleteCustomProvider(id: String) = withContext(Dispatchers.IO) {
        reqJson("/v1/admin/providers/$id", "DELETE")
    }

    suspend fun updateManager(patch: JSONObject) = withContext(Dispatchers.IO) {
        reqJson("/v1/admin/manager", "POST", patch)
    }

    suspend fun runManagerAction(action: String) = withContext(Dispatchers.IO) {
        reqJson("/v1/admin/manager/action", "POST", JSONObject().put("action", action))
    }

    suspend fun runMaintenanceBots() = withContext(Dispatchers.IO) {
        reqJson("/v1/admin/maintenance/run", "POST", JSONObject().put("bot", "all"), timeoutMs = 30000)
    }

    suspend fun runWatchdog() = withContext(Dispatchers.IO) {
        reqJson("/v1/admin/watchdog/run", "POST", JSONObject().put("withAi", true), timeoutMs = 30000)
    }

    private fun parseFreeScan(o: JSONObject): FreeScanSummary {
        val hidArr = o.optJSONArray("hiddenProviders") ?: JSONArray()
        val hid = (0 until hidArr.length()).map { i ->
            val h = hidArr.getJSONObject(i)
            HiddenProviderItem(
                provider = h.optString("provider"),
                reason = h.optString("reason"),
                detail = h.optString("detail")
            )
        }
        return FreeScanSummary(
            scannedAt = o.optString("scannedAt", ""),
            activeFreeCount = o.optInt("activeFreeCount", 0),
            hiddenCount = o.optInt("hiddenCount", 0),
            hiddenProviders = hid
        )
    }

    suspend fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        onDelta: (text: String, reasoning: String) -> Unit,
        onMeta: (String) -> Unit
    ) = withContext(Dispatchers.IO) {
        val cleanBase = getBaseUrl().trim().trimEnd('/')
        val tok = getToken().trim()
        val url = URL("$cleanBase/v1/chat/completions")
        val payload = JSONObject().apply {
            put("model", model.ifBlank { "auto" })
            put("stream", true)
            val arr = JSONArray()
            messages.forEach { (role, content) ->
                arr.put(JSONObject().apply {
                    put("role", role)
                    put("content", content)
                })
            }
            put("messages", arr)
        }
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 20000
            readTimeout = 45000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            if (tok.isNotEmpty()) setRequestProperty("Authorization", "Bearer $tok")
        }
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val err = conn.errorStream?.bufferedReader()?.readText() ?: "HTTP $code"
                throw RuntimeException(err)
            }
            val prov = conn.getHeaderField("X-Gateway-Provider") ?: "gateway"
            val mdl = conn.getHeaderField("X-Gateway-Model") ?: model
            withContext(Dispatchers.Main) { onMeta("$prov / $mdl") }

            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                while (true) {
                    val line = reader.readLine() ?: break
                    if (!line.startsWith("data:")) continue
                    val data = line.removePrefix("data:").trim()
                    if (data == "[DONE]") break
                    val obj = runCatching { JSONObject(data) }.getOrNull() ?: continue
                    val delta = obj.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("delta") ?: continue
                    val content = delta.optString("content", "")
                    val reasoning = delta.optString("reasoning", delta.optString("reasoning_content", ""))
                    if (content.isNotEmpty() || reasoning.isNotEmpty()) {
                        withContext(Dispatchers.Main) { onDelta(content, reasoning) }
                    }
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    suspend fun fetchSoulRuns(): List<SoulPlanModel> = withContext(Dispatchers.IO) {
        val res = reqJson("/v1/soul/runs")
        val arr = res.optJSONArray("runs") ?: JSONArray()
        (0 until arr.length()).map { parsePlan(arr.getJSONObject(it)) }
    }

    suspend fun executeSoulPlan(goal: String): SoulPlanModel = withContext(Dispatchers.IO) {
        val body = JSONObject().apply { put("goal", goal) }
        val res = reqJson("/v1/soul/execute", "POST", body, timeoutMs = 45000)
        parsePlan(res.getJSONObject("plan"))
    }

    suspend fun decideApproval(planId: String, stepId: String, approve: Boolean): SoulPlanModel =
        withContext(Dispatchers.IO) {
            val body = JSONObject().apply {
                put("stepId", stepId)
                put("decision", if (approve) "approve" else "deny")
            }
            val res = reqJson("/v1/soul/runs/$planId/approve", "POST", body, timeoutMs = 45000)
            parsePlan(res.getJSONObject("plan"))
        }

    suspend fun registerBridge(
        bridgeId: String,
        alias: String,
        peripherals: List<DeviceCapRecord>
    ) = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("id", bridgeId)
            put("bridgeId", bridgeId)
            put("alias", alias)
            put("platform", "android")
            put("transport", "hybrid")
            put("connected", true)
            put("supportedCommands", JSONArray(listOf("status", "ble_scan", "paired_list")))
            val pArr = JSONArray()
            peripherals.forEach { d ->
                pArr.put(JSONObject().apply {
                    put("id", d.id)
                    put("alias", d.alias)
                    put("platform", "android")
                    put("transport", d.transport)
                    put("addressHash", sha256Short(d.rawAddress))
                    put("paired", d.paired)
                    put("connected", d.connected)
                    if (d.rssi != null) put("rssi", d.rssi)
                    if (d.batteryPct != null) put("batteryPct", d.batteryPct)
                    put("supportedServices", JSONArray(d.supportedServices))
                    put("supportedCommands", JSONArray(d.supportedCommands))
                    put("limitations", JSONArray(d.limitations))
                })
            }
            put("peripherals", pArr)
        }
        reqJson("/v1/bridge/register", "POST", body)
    }

    suspend fun pollCommands(bridgeId: String): List<BridgeCommand> = withContext(Dispatchers.IO) {
        val res = reqJson("/v1/bridge/poll?bridgeId=$bridgeId")
        val arr = res.optJSONArray("commands") ?: JSONArray()
        (0 until arr.length()).map { i ->
            val o = arr.getJSONObject(i)
            BridgeCommand(
                id = o.getString("id"),
                bridgeId = o.getString("bridgeId"),
                deviceId = o.getString("deviceId"),
                command = o.getString("command"),
                args = o.optJSONObject("args") ?: JSONObject()
            )
        }
    }

    suspend fun reportCommandResult(
        cmdId: String,
        ok: Boolean,
        evidence: String?,
        error: String?,
        connected: Boolean? = null
    ) = withContext(Dispatchers.IO) {
        val body = JSONObject().apply {
            put("cmdId", cmdId)
            put("ok", ok)
            if (!evidence.isNullOrBlank()) put("evidence", evidence)
            if (!error.isNullOrBlank()) put("error", error)
            if (connected != null) {
                put("deviceStateUpdate", JSONObject().apply {
                    put("connected", connected)
                    put("status", if (connected) "connected" else "standby")
                })
            }
        }
        reqJson("/v1/bridge/result", "POST", body)
    }

    private fun parsePlan(o: JSONObject): SoulPlanModel {
        val sArr = o.optJSONArray("steps") ?: JSONArray()
        val steps = (0 until sArr.length()).map { i ->
            val st = sArr.getJSONObject(i)
            SoulStepModel(
                id = st.optString("id"),
                title = st.optString("title"),
                toolName = st.optString("toolName"),
                riskLevel = st.optInt("riskLevel", 1),
                status = st.optString("status", "pending"),
                evidence = st.optString("evidence", "").takeIf { it != "null" } ?: "",
                error = st.optString("error", "").takeIf { it != "null" } ?: ""
            )
        }
        return SoulPlanModel(
            id = o.optString("id"),
            title = o.optString("title"),
            goal = o.optString("goal"),
            status = o.optString("status"),
            summary = o.optString("summary", "").takeIf { it != "null" } ?: "",
            steps = steps
        )
    }

    private fun sha256Short(input: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray())
        return bytes.take(8).joinToString("") { "%02x".format(it) }
    }
}
