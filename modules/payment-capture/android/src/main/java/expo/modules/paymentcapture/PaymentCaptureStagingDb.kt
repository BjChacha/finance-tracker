package expo.modules.paymentcapture

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import java.util.UUID
import kotlin.math.abs

data class StagingUpsertResult(
    val event: StagedCaptureEvent,
    val merged: Boolean,
)

/**
 * Independent WAL staging SQLite DB (`payment_capture_staging.db`).
 * NEVER opens or writes `finance.db` from Kotlin!
 */
class PaymentCaptureStagingDb private constructor(context: Context) :
    SQLiteOpenHelper(context.applicationContext, DB_NAME, null, DB_VERSION) {

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS $TABLE_STAGED (
              id TEXT PRIMARY KEY NOT NULL,
              notification_id INTEGER NOT NULL,
              status TEXT NOT NULL,
              source_package TEXT NOT NULL,
              channel_group TEXT NOT NULL,
              channel_label TEXT NOT NULL,
              source_channels_json TEXT NOT NULL,
              occurred_at INTEGER NOT NULL,
              amount_cents INTEGER NOT NULL,
              currency TEXT NOT NULL,
              direction TEXT NOT NULL,
              merchant TEXT,
              institution TEXT,
              card_last4 TEXT,
              wallet_hint TEXT,
              confidence TEXT NOT NULL,
              raw_preview TEXT NOT NULL,
              matched_account_id TEXT,
              matched_category_id TEXT,
              drained INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL
            )
            """.trimIndent(),
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_staged_merge ON $TABLE_STAGED (status, amount_cents, currency, direction, occurred_at)",
        )
        db.execSQL(
            "CREATE INDEX IF NOT EXISTS idx_staged_drained ON $TABLE_STAGED (drained, occurred_at)",
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        // Fresh schema; keep existing table intact if future versions add columns.
    }

    fun upsertWithMerge(
        parsed: ParsedPaymentEvent,
        config: RuntimeConfigSnapshot,
        nowMs: Long = System.currentTimeMillis(),
    ): StagingUpsertResult {
        val db = writableDatabase
        db.beginTransaction()
        try {
            val minTime = parsed.occurredAt - PaymentCaptureMerger.MERGE_WINDOW_MS
            val maxTime = parsed.occurredAt + PaymentCaptureMerger.MERGE_WINDOW_MS
            val candidates = mutableListOf<StagedCaptureEvent>()
            db.rawQuery(
                """
                SELECT * FROM $TABLE_STAGED
                WHERE status IN ('pending', 'deferred')
                  AND amount_cents = ?
                  AND currency = ?
                  AND direction = ?
                  AND occurred_at BETWEEN ? AND ?
                ORDER BY updated_at DESC
                """.trimIndent(),
                arrayOf(
                    parsed.amountCents.toString(),
                    parsed.currency,
                    parsed.direction,
                    minTime.toString(),
                    maxTime.toString(),
                ),
            ).use { cursor ->
                while (cursor.moveToNext()) {
                    candidates.add(cursor.toStagedEvent())
                }
            }

            val mergeTarget = candidates.firstOrNull { PaymentCaptureMerger.canMerge(it, parsed) }
            val result = if (mergeTarget != null) {
                val merged = PaymentCaptureMerger.merge(mergeTarget, parsed, nowMs)
                val rematch = CaptureSnapshotMatcher.match(
                    merchant = merged.merchant,
                    institution = merged.institution,
                    cardLast4 = merged.cardLast4,
                    walletHint = merged.walletHint,
                    direction = merged.direction,
                    amountCents = merged.amountCents,
                    config = config,
                )
                val enriched = merged.copy(
                    matchedAccountId = rematch.matchedAccountId ?: merged.matchedAccountId,
                    matchedCategoryId = rematch.matchedCategoryId ?: merged.matchedCategoryId,
                )
                db.update(TABLE_STAGED, enriched.toContentValues(), "id = ?", arrayOf(enriched.id))
                StagingUpsertResult(enriched, merged = true)
            } else {
                val match = CaptureSnapshotMatcher.match(parsed, config)
                val id = UUID.randomUUID().toString()
                val notificationId = abs(id.hashCode()).let { if (it == 0) 1001 else (it % 1_000_000) + 10_000 }
                val fresh = StagedCaptureEvent(
                    id = id,
                    notificationId = notificationId,
                    status = CaptureStatus.PENDING,
                    sourcePackage = parsed.sourcePackage,
                    channelGroup = parsed.channelGroup,
                    channelLabel = parsed.channelLabel,
                    sourceChannels = listOf(parsed.sourceToken),
                    occurredAt = parsed.occurredAt,
                    amountCents = parsed.amountCents,
                    currency = parsed.currency,
                    direction = parsed.direction,
                    merchant = parsed.merchant,
                    institution = parsed.institution,
                    cardLast4 = parsed.cardLast4,
                    walletHint = parsed.walletHint,
                    confidence = parsed.confidence,
                    rawPreview = parsed.rawPreview,
                    matchedAccountId = match.matchedAccountId,
                    matchedCategoryId = match.matchedCategoryId,
                    drained = false,
                    createdAt = nowMs,
                    updatedAt = nowMs,
                )
                db.insertOrThrow(TABLE_STAGED, null, fresh.toContentValues())
                StagingUpsertResult(fresh, merged = false)
            }

            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    fun getById(id: String): StagedCaptureEvent? {
        readableDatabase.rawQuery(
            "SELECT * FROM $TABLE_STAGED WHERE id = ? LIMIT 1",
            arrayOf(id),
        ).use { cursor ->
            return if (cursor.moveToFirst()) cursor.toStagedEvent() else null
        }
    }

    fun updateStatus(id: String, status: String, nowMs: Long = System.currentTimeMillis()): StagedCaptureEvent? {
        val db = writableDatabase
        val values = ContentValues().apply {
            put("status", status)
            put("drained", 0)
            put("updated_at", nowMs)
        }
        val rows = db.update(TABLE_STAGED, values, "id = ?", arrayOf(id))
        return if (rows > 0) getById(id) else null
    }

    fun getUndrainedEvents(limit: Int = 100): List<StagedCaptureEvent> {
        val out = mutableListOf<StagedCaptureEvent>()
        readableDatabase.rawQuery(
            "SELECT * FROM $TABLE_STAGED WHERE drained = 0 ORDER BY occurred_at ASC LIMIT ?",
            arrayOf(limit.toString()),
        ).use { cursor ->
            while (cursor.moveToNext()) {
                out.add(cursor.toStagedEvent())
            }
        }
        return out
    }

    fun ackDrained(ids: List<String>): Int {
        if (ids.isEmpty()) return 0
        val db = writableDatabase
        var updated = 0
        db.beginTransaction()
        try {
            val values = ContentValues().apply { put("drained", 1) }
            for (chunk in ids.chunked(200)) {
                val placeholders = chunk.joinToString(",") { "?" }
                updated += db.update(TABLE_STAGED, values, "id IN ($placeholders)", chunk.toTypedArray())
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        return updated
    }

    fun countUndrained(): Int {
        readableDatabase.rawQuery("SELECT COUNT(*) FROM $TABLE_STAGED WHERE drained = 0", null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    fun pruneOld(nowMs: Long = System.currentTimeMillis()) {
        val cutoff = nowMs - 30L * 24 * 60 * 60 * 1000
        writableDatabase.delete(
            TABLE_STAGED,
            "drained = 1 AND updated_at < ?",
            arrayOf(cutoff.toString()),
        )
    }

    private fun StagedCaptureEvent.toContentValues(): ContentValues = ContentValues().apply {
        put("id", id)
        put("notification_id", notificationId)
        put("status", status)
        put("source_package", sourcePackage)
        put("channel_group", channelGroup)
        put("channel_label", channelLabel)
        put("source_channels_json", JSONArray(sourceChannels).toString())
        put("occurred_at", occurredAt)
        put("amount_cents", amountCents)
        put("currency", currency)
        put("direction", direction)
        put("merchant", merchant)
        put("institution", institution)
        put("card_last4", cardLast4)
        put("wallet_hint", walletHint)
        put("confidence", confidence)
        put("raw_preview", rawPreview)
        put("matched_account_id", matchedAccountId)
        put("matched_category_id", matchedCategoryId)
        put("drained", if (drained) 1 else 0)
        put("created_at", createdAt)
        put("updated_at", updatedAt)
    }

    private fun Cursor.toStagedEvent(): StagedCaptureEvent {
        val channelsJson = getString(getColumnIndexOrThrow("source_channels_json"))
        val channels = try {
            val arr = JSONArray(channelsJson)
            buildList {
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i)
                    if (s.isNotBlank()) add(s)
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
        return StagedCaptureEvent(
            id = getString(getColumnIndexOrThrow("id")),
            notificationId = getInt(getColumnIndexOrThrow("notification_id")),
            status = getString(getColumnIndexOrThrow("status")),
            sourcePackage = getString(getColumnIndexOrThrow("source_package")),
            channelGroup = getString(getColumnIndexOrThrow("channel_group")),
            channelLabel = getString(getColumnIndexOrThrow("channel_label")),
            sourceChannels = channels,
            occurredAt = getLong(getColumnIndexOrThrow("occurred_at")),
            amountCents = getLong(getColumnIndexOrThrow("amount_cents")),
            currency = getString(getColumnIndexOrThrow("currency")),
            direction = getString(getColumnIndexOrThrow("direction")),
            merchant = getNullableString("merchant"),
            institution = getNullableString("institution"),
            cardLast4 = getNullableString("card_last4"),
            walletHint = getNullableString("wallet_hint"),
            confidence = getString(getColumnIndexOrThrow("confidence")),
            rawPreview = getString(getColumnIndexOrThrow("raw_preview")),
            matchedAccountId = getNullableString("matched_account_id"),
            matchedCategoryId = getNullableString("matched_category_id"),
            drained = getInt(getColumnIndexOrThrow("drained")) == 1,
            createdAt = getLong(getColumnIndexOrThrow("created_at")),
            updatedAt = getLong(getColumnIndexOrThrow("updated_at")),
        )
    }

    private fun Cursor.getNullableString(column: String): String? {
        val idx = getColumnIndexOrThrow(column)
        return if (isNull(idx)) null else getString(idx)
    }

    companion object {
        const val DB_NAME = "payment_capture_staging.db"
        const val DB_VERSION = 1
        private const val TABLE_STAGED = "staged_events"

        @Volatile
        private var instance: PaymentCaptureStagingDb? = null

        fun getInstance(context: Context): PaymentCaptureStagingDb =
            instance ?: synchronized(this) {
                instance ?: PaymentCaptureStagingDb(context).also { instance = it }
            }
    }
}
