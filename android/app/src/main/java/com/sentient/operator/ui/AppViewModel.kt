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
import com.sentient.operator.data.Personality
import com.sentient.operator.data.PickedImage
import com.sentient.operator.data.Protocol
import com.sentient.operator.data.ProviderCatalog
import com.sentient.operator.data.ProviderConfig
import com.sentient.operator.data.Store
import com.sentient.operator.data.ToolTrace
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
            } catch (error: Exception) {
                val message = error.message ?: "Connection failed"
                connection = ConnectionState(checked = true, ok = false, message = message)
                snackbar = message
                log("bad", "connection: $message")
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
                    answer = result.reply.ifBlank { "(no answer)" }
                    replaceLastAssistant(answer, error = false, toolTrace = result.toolTrace)
                    log("ok", "agent done via ${provider.name}:${result.model} (${result.steps} steps)")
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
