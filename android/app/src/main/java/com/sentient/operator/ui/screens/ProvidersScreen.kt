package com.sentient.operator.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.sentient.operator.data.Protocol
import com.sentient.operator.data.ProviderConfig
import com.sentient.operator.ui.AppViewModel
import com.sentient.operator.ui.components.LabeledField
import com.sentient.operator.ui.components.SectionCard

@Composable
fun ProvidersScreen(vm: AppViewModel) {
    var editing by remember { mutableStateOf<ProviderConfig?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        item {
            SectionCard(
                title = "Providers",
                subtitle = "One app, any provider. Keys stay on this phone and are sent only to the chosen API."
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { vm.addProvider() }) { Text("Add custom provider") }
                    OutlinedButton(onClick = { vm.refreshModels() }) { Text("Reload models") }
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "Tap a provider to make it active. Edit to change its URL, key or model.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }

        items(vm.settings.providers, key = { it.id }) { provider ->
            ProviderCard(
                provider = provider,
                active = provider.id == vm.settings.activeProviderId,
                onSelect = { vm.setActiveProvider(provider.id) },
                onEdit = { editing = provider },
                onTest = {
                    vm.setActiveProvider(provider.id)
                    vm.testConnection()
                    vm.refreshModels(silent = true)
                },
                onReset = { vm.resetProvider(provider.id) },
                onDelete = { vm.deleteProvider(provider.id) }
            )
        }

        item {
            SectionCard(
                title = "Notes",
                subtitle = "Local models and proxies"
            ) {
                Text(
                    "Ollama defaults to http://127.0.0.1:11434/v1. On a LAN, use the machine's IP " +
                        "(for example http://192.168.1.20:11434/v1). Cleartext HTTP is allowed for local servers; " +
                        "public endpoints should use HTTPS.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }

    editing?.let { provider ->
        ProviderEditorDialog(
            provider = provider,
            onDismiss = { editing = null },
            onSave = {
                vm.saveProvider(it)
                editing = null
                vm.showMessage("${it.name} saved")
            }
        )
    }
}

@Composable
private fun ProviderCard(
    provider: ProviderConfig,
    active: Boolean,
    onSelect: () -> Unit,
    onEdit: () -> Unit,
    onTest: () -> Unit,
    onReset: () -> Unit,
    onDelete: () -> Unit
) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onSelect),
        shape = RoundedCornerShape(16.dp),
        color = if (active) MaterialTheme.colorScheme.primaryContainer
        else MaterialTheme.colorScheme.surface,
        border = BorderStroke(
            1.dp,
            if (active) MaterialTheme.colorScheme.primary
            else MaterialTheme.colorScheme.outlineVariant
        )
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                RadioButton(selected = active, onClick = onSelect)
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = provider.name,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = provider.protocol.label +
                            if (provider.defaultModel.isNotBlank()) " · " + provider.defaultModel else "",
                        style = MaterialTheme.typography.bodySmall,
                        color = if (active) MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.75f)
                        else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            if (provider.baseUrl.isNotBlank()) {
                Text(
                    text = provider.baseUrl,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (active) MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.7f)
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 42.dp, top = 2.dp),
                    maxLines = 1
                )
            }
            if (provider.protocol == Protocol.GATEWAY) {
                Text(
                    text = "Uses the gateway URL and token from Connection",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (active) MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.7f)
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 42.dp, top = 2.dp)
                )
            }
            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                TextButton(onClick = onEdit) { Text("Edit") }
                TextButton(onClick = onTest) { Text("Test") }
                if (provider.builtin) {
                    TextButton(onClick = onReset) { Text("Reset") }
                } else {
                    TextButton(onClick = onDelete) { Text("Delete") }
                }
            }
        }
    }
}

@Composable
private fun ProviderEditorDialog(
    provider: ProviderConfig,
    onDismiss: () -> Unit,
    onSave: (ProviderConfig) -> Unit
) {
    var name by remember(provider.id) { mutableStateOf(provider.name) }
    var protocol by remember(provider.id) { mutableStateOf(provider.protocol) }
    var baseUrl by remember(provider.id) { mutableStateOf(provider.baseUrl) }
    var apiKey by remember(provider.id) { mutableStateOf(provider.apiKey) }
    var defaultModel by remember(provider.id) { mutableStateOf(provider.defaultModel) }
    var chatPath by remember(provider.id) { mutableStateOf(provider.chatPath) }
    var modelsPath by remember(provider.id) { mutableStateOf(provider.modelsPath) }
    var protocolMenu by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Edit " + provider.name) },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 460.dp)
                    .verticalScroll(rememberScrollState())
            ) {
                LabeledField(name, { name = it }, "Display name")
                Spacer(Modifier.height(8.dp))

                Text(
                    "Protocol",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Spacer(Modifier.height(4.dp))
                Box {
                    OutlinedButton(
                        onClick = { protocolMenu = true },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(protocol.label + "  ▼")
                    }
                    DropdownMenu(
                        expanded = protocolMenu,
                        onDismissRequest = { protocolMenu = false }
                    ) {
                        Protocol.entries.forEach { entry ->
                            DropdownMenuItem(
                                text = { Text(entry.label) },
                                onClick = {
                                    protocol = entry
                                    protocolMenu = false
                                }
                            )
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))

                if (protocol != Protocol.GATEWAY) {
                    LabeledField(
                        value = baseUrl,
                        onValueChange = { baseUrl = it },
                        label = "Base URL",
                        placeholder = "https://api.example.com/v1",
                        keyboardType = KeyboardType.Uri
                    )
                    Spacer(Modifier.height(8.dp))
                    LabeledField(
                        value = apiKey,
                        onValueChange = { apiKey = it },
                        label = "API key",
                        password = true,
                        supportingText = "Stored locally. Leave empty for local servers without auth."
                    )
                    Spacer(Modifier.height(8.dp))
                } else {
                    Text(
                        "The Sentient Gateway URL and token come from the Connection screen.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.height(8.dp))
                }

                LabeledField(
                    value = defaultModel,
                    onValueChange = { defaultModel = it },
                    label = "Default model",
                    placeholder = "gpt-4o-mini"
                )
                Spacer(Modifier.height(8.dp))
                LabeledField(
                    value = chatPath,
                    onValueChange = { chatPath = it },
                    label = "Chat path",
                    placeholder = "/chat/completions"
                )
                Spacer(Modifier.height(8.dp))
                LabeledField(
                    value = modelsPath,
                    onValueChange = { modelsPath = it },
                    label = "Models path",
                    placeholder = "/models"
                )
                if (protocol == Protocol.GEMINI) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        "Gemini paths are built automatically: /v1beta/models/{model}:streamGenerateContent.",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    onSave(
                        provider.copy(
                            name = name.trim().ifBlank { provider.name },
                            protocol = protocol,
                            baseUrl = baseUrl.trim().trimEnd('/'),
                            apiKey = apiKey.trim(),
                            defaultModel = defaultModel.trim(),
                            chatPath = chatPath.trim().ifBlank { provider.chatPath },
                            modelsPath = modelsPath.trim().ifBlank { provider.modelsPath }
                        )
                    )
                }
            ) { Text("Save") }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        }
    )
}
