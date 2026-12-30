package expo.modules.paymentcapture

/**
 * Shared immutable models and package catalog for the zero-RN background capture pipeline.
 * Pure Kotlin (no Android framework references) so every stage is JVM unit-testable.
 */
object CaptureChannelGroup {
    const val WALLET_APP = "wallet_app"
    const val BANK_APP = "bank_app"
    const val BANK_SMS = "bank_sms"
    const val COMMERCE_APP = "commerce_app"
}

object CaptureStatus {
    const val PENDING = "pending"
    const val DEFERRED = "deferred"
    const val QUICK_APPROVED = "quick_approved"
    const val DISMISSED = "dismissed"
}

object CaptureDirection {
    const val EXPENSE = "expense"
    const val INCOME = "income"
    const val TRANSFER = "transfer"
    const val REFUND = "refund"
}

object CaptureConfidence {
    const val HIGH = "high"
    const val MEDIUM = "medium"
    const val LOW = "low"
}

object PackageCatalog {
    const val WECHAT = "com.tencent.mm"
    const val ALIPAY = "com.eg.android.AlipayGphone"
    const val UNIONPAY = "com.unionpay"

    val BANK_APPS: Set<String> = setOf(
        "cmb.pb",
        "com.cmbchina.ccd.pluto.cmbActivity",
        "com.icbc",
        "com.chinamworld.main",
        "com.android.bankabc",
        "com.chinamworld.bocmbci",
        "com.bankcomm.Bankcomm",
        "com.pingan.paces.ccms",
    )

    val SMS_APPS: Set<String> = setOf(
        "com.android.mms",
        "com.google.android.apps.messaging",
    )

    const val MEITUAN = "com.sankuai.meituan"
    const val JINGDONG = "com.jingdong.app.mall"

    val OPTIONAL_COMMERCE_APPS: Set<String> = setOf(
        MEITUAN,
        JINGDONG,
    )

    /** Enabled by default; commerce apps (Meituan, JD) stay OFF until user opts in. */
    val DEFAULT_ENABLED_PACKAGES: Set<String> = setOf(
        WECHAT,
        ALIPAY,
        UNIONPAY,
    ) + BANK_APPS + SMS_APPS

    val ALL_SUPPORTED_PACKAGES: Set<String> =
        DEFAULT_ENABLED_PACKAGES + OPTIONAL_COMMERCE_APPS

    fun channelGroupFor(packageName: String): String = when {
        packageName == WECHAT || packageName == ALIPAY || packageName == UNIONPAY -> CaptureChannelGroup.WALLET_APP
        packageName in BANK_APPS -> CaptureChannelGroup.BANK_APP
        packageName in SMS_APPS -> CaptureChannelGroup.BANK_SMS
        packageName in OPTIONAL_COMMERCE_APPS -> CaptureChannelGroup.COMMERCE_APP
        else -> CaptureChannelGroup.BANK_APP
    }

    fun sourceTokenFor(packageName: String, institution: String?): String = when (packageName) {
        WECHAT -> "wechat"
        ALIPAY -> "alipay"
        UNIONPAY -> "unionpay"
        MEITUAN -> "meituan"
        JINGDONG -> "jd"
        "cmb.pb", "com.cmbchina.ccd.pluto.cmbActivity" -> "cmb_app"
        "com.icbc" -> "icbc_app"
        "com.chinamworld.main" -> "ccb_app"
        "com.android.bankabc" -> "abc_app"
        "com.chinamworld.bocmbci" -> "boc_app"
        "com.bankcomm.Bankcomm" -> "bocom_app"
        "com.pingan.paces.ccms" -> "pingan_app"
        in SMS_APPS -> smsTokenFor(institution)
        else -> "bank_app"
    }

    private fun smsTokenFor(institution: String?): String {
        val inst = institution.orEmpty()
        return when {
            inst.contains("招商") || inst.contains("招行") -> "cmb_sms"
            inst.contains("工商") || inst.contains("工行") -> "icbc_sms"
            inst.contains("建设") || inst.contains("建行") -> "ccb_sms"
            inst.contains("农业") || inst.contains("农行") -> "abc_sms"
            inst.contains("中国银行") || inst.contains("中行") -> "boc_sms"
            inst.contains("交通") || inst.contains("交行") -> "bocom_sms"
            inst.contains("平安") -> "pingan_sms"
            inst.contains("浦发") -> "spdb_sms"
            inst.contains("中信") -> "citic_sms"
            inst.contains("广发") -> "cgb_sms"
            inst.contains("兴业") -> "cib_sms"
            inst.contains("民生") -> "cmbc_sms"
            inst.contains("光大") -> "ceb_sms"
            inst.contains("邮储") || inst.contains("邮政") -> "psbc_sms"
            else -> "bank_sms"
        }
    }

    fun channelLabelFor(packageName: String, institution: String?): String = when (packageName) {
        WECHAT -> "微信"
        ALIPAY -> "支付宝"
        UNIONPAY -> "云闪付"
        MEITUAN -> "美团"
        JINGDONG -> "京东"
        in SMS_APPS -> if (!institution.isNullOrBlank()) "${shortBankName(institution)}短信" else "银行短信"
        in BANK_APPS -> if (!institution.isNullOrBlank()) shortBankName(institution) else "银行通知"
        else -> institution?.let { shortBankName(it) } ?: "支付通知"
    }

    fun sourceTokenLabel(token: String): String = when (token) {
        "wechat" -> "微信"
        "alipay" -> "支付宝"
        "unionpay" -> "云闪付"
        "meituan" -> "美团"
        "jd" -> "京东"
        "cmb_app" -> "招行"
        "cmb_sms" -> "招行短信"
        "icbc_app" -> "工行"
        "icbc_sms" -> "工行短信"
        "ccb_app" -> "建行"
        "ccb_sms" -> "建行短信"
        "abc_app" -> "农行"
        "abc_sms" -> "农行短信"
        "boc_app" -> "中行"
        "boc_sms" -> "中行短信"
        "bocom_app" -> "交行"
        "bocom_sms" -> "交行短信"
        "pingan_app" -> "平安"
        "pingan_sms" -> "平安短信"
        "spdb_sms" -> "浦发短信"
        "citic_sms" -> "中信短信"
        "cgb_sms" -> "广发短信"
        "cib_sms" -> "兴业短信"
        "cmbc_sms" -> "民生短信"
        "ceb_sms" -> "光大短信"
        "psbc_sms" -> "邮储短信"
        "bank_sms" -> "银行短信"
        else -> "银行通知"
    }

    fun shortBankName(institution: String): String = when {
        institution.contains("招商") -> "招行"
        institution.contains("工商") -> "工行"
        institution.contains("建设") -> "建行"
        institution.contains("农业") -> "农行"
        institution.contains("中国银行") -> "中行"
        institution.contains("交通") -> "交行"
        institution.contains("邮储") || institution.contains("邮政储蓄") -> "邮储"
        institution.endsWith("银行") && institution.length <= 4 -> institution.removeSuffix("银行")
        else -> institution
    }
}

enum class GatekeeperRejectReason {
    OWN_PACKAGE,
    GROUP_SUMMARY,
    ONGOING_EVENT,
    PACKAGE_DISABLED,
    MASKED_LOCKSCREEN,
    WECHAT_NON_PAYMENT,
    WECHAT_NO_AMOUNT_VOUCHER,
    SMS_OTP,
    SMS_NOT_BANK,
    PROMO_NOISE,
    NO_TRANSACTION_SIGNAL,
    DUPLICATE,
    BLANK,
}

data class GatekeeperResult(
    val accepted: Boolean,
    val rejectReason: GatekeeperRejectReason? = null,
    val normalizedTitle: String = "",
    val normalizedBody: String = "",
    val channelGroup: String = "",
)

data class ParsedPaymentEvent(
    val sourcePackage: String,
    val channelGroup: String,
    val channelLabel: String,
    val sourceToken: String,
    val occurredAt: Long,
    val amountCents: Long,
    val currency: String,
    val direction: String,
    val merchant: String?,
    val institution: String?,
    val cardLast4: String?,
    val walletHint: String?,
    val confidence: String,
    val rawPreview: String,
)

data class StagedCaptureEvent(
    val id: String,
    val notificationId: Int,
    val status: String,
    val sourcePackage: String,
    val channelGroup: String,
    val channelLabel: String,
    val sourceChannels: List<String>,
    val occurredAt: Long,
    val amountCents: Long,
    val currency: String,
    val direction: String,
    val merchant: String?,
    val institution: String?,
    val cardLast4: String?,
    val walletHint: String?,
    val confidence: String,
    val rawPreview: String,
    val matchedAccountId: String?,
    val matchedCategoryId: String?,
    val drained: Boolean,
    val createdAt: Long,
    val updatedAt: Long,
)

data class AccountMappingSnapshot(
    val matchKind: String,
    val institution: String,
    val matchKey: String,
    val accountId: String,
)

data class AccountSnapshot(
    val id: String,
    val name: String,
    val type: String,
    val currency: String,
)

data class RuleSnapshot(
    val keyword: String,
    val matchType: String?,
    val amountMin: Long?,
    val amountMax: Long?,
    val categoryId: String,
)

data class RuntimeConfigSnapshot(
    val enabled: Boolean = false,
    val enabledPackages: Set<String> = PackageCatalog.DEFAULT_ENABLED_PACKAGES,
    val notificationQuickConfirm: Boolean = false,
    val accounts: List<AccountSnapshot> = emptyList(),
    val mappings: List<AccountMappingSnapshot> = emptyList(),
    val rules: List<RuleSnapshot> = emptyList(),
)

data class SnapshotMatchResult(
    val matchedAccountId: String?,
    val matchedCategoryId: String?,
)
