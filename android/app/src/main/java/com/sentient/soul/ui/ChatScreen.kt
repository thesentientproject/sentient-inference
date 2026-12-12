package com.sentient.soul.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sentient.soul.data.ChatMsg

@Composable
fun ChatTabScreen(
    messages: List<ChatMsg>,
    input: String,
    onInputChange: (String) -> Unit,
    isStreaming: Boolean,
    isListening: Boolean,
    isSpeaking: Boolean,
    selectedModel: String,
    onModelChange: (String) -> Unit,
    onSend: () -> Unit,
    onVoiceMic: () -> Unit,
    onSpeakText: (String) -> Unit,
    onStopSpeak: () -> Unit
) {
    val cs = MaterialTheme.colorScheme
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("auto", "coding", "agent", "assistant").forEach { m ->
                    FilterChip(
                        selected = selectedModel == m,
                        onClick = { onModelChange(m) },
                        label = { Text(m, fontSize = 11.sp) }
                    )
                }
            }
            if (isSpeaking) {
                IconButton(onClick = onStopSpeak) {
                    Icon(Icons.Default.Stop, contentDescription = "Stop TTS", tint = cs.primary)
                }
            }
        }

        if (isListening) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(cs.errorContainer)
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Icon(Icons.Default.Mic, contentDescription = null, tint = cs.onErrorContainer, modifier = Modifier.size(16.dp))
                Text("Microphone active — listening for command...", color = cs.onErrorContainer, fontSize = 12.sp)
            }
        }

        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .padding(horizontal = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(vertical = 10.dp)
        ) {
            if (messages.isEmpty()) {
                item {
                    Box(modifier = Modifier.fillParentMaxSize(), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("Sentient Free AI", fontSize = 22.sp, fontWeight = FontWeight.Bold, color = cs.onSurface)
                            Spacer(Modifier.height(6.dp))
                            Text("100% Free-Only Routing · Material 3 Series", fontSize = 13.sp, color = cs.onSurfaceVariant)
                        }
                    }
                }
            }
            items(messages, key = { it.id }) { m ->
                val isUser = m.role == "user"
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start
                ) {
                    Card(
                        modifier = Modifier.widthIn(max = 320.dp),
                        shape = RoundedCornerShape(18.dp),
                        colors = CardDefaults.cardColors(
                            containerColor = if (isUser) cs.primaryContainer else cs.surfaceContainer
                        ),
                        border = BorderStroke(1.dp, cs.outlineVariant)
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            if (m.reasoning.isNotBlank()) {
                                Text(
                                    "Thinking: ${m.reasoning.take(180)}...",
                                    fontSize = 11.sp,
                                    color = cs.onSurfaceVariant,
                                    modifier = Modifier.padding(bottom = 4.dp)
                                )
                            }
                            Text(
                                m.content.ifBlank { if (isStreaming) "..." else "" },
                                color = if (isUser) cs.onPrimaryContainer else cs.onSurface,
                                fontSize = 14.sp,
                                lineHeight = 20.sp
                            )
                            if (!isUser && m.content.isNotBlank()) {
                                Row(
                                    modifier = Modifier.padding(top = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(m.meta, fontSize = 10.sp, color = cs.onSurfaceVariant, modifier = Modifier.weight(1f))
                                    IconButton(onClick = { onSpeakText(m.content) }, modifier = Modifier.size(24.dp)) {
                                        Icon(Icons.AutoMirrored.Filled.VolumeUp, contentDescription = "Speak", tint = cs.primary, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        Surface(color = cs.surfaceContainerLow, tonalElevation = 2.dp) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                IconButton(onClick = onVoiceMic) {
                    Icon(
                        Icons.Default.Mic,
                        contentDescription = "Voice Command",
                        tint = if (isListening) cs.error else cs.primary
                    )
                }
                OutlinedTextField(
                    value = input,
                    onValueChange = onInputChange,
                    placeholder = { Text("Message Free AI...", fontSize = 13.sp) },
                    modifier = Modifier.weight(1f),
                    maxLines = 4
                )
                IconButton(
                    onClick = onSend,
                    enabled = !isStreaming && input.isNotBlank()
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send", tint = cs.primary)
                }
            }
        }
    }
}
