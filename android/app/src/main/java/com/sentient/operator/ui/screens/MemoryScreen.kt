package com.sentient.operator.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.SectionCard
import com.sentient.operator.ui.components.SettingSwitch

@Composable
fun MemoryScreen(vm: AppViewModel) {
    var draft by remember { mutableStateOf("") }
    var confirmClear by remember { mutableStateOf(false) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            SectionCard(
                title = "Memory",
                subtitle = "Facts you ask Sentient AI to remember. Included in the system prompt when memory is on."
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = draft,
                        onValueChange = { draft = it },
                        modifier = Modifier.weight(1f),
                        placeholder = { Text("Remember that…") },
                        shape = RoundedCornerShape(12.dp),
                        maxLines = 3
                    )
                    Spacer(Modifier.size(8.dp))
                    Button(
                        onClick = {
                            vm.addMemory(draft)
                            draft = ""
                        },
                        enabled = draft.isNotBlank()
                    ) { Text("Add") }
                }
                Spacer(Modifier.height(8.dp))
                SettingSwitch(
                    title = "Use memory in chat",
                    subtitle = "Send saved facts with each request.",
                    checked = vm.settings.useMemory,
                    onCheckedChange = { enabled -> vm.update { it.copy(useMemory = enabled) } }
                )
            }
        }

        if (vm.memory.isEmpty()) {
            item {
                SectionCard(title = "Nothing saved yet") {
                    Text(
                        "Add a durable fact such as \"My name is Shashikant\" or \"I deploy on Cloudflare Workers\".",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            items(vm.memory, key = { it.id }) { fact ->
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant)
                ) {
                    Row(
                        modifier = Modifier.padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(fact.text, style = MaterialTheme.typography.bodyMedium)
                            Text(
                                "saved " + com.sentient.operator.ui.components.formatClock(fact.createdAt),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        IconButton(onClick = { vm.removeMemory(fact.id) }) {
                            Icon(
                                Icons.Filled.DeleteOutline,
                                contentDescription = "Forget",
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }

            item {
                TextButton(onClick = { confirmClear = true }) {
                    Text("Clear all memories", color = MaterialTheme.colorScheme.error)
                }
            }
        }

        item {
            SectionCard(title = "How it works") {
                Text(
                    "The newest 40 facts are sent as plain text inside the system prompt. " +
                        "They are not stored on the gateway unless you ask it to.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Clear all memories?") },
            text = { Text("This removes ${vm.memory.size} saved fact(s) from this phone.") },
            confirmButton = {
                TextButton(
                    onClick = {
                        vm.clearMemory()
                        confirmClear = false
                    }
                ) { Text("Clear", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmClear = false }) { Text("Cancel") }
            }
        )
    }
}
