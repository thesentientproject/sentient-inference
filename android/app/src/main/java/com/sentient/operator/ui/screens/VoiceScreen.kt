package com.sentient.operator.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.SectionCard
import com.sentient.operator.ui.components.SettingSwitch
import com.sentient.operator.voice.TtsController

@Composable
fun VoiceScreen(vm: AppViewModel) {
    val context = LocalContext.current
    val tts = remember { TtsController(context) }
    DisposableEffect(Unit) {
        onDispose { tts.shutdown() }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionCard(
                title = "Voice",
                subtitle = "Dictation and spoken replies use Android's own engines."
            ) {
                SettingSwitch(
                    title = "Speak replies",
                    subtitle = "Read each finished reply aloud through the system TTS voice.",
                    checked = vm.settings.speakReplies,
                    onCheckedChange = { vm.setSpeakReplies(it) }
                )
                Spacer(Modifier.height(6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            if (tts.isReady()) {
                                tts.speak("Sentient AI is ready. Your gateway is connected.")
                            } else {
                                vm.showMessage("The system text-to-speech engine is still starting")
                            }
                        }
                    ) { Text("Test voice") }
                    OutlinedButton(onClick = { tts.stop() }) { Text("Stop") }
                }
            }
        }

        item {
            SectionCard(title = "Dictation") {
                Text(
                    "Tap the microphone in the chat composer. Speech is transcribed by the Android " +
                        "speech recognizer; the app only receives the resulting text.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(title = "Privacy") {
                Text(
                    "Provider keys, conversation text and saved facts stay in this app's private storage. " +
                        "Spoken replies are generated on the device by the installed TTS engine.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}
