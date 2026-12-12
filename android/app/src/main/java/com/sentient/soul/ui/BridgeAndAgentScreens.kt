package com.sentient.soul.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sentient.soul.data.DeviceCapRecord
import com.sentient.soul.data.SoulPlanModel

@Composable
fun SoulAgentTabScreen(
    plans: List<SoulPlanModel>,
    goalInput: String,
    onGoalChange: (String) -> Unit,
    busy: Boolean,
    onExecute: () -> Unit,
    onRefresh: () -> Unit,
    onApprove: (planId: String, stepId: String, allow: Boolean) -> Unit
) {
    val cs = MaterialTheme.colorScheme
    Column(modifier = Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text("SOUL Agentic Workflows", fontWeight = FontWeight.Bold, fontSize = 17.sp)
            IconButton(onClick = onRefresh) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = cs.primary)
            }
        }

        OutlinedTextField(
            value = goalInput,
            onValueChange = onGoalChange,
            placeholder = { Text("Command SOUL (e.g. Check my headphones battery)...", fontSize = 13.sp) },
            modifier = Modifier.fillMaxWidth(),
            maxLines = 3
        )

        Button(
            onClick = onExecute,
            enabled = !busy && goalInput.isNotBlank()
        ) {
            Icon(Icons.Default.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(if (busy) "Running..." else "Plan & Execute")
        }

        LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(plans, key = { it.id }) { plan ->
                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                    border = BorderStroke(1.dp, cs.outlineVariant)
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(plan.title, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, modifier = Modifier.weight(1f))
                            Text(plan.status.uppercase(), fontSize = 10.sp, color = cs.primary, fontWeight = FontWeight.Bold)
                        }
                        plan.steps.forEach { st ->
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = cs.surfaceContainerLow,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(modifier = Modifier.padding(8.dp)) {
                                    Text("[L${st.riskLevel}] ${st.title} (${st.status})", fontSize = 12.sp)
                                    if (st.evidence.isNotBlank()) {
                                        Text("Evidence: ${st.evidence.take(120)}", fontSize = 11.sp, color = cs.onSurfaceVariant)
                                    }
                                    if (st.status == "awaiting_approval") {
                                        Row(modifier = Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Button(
                                                onClick = { onApprove(plan.id, st.id, true) },
                                                colors = ButtonDefaults.buttonColors(containerColor = cs.tertiary, contentColor = cs.onTertiary)
                                            ) { Text("Approve", fontSize = 11.sp) }
                                            OutlinedButton(onClick = { onApprove(plan.id, st.id, false) }) {
                                                Text("Deny", fontSize = 11.sp)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun BluetoothBridgeTabScreen(
    devices: List<DeviceCapRecord>,
    serviceRunning: Boolean,
    bridgeStatus: String,
    scanning: Boolean,
    onRequestPerms: () -> Unit,
    onToggleService: () -> Unit,
    onScanBle: () -> Unit,
    onSyncCloud: () -> Unit
) {
    val cs = MaterialTheme.colorScheme
    Column(modifier = Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Card(
            shape = RoundedCornerShape(18.dp),
            colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
            border = BorderStroke(1.dp, cs.outlineVariant)
        ) {
            Column(
                modifier = Modifier.padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.Bluetooth, contentDescription = null, tint = cs.primary)
                    Text("Android Bluetooth Local Bridge", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }
                Text("Service: ${if (serviceRunning) "ACTIVE" else "STOPPED"} · $bridgeStatus", fontSize = 12.sp, color = cs.onSurfaceVariant)
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(
                        onClick = onToggleService,
                        colors = ButtonDefaults.buttonColors(
                            containerColor = if (serviceRunning) cs.errorContainer else cs.primary,
                            contentColor = if (serviceRunning) cs.onErrorContainer else cs.onPrimary
                        )
                    ) { Text(if (serviceRunning) "Stop Bridge" else "Start Bridge", fontSize = 12.sp) }
                    OutlinedButton(onClick = onScanBle, enabled = !scanning) {
                        Text(if (scanning) "Scanning..." else "Scan BLE", fontSize = 12.sp)
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = onRequestPerms) { Text("Grant Permissions", fontSize = 11.sp) }
                    OutlinedButton(onClick = onSyncCloud) { Text("Sync to Cloud", fontSize = 11.sp) }
                }
            }
        }

        LazyColumn(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(devices, key = { it.id }) { dev ->
                Card(
                    shape = RoundedCornerShape(14.dp),
                    colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                    border = BorderStroke(1.dp, cs.outlineVariant)
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${dev.alias} (${dev.transport.uppercase()})", fontWeight = FontWeight.Medium, fontSize = 13.sp)
                            Text(
                                if (dev.connected) "CONNECTED" else "IDLE",
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold,
                                color = if (dev.connected) cs.tertiary else cs.onSurfaceVariant
                            )
                        }
                        Text("Commands: ${dev.supportedCommands.joinToString(", ")}", fontSize = 11.sp, color = cs.onSurfaceVariant)
                        if (dev.limitations.isNotEmpty()) {
                            Text("Limits: ${dev.limitations.joinToString("; ")}", fontSize = 11.sp, color = cs.error)
                        }
                    }
                }
            }
        }
    }
}
