package com.sentient.operator.ui

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.sentient.operator.data.AgentOption
import com.sentient.operator.data.AppSettings
import com.sentient.operator.data.ChatMessage
import com.sentient.operator.data.ConnectionState
import com.sentient.operator.data.LogEntry
import com.sentient.operator.data.MemoryFact
import com.sentient.operator.data.PairedDeviceInfo
import com.sentient.operator.data.PendingApproval
import com.sentient.operator.data.Personality
import com.sentient.operator.data.PickedImage
import com.sentient.operator.data.Protocol
import com.sentient.operator.data.ProviderCatalog
import com.sentient.operator.data.ProviderConfig
import com.sentient.operator.data.QueuedAction
import com.sentient.operator.data.RunEventItem
import com.sentient.operator.data.Store
import com.sentient.operator.data.ToolTrace
import com.sentient.operator.network.ApprovalOutcome
import com.sentient.operator.network.ChatClient
import com.sentient.operator.network.ResolvedProvider
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch

class AppViewModel(application: Application) : AndroidViewModel(application) {

    private val store = Store(application)
    private val client = ChatClient()

    var settings by mutableStateOf(store.loadSettings())
        private set
    var messages by mutableStateOf(store.loadMessages())
        private set
    var memory by mutableStateOf(store.loadMemory())
        private set
    var logs by mutableStateOf(store.loadLogs())
        private set
    var offlineOutbox by mutableStateOf(store.loadOutbox())
        private set
    var pendingApproval by mutableStateOf<PendingApproval?>(null)
        private set
    var approvalBusy by mutableStateOf(false)
        private set
    var activeRunId by mutableStateOf("")
        private set
    var runEvents by mutableStateOf<List<RunEventItem>>(emptyList())
        private set
    var lastEventSeq by mutableStateOf(0L)
        private set
    var isPairing by mutableStateOf(false)
        private set
    var models by mutableStateOf<List<String>>(emptyList())
        private set
    var isStreaming by mutableStateOf(false)
        private set
    var agentic by mutableStateOf(settings.agentic)
        private set
    var agentSkills by mutableStateOf<List<AgentOption>>(emptyList())
        private set
    var agentMcps by mutableStateOf<List<AgentOption>>(emptyList())
        private set
    var selectedSkill by mutableStateOf(settings.agentSkill)
        private set
    var selectedMcps by mutableStateOf(settings.agentMcps.toSet())
        private set
    var loadingModels by mutableStateOf(false)
        private set
    var connection by mutableStateOf(ConnectionState())
        private set
    var snackbar by mutableStateOf<String?>(null)
        private set

    private var chatJob: Job? = null

    init {
        refreshModels(silent = true)
        if (agentic) loadAgentOptions()
    }

    // ------------------------------------------------------------- settings

    fun update(transform: (AppSettings) -> AppSettings) {
        settings = transform(settings)
        store.saveSettings(settings)
    }

    fun saveConnection(gatewayUrl: String, token: String) {
        update { it.copy(gatewayUrl = gatewayUrl.trim().trimEnd('/'), token = token.trim()) }
    }

    fun setActiveProvider(id: String) {
        if (settings.activeProviderId == id) return
        update { it.copy(activeProviderId = id) }
        models = emptyList()
        refreshModels(silent = true)
    }

    fun saveProvider(provider: ProviderConfig) {
        update { current ->
            current.copy(providers = current.providers.map { if (it.id == provider.id) provider else it })
        }
    }

    fun addProvider() {
        update { current ->
            current.copy(providers = current.providers + ProviderCatalog.newCustom(current.providers.size))
        }
    }

    fun deleteProvider(id: String) {
        update { current ->
            current.copy(
                providers = current.providers.filterNot { it.id == id && !it.builtin },
                activeProviderId = if (current.activeProviderId == id) "sentient-gateway"
                else current.activeProviderId
            )
        }
    }

    fun resetProvider(id: String) {
        val defaults = ProviderCatalog.defaultFor(id) ?: return
        saveProvider(defaults)
        snackbar = "${defaults.name} reset"
    }

    fun selectModel(model: String) {
        val provider = activeProvider()
        update { it.copy(modelByProvider = it.modelByProvider + (provider.id to model)) }
    }

    fun activeProvider(): ProviderConfig =
        settings.providers.firstOrNull { it.id == settings.activeProviderId }
            ?: settings.providers.firstOrNull()
            ?: ProviderCatalog.builtins.first()

    fun currentModelId(): String {
        val provider = activeProvider()
        val saved = settings.modelByProvider[provider.id]
        if (!saved.isNullOrBlank()) return saved
        return when {
            provider.protocol == Protocol.GATEWAY -> "auto"
            provider.defaultModel.isNotBlank() -> provider.defaultModel
            provider.protocol == Protocol.GEMINI -> "gemini-2.5-flash"
            else -> "gpt-4o-mini"
        }
    }

    fun resolvedProvider(): ResolvedProvider {
        val provider = activeProvider()
        val base = if (provider.protocol == Protocol.GATEWAY) settings.gatewayUrl else provider.baseUrl
        val key = if (provider.protocol == Protocol.GATEWAY) settings.token else provider.apiKey
        return ResolvedProvider(provider, base.trim(), key.trim(), currentModelId())
    }

    fun hasGatewayToken(): Boolean = settings.token.isNotBlank()

    // ------------------------------------------------------------ connection

    fun refreshModels(silent: Boolean = false) {
        if (loadingModels) return
        viewModelScope.launch {
            loadingModels = true
            try {
                val loaded = client.fetchModels(resolvedProvider())
                models = loaded
                if (loaded.isNotEmpty()) {
                    val chosen = currentModelId()
                    if (chosen.isBlank() || (chosen != "auto" && chosen !in loaded && loaded.isNotEmpty())) {
                        selectModel(loaded.first())
                    }
                }
                if (!silent) snackbar = "Loaded ${loaded.size} model(s)"
            } catch (error: Exception) {
                if (!silent) snackbar = "Models: ${error.message ?: "unavailable"}"
                log("warn", "models: ${error.message}")
            } finally {
                loadingModels = false
            }
        }
    }

    fun testConnection() {
        viewModelScope.launch {
            connection = ConnectionState(checked = true, ok = false, message = "Checking…")
            try {
                val message = client.checkConnection(resolvedProvider(), settings.gatewayUrl)
                connection = ConnectionState(checked = true, ok = true, message = message)
                snackbar = message
                log("ok", "connection: $message")
                if (offlineOutbox.isNotEmpty()) flushOutbox(silent = true)
            } catch (error: Exception) {
                val message = error.message ?: "Connection failed"
                connection = ConnectionState(checked = true, ok = false, message = message)
                snackbar = message
                log("bad", "connection: $message")
            }
        }
    }

    // --------------------------------------------------- v2.1 control spine

    fun pairDevice(gatewayUrl: String, challengeId: String, code: String, label: String) {
        if (isPairing) return
        val cleanUrl = gatewayUrl.trim().trimEnd('/')
        if (cleanUrl.isBlank() || challengeId.isBlank() || code.isBlank()) {
            snackbar = "Gateway URL, challenge ID, and code are required"
            return
        }
        viewModelScope.launch {
            isPairing = true
            try {
                val res = client.claimPairing(cleanUrl, challengeId, code, label)
                update {
                    it.copy(
                        gatewayUrl = cleanUrl,
                        token = res.token,
                        activeProviderId = "sentient-gateway",
                        pairedDevice = res.device
                    )
                }
                snackbar = "Paired as ${res.device.role} (${res.device.workspaceId})"
                log("ok", "paired device ${res.device.deviceId} (${res.device.role})")
                refreshModels(silent = true)
                testConnection()
            } catch (error: Exception) {
                val msg = error.message ?: "Pairing failed"
                snackbar = msg
                log("bad", "pairing: $msg")
            } finally {
                isPairing = false
            }
        }
    }

    fun unpairDevice() {
        update { it.copy(token = "", pairedDevice = null) }
        connection = ConnectionState()
        snackbar = "Device unpaired locally"
        log("warn", "device unpaired locally")
    }

    fun resolvePendingApproval(decision: String) {
        val approval = pendingApproval ?: return
        if (approvalBusy) return
        val mutId = approval.clientMutationId.ifBlank { "mut_${UUID.randomUUID().toString().replace("-", "").take(16)}" }
        viewModelScope.launch {
            approvalBusy = true
            try {
                when (val outcome = client.submitApproval(resolvedProvider(), approval.approvalId, decision, mutId)) {
                    is ApprovalOutcome.Resumed -> {
                        pendingApproval = null
                        val reply = outcome.result.reply.ifBlank { "Decision '$decision' applied." }
                        replaceLastAssistant(reply, error = false, toolTrace = outcome.result.toolTrace)
                        store.saveMessages(messages)
                        snackbar = if (decision == "approve") "Approved & resumed" else "Action denied"
                        log("ok", "approval ${approval.approvalId}: $decision")
                        if (approval.runId.isNotBlank()) refreshRunEvents(approval.runId)
                    }
                    is ApprovalOutcome.Expired -> {
                        pendingApproval = null
                        snackbar = outcome.message
                        log("warn", "approval expired (410): ${approval.approvalId}")
                    }
                    is ApprovalOutcome.Failed -> {
                        if (outcome.networkError) {
                            enqueueApproval(approval, decision, mutId)
                            pendingApproval = null
                            snackbar = "Offline — queued '$decision' in outbox"
                            log("warn", "offline outbox queued: ${approval.tool} ($decision)")
                        } else {
                            snackbar = outcome.message
                            log("bad", "approval failed: ${outcome.message}")
                        }
                    }
                }
            } finally {
                approvalBusy = false
            }
        }
    }

    fun dismissPendingApproval() {
        pendingApproval = null
    }

    private fun enqueueApproval(approval: PendingApproval, decision: String, mutId: String) {
        if (offlineOutbox.any { it.clientMutationId == mutId }) return
        val next = offlineOutbox + QueuedAction(
            id = "q_${UUID.randomUUID().toString().take(8)}",
            approvalId = approval.approvalId,
            runId = approval.runId,
            tool = approval.tool,
            decision = decision,
            clientMutationId = mutId,
            expiresAt = approval.expiresAt
        )
        offlineOutbox = next
        store.saveOutbox(next)
    }

    fun flushOutbox(silent: Boolean = false) {
        if (offlineOutbox.isEmpty()) return
        viewModelScope.launch {
            val remaining = mutableListOf<QueuedAction>()
            var sent = 0
            var expired = 0
            for (item in offlineOutbox) {
                when (val outcome = client.submitApproval(resolvedProvider(), item.approvalId, item.decision, item.clientMutationId)) {
                    is ApprovalOutcome.Resumed -> {
                        sent++
                        log("ok", "outbox flushed: ${item.tool} (${item.decision})")
                    }
                    is ApprovalOutcome.Expired -> {
                        expired++
                        log("warn", "outbox expired (410): ${item.approvalId}")
                    }
                    is ApprovalOutcome.Failed -> {
                        if (outcome.networkError) remaining.add(item)
                        else log("bad", "outbox dropped: ${outcome.message}")
                    }
                }
            }
            offlineOutbox = remaining
            store.saveOutbox(remaining)
            if (!silent) {
                snackbar = "Outbox: $sent sent, $expired expired, ${remaining.size} pending"
            }
        }
    }

    fun clearOutbox() {
        offlineOutbox = emptyList()
        store.saveOutbox(emptyList())
        log("warn", "offline outbox cleared")
    }

    fun refreshRunEvents(runId: String = activeRunId) {
        if (runId.isBlank() || activeProvider().protocol != Protocol.GATEWAY) return
        viewModelScope.launch {
            runCatching { client.fetchRunEvents(resolvedProvider(), runId, lastEventSeq) }
                .onSuccess { events ->
                    if (events.isNotEmpty()) {
                        val merged = (runEvents + events).distinctBy { it.seq }.sortedBy { it.seq }.takeLast(100)
                        runEvents = merged
                        lastEventSeq = merged.maxOfOrNull { it.seq } ?: lastEventSeq
                    }
                }
                .onFailure { error ->
                    log("warn", "events replay: ${error.message}")
                }
        }
    }

    fun cancelActiveRun() {
        val runId = activeRunId
        stop()
        if (runId.isBlank() || activeProvider().protocol != Protocol.GATEWAY) return
        viewModelScope.launch {
            runCatching { client.cancelRun(resolvedProvider(), runId) }
                .onSuccess { ok ->
                    if (ok) log("warn", "cancelled run $runId")
                }
        }
    }

    // ------------------------------------------------------------------ chat

    fun send(text: String, image: PickedImage?) {
        val body = text.trim()
        if ((body.isEmpty() && image == null) || isStreaming) return

        val provider = activeProvider()
        if (provider.protocol == Protocol.GATEWAY && settings.token.isBlank()) {
            snackbar = "Add your gateway token in Connection first"
            return
        }
        val base = if (provider.protocol == Protocol.GATEWAY) settings.gatewayUrl else provider.baseUrl
        if (base.isBlank()) {
            snackbar = "Set a base URL for ${provider.name}"
            return
        }

        val userMessage = ChatMessage(
            role = "user",
            content = body.ifBlank { "Describe the attached image." },
            imageBase64 = image?.base64,
            imageMime = image?.mime
        )

        val history = messages.takeLast(30).filter { it.content.isNotBlank() }
        val requestMessages = buildList {
            add(ChatMessage(role = "system", content = systemPrompt()))
            addAll(history)
            add(userMessage)
        }

        messages = messages + userMessage + ChatMessage(role = "assistant", content = "")
        isStreaming = true
        val resolved = resolvedProvider()
        val useAgent = agentic && provider.protocol == Protocol.GATEWAY && image == null
        if (agentic && provider.protocol == Protocol.GATEWAY && image != null) {
            snackbar = "Agent tools skip image messages; sent as normal chat"
        }

        chatJob = viewModelScope.launch {
            var answer = ""
            try {
                if (useAgent) {
                    val result = client.runAgent(
                        resolved = resolved,
                        messages = requestMessages,
                        skill = selectedSkill.ifBlank { null },
                        useMcps = selectedMcps.toList(),
                        maxSteps = 5
                    )
                    if (result.runId.isNotBlank() && result.runId != activeRunId) {
                        activeRunId = result.runId
                        runEvents = emptyList()
                        lastEventSeq = 0L
                    }
                    if (result.pendingApproval != null) {
                        pendingApproval = result.pendingApproval
                        answer = "Paused awaiting approval for `${result.pendingApproval.tool}`."
                        replaceLastAssistant(answer, error = false)
                        log("warn", "approval required: ${result.pendingApproval.tool} (${result.pendingApproval.approvalId})")
                    } else {
                        answer = result.reply.ifBlank { "(no answer)" }
                        replaceLastAssistant(answer, error = false, toolTrace = result.toolTrace)
                        log("ok", "agent done via ${provider.name}:${result.model} (${result.steps} steps)")
                        if (result.runId.isNotBlank()) refreshRunEvents(result.runId)
                    }
                } else {
                    client.stream(
                        resolved = resolved,
                        messages = requestMessages,
                        temperature = settings.temperature,
                        maxTokens = settings.maxTokens,
                        stream = settings.streaming
                    ).collect { delta ->
                        answer += delta
                        replaceLastAssistant(answer, error = false)
                    }
                }
                if (answer.isBlank()) {
                    replaceLastAssistant("(no answer)", error = false)
                }
            } catch (cancelled: CancellationException) {
                replaceLastAssistant(
                    if (answer.isBlank()) "[stopped]" else "$answer\n\n[stopped]",
                    error = false
                )
                log("warn", "stopped")
            } catch (error: Exception) {
                val message = error.message ?: "Request failed"
                replaceLastAssistant(
                    (if (answer.isBlank()) "" else "$answer\n\n") + "⚠ $message",
                    error = true
                )
                log("bad", message)
                snackbar = message
            } finally {
                isStreaming = false
                store.saveMessages(messages)
            }
        }
    }

    fun stop() {
        client.cancel()
        chatJob?.cancel()
        chatJob = null
    }

    fun newChat() {
        if (isStreaming) stop()
        messages = emptyList()
        store.saveMessages(messages)
    }

    fun clearChat() = newChat()

    private fun replaceLastAssistant(content: String, error: Boolean, toolTrace: List<ToolTrace> = emptyList()) {
        if (messages.isEmpty()) return
        val updated = messages.toMutableList()
        val index = updated.lastIndex
        if (updated[index].role != "assistant") return
        updated[index] = updated[index].copy(content = content, error = error, toolTrace = toolTrace)
        messages = updated
    }

    private fun systemPrompt(): String {
        val parts = mutableListOf<String>()
        parts.add(
            "You are Sentient AI, a helpful assistant running in the user's native Android app. " +
                "Be accurate. Say when you are unsure. Never invent tool results."
        )
        if (settings.systemPrompt.isNotBlank()) parts.add(settings.systemPrompt.trim())
        if (settings.personality.prompt.isNotBlank()) parts.add(settings.personality.prompt)
        if (settings.useMemory && memory.isNotEmpty()) {
            parts.add(
                "Facts the user asked you to remember:\n" +
                    memory.takeLast(40).joinToString("\n") { "- ${it.text}" }
            )
        }
        return parts.joinToString("\n\n")
    }

    // ---------------------------------------------------------------- memory

    fun addMemory(text: String) {
        val fact = text.trim().replace(Regex("\\s+"), " ")
        if (fact.isEmpty()) return
        if (memory.any { it.text.equals(fact, ignoreCase = true) }) {
            snackbar = "Already remembered"
            return
        }
        memory = memory + MemoryFact(
            id = "m" + UUID.randomUUID().toString().take(8),
            text = fact.take(500)
        )
        store.saveMemory(memory)
        snackbar = "Remembered"
        log("ok", "memory added")
    }

    fun removeMemory(id: String) {
        memory = memory.filterNot { it.id == id }
        store.saveMemory(memory)
    }

    fun clearMemory() {
        memory = emptyList()
        store.saveMemory(memory)
        log("warn", "memory cleared")
    }

    // ------------------------------------------------------------------ logs

    fun clearLogs() {
        logs = emptyList()
        store.saveLogs(logs)
    }

    private fun log(kind: String, text: String) {
        logs = (logs + LogEntry(kind = kind, text = text)).takeLast(300)
        store.saveLogs(logs)
    }

    // ----------------------------------------------------------------- misc

    fun consumeSnackbar() {
        snackbar = null
    }

    fun showMessage(text: String) {
        snackbar = text
    }

    fun setPersonality(personality: Personality) = update { it.copy(personality = personality) }

    fun setSpeakReplies(enabled: Boolean) = update { it.copy(speakReplies = enabled) }

    @JvmName("toggleAgenticMode")
    fun setAgentic(enabled: Boolean) {
        agentic = enabled
        update { it.copy(agentic = enabled) }
        if (enabled) loadAgentOptions()
    }

    fun selectAgentSkill(id: String) {
        selectedSkill = id
        update { it.copy(agentSkill = id) }
    }

    fun toggleAgentMcp(id: String) {
        val next = if (id in selectedMcps) selectedMcps - id else selectedMcps + id
        selectedMcps = next
        update { it.copy(agentMcps = next.toList()) }
    }

    fun loadAgentOptions() {
        if (agentic && activeProvider().protocol == Protocol.GATEWAY) {
            viewModelScope.launch {
                runCatching { client.fetchAgentOptions(resolvedProvider()) }
                    .onSuccess { options ->
                        agentSkills = options.skills
                        agentMcps = options.mcps
                    }
                    .onFailure { error ->
                        log("bad", "agent options: ${error.message ?: "request failed"}")
                    }
            }
        }
    }
}
