package expo.modules.paymentcapture

import kotlin.math.abs

/**
 * Tier-A cross-channel merge rules (pure Kotlin, unit-testable).
 *
 * When a wallet notification (e.g. WeChat Pay showing "星巴克") and a bank SMS
 * (e.g. CMB showing "招行 尾号8848 财付通") arrive within ±120s with identical
 * (amountCents, currency, direction), they are merged into ONE enriched staged row
 * reusing the existing notification_id.
 */
object PaymentCaptureMerger {
    const val MERGE_WINDOW_MS = 120_000L

    private val OPEN_STATUSES = setOf(CaptureStatus.PENDING, CaptureStatus.DEFERRED)
    private val WECHAT_SELF_FUNDS = setOf("微信零钱", "零钱通")

    private fun isBankInstitution(name: String?): Boolean {
        val value = name?.trim().orEmpty()
        return value.contains("银行") || value.contains("信用社") || value.contains("农商")
    }

    private fun confidenceRank(confidence: String): Int = when (confidence) {
        CaptureConfidence.HIGH -> 3
        CaptureConfidence.MEDIUM -> 2
        else -> 1
    }

    private fun hasWeChatSelfFundHint(packageName: String, walletHint: String?): Boolean =
        packageName == PackageCatalog.WECHAT && walletHint in WECHAT_SELF_FUNDS

    fun canMerge(
        existing: StagedCaptureEvent,
        incoming: ParsedPaymentEvent,
        windowMs: Long = MERGE_WINDOW_MS,
    ): Boolean {
        if (existing.status !in OPEN_STATUSES) return false
        if (abs(existing.occurredAt - incoming.occurredAt) > windowMs) return false
        if (existing.amountCents != incoming.amountCents) return false
        if (existing.currency != incoming.currency) return false
        if (existing.direction != incoming.direction) return false

        // Same channel group never merges (prevents colliding two separate WeChat purchases).
        if (existing.channelGroup == incoming.channelGroup) return false

        // Never merge if WeChat explicitly paid from its own balance (零钱 / 零钱通).
        if (hasWeChatSelfFundHint(existing.sourcePackage, existing.walletHint) ||
            hasWeChatSelfFundHint(incoming.sourcePackage, incoming.walletHint)
        ) {
            return false
        }

        // Prevent merging if both sides carry conflicting card last-4 digits.
        if (!existing.cardLast4.isNullOrBlank() &&
            !incoming.cardLast4.isNullOrBlank() &&
            existing.cardLast4 != incoming.cardLast4
        ) {
            return false
        }

        // bank_app + bank_sms merge only when institution (and cardLast4 if present) agree.
        val isBankPair = setOf(existing.channelGroup, incoming.channelGroup) ==
            setOf(CaptureChannelGroup.BANK_APP, CaptureChannelGroup.BANK_SMS)
        if (isBankPair) {
            if (!existing.institution.isNullOrBlank() &&
                !incoming.institution.isNullOrBlank() &&
                existing.institution != incoming.institution
            ) {
                return false
            }
            if (!existing.cardLast4.isNullOrBlank() &&
                !incoming.cardLast4.isNullOrBlank() &&
                existing.cardLast4 != incoming.cardLast4
            ) {
                return false
            }
        }

        return true
    }

    fun merge(
        existing: StagedCaptureEvent,
        incoming: ParsedPaymentEvent,
        nowMs: Long,
    ): StagedCaptureEvent {
        val existingRealMerchant = existing.merchant?.takeUnless { PaymentCaptureParser.isGatewayPlaceholder(it) }
        val incomingRealMerchant = incoming.merchant?.takeUnless { PaymentCaptureParser.isGatewayPlaceholder(it) }
        val mergedMerchant = when {
            existingRealMerchant != null && incomingRealMerchant != null -> {
                // Prefer wallet/commerce merchant over bank description when both look real.
                val incomingIsWalletOrCommerce =
                    incoming.channelGroup == CaptureChannelGroup.WALLET_APP ||
                        incoming.channelGroup == CaptureChannelGroup.COMMERCE_APP
                if (incomingIsWalletOrCommerce) incomingRealMerchant else existingRealMerchant
            }
            existingRealMerchant != null -> existingRealMerchant
            incomingRealMerchant != null -> incomingRealMerchant
            else -> existing.merchant ?: incoming.merchant
        }

        val mergedInstitution = when {
            isBankInstitution(existing.institution) -> existing.institution
            isBankInstitution(incoming.institution) -> incoming.institution
            else -> existing.institution ?: incoming.institution
        }

        val mergedCardLast4 = existing.cardLast4 ?: incoming.cardLast4
        val mergedWalletHint = existing.walletHint ?: incoming.walletHint
        val mergedConfidence = if (confidenceRank(incoming.confidence) > confidenceRank(existing.confidence)) {
            incoming.confidence
        } else {
            existing.confidence
        }

        val channels = (existing.sourceChannels + incoming.sourceToken).distinct()
        val mergedLabel = channels.joinToString(" + ") { PackageCatalog.sourceTokenLabel(it) }
        val combinedPreview = if (existing.rawPreview.contains(incoming.rawPreview)) {
            existing.rawPreview
        } else {
            "${existing.rawPreview} | ${incoming.rawPreview}".take(280)
        }

        return existing.copy(
            channelLabel = mergedLabel,
            sourceChannels = channels,
            merchant = mergedMerchant,
            institution = mergedInstitution,
            cardLast4 = mergedCardLast4,
            walletHint = mergedWalletHint,
            confidence = mergedConfidence,
            rawPreview = combinedPreview,
            drained = false,
            updatedAt = nowMs,
        )
    }
}
