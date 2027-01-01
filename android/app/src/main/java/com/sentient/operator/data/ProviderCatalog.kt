package com.sentient.operator.data

object ProviderCatalog {

    private val fullCaps = Capabilities(
        vision = true,
        reasoning = true,
        tools = true,
        streaming = true,
        quota = true,
        imageGen = true,
        webSearch = true
    )

    val builtins: List<ProviderConfig> = listOf(
        ProviderConfig(
            id = "sentient-gateway",
            name = "Sentient Gateway",
            protocol = Protocol.GATEWAY,
            baseUrl = "",
            defaultModel = "auto",
            chatPath = "/v1/chat/completions",
            modelsPath = "/v1/models",
            builtin = true,
            capabilities = fullCaps
        ),
        ProviderConfig(
            id = "openai",
            name = "OpenAI",
            protocol = Protocol.OPENAI,
            baseUrl = "https://api.openai.com/v1",
            defaultModel = "gpt-4o-mini",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true,
            capabilities = Capabilities(vision = true, reasoning = true, tools = true, streaming = true)
        ),
        ProviderConfig(
            id = "anthropic",
            name = "Anthropic",
            protocol = Protocol.ANTHROPIC,
            baseUrl = "https://api.anthropic.com/v1",
            defaultModel = "claude-sonnet-4-5",
            chatPath = "/messages",
            modelsPath = "/models",
            builtin = true,
            capabilities = Capabilities(vision = true, reasoning = true, tools = true, streaming = true)
        ),
        ProviderConfig(
            id = "gemini",
            name = "Google Gemini",
            protocol = Protocol.GEMINI,
            baseUrl = "https://generativelanguage.googleapis.com",
            defaultModel = "gemini-2.5-flash",
            chatPath = "/v1beta/models",
            modelsPath = "/v1beta/models",
            builtin = true,
            capabilities = Capabilities(vision = true, reasoning = true, tools = true, streaming = true)
        ),
        ProviderConfig(
            id = "groq",
            name = "Groq",
            protocol = Protocol.OPENAI,
            baseUrl = "https://api.groq.com/openai/v1",
            defaultModel = "openai/gpt-oss-120b",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true,
            capabilities = Capabilities(vision = true, reasoning = true, tools = true, streaming = true)
        ),
        ProviderConfig(
            id = "mistral",
            name = "Mistral",
            protocol = Protocol.OPENAI,
            baseUrl = "https://api.mistral.ai/v1",
            defaultModel = "mistral-medium-latest",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true
        ),
        ProviderConfig(
            id = "deepseek",
            name = "DeepSeek",
            protocol = Protocol.OPENAI,
            baseUrl = "https://api.deepseek.com/v1",
            defaultModel = "deepseek-chat",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true
        ),
        ProviderConfig(
            id = "ollama",
            name = "Ollama (local)",
            protocol = Protocol.OPENAI,
            baseUrl = "http://127.0.0.1:11434/v1",
            defaultModel = "llama3.2",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true
        ),
        ProviderConfig(
            id = "lmstudio",
            name = "LM Studio (local)",
            protocol = Protocol.OPENAI,
            baseUrl = "http://127.0.0.1:1234/v1",
            defaultModel = "local-model",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true
        ),
        ProviderConfig(
            id = "llamacpp",
            name = "llama.cpp Server (local)",
            protocol = Protocol.OPENAI,
            baseUrl = "http://127.0.0.1:8080/v1",
            defaultModel = "default",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true
        ),
        ProviderConfig(
            id = "vllm",
            name = "vLLM (self-hosted)",
            protocol = Protocol.OPENAI,
            baseUrl = "http://127.0.0.1:8000/v1",
            defaultModel = "default",
            chatPath = "/chat/completions",
            modelsPath = "/models",
            builtin = true
        ),
        ProviderConfig(
            id = "custom",
            name = "Custom (OpenAI-compatible)",
            protocol = Protocol.OPENAI,
            baseUrl = "",
            defaultModel = "",
            chatPath = "/v1/chat/completions",
            modelsPath = "/v1/models",
            builtin = true
        )
    )

    fun defaultFor(id: String): ProviderConfig? = builtins.firstOrNull { it.id == id }

    fun newCustom(index: Int) = ProviderConfig(
        id = "custom-" + System.currentTimeMillis() + "-" + index,
        name = "Custom provider " + (index + 1),
        protocol = Protocol.OPENAI,
        baseUrl = "",
        defaultModel = "",
        chatPath = "/v1/chat/completions",
        modelsPath = "/v1/models",
        builtin = false
    )
}
