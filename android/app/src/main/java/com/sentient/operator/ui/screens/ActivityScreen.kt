package com.sentient.operator.ui.screens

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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.SectionCard
import com.sentient.operator.ui.components.formatLogTime
import com.sentient.operator.ui.theme.LocalWarnColor

@Composable
fun ActivityScreen(vm: AppViewModel) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            SectionCard(
                title = "Offline Approval Outbox",
                subtitle = "Idempotent queue (client_mutation_id). Expired 410 items clear automatically."
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "${vm.offlineOutbox.size} queued",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.weight(1f))
                    OutlinedButton(
                        onClick = { vm.clearOutbox() },
                        enabled = vm.offlineOutbox.isNotEmpty()
                    ) { Text("Clear") }
                    Spacer(Modifier.size(8.dp))
                    Button(
                        onClick = { vm.flushOutbox() },
                        enabled = vm.offlineOutbox.isNotEmpty()
                    ) { Text("Flush") }
                }
            }
        }

        if (vm.activeRunId.isNotBlank() || vm.runEvents.isNotEmpty()) {
            item {
                SectionCard(
                    title = "Run Event Replay",
                    subtitle = "Run: ${vm.activeRunId.ifBlank { "none" }} · Last-Event-ID: ${vm.lastEventSeq}"
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            text = "${vm.runEvents.size} event(s)",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Spacer(Modifier.weight(1f))
                        OutlinedButton(onClick = { vm.refreshRunEvents() }) { Text("Sync") }
                        Spacer(Modifier.size(8.dp))
                        OutlinedButton(onClick = { vm.cancelActiveRun() }) { Text("Cancel Run") }
                    }
                    if (vm.runEvents.isNotEmpty()) {
                        Spacer(Modifier.height(8.dp))
                        vm.runEvents.takeLast(12).forEach { ev ->
                            Text(
                                text = "#${ev.seq} [${ev.type}] ${ev.tool} ${ev.summary}".trim(),
                                style = MaterialTheme.typography.labelSmall,
                                fontFamily = FontFamily.Monospace,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }
        }

        item {
            SectionCard(
                title = "Activity",
                subtitle = "Local request log. Nothing here leaves the phone."
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = vm.logs.size.toString() + " event(s)",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.weight(1f))
                    OutlinedButton(
                        onClick = { vm.clearLogs() },
                        enabled = vm.logs.isNotEmpty()
                    ) { Text("Clear") }
                }
            }
        }

        if (vm.logs.isEmpty()) {
            item {
                SectionCard(title = "No activity yet") {
                    Text(
                        "Send a message, test the connection or refresh models to see events here.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            items(vm.logs.reversed()) { entry ->
                val tone = when (entry.kind) {
                    "ok" -> MaterialTheme.colorScheme.secondary
                    "warn" -> LocalWarnColor.current
                    "bad" -> MaterialTheme.colorScheme.error
                    else -> MaterialTheme.colorScheme.primary
                }
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 0.dp
                ) {
                    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Surface(
                                shape = CircleShape,
                                color = tone,
                                modifier = Modifier.size(8.dp)
                            ) {}
                            Spacer(Modifier.size(8.dp))
                            Text(
                                text = entry.kind.uppercase(),
                                style = MaterialTheme.typography.labelSmall,
                                color = tone
                            )
                            Spacer(Modifier.weight(1f))
                            Text(
                                text = formatLogTime(entry.at),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = entry.text,
                            style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace
                        )
                    }
                }
            }
        }
    }
}
