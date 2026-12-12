package com.sentient.soul.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.sentient.soul.data.GatewayCommandSnapshot
import com.sentient.soul.data.ProviderAdminItem
import kotlinx.coroutines.launch

@Composable
fun CommandCenterTabScreen(
    snapshot: GatewayCommandSnapshot?,
    busy: Boolean,
    statusBanner: String,
    onRefresh: () -> Unit,
    onRunFreeScan: () -> Unit,
    onRunBots: () -> Unit,
    onRunWatchdog: () -> Unit,
    onSetRoutingMode: (String) -> Unit,
    onToggleManagerBool: (String, Boolean) -> Unit,
    onRunAction: (String) -> Unit
) {
    val cs = MaterialTheme.colorScheme
    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp),
        contentPadding = PaddingValues(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(containerColor = cs.primaryContainer)
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            snapshot?.principleName ?: "100% Free AI for Free Use",
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            color = cs.onPrimaryContainer
                        )
                        IconButton(onClick = onRefresh, enabled = !busy) {
                            Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = cs.onPrimaryContainer)
                        }
                    }
                    Text(
                        snapshot?.principlePolicy?.ifBlank { "Routes and exposes only verified free models; hides paid and unsubscribed providers." }
                            ?: "Tap Refresh or Scan to connect with your Gateway Token.",
                        fontSize = 12.sp,
                        color = cs.onPrimaryContainer.copy(alpha = 0.88f)
                    )
                    if (statusBanner.isNotBlank()) {
                        Text(statusBanner, fontSize = 11.sp, color = cs.tertiary, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        if (snapshot != null) {
            item {
                val successRate = if (snapshot.totalRequests > 0) {
                    "%.1f%%".format(snapshot.okRequests * 100.0 / snapshot.totalRequests)
                } else "100%"
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiMiniCard("Requests", "${snapshot.totalRequests}", "${snapshot.okRequests} OK / ${snapshot.failRequests} Fail", Modifier.weight(1f))
                        KpiMiniCard("Success Rate", successRate, "Sentinel ${snapshot.sentinelHealthScore}/100", Modifier.weight(1f))
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        KpiMiniCard("Free Models", "${snapshot.visibleModelsCount}", "Paid/402 hidden", Modifier.weight(1f))
                        KpiMiniCard("Neurons", "${snapshot.neuronsToday}/${snapshot.neuronsSoftCap}", "Cache hits: ${snapshot.cacheHits}", Modifier.weight(1f))
                    }
                }
            }

            // Usage Graph (M3 Progress Bars by Group)
            item {
                Card(
                    shape = RoundedCornerShape(20.dp),
                    colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                    border = BorderStroke(1.dp, cs.outlineVariant)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Usage & Latency by Group", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        val maxReq = (snapshot.groupStats.maxOfOrNull { it.requests } ?: 1).coerceAtLeast(1)
                        snapshot.groupStats.take(6).forEach { g ->
                            val frac = (g.requests.toFloat() / maxReq.toFloat()).coerceIn(0.05f, 1f)
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(g.name, fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                    Text("${g.requests} req · ${g.avgLatencyMs}ms", fontSize = 11.sp, color = cs.onSurfaceVariant)
                                }
                                LinearProgressIndicator(
                                    progress = { frac },
                                    modifier = Modifier.fillMaxWidth().height(8.dp),
                                    color = cs.tertiary,
                                    trackColor = cs.surfaceContainerHighest
                                )
                            }
                        }
                    }
                }
            }

            // Free Provider Scanner Summary
            item {
                Card(
                    shape = RoundedCornerShape(20.dp),
                    colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                    border = BorderStroke(1.dp, cs.outlineVariant)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("Free Provider Scan", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                            FilledTonalButton(onClick = onRunFreeScan, enabled = !busy) {
                                Text(if (busy) "Scanning..." else "Scan Now", fontSize = 12.sp)
                            }
                        }
                        val scan = snapshot.freeScan
                        if (scan != null) {
                            Text(
                                "Active Free: ${scan.activeFreeCount} · Hidden (Paid/No Sub/No Key): ${scan.hiddenCount}",
                                fontSize = 12.sp,
                                color = cs.onSurfaceVariant
                            )
                            scan.hiddenProviders.take(6).forEach { h ->
                                Surface(
                                    shape = RoundedCornerShape(12.dp),
                                    color = cs.surfaceContainerHigh
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 7.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text(h.provider, fontFamily = FontFamily.Monospace, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                                        Text(h.reason, fontSize = 11.sp, color = cs.error)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Admin Manager Controls & Watchdog Actions
            item {
                Card(
                    shape = RoundedCornerShape(20.dp),
                    colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                    border = BorderStroke(1.dp, cs.outlineVariant)
                ) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Server Manager & Watchdog", fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("adaptive", "quality", "resilient").forEach { mode ->
                                FilterChip(
                                    selected = snapshot.routingMode == mode,
                                    onClick = { onSetRoutingMode(mode) },
                                    label = { Text(mode, fontSize = 12.sp) }
                                )
                            }
                        }
                        ManagerToggleRow("Maintenance Mode", snapshot.maintenanceMode) { onToggleManagerBool("maintenanceMode", it) }
                        ManagerToggleRow("Force Auto-Router", snapshot.forceAutoMode) { onToggleManagerBool("forceAutoMode", it) }
                        ManagerToggleRow("Semantic Cache", snapshot.semanticCacheEnabled) { onToggleManagerBool("semanticCacheEnabled", it) }
                        ManagerToggleRow("Secret Redaction", snapshot.secretRedactionEnabled) { onToggleManagerBool("secretRedactionEnabled", it) }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            OutlinedButton(onClick = onRunBots, enabled = !busy, modifier = Modifier.weight(1f)) {
                                Text("Run Bots", fontSize = 12.sp)
                            }
                            OutlinedButton(onClick = onRunWatchdog, enabled = !busy, modifier = Modifier.weight(1f)) {
                                Text("Watchdog", fontSize = 12.sp)
                            }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            OutlinedButton(onClick = { onRunAction("force_sync") }, enabled = !busy, modifier = Modifier.weight(1f)) {
                                Text("Sync", fontSize = 12.sp)
                            }
                            OutlinedButton(onClick = { onRunAction("clear_cooldowns") }, enabled = !busy, modifier = Modifier.weight(1f)) {
                                Text("Clear Cooldowns", fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KpiMiniCard(title: String, value: String, sub: String, modifier: Modifier = Modifier) {
    val cs = MaterialTheme.colorScheme
    Card(
        modifier = modifier,
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
        border = BorderStroke(1.dp, cs.outlineVariant)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, fontSize = 11.sp, color = cs.onSurfaceVariant)
            Text(value, fontSize = 20.sp, fontWeight = FontWeight.ExtraBold, color = cs.onSurface)
            Text(sub, fontSize = 11.sp, color = cs.onSurfaceVariant)
        }
    }
}

@Composable
private fun ManagerToggleRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, fontSize = 13.sp)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}

@Composable
fun ProvidersKeysTabScreen(
    providers: List<ProviderAdminItem>,
    busy: Boolean,
    statusBanner: String,
    onRefresh: () -> Unit,
    onProbeKey: suspend (provider: String, baseUrl: String, protocol: String, apiKey: String, model: String) -> String,
    onSaveKeys: (provider: String, keys: List<String>) -> Unit,
    onAddProvider: (id: String, label: String, baseUrl: String, protocol: String, model: String, keys: List<String>) -> Unit,
    onDeleteCustom: (String) -> Unit
) {
    val cs = MaterialTheme.colorScheme
    var selectedProvider by remember { mutableStateOf<ProviderAdminItem?>(null) }
    var showAddDialog by remember { mutableStateOf(false) }

    Box(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.fillMaxSize().padding(horizontal = 14.dp),
            contentPadding = PaddingValues(top = 12.dp, bottom = 84.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            item {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text("Free Providers & Key Vault", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        if (statusBanner.isNotBlank()) Text(statusBanner, fontSize = 11.sp, color = cs.tertiary)
                    }
                    IconButton(onClick = onRefresh, enabled = !busy) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh")
                    }
                }
            }

            items(providers, key = { it.id }) { p ->
                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                    border = BorderStroke(1.dp, cs.outlineVariant)
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(p.label, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                Text("${p.id} · ${p.protocol}", fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = cs.onSurfaceVariant)
                            }
                            val badgeColor = when {
                                p.visibleAsFree -> cs.tertiaryContainer
                                p.subscriptionStatus == "unsubscribed" -> cs.errorContainer
                                else -> cs.surfaceContainerHighest
                            }
                            val badgeTextColor = when {
                                p.visibleAsFree -> cs.onTertiaryContainer
                                p.subscriptionStatus == "unsubscribed" -> cs.onErrorContainer
                                else -> cs.onSurfaceVariant
                            }
                            val badgeText = when {
                                p.visibleAsFree -> "ACTIVE FREE"
                                p.subscriptionStatus == "unsubscribed" -> "HIDDEN (402/NO SUB)"
                                p.totalKeys == 0 -> "HIDDEN (NO KEY)"
                                else -> "DISABLED"
                            }
                            Surface(shape = RoundedCornerShape(999.dp), color = badgeColor) {
                                Text(badgeText, fontSize = 10.sp, fontWeight = FontWeight.Bold, color = badgeTextColor, modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
                            }
                        }
                        Text(
                            "Keys: ${p.availableKeys}/${p.totalKeys} (KV: ${p.kvKeysCount}) · Models: ${p.liveCatalogModels}",
                            fontSize = 12.sp,
                            color = cs.onSurfaceVariant
                        )
                        if (p.lastError.isNotBlank()) {
                            Text("Last: ${p.lastError.take(90)}", fontSize = 11.sp, color = cs.error)
                        }
                        if (p.hasEnvKey || p.isCustom) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilledTonalButton(onClick = { selectedProvider = p }) {
                                    Icon(Icons.Default.Key, contentDescription = null, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text("Manage / Update Key", fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }
            }
        }

        FloatingActionButton(
            onClick = { showAddDialog = true },
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
            containerColor = cs.primaryContainer,
            contentColor = cs.onPrimaryContainer
        ) {
            Icon(Icons.Default.Add, contentDescription = "Add New Free Provider")
        }
    }

    selectedProvider?.let { p ->
        ManageKeyDialog(
            provider = p,
            onDismiss = { selectedProvider = null },
            onProbe = { k -> onProbeKey(p.id, p.baseUrl, p.protocol, k, p.defaultModel) },
            onSave = { keys ->
                onSaveKeys(p.id, keys)
                selectedProvider = null
            },
            onDelete = if (p.isCustom) ({
                onDeleteCustom(p.id)
                selectedProvider = null
            }) else null
        )
    }

    if (showAddDialog) {
        AddProviderDialog(
            onDismiss = { showAddDialog = false },
            onProbe = { id, url, proto, k, mod -> onProbeKey(id, url, proto, k, mod) },
            onSave = { id, label, url, proto, mod, keys ->
                onAddProvider(id, label, url, proto, mod, keys)
                showAddDialog = false
            }
        )
    }
}

@Composable
private fun ManageKeyDialog(
    provider: ProviderAdminItem,
    onDismiss: () -> Unit,
    onProbe: suspend (String) -> String,
    onSave: (List<String>) -> Unit,
    onDelete: (() -> Unit)?
) {
    var keysDraft by remember { mutableStateOf("") }
    var probeResult by remember { mutableStateOf("") }
    var probing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Keys · ${provider.label}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Paste free API key(s), one per line. Saving empty clears KV overrides.", fontSize = 12.sp)
                OutlinedTextField(
                    value = keysDraft,
                    onValueChange = { keysDraft = it },
                    label = { Text("API Key(s)") },
                    minLines = 3,
                    maxLines = 5,
                    modifier = Modifier.fillMaxWidth()
                )
                if (probeResult.isNotBlank()) {
                    Text(probeResult, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(
                        enabled = !probing && keysDraft.trim().isNotEmpty(),
                        onClick = {
                            val firstKey = keysDraft.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: return@OutlinedButton
                            probing = true
                            probeResult = "Probing..."
                            scope.launch {
                                probeResult = runCatching { onProbe(firstKey) }.getOrElse { "Error: ${it.message}" }
                                probing = false
                            }
                        }
                    ) {
                        Text(if (probing) "Probing..." else "Test Key", fontSize = 12.sp)
                    }
                    if (onDelete != null) {
                        TextButton(onClick = onDelete) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
        },
        confirmButton = {
            Button(onClick = {
                val list = keysDraft.lines().map { it.trim() }.filter { it.isNotEmpty() }
                onSave(list)
            }) { Text("Save Keys") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
private fun AddProviderDialog(
    onDismiss: () -> Unit,
    onProbe: suspend (String, String, String, String, String) -> String,
    onSave: (String, String, String, String, String, List<String>) -> Unit
) {
    var id by remember { mutableStateOf("") }
    var label by remember { mutableStateOf("") }
    var baseUrl by remember { mutableStateOf("https://") }
    var protocol by remember { mutableStateOf("openai") }
    var model by remember { mutableStateOf("") }
    var apiKey by remember { mutableStateOf("") }
    var probeResult by remember { mutableStateOf("") }
    var probing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add New Free Provider") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = id, onValueChange = { id = it }, label = { Text("Provider ID (e.g. sambanova_free)") }, singleLine = true)
                OutlinedTextField(value = label, onValueChange = { label = it }, label = { Text("Display Name") }, singleLine = true)
                OutlinedTextField(value = baseUrl, onValueChange = { baseUrl = it }, label = { Text("Base URL (https://.../v1)") }, singleLine = true)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(selected = protocol == "openai", onClick = { protocol = "openai" }, label = { Text("OpenAI") })
                    FilterChip(selected = protocol == "gemini", onClick = { protocol = "gemini" }, label = { Text("Gemini") })
                }
                OutlinedTextField(value = model, onValueChange = { model = it }, label = { Text("Default Free Model ID") }, singleLine = true)
                OutlinedTextField(value = apiKey, onValueChange = { apiKey = it }, label = { Text("Free API Key") }, singleLine = true)
                if (probeResult.isNotBlank()) {
                    Text(probeResult, fontFamily = FontFamily.Monospace, fontSize = 11.sp)
                }
                OutlinedButton(
                    enabled = !probing && apiKey.trim().isNotEmpty() && baseUrl.startsWith("https://"),
                    onClick = {
                        val firstKey = apiKey.lines().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: return@OutlinedButton
                        probing = true
                        probeResult = "Probing..."
                        scope.launch {
                            probeResult = runCatching { onProbe(id.trim(), baseUrl.trim(), protocol, firstKey, model.trim()) }.getOrElse { "Error: ${it.message}" }
                            probing = false
                        }
                    }
                ) { Text(if (probing) "Probing..." else "Test Endpoint & Key", fontSize = 12.sp) }
            }
        },
        confirmButton = {
            Button(
                enabled = id.isNotBlank() && baseUrl.startsWith("https://"),
                onClick = {
                    val keys = apiKey.lines().map { it.trim() }.filter { it.isNotEmpty() }
                    onSave(id.trim(), label.ifBlank { id.trim() }, baseUrl.trim(), protocol, model.trim(), keys)
                }
            ) { Text("Register") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun LoginAndSettingsScreen(
    gatewayUrl: String,
    token: String,
    darkTheme: Boolean,
    seed: SentientSeed,
    onToggleTheme: () -> Unit,
    onSelectSeed: (SentientSeed) -> Unit,
    onSaveAndConnect: (String, String) -> Unit
) {
    val cs = MaterialTheme.colorScheme
    var draftUrl by remember(gatewayUrl) { mutableStateOf(gatewayUrl) }
    var draftToken by remember(token) { mutableStateOf(token) }
    var showToken by remember { mutableStateOf(false) }

    LazyColumn(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Card(
                shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                border = BorderStroke(1.dp, cs.outlineVariant)
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Gateway Login & Endpoint", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                    Text("Authenticate with your Cloudflare Worker endpoint and admin Gateway Token.", fontSize = 12.sp, color = cs.onSurfaceVariant)
                    OutlinedTextField(
                        value = draftUrl,
                        onValueChange = { draftUrl = it },
                        label = { Text("Server Endpoint Address") },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = draftToken,
                        onValueChange = { draftToken = it },
                        label = { Text("Gateway Token") },
                        visualTransformation = if (showToken) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = {
                            IconButton(onClick = { showToken = !showToken }) {
                                Icon(if (showToken) Icons.Default.VisibilityOff else Icons.Default.Visibility, contentDescription = "Toggle")
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                        singleLine = true
                    )
                    Button(
                        onClick = { onSaveAndConnect(draftUrl.trim(), draftToken.trim()) },
                        modifier = Modifier.fillMaxWidth()
                    ) { Text("Save & Connect Command Center") }
                }
            }
        }

        item {
            Card(
                shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.cardColors(containerColor = cs.surfaceContainer),
                border = BorderStroke(1.dp, cs.outlineVariant)
            ) {
                Column(modifier = Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Material 3 Series Appearance", fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text("Dark Tonal Mode", fontSize = 14.sp)
                        Switch(checked = darkTheme, onCheckedChange = { onToggleTheme() })
                    }
                    Text("Accent Seed", fontSize = 12.sp, color = cs.onSurfaceVariant)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        SentientSeed.entries.forEach { s ->
                            FilterChip(
                                selected = seed == s,
                                onClick = { onSelectSeed(s) },
                                label = { Text(s.label, fontSize = 12.sp) }
                            )
                        }
                    }
                }
            }
        }
    }
}
