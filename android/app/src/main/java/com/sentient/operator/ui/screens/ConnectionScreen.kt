package com.sentient.operator.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sentient.operator.data.Protocol
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.LabeledField
import com.sentient.operator.ui.components.SectionCard
import org.json.JSONObject

@Composable
fun ConnectionScreen(vm: AppViewModel) {
    var url by remember { mutableStateOf(vm.settings.gatewayUrl) }
    var token by remember { mutableStateOf(vm.settings.token) }
    var pairPayload by remember { mutableStateOf("") }
    var pairChallengeId by remember { mutableStateOf("") }
    var pairCode by remember { mutableStateOf("") }
    var pairLabel by remember { mutableStateOf("Android Companion") }
    val provider = vm.activeProvider()
    val isGateway = provider.protocol == Protocol.GATEWAY
    val paired = vm.settings.pairedDevice

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            SectionCard(
                title = "Sentient Gateway",
                subtitle = "Your gateway, not a vendor. Requests go only to the URL below."
            ) {
                LabeledField(
                    value = url,
                    onValueChange = { url = it },
                    label = "Gateway URL",
                    placeholder = "https://your-worker.workers.dev",
                    keyboardType = KeyboardType.Uri,
                    supportingText = "HTTPS worker URL or your own deployment."
                )
                Spacer(Modifier.height(10.dp))
                LabeledField(
                    value = token,
                    onValueChange = { token = it },
                    label = "Gateway token",
                    placeholder = "Bearer token",
                    password = true,
                    supportingText = "Encrypted at rest via Android Keystore AES-256-GCM."
                )
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = {
                            vm.saveConnection(url, token)
                            vm.showMessage("Connection saved")
                        }
                    ) { Text("Save") }
                    OutlinedButton(
                        onClick = {
                            vm.saveConnection(url, token)
                            vm.testConnection()
                        },
                        enabled = !vm.isStreaming
                    ) { Text("Test connection") }
                }
            }
        }

        item {
            SectionCard(
                title = "Status",
                subtitle = if (isGateway) "Checked against /v1/status" else
                    "Checked against ${provider.name}"
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Surface(
                        shape = CircleShape,
                        color = when {
                            !vm.connection.checked -> MaterialTheme.colorScheme.surfaceVariant
                            vm.connection.ok -> MaterialTheme.colorScheme.secondary
                            else -> MaterialTheme.colorScheme.error
                        },
                        modifier = Modifier.size(10.dp)
                    ) {}
                    Spacer(Modifier.size(10.dp))
                    Text(
                        text = when {
                            !vm.connection.checked -> "Not checked yet"
                            vm.connection.ok -> "Online"
                            else -> "Offline"
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium
                    )
                    Spacer(Modifier.weight(1f))
                    if (vm.isStreaming) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    text = vm.connection.message,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(
                title = "Active provider",
                subtitle = provider.name + " · " + provider.protocol.label
            ) {
                Text(
                    text = if (isGateway) {
                        "The gateway performs provider routing. Add a token above and optionally pick a model in Chat."
                    } else {
                        "This screen edits the gateway connection. The active provider is ${provider.name}; " +
                            "open Providers to change its base URL or key."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        item {
            SectionCard(
                title = "Pair This Device (Ed25519)",
                subtitle = "Claim a scoped device token from Command Center → Settings & Control → Device Pairing."
            ) {
                if (paired != null) {
                    Text(
                        text = "Paired: ${paired.label} (${paired.role} · ws: ${paired.workspaceId})",
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.secondary
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Device ID: ${paired.deviceId}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(10.dp))
                    OutlinedButton(onClick = { vm.unpairDevice() }) {
                        Text("Unpair device")
                    }
                } else {
                    LabeledField(
                        value = pairPayload,
                        onValueChange = { raw ->
                            pairPayload = raw
                            runCatching {
                                val j = JSONObject(raw.trim())
                                j.optString("gateway_url").takeIf { it.isNotBlank() }?.let { url = it }
                                j.optString("challenge_id").takeIf { it.isNotBlank() }?.let { pairChallengeId = it }
                                j.optString("code").takeIf { it.isNotBlank() }?.let { pairCode = it }
                            }
                        },
                        label = "Paste QR JSON payload (optional)",
                        placeholder = "{\"challenge_id\":\"...\",\"code\":\"...\"}",
                        supportingText = "Auto-fills URL, challenge ID, and pairing code."
                    )
                    Spacer(Modifier.height(8.dp))
                    LabeledField(
                        value = pairChallengeId,
                        onValueChange = { pairChallengeId = it },
                        label = "Challenge ID",
                        placeholder = "pair_..."
                    )
                    Spacer(Modifier.height(8.dp))
                    LabeledField(
                        value = pairCode,
                        onValueChange = { pairCode = it },
                        label = "Pairing Code",
                        placeholder = "6-character code"
                    )
                    Spacer(Modifier.height(8.dp))
                    LabeledField(
                        value = pairLabel,
                        onValueChange = { pairLabel = it },
                        label = "Device Label",
                        placeholder = "Android Companion"
                    )
                    Spacer(Modifier.height(12.dp))
                    Button(
                        onClick = { vm.pairDevice(url, pairChallengeId, pairCode, pairLabel) },
                        enabled = !vm.isPairing && pairChallengeId.isNotBlank() && pairCode.isNotBlank()
                    ) {
                        if (vm.isPairing) {
                            CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                        } else {
                            Text("Pair Device")
                        }
                    }
                }
            }
        }

        item {
            SectionCard(
                title = "Endpoints used by this app",
                subtitle = "OpenAI-compatible & v2.1 control plane"
            ) {
                EndpointLine("POST", "/v1/chat/completions")
                EndpointLine("POST", "/v1/agent/run")
                EndpointLine("POST", "/v1/agent/approve")
                EndpointLine("GET", "/v1/agent/runs/{id}/events")
                EndpointLine("POST", "/v1/devices/pair/claim")
                EndpointLine("GET", "/v1/models")
                EndpointLine("GET", "/v1/status")
            }
        }
    }
}

@Composable
private fun EndpointLine(method: String, path: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(28.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = method,
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.secondary,
            modifier = Modifier.size(width = 48.dp, height = 18.dp)
        )
        Text(path, style = MaterialTheme.typography.bodySmall)
    }
}
