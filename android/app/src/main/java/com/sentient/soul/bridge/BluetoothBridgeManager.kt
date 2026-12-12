package com.sentient.soul.bridge

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.os.Build
import com.sentient.soul.data.BridgeCommand
import com.sentient.soul.data.DeviceCapRecord
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID

class BluetoothBridgeManager(private val context: Context) {
    private val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    private val adapter: BluetoothAdapter? get() = manager?.adapter
    private val discoveredBle = LinkedHashMap<String, DeviceCapRecord>()
    private val activeGatts = LinkedHashMap<String, BluetoothGatt>()

    companion object {
        private val BATTERY_SVC: UUID = UUID.fromString("0000180f-0000-1000-8000-00805f9b34fb")
        private val BATTERY_CHAR: UUID = UUID.fromString("00002a19-0000-1000-8000-00805f9b34fb")
    }

    fun isBluetoothReady(): Boolean = adapter?.isEnabled == true

    @SuppressLint("MissingPermission")
    fun listPairedAndDiscovered(): List<DeviceCapRecord> {
        val bt = adapter ?: return emptyList()
        val out = LinkedHashMap<String, DeviceCapRecord>()
        runCatching {
            for (dev in bt.bondedDevices.orEmpty()) {
                val id = devIdFor(dev.address)
                val connected = isClassicOrGattConnected(dev)
                val isLe = dev.type == BluetoothDevice.DEVICE_TYPE_LE || dev.type == BluetoothDevice.DEVICE_TYPE_DUAL
                val cmds = buildList {
                    add("status")
                    if (isLe) {
                        add("connect")
                        add("disconnect")
                        add("gatt_discover")
                        add("gatt_read")
                        add("gatt_write")
                    }
                }
                val limits = buildList {
                    if (!isLe) add("Classic Bluetooth profile connection toggled from Android Settings")
                    add("Proprietary vendor controls require vendor SDK/app")
                }
                out[id] = DeviceCapRecord(
                    id = id,
                    alias = dev.name ?: dev.address,
                    rawAddress = dev.address,
                    transport = if (isLe) "ble" else "classic",
                    paired = true,
                    connected = connected,
                    supportedCommands = cmds,
                    limitations = limits
                )
            }
        }
        discoveredBle.forEach { (id, rec) ->
            if (!out.containsKey(id)) out[id] = rec
        }
        return out.values.toList()
    }

    @SuppressLint("MissingPermission")
    suspend fun scanBle(durationMs: Long = 3500): List<DeviceCapRecord> {
        val scanner = adapter?.bluetoothLeScanner ?: return listPairedAndDiscovered()
        val done = CompletableDeferred<Unit>()
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val dev = result.device ?: return
                val id = devIdFor(dev.address)
                val label = result.scanRecord?.deviceName ?: dev.name ?: dev.address
                val uuids = result.scanRecord?.serviceUuids?.map { it.uuid.toString() } ?: emptyList()
                discoveredBle[id] = DeviceCapRecord(
                    id = id,
                    alias = label,
                    rawAddress = dev.address,
                    transport = "ble",
                    paired = dev.bondState == BluetoothDevice.BOND_BONDED,
                    connected = activeGatts.containsKey(id),
                    rssi = result.rssi,
                    supportedServices = uuids,
                    supportedCommands = listOf("status", "connect", "disconnect", "gatt_discover", "gatt_read", "gatt_write"),
                    limitations = listOf("Standard BLE GATT operations only")
                )
            }
        }
        runCatching { scanner.startScan(cb) }
        withTimeoutOrNull(durationMs) { done.await() }
        runCatching { scanner.stopScan(cb) }
        return listPairedAndDiscovered()
    }

    @SuppressLint("MissingPermission")
    suspend fun executeCommand(cmd: BridgeCommand): Triple<Boolean, String, Boolean?> {
        val devices = listPairedAndDiscovered()
        if (cmd.command == "ble_scan") {
            val found = scanBle()
            return Triple(true, "BLE scan completed: ${found.size} device(s)", null)
        }
        val target = devices.find { it.id == cmd.deviceId }
            ?: return Triple(false, "Device ${cmd.deviceId} not found on Android adapter", null)

        if (cmd.command == "status") {
            val fresh = isClassicOrGattConnectedByAddr(target.rawAddress)
            return Triple(true, "${target.alias} connected=$fresh (${target.transport})", fresh)
        }

        val dev = adapter?.getRemoteDevice(target.rawAddress)
            ?: return Triple(false, "Unable to resolve remote device", null)

        if (cmd.command == "disconnect") {
            activeGatts.remove(target.id)?.let { g ->
                runCatching { g.disconnect(); g.close() }
                return Triple(true, "Disconnected GATT session from ${target.alias}", false)
            }
            return Triple(false, "No active SOUL GATT handle for ${target.alias}; Classic audio disconnect requires system BT panel", null)
        }

        if (cmd.command == "connect" || cmd.command == "gatt_discover" || cmd.command == "gatt_read") {
            return connectAndInspectGatt(target, dev, cmd)
        }

        return Triple(false, "Unsupported command '${cmd.command}' for ${target.alias}", null)
    }

    @SuppressLint("MissingPermission")
    private suspend fun connectAndInspectGatt(
        target: DeviceCapRecord,
        dev: BluetoothDevice,
        cmd: BridgeCommand
    ): Triple<Boolean, String, Boolean?> {
        val deferred = CompletableDeferred<Triple<Boolean, String, Boolean?>>()
        val cb = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    activeGatts[target.id] = gatt
                    gatt.discoverServices()
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    activeGatts.remove(target.id)
                    if (!deferred.isCompleted) {
                        deferred.complete(Triple(false, "GATT disconnected (status=$status)", false))
                    }
                }
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    if (!deferred.isCompleted) deferred.complete(Triple(false, "Service discovery failed ($status)", false))
                    return
                }
                val svcUuids = gatt.services.map { it.uuid.toString() }
                if (cmd.command == "gatt_read") {
                    val svcUuidStr = cmd.args.optString("serviceUuid", BATTERY_SVC.toString())
                    val chUuidStr = cmd.args.optString("charUuid", BATTERY_CHAR.toString())
                    val ch = gatt.getService(runCatching { UUID.fromString(svcUuidStr) }.getOrNull())
                        ?.getCharacteristic(runCatching { UUID.fromString(chUuidStr) }.getOrNull())
                    if (ch == null) {
                        if (!deferred.isCompleted) deferred.complete(Triple(false, "Characteristic $chUuidStr not found", true))
                        return
                    }
                    gatt.readCharacteristic(ch)
                } else {
                    if (!deferred.isCompleted) {
                        deferred.complete(Triple(true, "Connected GATT to ${target.alias}; ${svcUuids.size} services", true))
                    }
                }
            }

            @Suppress("DEPRECATION")
            override fun onCharacteristicRead(gatt: BluetoothGatt, ch: BluetoothGattCharacteristic, status: Int) {
                val raw = ch.value
                val hex = raw?.joinToString("") { "%02x".format(it) } ?: ""
                if (!deferred.isCompleted) {
                    deferred.complete(Triple(status == BluetoothGatt.GATT_SUCCESS, "Read ${ch.uuid} hex=$hex", true))
                }
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            dev.connectGatt(context, false, cb, BluetoothDevice.TRANSPORT_LE)
        } else {
            dev.connectGatt(context, false, cb)
        }
        return withTimeoutOrNull(8000) { deferred.await() }
            ?: Triple(false, "BLE GATT operation timed out for ${target.alias}", null)
    }

    @SuppressLint("MissingPermission")
    private fun isClassicOrGattConnectedByAddr(addr: String): Boolean {
        val bt = adapter ?: return false
        val dev = bt.bondedDevices.orEmpty().find { it.address == addr } ?: return false
        return isClassicOrGattConnected(dev)
    }

    private fun isClassicOrGattConnected(dev: BluetoothDevice): Boolean {
        if (activeGatts.containsKey(devIdFor(dev.address))) return true
        return runCatching {
            val m = dev.javaClass.getMethod("isConnected")
            (m.invoke(dev) as? Boolean) == true
        }.getOrDefault(false)
    }

    private fun devIdFor(address: String): String =
        "bt-${address.replace(":", "").lowercase()}"
}
