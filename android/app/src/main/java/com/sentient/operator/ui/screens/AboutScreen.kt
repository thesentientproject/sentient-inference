package com.sentient.operator.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.sentient.operator.BuildConfig
import com.sentient.operator.R
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.SectionCard

@Composable
fun AboutScreen(vm: AppViewModel) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Surface(
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    modifier = Modifier.size(76.dp)
                ) {
                    Image(
                        painter = painterResource(R.drawable.sentient_logo_mark),
                        contentDescription = "Sentient logo",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxSize()
                            .clip(CircleShape)
                    )
                }
                Spacer(Modifier.height(14.dp))
                Text(
                    text = "Sentient AI",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    text = "Version " + BuildConfig.VERSION_NAME,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(
                title = "Your gateway, not a vendor",
                subtitle = "A native Kotlin client for the Sentient Operator"
            ) {
                Text(
                    "Sentient AI talks to your own gateway (or directly to a provider you choose). " +
                        "There is no account system, no telemetry and no vendor in the middle: the app " +
                        "only knows the URL and token you give it.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(title = "Build") {
                InfoRow("Language", "Kotlin")
                InfoRow("UI", "Jetpack Compose · Material 3")
                InfoRow("Min Android", "8.0 (API 26)")
                InfoRow("Package", "com.sentient.operator")
                InfoRow("Protocol", "OpenAI-compatible · Anthropic · Gemini")
            }
        }

        item {
            SectionCard(title = "Privacy") {
                Text(
                    "Conversation text, provider keys, memory and the activity log are stored in this " +
                        "app's private preferences. Requests go only to the gateway or provider you " +
                        "configured. Microphone audio is handled by the system speech recognizer.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(title = "Diagnostics") {
                InfoRow("Gateway", vm.settings.gatewayUrl)
                InfoRow("Provider", vm.activeProvider().name)
                InfoRow("Model", vm.currentModelId())
                InfoRow("Messages", vm.messages.size.toString())
                InfoRow("Memories", vm.memory.size.toString())
            }
        }
    }
}

@Composable
private fun InfoRow(label: String, value: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 3.dp),
        verticalAlignment = Alignment.Top
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(end = 12.dp)
        )
        Spacer(Modifier.weight(1f))
        Text(
            text = value,
            style = MaterialTheme.typography.bodySmall,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(start = 12.dp)
        )
    }
}
