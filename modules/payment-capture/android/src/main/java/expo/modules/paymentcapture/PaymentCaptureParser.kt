package expo.modules.paymentcapture

import java.math.BigDecimal
import java.math.RoundingMode

/**
 * Stage 2 offline deterministic parser for Chinese payment notifications and bank SMS.
 * Uses BigDecimal for exact integer cents conversion and strips balances/limits before amount extraction.
 */
object PaymentCaptureParser {
    private const val MAX_AMOUNT_CENTS = 100_000_000_00L // ¥100,000,000 sanity cap
    private const val MAX_PREVIEW_LEN = 240

    private val BALANCE_CLAUSE = Regex(
        "(?:当前|目前|卡内|活期|账户|信用)?(?:可用|剩余|账单|本期)?(?:余额|额度|余款)(?:为|是|约)?[：:\\s]*(?:人民币|CNY|RMB|USD|HKD|JPY|EUR|美元|港币|港元|日元|欧元|HK\\$|US\\$|[¥￥$€£])?\\s*[0-9,]+(?:\\.[0-9]+)?\\s*(?:元|美元|港币|港元|日元|円|欧元)?",
        RegexOption.IGNORE_CASE,
    )
    private val BALANCE_BEFORE_LABEL = Regex(
        "(?:人民币|CNY|RMB|USD|HKD|JPY|EUR|[¥￥$€£])?\\s*[0-9,]+(?:\\.[0-9]+)?\\s*(?:元)?\\s*(?:的)?(?:可用)?余额",
        RegexOption.IGNORE_CASE,
    )
    // Strip timestamps and card numbers before scanning fallback bare amounts.
    private val DATE_TIME_NOISE = Regex("\\d{4}[-/年]\\d{1,2}[-/月]\\d{1,2}日?(?:\\s*\\d{1,2}:\\d{2}(?::\\d{2})?)?|\\d{1,2}月\\d{1,2}日(?:\\d{1,2}:\\d{2}|\\d{1,2}时\\d{1,2}分)?|\\d{1,2}:\\d{2}(?::\\d{2})?|\\d{1,2}时\\d{1,2}分")
    private val TAIL_NUMBER_NOISE = Regex("(?:尾号|末四位|卡号|账户)[为是]?\\s*[*＊xX•·]*\\d{2,19}")
    private val LONG_DIGIT_NOISE = Regex("(?<!\\d)\\d{5,}(?!\\d)")

    private val CURRENCY_AMOUNT_PATTERNS = listOf(
        // Preferred: explicit verb + optional currency + amount
        Regex("(?:实付|付款|支付|消费|扣款|支出|刷卡|收款|到账|入账|代发|工资|退款|退回|冲正|还款|转账|转出|转入|提现|金额|交易金额|人民币|RMB|CNY|USD|HKD|JPY|EUR|美元|港币|港元|日元|欧元|HK\\$|US\\$|金额为)[：:\\s]*(?:人民币|RMB|CNY|USD|HKD|JPY|EUR|美元|港币|港元|日元|欧元|HK\\$|US\\$|[¥￥$€£])?\\s*([0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,4})?)\\s*(?:元|块|美元|港币|港元|日元|円|欧元)?", RegexOption.IGNORE_CASE),
        // Currency symbol immediately before amount
        Regex("(?:HK\\$|US\\$|CNY|RMB|USD|HKD|JPY|EUR|人民币|美元|港币|港元|日元|欧元|[¥￥$€£])\\s*([0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,4})?)", RegexOption.IGNORE_CASE),
        // Amount immediately followed by currency unit
        Regex("([0-9]+(?:,[0-9]{3})*(?:\\.[0-9]{1,4})?)\\s*(?:元|美元|港币|港元|日元|円|欧元)"),
        // Fallback: decimal number with 1-2 decimals
        Regex("(?<![0-9.])([0-9]+(?:,[0-9]{3})*\\.[0-9]{1,2})(?![0-9.])"),
    )

    private val REFUND_REGEX = Regex("退款|退回|退货|冲正|撤销消费|交易撤销")
    private val INCOME_REGEX = Regex("收款到账|收款成功|已收款|收到.{0,12}(?:转账|付款|红包)|向你付款|工资|代发|入账|汇入|存入成功|结息|到账|收款(?!方|人|账户|商户|二维码|码)|收入")
    private val TRANSFER_REGEX = Regex("信用卡还款|自动还款|还款|零钱通转入|余额宝转入|转入余额宝|转入零钱通|转账|转出|转入|提现")
    private val EXPENSE_REGEX = Regex("付款|支付|消费|扣款|支出|刷卡|POS|网上支付|快捷支付|实付|下单|预授权|扣费|代扣")

    private val CARD_LAST4_PATTERNS = listOf(
        Regex("尾号[为是]?\\s*[*＊xX•·]*([0-9]{4})(?!\\d)"),
        Regex("(?:信用卡|储蓄卡|借记卡|银行卡|账户|卡)\\s*[*＊xX•·]*([0-9]{4})(?!\\d)"),
        Regex("[（(]([0-9]{4})[)）]"),
        Regex("\\*{2,}([0-9]{4})(?!\\d)"),
    )

    private val SMS_HEADER_REGEX = Regex("【([^】]{2,20})】")

    private val INSTITUTION_PATTERNS: List<Pair<Regex, String>> = listOf(
        Regex("招商银行|招行|95555") to "招商银行",
        Regex("工商银行|工行|95588") to "工商银行",
        Regex("建设银行|建行|95533") to "建设银行",
        Regex("农业银行|农行|95599") to "农业银行",
        Regex("中国银行|中行|95566") to "中国银行",
        Regex("交通银行|交行|95559") to "交通银行",
        Regex("平安银行|95511") to "平安银行",
        Regex("浦发银行|95528") to "浦发银行",
        Regex("中信银行|95558") to "中信银行",
        Regex("广发银行|95508") to "广发银行",
        Regex("兴业银行|95561") to "兴业银行",
        Regex("民生银行|95568") to "民生银行",
        Regex("光大银行|95595") to "光大银行",
        Regex("邮储银行|邮政储蓄|95580") to "邮储银行",
    )

    private val MERCHANT_PATTERNS = listOf(
        Regex("(?:交易商户|商户名称|收款商户|消费商户|商户)[：:\\s]*([^，,。；;\\n]{1,32})"),
        Regex("收款方[：:\\s]*([^，,。；;\\n]{1,32})"),
        Regex("向\\s*([^，,。；;\\n]{1,24}?)\\s*(?:付款|支付|转账|还款)"),
        Regex("在\\s*([^，,。；;\\n]{1,24}?)\\s*(?:消费|支付|刷卡|付款|扣款|支出)"),
        Regex("来自\\s*([^，,。；;\\n]{1,24}?)\\s*的(?:退款|收款|转账|付款)"),
        Regex("收到\\s*([^，,。；;\\n]{1,24}?)\\s*的(?:转账|付款|红包|收款)"),
        Regex("(?:交易对方|对方账户|对方)[：:\\s]*([^，,。；;\\n]{1,28})"),
        Regex("支付给\\s*([^，,。；;\\n]{1,24})"),
        Regex("(?:消费|扣款|网上支付|快捷支付|刷卡)[：:\\s]+(?:人民币|CNY|RMB|USD|HKD|JPY|EUR|[¥￥$€£])?\\s*[0-9,.]+\\s*元?[，,、\\s]+([^，,。；;\\n]{2,28})"),
    )

    private val GATEWAY_PLACEHOLDERS = Regex(
        "^(财付通|支付宝|网联|银联|银联在线|快捷支付|网上支付|微信支付|消费|付款|网上银行|手机银行|平台商户|特约商户|信用卡还款|代付|代扣|零钱|微信零钱|零钱通|余额|余额宝|花呗|白条|云闪付)$",
    )

    private val LEADING_NOISE_PREFIX = Regex("^(?:已成功|成功|完成|人民币|CNY|RMB|元|一笔|\\s)+")
    private val TRAILING_NOISE_SUFFIX = Regex("(?:成功|已完成|已入账|已到账|，.*|。.*|\\s)+$")

    fun normalizeFullWidth(input: String): String {
        val sb = StringBuilder(input.length)
        for (ch in input) {
            when {
                ch in '０'..'９' -> sb.append((ch.code - 0xFEE0).toChar())
                ch == '．' -> sb.append('.')
                ch == '，' -> sb.append(',')
                ch == '：' -> sb.append(':')
                ch == '￥' -> sb.append('¥')
                ch == '（' -> sb.append('(')
                ch == '）' -> sb.append(')')
                ch == '　' -> sb.append(' ')
                else -> sb.append(ch)
            }
        }
        return sb.toString()
    }

    fun stripBalancesAndLimits(text: String): String =
        text
            .replace(BALANCE_CLAUSE, " ")
            .replace(BALANCE_BEFORE_LABEL, " ")
            .replace(Regex("\\s{2,}"), " ")
            .trim()

    fun detectCurrency(text: String): String {
        val upper = text.uppercase()
        return when {
            Regex("HK\\$|HKD|港币|港元").containsMatchIn(upper) -> "HKD"
            Regex("US\\$|USD|美元|\\$").containsMatchIn(upper) -> "USD"
            Regex("EUR|欧元|€").containsMatchIn(upper) -> "EUR"
            Regex("JPY|日元|円").containsMatchIn(upper) -> "JPY"
            else -> "CNY"
        }
    }

    fun extractAmountCents(textWithoutBalance: String): Pair<Long, String>? {
        val sanitized = textWithoutBalance
            .replace(DATE_TIME_NOISE, " ")
            .replace(TAIL_NUMBER_NOISE, " ")
            .replace(LONG_DIGIT_NOISE, " ")

        for (pattern in CURRENCY_AMOUNT_PATTERNS) {
            val match = pattern.find(sanitized) ?: continue
            val rawNumber = match.groupValues[1].replace(",", "").trim()
            val cents = decimalStringToCents(rawNumber) ?: continue
            if (cents > 0 && cents <= MAX_AMOUNT_CENTS) {
                val contextSlice = sanitized.substring(
                    maxOf(0, match.range.first - 6),
                    minOf(sanitized.length, match.range.last + 6),
                )
                return cents to detectCurrency(contextSlice)
            }
        }
        return null
    }

    private fun decimalStringToCents(raw: String): Long? {
        return try {
            val bd = BigDecimal(raw).setScale(2, RoundingMode.HALF_UP)
            val cents = bd.movePointRight(2).longValueExact()
            if (cents > 0) cents else null
        } catch (_: Exception) {
            null
        }
    }

    fun detectDirection(title: String, body: String): String? {
        val combined = "$title $body"
        if (REFUND_REGEX.containsMatchIn(combined)) return CaptureDirection.REFUND
        if (Regex("信用卡还款|自动还款|还款成功|收到还款|已还人民币").containsMatchIn(combined)) {
            return CaptureDirection.TRANSFER
        }
        if (title.contains("收款助手") || body.contains("收款到账") || body.contains("向你付款") || INCOME_REGEX.containsMatchIn(combined)) {
            // Disambiguate "转账支出" / "转出" vs "收到转账"
            if (Regex("转账支出|转出到|向.{1,16}转账|已转账给").containsMatchIn(combined) && !Regex("收到|已收款|收款成功|到账").containsMatchIn(combined)) {
                return CaptureDirection.TRANSFER
            }
            if (Regex("信用卡还款|自动还款|还款成功").containsMatchIn(combined) && !Regex("收到|收款|工资|代发").containsMatchIn(combined)) {
                return CaptureDirection.TRANSFER
            }
            if (Regex("转入余额宝|转入零钱通|零钱通转入|余额宝转入").containsMatchIn(combined)) {
                return CaptureDirection.TRANSFER
            }
            if (Regex("微信支付已支付|已付款|消费|扣款|支出").containsMatchIn(combined) && !Regex("收款|到账|入账|代发|工资|收到").containsMatchIn(combined)) {
                return CaptureDirection.EXPENSE
            }
            return CaptureDirection.INCOME
        }
        if (TRANSFER_REGEX.containsMatchIn(combined)) return CaptureDirection.TRANSFER
        if (EXPENSE_REGEX.containsMatchIn(combined)) return CaptureDirection.EXPENSE
        return null
    }

    fun extractCardLast4(text: String): String? {
        for (pattern in CARD_LAST4_PATTERNS) {
            val match = pattern.find(text) ?: continue
            val digits = match.groupValues[1]
            // Avoid matching years like 2024/2025/2026 inside parentheses unless preceded by card hint
            if (digits.length == 4 && !(pattern == CARD_LAST4_PATTERNS[2] && digits.startsWith("20"))) {
                return digits
            }
        }
        return null
    }

    fun extractInstitution(packageName: String, title: String, body: String): String? {
        val combined = "$title $body"
        for ((regex, name) in INSTITUTION_PATTERNS) {
            if (regex.containsMatchIn(combined)) return name
        }
        if (packageName in PackageCatalog.SMS_APPS) {
            val header = SMS_HEADER_REGEX.find(combined)?.groupValues?.get(1)?.trim()
            if (!header.isNullOrBlank()) {
                return header.replace("信用卡", "").trim().ifBlank { header }
            }
        }
        return when (packageName) {
            "cmb.pb", "com.cmbchina.ccd.pluto.cmbActivity" -> "招商银行"
            "com.icbc" -> "工商银行"
            "com.chinamworld.main" -> "建设银行"
            "com.android.bankabc" -> "农业银行"
            "com.chinamworld.bocmbci" -> "中国银行"
            "com.bankcomm.Bankcomm" -> "交通银行"
            "com.pingan.paces.ccms" -> "平安银行"
            PackageCatalog.WECHAT -> "微信"
            PackageCatalog.ALIPAY -> "支付宝"
            PackageCatalog.UNIONPAY -> "云闪付"
            PackageCatalog.MEITUAN -> "美团"
            PackageCatalog.JINGDONG -> "京东"
            else -> null
        }
    }

    fun extractWalletHint(packageName: String, text: String): String? = when {
        text.contains("零钱通") -> "零钱通"
        text.contains("微信零钱") -> "微信零钱"
        packageName == PackageCatalog.WECHAT && text.contains("零钱") -> "微信零钱"
        text.contains("支付宝余额") -> "支付宝余额"
        text.contains("余额宝") -> "余额宝"
        text.contains("花呗") -> "花呗"
        text.contains("白条") -> "白条"
        text.contains("云闪付") -> "云闪付"
        else -> null
    }

    fun isGatewayPlaceholder(value: String?): Boolean {
        val trimmed = value?.trim().orEmpty()
        if (trimmed.isEmpty()) return true
        return GATEWAY_PLACEHOLDERS.matches(trimmed) ||
            trimmed.startsWith("财付通-") ||
            trimmed.startsWith("支付宝-") ||
            trimmed.startsWith("网联-")
    }

    fun extractMerchant(textWithoutBalance: String): String? {
        for (pattern in MERCHANT_PATTERNS) {
            val match = pattern.find(textWithoutBalance) ?: continue
            var candidate = match.groupValues[1]
                .replace(LEADING_NOISE_PREFIX, "")
                .replace(TRAILING_NOISE_SUFFIX, "")
                .replace(Regex("[()（）]"), " ")
                .replace(Regex("\\s+"), " ")
                .trim()
                .trim('-', '·', ':', '：', ',', '，', '.', '。', '!', '！')
            // Reject candidates that are just amounts, dates, or card labels
            if (candidate.isEmpty() || candidate.length > 28) continue
            if (Regex("^[0-9.,¥￥\\\$元\\s]+$").matches(candidate)) continue
            if (Regex("^(尾号|信用卡|储蓄卡|借记卡|账户|余额|额度|人民币|消费|付款)").matches(candidate)) continue
            if (candidate.contains("余额") || candidate.contains("额度")) {
                candidate = candidate.substringBefore("余额").substringBefore("额度").trim('，', ',', ' ', '。')
            }
            if (candidate.isEmpty()) continue
            return candidate
        }
        return null
    }

    fun parse(
        packageName: String,
        rawTitle: String,
        rawBody: String,
        occurredAt: Long,
    ): ParsedPaymentEvent? {
        val title = normalizeFullWidth(rawTitle).trim()
        val body = normalizeFullWidth(rawBody).trim()
        val combined = if (title.isEmpty()) body else if (body.isEmpty()) title else "$title $body"
        val stripped = stripBalancesAndLimits(combined)
        val amountInfo = extractAmountCents(stripped) ?: return null
        val (amountCents, currency) = amountInfo
        val direction = detectDirection(title, body) ?: CaptureDirection.EXPENSE
        val directionWasExplicit = detectDirection(title, body) != null
        val institution = extractInstitution(packageName, title, body)
        val cardLast4 = extractCardLast4(combined)
        val walletHint = extractWalletHint(packageName, combined)
        val merchant = extractMerchant(stripped)
        val hasUsefulMerchant = merchant != null && !isGatewayPlaceholder(merchant)

        val confidence = when {
            directionWasExplicit && (hasUsefulMerchant || cardLast4 != null || walletHint != null) -> CaptureConfidence.HIGH
            directionWasExplicit -> CaptureConfidence.MEDIUM
            else -> CaptureConfidence.LOW
        }

        val channelGroup = PackageCatalog.channelGroupFor(packageName)
        val channelLabel = PackageCatalog.channelLabelFor(packageName, institution)
        val sourceToken = PackageCatalog.sourceTokenFor(packageName, institution)
        val preview = body.ifBlank { title }.take(MAX_PREVIEW_LEN)

        return ParsedPaymentEvent(
            sourcePackage = packageName,
            channelGroup = channelGroup,
            channelLabel = channelLabel,
            sourceToken = sourceToken,
            occurredAt = occurredAt,
            amountCents = amountCents,
            currency = currency,
            direction = direction,
            merchant = merchant,
            institution = institution,
            cardLast4 = cardLast4,
            walletHint = walletHint,
            confidence = confidence,
            rawPreview = preview,
        )
    }
}
