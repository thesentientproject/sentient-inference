package com.sentient.soul.data

import org.json.JSONObject

data class ChatMsg(
    val id: String,
    val role: String,
    val content: String,
    val reasoning: String = "",
    val meta: String = ""
)

data class SoulStepModel(
    val id: String,
    val title: String,
    val toolName: String,
    val riskLevel: Int,
    val status: String,
    val evidence: String = "",
    val error: String = ""
)

data class SoulPlanModel(
    val id: String,
    val title: String,
    val goal: String,
    val status: String,
    val summary: String = "",
    val steps: List<SoulStepModel> = emptyList()
)

data class DeviceCapRecord(
    val id: String,
    val alias: String,
    val rawAddress: String,
    val transport: String,
    val paired: Boolean,
    val connected: Boolean,
    val rssi: Int? = null,
    val batteryPct: Int? = null,
    val supportedServices: List<String> = emptyList(),
    val supportedCommands: List<String> = emptyList(),
    val limitations: List<String> = emptyList()
)

data class BridgeCommand(
    val id: String,
    val bridgeId: String,
    val deviceId: String,
    val command: String,
    val args: JSONObject
)

data class GroupUsageStat(
    val name: String,
    val requests: Int,
    val ok: Int,
    val fail: Int,
    val avgLatencyMs: Int
)

data class ProviderAdminItem(
    val id: String,
    val label: String,
    val protocol: String,
    val baseUrl: String,
    val defaultModel: String,
    val hasEnvKey: Boolean,
    val isCustom: Boolean,
    val keyless: Boolean,
    val binding: Boolean,
    val visibleAsFree: Boolean,
    val subscriptionStatus: String,
    val totalKeys: Int,
    val availableKeys: Int,
    val kvKeysCount: Int,
    val liveCatalogModels: Int,
    val lastError: String
)

data class HiddenProviderItem(
    val provider: String,
    val reason: String,
    val detail: String
)

data class FreeScanSummary(
    val scannedAt: String,
    val activeFreeCount: Int,
    val hiddenCount: Int,
    val hiddenProviders: List<HiddenProviderItem>
)

data class GatewayCommandSnapshot(
    val principleName: String,
    val principlePolicy: String,
    val totalRequests: Int,
    val okRequests: Int,
    val failRequests: Int,
    val cacheHits: Int,
    val neuronsToday: Int,
    val neuronsSoftCap: Int,
    val sentinelHealthScore: Int,
    val backupAgeHours: Double?,
    val routingMode: String,
    val maintenanceMode: Boolean,
    val forceAutoMode: Boolean,
    val edgeCacheEnabled: Boolean,
    val semanticCacheEnabled: Boolean,
    val secretRedactionEnabled: Boolean,
    val disabledProviders: List<String>,
    val groupStats: List<GroupUsageStat>,
    val freeScan: FreeScanSummary?,
    val visibleModelsCount: Int
)
