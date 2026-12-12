package com.sentient.soul.rn

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.facebook.react.bridge.*

class SoulBluetoothModule(private val reactCtx: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactCtx) {

    override fun getName(): String = "SoulBluetooth"

    private val btManager get() = reactCtx.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = btManager?.adapter
    private val discovered = LinkedHashMap<String, WritableMap>()

    @SuppressLint("HardwareIds")
    @ReactMethod
    fun getBridgeId(promise: Promise) {
        val androidId = Settings.Secure.getString(reactCtx.contentResolver, Settings.Secure.ANDROID_ID) ?: "phone"
        promise.resolve("android-rn-$androidId")
    }

    @ReactMethod
    fun getServiceState(promise: Promise) {
        val out = Arguments.createMap().apply {
            putBoolean("running", SoulBridgeService.isRunning)
            putString("status", SoulBridgeService.lastStatus)
            putBoolean("bluetoothEnabled", adapter?.isEnabled == true)
        }
        promise.resolve(out)
    }

    @ReactMethod
    fun startBridgeService(gatewayUrl: String, token: String, promise: Promise) {
        val prefs = reactCtx.getSharedPreferences("soul_rn_prefs", Context.MODE_PRIVATE)
        prefs.edit()
            .putString("gateway_url", gatewayUrl)
            .putString("gateway_token", token)
            .apply()
        val intent = Intent(reactCtx, SoulBridgeService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            reactCtx.startForegroundService(intent)
        } else {
            reactCtx.startService(intent)
        }
        promise.resolve(true)
    }

    @ReactMethod
    fun stopBridgeService(promise: Promise) {
        reactCtx.stopService(Intent(reactCtx, SoulBridgeService::class.java))
        promise.resolve(true)
    }

    @SuppressLint("MissingPermission")
    @ReactMethod
    fun listPairedDevices(promise: Promise) {
        try {
            val arr = Arguments.createArray()
            val bt = adapter
            if (bt != null) {
                for (dev in bt.bondedDevices.orEmpty()) {
                    arr.pushMap(buildDeviceMap(dev, null, emptyList()))
                }
            }
            for ((_, m) in discovered) {
                arr.pushMap(Arguments.createMap().apply { merge(m) })
            }
            promise.resolve(arr)
        } catch (e: Exception) {
            promise.reject("BT_LIST_ERR", e.message, e)
        }
    }

    @SuppressLint("MissingPermission")
    @ReactMethod
    fun scanBleDevices(durationMs: Int, promise: Promise) {
        val scanner = adapter?.bluetoothLeScanner
        if (scanner == null) {
            listPairedDevices(promise)
            return
        }
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val dev = result.device ?: return
                val id = "bt-${dev.address.replace(":", "").lowercase()}"
                val svcs = result.scanRecord?.serviceUuids?.map { it.uuid.toString() } ?: emptyList()
                discovered[id] = buildDeviceMap(dev, result.rssi, svcs)
            }
        }
        try {
            scanner.startScan(cb)
            Handler(Looper.getMainLooper()).postDelayed({
                runCatching { scanner.stopScan(cb) }
                listPairedDevices(promise)
            }, durationMs.coerceIn(1500, 8000).toLong())
        } catch (e: Exception) {
            promise.reject("BT_SCAN_ERR", e.message, e)
        }
    }

    @SuppressLint("MissingPermission")
    @ReactMethod
    fun connectGattDevice(address: String, promise: Promise) {
        val dev = adapter?.getRemoteDevice(address)
        if (dev == null) {
            promise.reject("BT_ADDR", "Device not found")
            return
        }
        var settled = false
        val cb = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    gatt.discoverServices()
                } else if (!settled && newState == BluetoothProfile.STATE_DISCONNECTED) {
                    settled = true
                    runCatching { gatt.close() }
                    promise.reject("GATT_DISC", "Disconnected (status=$status)")
                }
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                if (settled) return
                settled = true
                val out = Arguments.createMap().apply {
                    putBoolean("ok", status == BluetoothGatt.GATT_SUCCESS)
                    putInt("servicesCount", gatt.services.size)
                }
                promise.resolve(out)
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            dev.connectGatt(reactCtx, false, cb, BluetoothDevice.TRANSPORT_LE)
        } else {
            dev.connectGatt(reactCtx, false, cb)
        }
    }

    @SuppressLint("MissingPermission")
    private fun buildDeviceMap(dev: BluetoothDevice, rssi: Int?, svcs: List<String>): WritableMap {
        val isLe = dev.type == BluetoothDevice.DEVICE_TYPE_LE || dev.type == BluetoothDevice.DEVICE_TYPE_DUAL
        val connected = runCatching {
            val m = dev.javaClass.getMethod("isConnected")
            (m.invoke(dev) as? Boolean) == true
        }.getOrDefault(false)
        return Arguments.createMap().apply {
            putString("id", "bt-${dev.address.replace(":", "").lowercase()}")
            putString("address", dev.address)
            putString("alias", dev.name ?: dev.address)
            putString("transport", if (isLe) "ble" else "classic")
            putBoolean("paired", dev.bondState == BluetoothDevice.BOND_BONDED)
            putBoolean("connected", connected)
            if (rssi != null) putInt("rssi", rssi)
            putArray("supportedServices", Arguments.fromList(svcs))
            putArray(
                "supportedCommands",
                Arguments.fromList(
                    if (isLe) listOf("status", "connect", "disconnect", "gatt_discover")
                    else listOf("status")
                )
            )
            putArray(
                "limitations",
                Arguments.fromList(
                    if (isLe) listOf("Standard BLE GATT only")
                    else listOf("Classic Bluetooth paired status only; proprietary ANC requires vendor app")
                )
            )
        }
    }
}
