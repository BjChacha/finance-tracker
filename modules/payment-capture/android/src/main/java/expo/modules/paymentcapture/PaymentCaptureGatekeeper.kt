package expo.modules.paymentcapture

import java.security.MessageDigest

/**
 * Stage 1 offline gatekeeper (<5ms, zero allocations on hot reject paths).
 * Strict privacy whitelist: WeChat chats and SMS OTP/verification messages are dropped in memory
 * before any logging or persistence.
 */
object PaymentCaptureGatekeeper {
    const val DEDUP_WINDOW_MS = 15_000L

    private val LEADING_COUNT_PREFIX = Regex("^\\[\\d+条]\\s*")
    private val MASKED_PLACEHOLDER = Regex("内容已隐藏|私密通知|^新消息$|^你有一条新消息$")
    private val WECHAT_ALLOWED_TITLE = Regex("^(微信支付|微信收款助手|服务通知)$")
    private val NUMERIC_AMOUNT = Regex("\\d+(?:[.,]\\d{1,2})?")
    private val ALIPAY_TX_VERB = Regex("付款|支付|扣款|消费|收款|到账|转入|转出|退款|还款")
    private val ALIPAY_PROMO = Regex("蚂蚁森林|领红包|积分|活动|优惠券")
    private val BANK_PROMO = Regex("积分|优惠券|抽奖|理财推荐|借款额度|邀请好友|活动预告|限时特惠")
    private val BANK_TX_SIGNAL = Regex("付款|支付|扣款|消费|收款|到账|转入|转出|转账|退款|还款|入账|代发|工资|刷卡|支出|提现|冲正|撤销|预授权|银联|快捷支付|网上支付|POS|金额|RMB|CNY|USD|HKD|JPY|EUR|¥|￥|\\$")
    private val SMS_OTP = Regex("验证码|校验码|动态码|动态密码|安全码|登录确认")
    private val SMS_BANK_SHORTCODE = Regex("(?<!\\d)(?:95555|95588|95533|95599|95566|95559|95511|95528|95558|95508|95561|95568|95595|95580|1069\\d+)(?!\\d)")
    private val SMS_BANK_HEADER = Regex("【[^】]*(?:银行|信用社|农商|信用卡|招行|工行|建行|农行|中行|交行|广发|浦发|兴业|中信|民生|光大|平安|邮储)[^】]*】")
    private val COMMERCE_TX_VERB = Regex("付款|支付|实付|下单|订单.{0,8}支付|退款|扣款")

    fun normalizeLeadingCount(text: String): String =
        text.trim().replace(LEADING_COUNT_PREFIX, "").trim()

    fun isMaskedLockscreen(title: String, body: String): Boolean {
        val cleanTitle = title.trim()
        val cleanBody = body.trim()
        return MASKED_PLACEHOLDER.containsMatchIn(cleanTitle) ||
            MASKED_PLACEHOLDER.containsMatchIn(cleanBody)
    }

    fun isOtpText(text: String): Boolean = SMS_OTP.containsMatchIn(text)

    fun extractLongestBody(
        bigText: String?,
        textLines: List<String>?,
        text: String?,
    ): String {
        val linesJoined = textLines
            ?.map { it.trim() }
            ?.filter { it.isNotEmpty() }
            ?.joinToString("\n")
            ?.trim()
            .orEmpty()
        val candidates = listOf(bigText.orEmpty().trim(), linesJoined, text.orEmpty().trim())
        return candidates.maxByOrNull { it.length }.orEmpty()
    }

    fun fingerprint(packageName: String, title: String, body: String): String {
        val raw = "$packageName|$title|$body"
        val digest = MessageDigest.getInstance("SHA-256").digest(raw.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun evaluate(
        packageName: String,
        rawTitle: String,
        rawBody: String,
        isGroupSummary: Boolean,
        isOngoing: Boolean,
        ownPackage: String,
        enabledPackages: Set<String>,
        sbnKey: String?,
        nowMs: Long,
        dedupCache: SameChannelDedupCache,
    ): GatekeeperResult {
        if (packageName == ownPackage) {
            return GatekeeperResult(false, GatekeeperRejectReason.OWN_PACKAGE)
        }
        if (isGroupSummary) {
            return GatekeeperResult(false, GatekeeperRejectReason.GROUP_SUMMARY)
        }
        if (isOngoing) {
            return GatekeeperResult(false, GatekeeperRejectReason.ONGOING_EVENT)
        }
        if (packageName !in enabledPackages || packageName !in PackageCatalog.ALL_SUPPORTED_PACKAGES) {
            return GatekeeperResult(false, GatekeeperRejectReason.PACKAGE_DISABLED)
        }

        val title = PaymentCaptureParser.normalizeFullWidth(normalizeLeadingCount(rawTitle))
        val body = PaymentCaptureParser.normalizeFullWidth(normalizeLeadingCount(rawBody))
        if (title.isEmpty() && body.isEmpty()) {
            return GatekeeperResult(false, GatekeeperRejectReason.BLANK)
        }

        if (isMaskedLockscreen(title, body)) {
            return GatekeeperResult(false, GatekeeperRejectReason.MASKED_LOCKSCREEN)
        }

        val combined = if (title.isEmpty()) body else if (body.isEmpty()) title else "$title $body"
        val channelGroup = PackageCatalog.channelGroupFor(packageName)

        when {
            packageName == PackageCatalog.WECHAT -> {
                // Hard privacy barrier: drop ALL WeChat chats immediately in memory.
                if (!WECHAT_ALLOWED_TITLE.matches(title)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.WECHAT_NON_PAYMENT)
                }
                if (body == "微信支付凭证" || (!NUMERIC_AMOUNT.containsMatchIn(body) && body.contains("微信支付凭证"))) {
                    return GatekeeperResult(false, GatekeeperRejectReason.WECHAT_NO_AMOUNT_VOUCHER)
                }
                if (!NUMERIC_AMOUNT.containsMatchIn(body)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.NO_TRANSACTION_SIGNAL)
                }
            }

            packageName == PackageCatalog.ALIPAY -> {
                if (ALIPAY_PROMO.containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.PROMO_NOISE)
                }
                if (!ALIPAY_TX_VERB.containsMatchIn(combined) || !NUMERIC_AMOUNT.containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.NO_TRANSACTION_SIGNAL)
                }
            }

            packageName == PackageCatalog.UNIONPAY || packageName in PackageCatalog.BANK_APPS -> {
                if (BANK_PROMO.containsMatchIn(combined) && !BANK_TX_SIGNAL.containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.PROMO_NOISE)
                }
                if (BANK_PROMO.containsMatchIn(combined) && !Regex("交易|消费|扣款|入账|到账|还款|退款|刷卡|支付成功|转账成功").containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.PROMO_NOISE)
                }
                if (!BANK_TX_SIGNAL.containsMatchIn(combined) || !NUMERIC_AMOUNT.containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.NO_TRANSACTION_SIGNAL)
                }
            }

            packageName in PackageCatalog.SMS_APPS -> {
                // Hard privacy barrier: drop OTP/verification codes FIRST before any logging/storage.
                if (isOtpText(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.SMS_OTP)
                }
                val isBankSender = SMS_BANK_SHORTCODE.containsMatchIn(title) ||
                    SMS_BANK_SHORTCODE.containsMatchIn(body) ||
                    SMS_BANK_HEADER.containsMatchIn(combined)
                if (!isBankSender) {
                    return GatekeeperResult(false, GatekeeperRejectReason.SMS_NOT_BANK)
                }
                if (BANK_PROMO.containsMatchIn(combined) && !Regex("消费|扣款|入账|到账|还款|退款|刷卡|支出|转账|取现|存入|代发|工资|付款|支付").containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.PROMO_NOISE)
                }
                if (!NUMERIC_AMOUNT.containsMatchIn(body)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.NO_TRANSACTION_SIGNAL)
                }
            }

            packageName in PackageCatalog.OPTIONAL_COMMERCE_APPS -> {
                if (BANK_PROMO.containsMatchIn(combined) && !COMMERCE_TX_VERB.containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.PROMO_NOISE)
                }
                if (!COMMERCE_TX_VERB.containsMatchIn(combined) || !NUMERIC_AMOUNT.containsMatchIn(combined)) {
                    return GatekeeperResult(false, GatekeeperRejectReason.NO_TRANSACTION_SIGNAL)
                }
            }
        }

        val fp = fingerprint(packageName, title, body)
        if (dedupCache.isDuplicateAndRecord(fp, sbnKey, nowMs)) {
            return GatekeeperResult(false, GatekeeperRejectReason.DUPLICATE)
        }

        return GatekeeperResult(
            accepted = true,
            rejectReason = null,
            normalizedTitle = title,
            normalizedBody = body,
            channelGroup = channelGroup,
        )
    }
}

/**
 * Bounded 15s same-channel LRU dedup cache keyed by sha256(pkg|title|body) and sbn.key.
 */
class SameChannelDedupCache(
    private val windowMs: Long = PaymentCaptureGatekeeper.DEDUP_WINDOW_MS,
    private val maxEntries: Int = 128,
) {
    private val entries = LinkedHashMap<String, Long>(maxEntries, 0.75f, true)

    @Synchronized
    fun isDuplicateAndRecord(fingerprint: String, sbnKey: String?, nowMs: Long): Boolean {
        evictExpired(nowMs)
        val fpKey = "fp:$fingerprint"
        val keyEntry = sbnKey?.takeIf { it.isNotBlank() }?.let { "sk:$it|$fingerprint" }
        val seenFp = entries[fpKey]?.let { nowMs - it <= windowMs } == true
        val seenKey = keyEntry?.let { k -> entries[k]?.let { nowMs - it <= windowMs } } == true

        if (seenFp || seenKey) {
            return true
        }
        entries[fpKey] = nowMs
        if (keyEntry != null) {
            entries[keyEntry] = nowMs
        }
        trim()
        return false
    }

    @Synchronized
    fun clear() {
        entries.clear()
    }

    private fun evictExpired(nowMs: Long) {
        val it = entries.entries.iterator()
        while (it.hasNext()) {
            val e = it.next()
            if (nowMs - e.value > windowMs || e.value > nowMs + windowMs) {
                it.remove()
            }
        }
    }

    private fun trim() {
        val it = entries.entries.iterator()
        while (entries.size > maxEntries && it.hasNext()) {
            it.next()
            it.remove()
        }
    }
}
