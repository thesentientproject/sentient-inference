package com.sentient.soul.rn

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

class SoulBridgeService : Service() {
    private var exec: ScheduledExecutorService? = null

    companion object {
        const val CHANNEL_ID = "soul_rn_bridge_ch"
        const val NOTIF_ID = 4102
        const val EXTRA_AGENT_TITLE = "agent_title"
        const val EXTRA_AGENT_TEXT = "agent_text"
        const val EXTRA_AGENT_ONLY = "agent_only"
        @Volatile var isRunning = false
        @Volatile var lastStatus = "Stopped"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(CHANNEL_ID, "Sentinel AI Agent & Bridge", NotificationManager.IMPORTANCE_LOW)
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(ch)
        }
    }

    @SuppressLint("HardwareIds")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val agentTitle = intent?.getStringExtra(EXTRA_AGENT_TITLE) ?: "Sentinel AI Active"
        val agentText = intent?.getStringExtra(EXTRA_AGENT_TEXT) ?: "Agent & Bluetooth Bridge running"
        val agentOnly = intent?.getBooleanExtra(EXTRA_AGENT_ONLY, false) == true

        val notif: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(agentTitle)
            .setContentText(agentText)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val fType = if (agentOnly) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            }
            startForeground(NOTIF_ID, notif, fType)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        } else {
            startForeground(NOTIF_ID, notif)
        }
        isRunning = true
        if (agentOnly) {
            lastStatus = agentText
            return START_NOT_STICKY
        }

        val bridgeId = "android-rn-${Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "phone"}"
        exec?.shutdownNow()
        exec = Executors.newSingleThreadScheduledExecutor()
        var tick = 0
        exec?.scheduleWithFixedDelay({
            try {
                val prefs = getSharedPreferences("soul_rn_prefs", MODE_PRIVATE)
                val base = (prefs.getString("gateway_url", "") ?: "").trimEnd('/')
                val tok = prefs.getString("gateway_token", "") ?: ""
                if (base.isEmpty() || tok.isEmpty()) {
                    lastStatus = "Waiting for Token"
                    return@scheduleWithFixedDelay
                }
                if (tick % 6 == 0) {
                    val devs = readPairedJson()
                    val body = JSONObject().apply {
                        put("id", bridgeId)
                        put("bridgeId", bridgeId)
                        put("alias", "${Build.MODEL} (React Native)")
                        put("platform", "android")
                        put("transport", "hybrid")
                        put("connected", true)
                        put("supportedCommands", JSONArray(listOf("status", "paired_list")))
                        put("peripherals", devs)
                    }
                    postJson("$base/v1/bridge/register", tok, body)
                    lastStatus = "Synced ${devs.length()} BT device(s)"
                }
                val poll = getJson("$base/v1/bridge/poll?bridgeId=$bridgeId", tok)
                val cmds = poll.optJSONArray("commands") ?: JSONArray()
                for (i in 0 until cmds.length()) {
                    val cmd = cmds.getJSONObject(i)
                    val cid = cmd.getString("id")
                    val cname = cmd.getString("command")
                    val res = JSONObject().apply {
                        put("cmdId", cid)
                        put("ok", cname == "status" || cname == "paired_list")
                        put("evidence", "Android React Native bridge inspected command=$cname")
                    }
                    postJson("$base/v1/bridge/result", tok, res)
                    lastStatus = "Executed: $cname"
                }
                tick += 1
            } catch (e: Exception) {
                lastStatus = "Retry: ${e.message}"
            }
        }, 0, 5, TimeUnit.SECONDS)

        return START_STICKY
    }

    @SuppressLint("MissingPermission")
    private fun readPairedJson(): JSONArray {
        val arr = JSONArray()
        val mgr = getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter = mgr?.adapter ?: return arr
        for (dev in adapter.bondedDevices.orEmpty()) {
            val isLe = dev.type == 2 || dev.type == 3
            val connected = runCatching {
                (dev.javaClass.getMethod("isConnected").invoke(dev) as? Boolean) == true
            }.getOrDefault(false)
            arr.put(JSONObject().apply {
                put("id", "bt-${dev.address.replace(":", "").lowercase()}")
                put("alias", dev.name ?: dev.address)
                put("platform", "android")
                put("transport", if (isLe) "ble" else "classic")
                put("paired", true)
                put("connected", connected)
                put("supportedCommands", JSONArray(if (isLe) listOf("status", "connect", "disconnect") else listOf("status")))
                put("limitations", JSONArray(listOf("Paired Bluetooth capabilities via Android adapter")))
            })
        }
        return arr
    }

    private fun getJson(urlStr: String, token: String): JSONObject {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 10000
            readTimeout = 10000
            setRequestProperty("Authorization", "Bearer $token")
        }
        return try {
            val txt = conn.inputStream.bufferedReader().readText()
            JSONObject(txt)
        } finally {
            conn.disconnect()
        }
    }

    private fun postJson(urlStr: String, token: String, body: JSONObject) {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10000
            readTimeout = 10000
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Authorization", "Bearer $token")
        }
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body.toString()) }
            conn.inputStream.close()
        } finally {
            conn.disconnect()
        }
    }

    override fun onDestroy() {
        isRunning = false
        lastStatus = "Stopped"
        exec?.shutdownNow()
        super.onDestroy()
    }
}
