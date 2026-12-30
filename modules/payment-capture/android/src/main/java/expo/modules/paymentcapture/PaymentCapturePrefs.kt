package expo.modules.paymentcapture

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

data class CaptureDiagnosticsState(
    val listenerConnected: Boolean,
    val lastConnectedAt: Long?,
    val lastEventAt: Long?,
    val lastPackage: String?,
    val lastError: String?,
    val maskedNotificationsCount: Int,
    val droppedOtpCount: Int,
    val droppedChatCount: Int,
    val droppedDedupCount: Int,
)

/**
 * Lightweight SharedPreferences store for runtime configuration snapshots and privacy-safe
 * diagnostic counters. Never stores raw chat or OTP payloads.
 */
object PaymentCapturePrefs {
    private const val PREFS_NAME = "payment_capture_prefs"
    private const val KEY_RUNTIME_CONFIG = "runtime_config"
    private const val KEY_LISTENER_CONNECTED = "listener_connected"
    private const val KEY_LAST_CONNECTED_AT = "last_connected_at"
    private const val KEY_LAST_EVENT_AT = "last_event_at"
    private const val KEY_LAST_PACKAGE = "last_package"
    private const val KEY_LAST_ERROR = "last_error"
    private const val KEY_MASKED_COUNT = "masked_notifications_count"
    private const val KEY_OTP_COUNT = "dropped_otp_count"
    private const val KEY_CHAT_COUNT = "dropped_chat_count"
    private const val KEY_DEDUP_COUNT = "dropped_dedup_count"

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun saveRuntimeConfig(context: Context, map: Map<String, Any?>) {
        val json = JSONObject()
        json.put("enabled", map["enabled"] == true)
        json.put("notificationQuickConfirm", map["notificationQuickConfirm"] == true)

        val pkgArr = JSONArray()
        val rawPkgs = map["enabledPackages"] as? List<*>
        if (rawPkgs != null) {
            rawPkgs.filterIsInstance<String>().forEach { pkgArr.put(it) }
        } else {
            PackageCatalog.DEFAULT_ENABLED_PACKAGES.forEach { pkgArr.put(it) }
        }
        json.put("enabledPackages", pkgArr)

        val accArr = JSONArray()
        (map["accounts"] as? List<*>)?.forEach { item ->
            val m = item as? Map<*, *> ?: return@forEach
            val id = m["id"] as? String ?: return@forEach
            val name = m["name"] as? String ?: return@forEach
            accArr.put(
                JSONObject()
                    .put("id", id)
                    .put("name", name)
                    .put("type", (m["type"] as? String).orEmpty())
                    .put("currency", (m["currency"] as? String) ?: "CNY"),
            )
        }
        json.put("accounts", accArr)

        val mapArr = JSONArray()
        (map["mappings"] as? List<*>)?.forEach { item ->
            val m = item as? Map<*, *> ?: return@forEach
            val kind = m["matchKind"] as? String ?: return@forEach
            val key = m["matchKey"] as? String ?: return@forEach
            val accountId = m["accountId"] as? String ?: return@forEach
            mapArr.put(
                JSONObject()
                    .put("matchKind", kind)
                    .put("institution", (m["institution"] as? String).orEmpty())
                    .put("matchKey", key)
                    .put("accountId", accountId),
            )
        }
        json.put("mappings", mapArr)

        val ruleArr = JSONArray()
        (map["rules"] as? List<*>)?.forEach { item ->
            val m = item as? Map<*, *> ?: return@forEach
            val kw = m["keyword"] as? String ?: return@forEach
            val catId = m["categoryId"] as? String ?: return@forEach
            val obj = JSONObject()
                .put("keyword", kw)
                .put("categoryId", catId)
            val matchType = m["matchType"] as? String
            if (matchType != null) obj.put("matchType", matchType)
            val min = (m["amountMin"] as? Number)?.toLong()
            if (min != null) obj.put("amountMin", min)
            val max = (m["amountMax"] as? Number)?.toLong()
            if (max != null) obj.put("amountMax", max)
            ruleArr.put(obj)
        }
        json.put("rules", ruleArr)

        prefs(context).edit().putString(KEY_RUNTIME_CONFIG, json.toString()).apply()
    }

    fun loadRuntimeConfig(context: Context): RuntimeConfigSnapshot {
        val raw = prefs(context).getString(KEY_RUNTIME_CONFIG, null) ?: return RuntimeConfigSnapshot()
        return try {
            val json = JSONObject(raw)
            val enabled = json.optBoolean("enabled", false)
            val quickConfirm = json.optBoolean("notificationQuickConfirm", false)
            val pkgArr = json.optJSONArray("enabledPackages")
            val enabledPackages = if (pkgArr != null) {
                buildSet {
                    for (i in 0 until pkgArr.length()) {
                        val pkg = pkgArr.optString(i)
                        if (pkg.isNotBlank()) add(pkg)
                    }
                }
            } else {
                PackageCatalog.DEFAULT_ENABLED_PACKAGES
            }

            val accounts = buildList {
                val arr = json.optJSONArray("accounts") ?: return@buildList
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val id = o.optString("id")
                    val name = o.optString("name")
                    if (id.isNotBlank() && name.isNotBlank()) {
                        add(AccountSnapshot(id, name, o.optString("type"), o.optString("currency", "CNY")))
                    }
                }
            }
            val mappings = buildList {
                val arr = json.optJSONArray("mappings") ?: return@buildList
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val kind = o.optString("matchKind")
                    val key = o.optString("matchKey")
                    val accountId = o.optString("accountId")
                    if (kind.isNotBlank() && key.isNotBlank() && accountId.isNotBlank()) {
                        add(AccountMappingSnapshot(kind, o.optString("institution"), key, accountId))
                    }
                }
            }
            val rules = buildList {
                val arr = json.optJSONArray("rules") ?: return@buildList
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val kw = o.optString("keyword")
                    val catId = o.optString("categoryId")
                    if (kw.isNotBlank() && catId.isNotBlank()) {
                        val matchType = if (o.has("matchType") && !o.isNull("matchType")) o.optString("matchType") else null
                        val min = if (o.has("amountMin") && !o.isNull("amountMin")) o.optLong("amountMin") else null
                        val max = if (o.has("amountMax") && !o.isNull("amountMax")) o.optLong("amountMax") else null
                        add(RuleSnapshot(kw, matchType, min, max, catId))
                    }
                }
            }
            RuntimeConfigSnapshot(
                enabled = enabled,
                enabledPackages = enabledPackages,
                notificationQuickConfirm = quickConfirm,
                accounts = accounts,
                mappings = mappings,
                rules = rules,
            )
        } catch (_: Exception) {
            RuntimeConfigSnapshot()
        }
    }

    fun setListenerConnected(context: Context, connected: Boolean, nowMs: Long = System.currentTimeMillis()) {
        val editor = prefs(context).edit().putBoolean(KEY_LISTENER_CONNECTED, connected)
        if (connected) editor.putLong(KEY_LAST_CONNECTED_AT, nowMs)
        editor.apply()
    }

    fun recordAcceptedEvent(context: Context, packageName: String, nowMs: Long = System.currentTimeMillis()) {
        prefs(context).edit()
            .putLong(KEY_LAST_EVENT_AT, nowMs)
            .putString(KEY_LAST_PACKAGE, packageName)
            .remove(KEY_LAST_ERROR)
            .apply()
    }

    fun recordError(context: Context, message: String) {
        prefs(context).edit().putString(KEY_LAST_ERROR, message.take(180)).apply()
    }

    fun incrementMasked(context: Context) = incrementCounter(context, KEY_MASKED_COUNT)
    fun incrementOtp(context: Context) = incrementCounter(context, KEY_OTP_COUNT)
    fun incrementChat(context: Context) = incrementCounter(context, KEY_CHAT_COUNT)
    fun incrementDedup(context: Context) = incrementCounter(context, KEY_DEDUP_COUNT)

    private fun incrementCounter(context: Context, key: String) {
        val sp = prefs(context)
        sp.edit().putInt(key, sp.getInt(key, 0) + 1).apply()
    }

    fun getDiagnostics(context: Context): CaptureDiagnosticsState {
        val sp = prefs(context)
        val lastConnected = sp.getLong(KEY_LAST_CONNECTED_AT, 0L).takeIf { it > 0L }
        val lastEvent = sp.getLong(KEY_LAST_EVENT_AT, 0L).takeIf { it > 0L }
        return CaptureDiagnosticsState(
            listenerConnected = sp.getBoolean(KEY_LISTENER_CONNECTED, false),
            lastConnectedAt = lastConnected,
            lastEventAt = lastEvent,
            lastPackage = sp.getString(KEY_LAST_PACKAGE, null),
            lastError = sp.getString(KEY_LAST_ERROR, null),
            maskedNotificationsCount = sp.getInt(KEY_MASKED_COUNT, 0),
            droppedOtpCount = sp.getInt(KEY_OTP_COUNT, 0),
            droppedChatCount = sp.getInt(KEY_CHAT_COUNT, 0),
            droppedDedupCount = sp.getInt(KEY_DEDUP_COUNT, 0),
        )
    }
}
