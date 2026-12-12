package com.sentient.soul.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import androidx.core.app.NotificationCompat
import com.sentient.soul.network.GatewayClient
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class SoulBridgeService : Service() {
    private val scope = CoroutineScope(Dispatchers.IO + Job())
    private var workerJob: Job? = null

    companion object {
        const val CHANNEL_ID = "soul_bridge_channel"
        const val NOTIF_ID = 4041
        @Volatile var isRunning: Boolean = false
        @Volatile var lastSyncStatus: String = "Stopped"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notif = buildNotification("SOUL Bluetooth Bridge active")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(NOTIF_ID, notif)
        }
        isRunning = true

        val prefs = getSharedPreferences("soul_prefs", MODE_PRIVATE)
        val client = GatewayClient(
            getBaseUrl = { prefs.getString("gateway_url", "https://ai-gateway.shashikantkashyap900.workers.dev") ?: "" },
            getToken = { prefs.getString("gateway_token", "") ?: "" }
        )
        val bt = BluetoothBridgeManager(applicationContext)
        val bridgeId = "android-${Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "phone"}"

        workerJob?.cancel()
        workerJob = scope.launch {
            var tick = 0
            while (isActive) {
                runCatching {
                    val tok = prefs.getString("gateway_token", "") ?: ""
                    if (tok.isNotBlank()) {
                        if (tick % 6 == 0) {
                            val devs = bt.listPairedAndDiscovered()
                            client.registerBridge(bridgeId, Build.MODEL ?: "Android Bridge", devs)
                            lastSyncStatus = "Synced ${devs.size} BT device(s)"
                        }
                        val cmds = client.pollCommands(bridgeId)
                        for (c in cmds) {
                            val (ok, msg, connState) = bt.executeCommand(c)
                            client.reportCommandResult(
                                cmdId = c.id,
                                ok = ok,
                                evidence = if (ok) msg else null,
                                error = if (ok) null else msg,
                                connected = connState
                            )
                            lastSyncStatus = if (ok) "OK: ${c.command}" else "Err: $msg"
                        }
                    } else {
                        lastSyncStatus = "Set Gateway Token in Settings"
                    }
                }.onFailure { err ->
                    lastSyncStatus = "Retry: ${err.message}"
                }
                tick += 1
                delay(4000)
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        lastSyncStatus = "Stopped"
        workerJob?.cancel()
        super.onDestroy()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                CHANNEL_ID,
                "SOUL Local Bridge",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(ch)
        }
    }

    private fun buildNotification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("SOUL Companion Bridge")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
}
