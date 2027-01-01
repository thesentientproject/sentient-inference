package com.sentient.operator.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.filled.AddComment
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.RecordVoiceOver
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Timeline
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.sentient.operator.R
import com.sentient.operator.ui.screens.AboutScreen
import com.sentient.operator.ui.screens.ActivityScreen
import com.sentient.operator.ui.screens.ChatScreen
import com.sentient.operator.ui.screens.ConnectionScreen
import com.sentient.operator.ui.screens.GenerationScreen
import com.sentient.operator.ui.screens.MemoryScreen
import com.sentient.operator.ui.screens.ProvidersScreen
import com.sentient.operator.ui.screens.VoiceScreen
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class Screen(val label: String) {
    CHAT("New task"),
    CONNECTION("Connection"),
    PROVIDERS("Providers"),
    GENERATION("Generation"),
    VOICE("Voice"),
    MEMORY("Memory"),
    ACTIVITY("Activity"),
    ABOUT("About")
}

private val Screen.icon: ImageVector
    get() = when (this) {
        Screen.CHAT -> Icons.AutoMirrored.Filled.Chat
        Screen.CONNECTION -> Icons.Filled.Settings
        Screen.PROVIDERS -> Icons.Filled.Hub
        Screen.GENERATION -> Icons.Filled.Tune
        Screen.VOICE -> Icons.Filled.RecordVoiceOver
        Screen.MEMORY -> Icons.Filled.Psychology
        Screen.ACTIVITY -> Icons.Filled.Timeline
        Screen.ABOUT -> Icons.Filled.Info
    }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppRoot(vm: AppViewModel) {
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val scope = rememberCoroutineScope()
    var screenName by rememberSaveable { mutableStateOf(Screen.CHAT.name) }
    val current = runCatching { Screen.valueOf(screenName) }.getOrDefault(Screen.CHAT)

    val snackbarHostState = remember { SnackbarHostState() }
    LaunchedEffect(vm.snackbar) {
        vm.snackbar?.let { message ->
            snackbarHostState.showSnackbar(message)
            vm.consumeSnackbar()
        }
    }

    var showLoading by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        delay(1100)
        showLoading = false
    }

    fun navigate(screen: Screen) {
        screenName = screen.name
        scope.launch { drawerState.close() }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        ModalNavigationDrawer(
            drawerState = drawerState,
            drawerContent = {
                ModalDrawerSheet {
                    Column(modifier = Modifier.fillMaxHeight()) {
                        Row(
                            modifier = Modifier.padding(20.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Surface(
                                shape = CircleShape,
                                color = MaterialTheme.colorScheme.primaryContainer,
                                modifier = Modifier.size(46.dp)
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
                            Spacer(Modifier.width(12.dp))
                            Column {
                                Text(
                                    "Sentient AI",
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    vm.activeProvider().name + " · Kotlin",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                        HorizontalDivider()
                        Spacer(Modifier.size(8.dp))
                        Screen.entries.forEach { screen ->
                            NavigationDrawerItem(
                                label = { Text(screen.label) },
                                selected = current == screen,
                                onClick = { navigate(screen) },
                                icon = { Icon(screen.icon, contentDescription = null) },
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 2.dp)
                            )
                        }
                        Spacer(Modifier.weight(1f))
                        HorizontalDivider()
                        Column(modifier = Modifier.padding(20.dp)) {
                            Text(
                                "Sentient AI 2.1.0",
                                style = MaterialTheme.typography.bodySmall
                            )
                            Text(
                                "Kotlin · Jetpack Compose",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            Spacer(Modifier.size(6.dp))
                            Text(
                                vm.settings.gatewayUrl,
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        ) {
            Scaffold(
                containerColor = MaterialTheme.colorScheme.background,
                topBar = {
                    TopAppBar(
                        colors = TopAppBarDefaults.topAppBarColors(
                            containerColor = MaterialTheme.colorScheme.background
                        ),
                        navigationIcon = {
                            IconButton(onClick = { scope.launch { drawerState.open() } }) {
                                Icon(Icons.Filled.Menu, contentDescription = "Open menu")
                            }
                        },
                        title = {
                            Column {
                                Text(
                                    current.label,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold
                                )
                                Text(
                                    if (current == Screen.CHAT) {
                                        vm.activeProvider().name + " · " + vm.currentModelId()
                                    } else {
                                        "Sentient AI"
                                    },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    maxLines = 1
                                )
                            }
                        },
                        actions = {
                            StatusPill(vm)
                            if (current == Screen.CHAT) {
                                IconButton(onClick = { vm.newChat() }) {
                                    Icon(Icons.Filled.AddComment, contentDescription = "New chat")
                                }
                            }
                        }
                    )
                },
                snackbarHost = { SnackbarHost(snackbarHostState) }
            ) { innerPadding ->
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(innerPadding)
                ) {
                    when (current) {
                        Screen.CHAT -> ChatScreen(
                            vm = vm,
                            onOpenProviders = { navigate(Screen.PROVIDERS) }
                        )
                        Screen.CONNECTION -> ConnectionScreen(vm)
                        Screen.PROVIDERS -> ProvidersScreen(vm)
                        Screen.GENERATION -> GenerationScreen(vm)
                        Screen.VOICE -> VoiceScreen(vm)
                        Screen.MEMORY -> MemoryScreen(vm)
                        Screen.ACTIVITY -> ActivityScreen(vm)
                        Screen.ABOUT -> AboutScreen(vm)
                    }
                }
            }
        }

        val approval = vm.pendingApproval
        if (approval != null) {
            ModalBottomSheet(
                onDismissRequest = { if (!vm.approvalBusy) vm.dismissPendingApproval() }
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        "Approval Required",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        "Tool: ${approval.tool}  ·  Risk: ${approval.risk}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.secondary
                    )
                    if (approval.reason.isNotBlank()) {
                        Text(
                            approval.reason,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    if (approval.argsPreview.isNotBlank()) {
                        Surface(
                            modifier = Modifier.fillMaxWidth(),
                            shape = MaterialTheme.shapes.small,
                            color = MaterialTheme.colorScheme.surfaceVariant
                        ) {
                            Text(
                                approval.argsPreview.take(600),
                                style = MaterialTheme.typography.bodySmall,
                                fontFamily = FontFamily.Monospace,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        OutlinedButton(
                            onClick = { vm.resolvePendingApproval("deny") },
                            enabled = !vm.approvalBusy,
                            modifier = Modifier.weight(1f)
                        ) { Text("Deny") }
                        Button(
                            onClick = { vm.resolvePendingApproval("approve") },
                            enabled = !vm.approvalBusy,
                            colors = ButtonDefaults.buttonColors(
                                containerColor = MaterialTheme.colorScheme.primary
                            ),
                            modifier = Modifier.weight(1f)
                        ) {
                            if (vm.approvalBusy) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                            } else {
                                Text("Approve")
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }
        }

        AnimatedVisibility(
            visible = showLoading,
            enter = fadeIn(),
            exit = fadeOut()
        ) {
            LoadingScreen()
        }
    }
}

@Composable
private fun StatusPill(vm: AppViewModel) {
    val (label, container, content) = when {
        vm.isStreaming -> Triple(
            "streaming",
            MaterialTheme.colorScheme.secondaryContainer,
            MaterialTheme.colorScheme.onSecondaryContainer
        )
        vm.connection.checked && vm.connection.ok -> Triple(
            "online",
            MaterialTheme.colorScheme.primaryContainer,
            MaterialTheme.colorScheme.onPrimaryContainer
        )
        vm.hasGatewayToken() -> Triple(
            "ready",
            MaterialTheme.colorScheme.surfaceVariant,
            MaterialTheme.colorScheme.onSurfaceVariant
        )
        else -> Triple(
            "setup",
            MaterialTheme.colorScheme.errorContainer,
            MaterialTheme.colorScheme.onErrorContainer
        )
    }
    Surface(
        shape = CircleShape,
        color = container,
        modifier = Modifier.padding(end = 4.dp)
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = content,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp)
        )
    }
}
