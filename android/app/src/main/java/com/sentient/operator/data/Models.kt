package com.sentient.operator.data

/** Default deployment used by the project's mobile clients. */
const val DEFAULT_GATEWAY_URL = "https://ai-gateway.shashikantkashyap900.workers.dev"

enum class Protocol(val label: String) {
    GATEWAY("Sentient Gateway"),
    OPENAI("OpenAI-compatible"),
    ANTHROPIC("Anthropic"),
    GEMINI("Google Gemini")
}

data class Capabilities(
    val vision: Boolean = false,
    val reasoning: Boolean = false,
    val tools: Boolean = false,
    val streaming: Boolean = true,
    val quota: Boolean = false,
    val imageGen: Boolean = false,
    val webSearch: Boolean = false
)

data class ProviderConfig(
    val id: String,
    val name: String,
    val protocol: Protocol,
    val baseUrl: String,
    val defaultModel: String = "",
    val apiKey: String = "",
    val chatPath: String = "/v1/chat/completions",
    val modelsPath: String = "/v1/models",
    val builtin: Boolean = false,
    val capabilities: Capabilities = Capabilities()
)

data class ToolTrace(
    val tool: String,
    val durationMs: Long? = null,
    val ok: Boolean = true
)

data class PairedDeviceInfo(
    val deviceId: String,
    val label: String,
    val role: String,
    val workspaceId: String,
    val pairedAt: Long = System.currentTimeMillis()
)

data class PendingApproval(
    val approvalId: String,
    val runId: String,
    val tool: String,
    val risk: String = "consequential",
    val argsPreview: String = "",
    val reason: String = "",
    val expiresAt: Long = 0L,
    val clientMutationId: String = ""
)

data class QueuedAction(
    val id: String,
    val approvalId: String,
    val runId: String,
    val tool: String,
    val decision: String,
    val clientMutationId: String,
    val createdAt: Long = System.currentTimeMillis(),
    val expiresAt: Long = 0L
)

data class RunEventItem(
    val seq: Long,
    val type: String,
    val tool: String = "",
    val summary: String = "",
    val at: Long = System.currentTimeMillis()
)

data class AgentOption(
    val id: String,
    val name: String
)

data class ChatMessage(
    val role: String,
    val content: String,
    val imageBase64: String? = null,
    val imageMime: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val error: Boolean = false,
    val toolTrace: List<ToolTrace> = emptyList()
)

data class MemoryFact(
    val id: String,
    val text: String,
    val createdAt: Long = System.currentTimeMillis(),
    val source: String = "user"
)

data class LogEntry(
    val kind: String,
    val text: String,
    val at: Long = System.currentTimeMillis()
)

enum class Personality(val label: String, val prompt: String) {
    NEUTRAL("Neutral", ""),
    DIRECT(
        "Direct",
        "Voice: answer in the fewest words that still answer the question. No preamble, no recap, no sign-off."
    ),
    CHATTY(
        "Chatty",
        "Voice: warm and conversational. A friendly opening line, plain words, and a short closing note. Never sacrifice accuracy for charm."
    ),
    TECHNICAL(
        "Technical",
        "Voice: precise and terse. Name exact commands, paths and values. Prefer a short code block over prose."
    ),
    TEACHER(
        "Teacher",
        "Voice: explain the reasoning one step at a time in plain language, then give the answer. Assume a smart non-expert."
    )
}

enum class AppThemeId(val label: String) {
    AURORA("Dark Aurora"),
    MIDNIGHT("Obsidian Amber"),
    DAYLIGHT("Daylight")
}

data class AppSettings(
    val gatewayUrl: String = DEFAULT_GATEWAY_URL,
    val token: String = "",
    val activeProviderId: String = "sentient-gateway",
    /** provider id -> selected model */
    val modelByProvider: Map<String, String> = emptyMap(),
    /** provider id -> editable provider values (keys live here). */
    val providers: List<ProviderConfig> = emptyList(),
    val temperature: Float = 0.2f,
    val maxTokens: Int = 1500,
    val systemPrompt: String = "",
    val personality: Personality = Personality.NEUTRAL,
    val streaming: Boolean = true,
    val useMemory: Boolean = true,
    val speakReplies: Boolean = false,
    val agentic: Boolean = false,
    val agentSkill: String = "",
    val agentMcps: List<String> = emptyList(),
    val themeId: AppThemeId = AppThemeId.AURORA,
    val pairedDevice: PairedDeviceInfo? = null
)

data class PickedImage(
    val base64: String,
    val mime: String
)

data class ConnectionState(
    val checked: Boolean = false,
    val ok: Boolean = false,
    val message: String = "Not checked yet"
)
