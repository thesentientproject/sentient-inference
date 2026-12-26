package com.sentient.operator.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sentient.operator.data.AppThemeId
import com.sentient.operator.data.Personality
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.LabeledField
import com.sentient.operator.ui.components.SectionCard
import com.sentient.operator.ui.components.SettingSwitch
import java.util.Locale

@Composable
fun GenerationScreen(vm: AppViewModel) {
    var temperature by remember { mutableStateOf(vm.settings.temperature) }
    var maxTokensText by remember { mutableStateOf(vm.settings.maxTokens.toString()) }
    var systemPrompt by remember { mutableStateOf(vm.settings.systemPrompt) }
    var personality by remember { mutableStateOf(vm.settings.personality) }
    var streaming by remember { mutableStateOf(vm.settings.streaming) }
    var useMemory by remember { mutableStateOf(vm.settings.useMemory) }
    var personalityMenu by remember { mutableStateOf(false) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionCard(
                title = "Generation",
                subtitle = "Defaults for " + vm.activeProvider().name
            ) {
                Row(modifier = Modifier.fillMaxWidth()) {
                    Text("Temperature", style = MaterialTheme.typography.bodyMedium)
                    Spacer(Modifier.weight(1f))
                    Text(
                        String.format(Locale.US, "%.1f", temperature),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.secondary
                    )
                }
                Slider(
                    value = temperature,
                    onValueChange = { temperature = it },
                    valueRange = 0f..2f,
                    steps = 19
                )
                Text(
                    "Lower is precise; higher is more creative.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(title = "Limits") {
                LabeledField(
                    value = maxTokensText,
                    onValueChange = { maxTokensText = it.filter { ch -> ch.isDigit() } },
                    label = "Max output tokens",
                    keyboardType = KeyboardType.Number
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    "The gateway clamps this to the selected provider's limit.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(title = "System prompt", subtitle = "Added before every request") {
                LabeledField(
                    value = systemPrompt,
                    onValueChange = { systemPrompt = it },
                    label = "Instructions",
                    placeholder = "Answer in short paragraphs. Use metric units.",
                    singleLine = false,
                    minLines = 3,
                    maxLines = 8
                )
            }
        }

        item {
            SectionCard(title = "Personality", subtitle = "Voice only, never behaviour") {
                Box {
                    OutlinedButton(
                        onClick = { personalityMenu = true },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(personality.label + "  ▼")
                    }
                    DropdownMenu(
                        expanded = personalityMenu,
                        onDismissRequest = { personalityMenu = false }
                    ) {
                        Personality.entries.forEach { entry ->
                            DropdownMenuItem(
                                text = { Text(entry.label) },
                                onClick = {
                                    personality = entry
                                    personalityMenu = false
                                }
                            )
                        }
                    }
                }
            }
        }

        item {
            SectionCard(
                title = "Appearance",
                subtitle = "Theme applies immediately and is saved on this device."
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    AppThemeId.entries.forEach { option ->
                        val onClick = { vm.update { it.copy(themeId = option) } }
                        if (vm.settings.themeId == option) {
                            Button(onClick = onClick, modifier = Modifier.weight(1f)) {
                                Text(option.label)
                            }
                        } else {
                            OutlinedButton(onClick = onClick, modifier = Modifier.weight(1f)) {
                                Text(option.label)
                            }
                        }
                    }
                }
            }
        }

        item {
            SectionCard(title = "Transport") {
                SettingSwitch(
                    title = "Stream responses",
                    subtitle = "Show tokens as they arrive (SSE).",
                    checked = streaming,
                    onCheckedChange = { streaming = it }
                )
                SettingSwitch(
                    title = "Use memory",
                    subtitle = "Add saved facts to the system prompt.",
                    checked = useMemory,
                    onCheckedChange = { useMemory = it }
                )
            }
        }

        item {
            Button(
                onClick = {
                    val tokens = maxTokensText.toIntOrNull()?.coerceIn(1, 128000)
                        ?: vm.settings.maxTokens
                    vm.update {
                        it.copy(
                            temperature = temperature.coerceIn(0f, 2f),
                            maxTokens = tokens,
                            systemPrompt = systemPrompt.trim(),
                            personality = personality,
                            streaming = streaming,
                            useMemory = useMemory
                        )
                    }
                    vm.showMessage("Generation settings saved")
                },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Save generation settings")
            }
        }
    }
}
