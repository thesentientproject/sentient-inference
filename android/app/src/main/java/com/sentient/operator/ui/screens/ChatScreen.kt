package com.sentient.operator.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Memory
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material.icons.filled.Wrench
import androidx.compose.material3.AssistChip
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.sentient.operator.data.ChatMessage
import com.sentient.operator.data.PickedImage
import com.sentient.operator.data.Protocol
import com.sentient.operator.data.ToolTrace
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.formatClock
import com.sentient.operator.ui.components.readPickedImage
import com.sentient.operator.voice.SpeechInput
import com.sentient.operator.voice.TtsController
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private val SUGGESTIONS = listOf(
    "Explain how a Cloudflare Worker works, in three bullets.",
    "Write a regex that matches email addresses, with tests.",
    "Plan a two-day weekend in Goa on a budget.",
    "Compare SSE and WebSockets for chat streaming."
)

@Composable
fun ChatScreen(
    vm: AppViewModel,
    onOpenProviders: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()
    val clipboard = LocalClipboardManager.current

    var input by remember { mutableStateOf("") }
    var pendingImage by remember { mutableStateOf<PickedImage?>(null) }
    var modelMenu by remember { mutableStateOf(false) }
    var skillMenu by remember { mutableStateOf(false) }
    var mcpMenu by remember { mutableStateOf(false) }
    var listening by remember { mutableStateOf(false) }
    var dictationBase by remember { mutableStateOf("") }

    val speech = remember { SpeechInput(context) }
    val tts = remember { TtsController(context) }

    DisposableEffect(Unit) {
        onDispose {
            speech.stop()
            tts.shutdown()
        }
    }

    fun mergeDictation(spoken: String): String =
        if (dictationBase.isBlank()) spoken else dictationBase.trimEnd() + " " + spoken

    fun beginListening() {
        dictationBase = input
        listening = true
        speech.start(
            onText = { text ->
                input = mergeDictation(text)
                listening = false
            },
            onPartial = { text -> input = mergeDictation(text) },
            onError = { message ->
                listening = false
                vm.showMessage(message)
            }
        )
    }

    val micPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) beginListening() else vm.showMessage("Microphone permission is needed")
    }

    val imagePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                val picked = withContext(Dispatchers.IO) { readPickedImage(context, uri) }
                if (picked == null) {
                    vm.showMessage("Could not read that image (max 8 MB)")
                } else {
                    pendingImage = picked
                }
            }
        }
    }

    fun submit() {
        if (input.isBlank() && pendingImage == null) return
        vm.send(input, pendingImage)
        input = ""
        pendingImage = null
        listening = false
        speech.stop()
    }

    LaunchedEffect(vm.messages.size, vm.isStreaming) {
        if (vm.messages.isNotEmpty()) {
            runCatching { listState.animateScrollToItem(vm.messages.lastIndex) }
        }
    }

    var spokenIndex by remember { mutableStateOf(-1) }
    LaunchedEffect(vm.messages.isEmpty()) {
        if (vm.messages.isEmpty()) spokenIndex = -1
    }
    LaunchedEffect(vm.isStreaming, vm.messages.size) {
        val last = vm.messages.lastOrNull()
        if (!vm.isStreaming &&
            vm.settings.speakReplies &&
            last?.role == "assistant" &&
            last.content.isNotBlank() &&
            vm.messages.lastIndex != spokenIndex
        ) {
            spokenIndex = vm.messages.lastIndex
            tts.speak(last.content)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            if (vm.messages.isEmpty()) {
                item {
                    GreetingPanel(
                        providerName = vm.activeProvider().name,
                        model = vm.currentModelId(),
                        onSuggestion = { input = it }
                    )
                }
            }
            itemsIndexed(vm.messages) { index, message ->
                MessageBubble(
                    message = message,
                    streaming = vm.isStreaming && index == vm.messages.lastIndex,
                    toolTrace = message.toolTrace,
                    onCopy = {
                        clipboard.setText(AnnotatedString(message.content))
                        vm.showMessage("Copied")
                    }
                )
            }
        }

        HorizontalDivider()

        Surface(tonalElevation = 2.dp) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 10.dp)
                    .imePadding()
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    AssistChip(
                        onClick = onOpenProviders,
                        label = {
                            Text(
                                vm.activeProvider().name,
                                maxLines = 1
                            )
                        },
                        leadingIcon = {
                            Icon(Icons.Filled.Hub, contentDescription = null, modifier = Modifier.size(16.dp))
                        }
                    )
                    if (vm.activeProvider().protocol == Protocol.GATEWAY) {
                        AssistChip(
                            onClick = { vm.setAgentic(!vm.agentic) },
                            label = { Text(if (vm.agentic) "Agent on" else "Agent off", maxLines = 1) },
                            leadingIcon = {
                                Icon(
                                    Icons.Filled.Wrench,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        )
                    }
                    Box {
                        AssistChip(
                            onClick = { modelMenu = true },
                            label = { Text(vm.currentModelId(), maxLines = 1) },
                            leadingIcon = {
                                Icon(Icons.Filled.Memory, contentDescription = null, modifier = Modifier.size(16.dp))
                            }
                        )
                        DropdownMenu(expanded = modelMenu, onDismissRequest = { modelMenu = false }) {
                            DropdownMenuItem(
                                text = { Text("auto — gateway decides") },
                                onClick = {
                                    vm.selectModel("auto")
                                    modelMenu = false
                                }
                            )
                            vm.models.take(200).forEach { model ->
                                DropdownMenuItem(
                                    text = { Text(model) },
                                    onClick = {
                                        vm.selectModel(model)
                                        modelMenu = false
                                    }
                                )
                            }
                            if (vm.models.isEmpty()) {
                                HorizontalDivider()
                                DropdownMenuItem(
                                    text = { Text("Load models now") },
                                    onClick = {
                                        vm.refreshModels()
                                        modelMenu = false
                                    }
                                )
                            }
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    IconButton(
                        onClick = {
                            vm.refreshModels()
                            vm.loadAgentOptions()
                        },
                        enabled = !vm.loadingModels
                    ) {
                        if (vm.loadingModels) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp
                            )
                        } else {
                            Icon(Icons.Filled.Refresh, contentDescription = "Refresh models")
                        }
                    }
                }

                if (vm.agentic && vm.activeProvider().protocol == Protocol.GATEWAY) {
                    Row(
                        modifier = Modifier.padding(top = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Box {
                            AssistChip(
                                onClick = { skillMenu = true },
                                label = {
                                    Text(
                                        "Skill: ${vm.agentSkills.firstOrNull { it.id == vm.selectedSkill }?.name ?: "None"}",
                                        maxLines = 1
                                    )
                                }
                            )
                            DropdownMenu(expanded = skillMenu, onDismissRequest = { skillMenu = false }) {
                                DropdownMenuItem(
                                    text = { Text("None") },
                                    onClick = {
                                        vm.selectAgentSkill("")
                                        skillMenu = false
                                    }
                                )
                                vm.agentSkills.forEach { skill ->
                                    DropdownMenuItem(
                                        text = { Text(skill.name, maxLines = 1) },
                                        onClick = {
                                            vm.selectAgentSkill(skill.id)
                                            skillMenu = false
                                        }
                                    )
                                }
                                if (vm.agentSkills.isEmpty()) {
                                    DropdownMenuItem(
                                        text = { Text("No skills available") },
                                        onClick = { skillMenu = false }
                                    )
                                }
                            }
                        }
                        Box {
                            AssistChip(
                                onClick = { mcpMenu = true },
                                label = { Text("MCPs: ${vm.selectedMcps.size}", maxLines = 1) }
                            )
                            DropdownMenu(expanded = mcpMenu, onDismissRequest = { mcpMenu = false }) {
                                vm.agentMcps.forEach { mcp ->
                                    val active = mcp.id in vm.selectedMcps
                                    DropdownMenuItem(
                                        text = { Text("${if (active) "✓ " else ""}${mcp.name}", maxLines = 1) },
                                        onClick = { vm.toggleAgentMcp(mcp.id) }
                                    )
                                }
                                if (vm.agentMcps.isEmpty()) {
                                    DropdownMenuItem(
                                        text = { Text("No MCPs available") },
                                        onClick = { mcpMenu = false }
                                    )
                                }
                            }
                        }
                    }
                }

                pendingImage?.let { image ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        DecodedImage(
                            base64 = image.base64,
                            modifier = Modifier
                                .height(52.dp)
                                .width(52.dp)
                        )
                        Spacer(Modifier.width(8.dp))
                        Text("Image attached", style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.weight(1f))
                        IconButton(onClick = { pendingImage = null }) {
                            Icon(Icons.Filled.Close, contentDescription = "Remove image")
                        }
                    }
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 6.dp),
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    IconButton(onClick = { imagePicker.launch("image/*") }) {
                        Icon(Icons.Filled.AttachFile, contentDescription = "Attach image")
                    }
                    OutlinedTextField(
                        value = input,
                        onValueChange = { input = it },
                        modifier = Modifier.weight(1f),
                        placeholder = { Text("Message the operator…") },
                        shape = RoundedCornerShape(22.dp),
                        maxLines = 5
                    )
                    IconButton(
                        onClick = {
                            if (listening) {
                                speech.stop()
                                listening = false
                            } else if (ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                            ) {
                                beginListening()
                            } else {
                                micPermission.launch(Manifest.permission.RECORD_AUDIO)
                            }
                        }
                    ) {
                        Icon(
                            imageVector = if (listening) Icons.Filled.Stop else Icons.Filled.Mic,
                            contentDescription = if (listening) "Stop dictation" else "Dictate",
                            tint = if (listening) MaterialTheme.colorScheme.secondary
                            else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    FilledIconButton(
                        onClick = { if (vm.isStreaming) vm.stop() else submit() },
                        enabled = vm.isStreaming || input.isNotBlank() || pendingImage != null,
                        modifier = Modifier.size(46.dp)
                    ) {
                        Icon(
                            imageVector = if (vm.isStreaming) Icons.Filled.Stop
                            else Icons.AutoMirrored.Filled.Send,
                            contentDescription = if (vm.isStreaming) "Stop" else "Send"
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun GreetingPanel(
    providerName: String,
    model: String,
    onSuggestion: (String) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 20.dp)
    ) {
        Text(
            text = "Hello.",
            style = MaterialTheme.typography.displaySmall,
            fontWeight = FontWeight.SemiBold
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = "Chat through $providerName on $model. History and provider keys stay on this phone.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(24.dp))
        Text(
            text = "TRY",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        Spacer(Modifier.height(8.dp))
        SUGGESTIONS.forEach { suggestion ->
            AssistChip(
                onClick = { onSuggestion(suggestion) },
                label = { Text(suggestion) },
                modifier = Modifier.padding(bottom = 8.dp)
            )
        }
    }
}

@Composable
private fun MessageBubble(
    message: ChatMessage,
    streaming: Boolean,
    toolTrace: List<ToolTrace> = emptyList(),
    onCopy: () -> Unit
) {
    val isUser = message.role == "user"
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start
    ) {
        Surface(
            shape = RoundedCornerShape(
                topStart = 18.dp,
                topEnd = 18.dp,
                bottomStart = if (isUser) 18.dp else 4.dp,
                bottomEnd = if (isUser) 4.dp else 18.dp
            ),
            color = if (isUser) MaterialTheme.colorScheme.primaryContainer
            else MaterialTheme.colorScheme.surfaceVariant,
            modifier = Modifier.widthIn(max = 340.dp)
        ) {
            Column(modifier = Modifier.padding(12.dp)) {
                message.imageBase64?.let { base64 ->
                    DecodedImage(
                        base64 = base64,
                        modifier = Modifier
                            .heightIn(max = 220.dp)
                            .fillMaxWidth()
                    )
                    Spacer(Modifier.height(8.dp))
                }
                if (message.content.isNotBlank()) {
                    Text(
                        text = message.content,
                        style = MaterialTheme.typography.bodyLarge,
                        color = if (message.error) MaterialTheme.colorScheme.error
                        else if (isUser) MaterialTheme.colorScheme.onPrimaryContainer
                        else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else if (streaming) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(14.dp),
                            strokeWidth = 2.dp
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "Thinking…",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                if (message.content.isNotBlank()) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Spacer(Modifier.weight(1f))
                        Text(
                            text = formatClock(message.createdAt),
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
                        )
                        if (!isUser) {
                            IconButton(
                                onClick = onCopy,
                                modifier = Modifier.size(26.dp)
                            ) {
                                Icon(
                                    Icons.Filled.ContentCopy,
                                    contentDescription = "Copy",
                                    modifier = Modifier.size(14.dp),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f)
                                )
                            }
                        }
                    }
                }
                if (!isUser && toolTrace.isNotEmpty()) {
                    Spacer(Modifier.height(6.dp))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Filled.Wrench,
                            contentDescription = null,
                            modifier = Modifier.size(12.dp),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.6f)
                        )
                        Spacer(Modifier.width(4.dp))
                        Text(
                            text = toolTrace.joinToString(" · ") { t ->
                                "${t.tool}${t.durationMs?.let { " $it ms" } ?: ""}"
                            },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DecodedImage(base64: String, modifier: Modifier = Modifier) {
    val bitmap = remember(base64) {
        runCatching {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.getOrNull()
    }
    if (bitmap != null) {
        Image(
            bitmap = bitmap.asImageBitmap(),
            contentDescription = "Attached image",
            modifier = modifier.clip(RoundedCornerShape(10.dp)),
            contentScale = ContentScale.Fit
        )
    } else {
        Text("[image]", style = MaterialTheme.typography.bodySmall)
    }
}
