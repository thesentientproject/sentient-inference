package com.sentient.soul

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.Dashboard
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.PlayCircle
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.lifecycle.lifecycleScope
import com.sentient.soul.bridge.BluetoothBridgeManager
import com.sentient.soul.bridge.SoulBridgeService
import com.sentient.soul.data.*
import com.sentient.soul.network.GatewayClient
import com.sentient.soul.ui.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Locale

class MainActivity : ComponentActivity(), TextToSpeech.OnInitListener {
    private var tts: TextToSpeech? = null
    private var speechRecognizer: SpeechRecognizer? = null
    private lateinit var btManager: BluetoothBridgeManager

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        tts = TextToSpeech(this, this)
        btManager = BluetoothBridgeManager(applicationContext)
        val prefs = getSharedPreferences("soul_prefs", MODE_PRIVATE)
        val client = GatewayClient(
            getBaseUrl = { prefs.getString("gateway_url", "https://ai-gateway.shashikantkashyap900.workers.dev") ?: "" },
            getToken = { prefs.getString("gateway_token", "") ?: "" }
        )
        val bridgeId = "android-${Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "phone"}"

        setContent {
            var darkTheme by remember { mutableStateOf(prefs.getBoolean("m3_dark", true)) }
            var seed by remember {
                val saved = prefs.getString("m3_seed", SentientSeed.OCEAN.name)
                mutableStateOf(SentientSeed.entries.firstOrNull { it.name == saved } ?: SentientSeed.OCEAN)
            }

            SentientMaterial3Theme(darkTheme = darkTheme, seed = seed) {
                var gatewayUrl by remember {
                    mutableStateOf(prefs.getString("gateway_url", "https://ai-gateway.shashikantkashyap900.workers.dev") ?: "")
                }
                var token by remember { mutableStateOf(prefs.getString("gateway_token", "") ?: "") }
                var activeTab by remember { mutableStateOf(if (token.isBlank()) 4 else 0) }

                var commandSnapshot by remember { mutableStateOf<GatewayCommandSnapshot?>(null) }
                var providersList by remember { mutableStateOf<List<ProviderAdminItem>>(emptyList()) }
                var adminBusy by remember { mutableStateOf(false) }
                var adminBanner by remember { mutableStateOf("") }

                var messages by remember { mutableStateOf<List<ChatMsg>>(emptyList()) }
                var chatInput by remember { mutableStateOf("") }
                var selectedModel by remember { mutableStateOf("auto") }
                var isStreaming by remember { mutableStateOf(false) }
                var isListening by remember { mutableStateOf(false) }
                var isSpeaking by remember { mutableStateOf(false) }

                var plans by remember { mutableStateOf<List<SoulPlanModel>>(emptyList()) }
                var goalInput by remember { mutableStateOf("") }
                var agentBusy by remember { mutableStateOf(false) }

                var devices by remember { mutableStateOf(btManager.listPairedAndDiscovered()) }
                var serviceRunning by remember { mutableStateOf(SoulBridgeService.isRunning) }
                var scanning by remember { mutableStateOf(false) }

                fun refreshCommandCenter() {
                    if (token.isBlank()) {
                        adminBanner = "Set your Gateway Token in Login/Settings first."
                        return
                    }
                    adminBusy = true
                    lifecycleScope.launch {
                        runCatching {
                            commandSnapshot = client.fetchCommandSnapshot()
                            val (provs, _) = client.fetchProviders()
                            providersList = provs
                            adminBanner = "Synced with gateway (${provs.count { it.visibleAsFree }} active free providers)"
                        }.onFailure { err ->
                            adminBanner = "Error: ${err.message}"
                        }
                        adminBusy = false
                    }
                }

                LaunchedEffect(token) {
                    if (token.isNotBlank()) refreshCommandCenter()
                }

                fun sendChatMessage() {
                    val prompt = chatInput.trim()
                    if (prompt.isEmpty() || isStreaming) return
                    chatInput = ""
                    val uMsg = ChatMsg("u_${System.currentTimeMillis()}", "user", prompt)
                    val aId = "a_${System.currentTimeMillis()}"
                    val aMsg = ChatMsg(aId, "assistant", "")
                    val history = (messages + uMsg).map { it.role to it.content }
                    messages = messages + uMsg + aMsg
                    isStreaming = true
                    lifecycleScope.launch {
                        runCatching {
                            client.streamChat(
                                model = selectedModel,
                                messages = history,
                                onMeta = { meta ->
                                    messages = messages.map { if (it.id == aId) it.copy(meta = meta) else it }
                                },
                                onDelta = { delta, think ->
                                    messages = messages.map {
                                        if (it.id == aId) it.copy(content = it.content + delta, reasoning = it.reasoning + think) else it
                                    }
                                }
                            )
                        }.onFailure { err ->
                            messages = messages.map { if (it.id == aId) it.copy(content = "Error: ${err.message}") else it }
                        }
                        isStreaming = false
                    }
                }

                fun toggleVoiceCapture() {
                    if (isListening) {
                        speechRecognizer?.stopListening()
                        isListening = false
                        return
                    }
                    tts?.stop()
                    isSpeaking = false
                    requestRuntimePerms()
                    if (!SpeechRecognizer.isRecognitionAvailable(this@MainActivity)) return
                    speechRecognizer?.destroy()
                    speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this@MainActivity).apply {
                        setRecognitionListener(object : RecognitionListener {
                            override fun onReadyForSpeech(p: Bundle?) { isListening = true }
                            override fun onBeginningOfSpeech() {}
                            override fun onRmsChanged(v: Float) {}
                            override fun onBufferReceived(b: ByteArray?) {}
                            override fun onEndOfSpeech() { isListening = false }
                            override fun onError(e: Int) { isListening = false }
                            override fun onResults(b: Bundle?) {
                                isListening = false
                                val list = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                val heard = list?.firstOrNull()?.trim() ?: ""
                                if (heard.isNotEmpty()) {
                                    chatInput = heard
                                    sendChatMessage()
                                }
                            }
                            override fun onPartialResults(p: Bundle?) {}
                            override fun onEvent(t: Int, p: Bundle?) {}
                        })
                    }
                    val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    }
                    speechRecognizer?.startListening(intent)
                }

                val cs = MaterialTheme.colorScheme
                Scaffold(
                    containerColor = cs.surface,
                    bottomBar = {
                        NavigationBar(containerColor = cs.surfaceContainer) {
                            NavigationBarItem(
                                selected = activeTab == 0,
                                onClick = {
                                    activeTab = 0
                                    refreshCommandCenter()
                                },
                                icon = { Icon(Icons.Default.Dashboard, null) },
                                label = { Text("Command") }
                            )
                            NavigationBarItem(
                                selected = activeTab == 1,
                                onClick = {
                                    activeTab = 1
                                    refreshCommandCenter()
                                },
                                icon = { Icon(Icons.Default.Key, null) },
                                label = { Text("Keys") }
                            )
                            NavigationBarItem(
                                selected = activeTab == 2,
                                onClick = { activeTab = 2 },
                                icon = { Icon(Icons.AutoMirrored.Filled.Chat, null) },
                                label = { Text("Chat") }
                            )
                            NavigationBarItem(
                                selected = activeTab == 3,
                                onClick = {
                                    activeTab = 3
                                    devices = btManager.listPairedAndDiscovered()
                                    serviceRunning = SoulBridgeService.isRunning
                                    lifecycleScope.launch { runCatching { plans = client.fetchSoulRuns() } }
                                },
                                icon = { Icon(Icons.Default.PlayCircle, null) },
                                label = { Text("SOUL") }
                            )
                            NavigationBarItem(
                                selected = activeTab == 4,
                                onClick = { activeTab = 4 },
                                icon = { Icon(Icons.Default.Settings, null) },
                                label = { Text("Login") }
                            )
                        }
                    }
                ) { padding ->
                    Box(modifier = Modifier.padding(padding)) {
                        when (activeTab) {
                            0 -> CommandCenterTabScreen(
                                snapshot = commandSnapshot,
                                busy = adminBusy,
                                statusBanner = adminBanner,
                                onRefresh = { refreshCommandCenter() },
                                onRunFreeScan = {
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            val scan = client.runFreeScan()
                                            adminBanner = "Scan complete: ${scan.activeFreeCount} free, ${scan.hiddenCount} hidden"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Scan failed: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onRunBots = {
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.runMaintenanceBots()
                                            adminBanner = "Maintenance bots executed"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Bots failed: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onRunWatchdog = {
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.runWatchdog()
                                            adminBanner = "Watchdog self-heal executed"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Watchdog failed: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onSetRoutingMode = { mode ->
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.updateManager(JSONObject().put("routingMode", mode))
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Error: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onToggleManagerBool = { key, value ->
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.updateManager(JSONObject().put(key, value))
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Error: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onRunAction = { act ->
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.runManagerAction(act)
                                            adminBanner = "Ran $act"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Action failed: ${it.message}"; adminBusy = false }
                                    }
                                }
                            )
                            1 -> ProvidersKeysTabScreen(
                                providers = providersList,
                                busy = adminBusy,
                                statusBanner = adminBanner,
                                onRefresh = { refreshCommandCenter() },
                                onProbeKey = { prov, baseUrl, proto, key, mod ->
                                    client.probeKey(prov, baseUrl, proto, key, mod)
                                },
                                onSaveKeys = { prov, keys ->
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.updateProviderKeys(prov, keys)
                                            adminBanner = "Updated ${keys.size} key(s) for $prov"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Save failed: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onAddProvider = { id, label, baseUrl, proto, mod, keys ->
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.upsertCustomProvider(id, label, baseUrl, proto, mod, keys)
                                            adminBanner = "Added free provider $id"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Add failed: ${it.message}"; adminBusy = false }
                                    }
                                },
                                onDeleteCustom = { id ->
                                    adminBusy = true
                                    lifecycleScope.launch {
                                        runCatching {
                                            client.deleteCustomProvider(id)
                                            adminBanner = "Deleted custom provider $id"
                                            refreshCommandCenter()
                                        }.onFailure { adminBanner = "Delete failed: ${it.message}"; adminBusy = false }
                                    }
                                }
                            )
                            2 -> ChatTabScreen(
                                messages = messages,
                                input = chatInput,
                                onInputChange = { chatInput = it },
                                isStreaming = isStreaming,
                                isListening = isListening,
                                isSpeaking = isSpeaking,
                                selectedModel = selectedModel,
                                onModelChange = { selectedModel = it },
                                onSend = { sendChatMessage() },
                                onVoiceMic = { toggleVoiceCapture() },
                                onSpeakText = { txt ->
                                    isSpeaking = true
                                    tts?.speak(txt.take(1200), TextToSpeech.QUEUE_FLUSH, null, "soul_tts")
                                },
                                onStopSpeak = {
                                    tts?.stop()
                                    isSpeaking = false
                                }
                            )
                            3 -> {
                                var subTab by remember { mutableStateOf(0) }
                                Column {
                                    TabRow(selectedTabIndex = subTab, containerColor = cs.surfaceContainer) {
                                        Tab(selected = subTab == 0, onClick = { subTab = 0 }, text = { Text("SOUL Workflows") })
                                        Tab(selected = subTab == 1, onClick = { subTab = 1 }, text = { Text("Bluetooth Bridge") })
                                    }
                                    if (subTab == 0) {
                                        SoulAgentTabScreen(
                                            plans = plans,
                                            goalInput = goalInput,
                                            onGoalChange = { goalInput = it },
                                            busy = agentBusy,
                                            onExecute = {
                                                val g = goalInput.trim()
                                                if (g.isNotEmpty() && !agentBusy) {
                                                    agentBusy = true
                                                    lifecycleScope.launch {
                                                        runCatching {
                                                            client.executeSoulPlan(g)
                                                            goalInput = ""
                                                            plans = client.fetchSoulRuns()
                                                        }
                                                        agentBusy = false
                                                    }
                                                }
                                            },
                                            onRefresh = {
                                                lifecycleScope.launch { runCatching { plans = client.fetchSoulRuns() } }
                                            },
                                            onApprove = { pId, sId, allow ->
                                                agentBusy = true
                                                lifecycleScope.launch {
                                                    runCatching {
                                                        client.decideApproval(pId, sId, allow)
                                                        plans = client.fetchSoulRuns()
                                                    }
                                                    agentBusy = false
                                                }
                                            }
                                        )
                                    } else {
                                        BluetoothBridgeTabScreen(
                                            devices = devices,
                                            serviceRunning = serviceRunning,
                                            bridgeStatus = SoulBridgeService.lastSyncStatus,
                                            scanning = scanning,
                                            onRequestPerms = { requestRuntimePerms() },
                                            onToggleService = {
                                                requestRuntimePerms()
                                                val svcIntent = Intent(this@MainActivity, SoulBridgeService::class.java)
                                                if (SoulBridgeService.isRunning) {
                                                    stopService(svcIntent)
                                                    serviceRunning = false
                                                } else {
                                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                                        startForegroundService(svcIntent)
                                                    } else {
                                                        startService(svcIntent)
                                                    }
                                                    serviceRunning = true
                                                }
                                            },
                                            onScanBle = {
                                                requestRuntimePerms()
                                                scanning = true
                                                lifecycleScope.launch {
                                                    devices = btManager.scanBle()
                                                    scanning = false
                                                }
                                            },
                                            onSyncCloud = {
                                                lifecycleScope.launch {
                                                    runCatching {
                                                        val list = btManager.listPairedAndDiscovered()
                                                        devices = list
                                                        client.registerBridge(bridgeId, Build.MODEL ?: "Android", list)
                                                    }
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                            else -> LoginAndSettingsScreen(
                                gatewayUrl = gatewayUrl,
                                token = token,
                                darkTheme = darkTheme,
                                seed = seed,
                                onToggleTheme = {
                                    darkTheme = !darkTheme
                                    prefs.edit().putBoolean("m3_dark", darkTheme).apply()
                                },
                                onSelectSeed = { nextSeed ->
                                    seed = nextSeed
                                    prefs.edit().putString("m3_seed", nextSeed.name).apply()
                                },
                                onSaveAndConnect = { u, t ->
                                    gatewayUrl = u
                                    token = t
                                    prefs.edit().putString("gateway_url", u).putString("gateway_token", t).apply()
                                    activeTab = 0
                                    refreshCommandCenter()
                                }
                            )
                        }
                    }
                }
            }
        }
    }

    private fun requestRuntimePerms() {
        val perms = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                add(Manifest.permission.BLUETOOTH_SCAN)
                add(Manifest.permission.BLUETOOTH_CONNECT)
            } else {
                add(Manifest.permission.ACCESS_FINE_LOCATION)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        permLauncher.launch(perms.toTypedArray())
    }

    override fun onInit(status: Int) {
        if (status == TextToSpeech.SUCCESS) {
            tts?.language = Locale.US
        }
    }

    override fun onDestroy() {
        tts?.shutdown()
        speechRecognizer?.destroy()
        super.onDestroy()
    }
}
