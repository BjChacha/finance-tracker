package expo.modules.paymentcapture

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Comprehensive JVM tests covering 35+ real Chinese payment notifications & bank SMS templates,
 * privacy hard-drops (WeChat chats, SMS OTP), balance/limit exclusion, HyperOS lockscreen masking,
 * 15s same-channel dedup, Tier-A cross-channel merge, and snapshot matching.
 */
class PaymentCaptureTest {
    private val ownPkg = "com.anonymous.financetracker"
    private val baseNow = 1_760_000_000_000L

    private fun gate(
        pkg: String,
        title: String,
        body: String,
        isGroupSummary: Boolean = false,
        isOngoing: Boolean = false,
        enabledPackages: Set<String> = PackageCatalog.DEFAULT_ENABLED_PACKAGES,
        sbnKey: String? = "key-$pkg-$title",
        nowMs: Long = baseNow,
        dedup: SameChannelDedupCache = SameChannelDedupCache(),
    ) = PaymentCaptureGatekeeper.evaluate(
        packageName = pkg,
        rawTitle = title,
        rawBody = body,
        isGroupSummary = isGroupSummary,
        isOngoing = isOngoing,
        ownPackage = ownPkg,
        enabledPackages = enabledPackages,
        sbnKey = sbnKey,
        nowMs = nowMs,
        dedupCache = dedup,
    )

    private fun parse(pkg: String, title: String, body: String, at: Long = baseNow): ParsedPaymentEvent {
        val g = gate(pkg, title, body, nowMs = at)
        assertTrue("Expected gate to accept [$pkg] $title | $body, got ${g.rejectReason}", g.accepted)
        val parsed = PaymentCaptureParser.parse(pkg, g.normalizedTitle, g.normalizedBody, at)
        assertNotNull("Expected parser to succeed [$pkg] $title | $body", parsed)
        return parsed!!
    }

    // -------------------------------- Stage 1: Privacy & Noise Gatekeeper --------------------------------

    @Test
    fun `drops own package, group summary, and ongoing notifications`() {
        assertEquals(GatekeeperRejectReason.OWN_PACKAGE, gate(ownPkg, "微信支付", "付款¥10").rejectReason)
        assertEquals(GatekeeperRejectReason.GROUP_SUMMARY, gate(PackageCatalog.WECHAT, "微信支付", "付款¥10", isGroupSummary = true).rejectReason)
        assertEquals(GatekeeperRejectReason.ONGOING_EVENT, gate(PackageCatalog.ALIPAY, "支付宝", "付款¥10", isOngoing = true).rejectReason)
    }

    @Test
    fun `detects HyperOS lockscreen masked placeholders`() {
        assertEquals(GatekeeperRejectReason.MASKED_LOCKSCREEN, gate(PackageCatalog.WECHAT, "微信支付", "内容已隐藏").rejectReason)
        assertEquals(GatekeeperRejectReason.MASKED_LOCKSCREEN, gate(PackageCatalog.ALIPAY, "支付宝", "私密通知").rejectReason)
        assertEquals(GatekeeperRejectReason.MASKED_LOCKSCREEN, gate("com.android.mms", "95555", "新消息").rejectReason)
        assertEquals(GatekeeperRejectReason.MASKED_LOCKSCREEN, gate("com.android.mms", "信息", "你有一条新消息").rejectReason)
    }

    @Test
    fun `strictly drops all WeChat chats and generic vouchers without amount`() {
        val chatSamples = listOf(
            "张三" to "晚上一起吃饭吗，AA每人50元",
            "家人群" to "[2条] 转你100块买菜",
            "文件传输助手" to "付款¥35.00",
            "公众号订阅" to "消费满100减20",
            "微信团队" to "安全提醒：您的账户已登录",
        )
        for ((title, body) in chatSamples) {
            val res = gate(PackageCatalog.WECHAT, title, body)
            assertFalse("Should drop WeChat chat: $title", res.accepted)
            assertEquals(GatekeeperRejectReason.WECHAT_NON_PAYMENT, res.rejectReason)
        }
        assertEquals(
            GatekeeperRejectReason.WECHAT_NO_AMOUNT_VOUCHER,
            gate(PackageCatalog.WECHAT, "微信支付", "微信支付凭证").rejectReason,
        )
        assertEquals(
            GatekeeperRejectReason.WECHAT_NO_AMOUNT_VOUCHER,
            gate(PackageCatalog.WECHAT, "[2条] 微信支付", "[2条] 微信支付凭证").rejectReason,
        )
    }

    @Test
    fun `immediately drops SMS OTP and verification codes before bank checks`() {
        val otpSamples = listOf(
            "【招商银行】验证码123456，您正在向星巴克支付35.00元，请勿泄露。",
            "【工商银行】您的校验码为882910，尾号1234消费500元。",
            "【建设银行】动态码654321，用于快捷支付100.00元。",
            "【支付宝】动态密码998811，请勿告知他人。",
            "【中国银行】安全码334455，您尾号6677卡正在申请绑定。",
            "【平安银行】登录确认：若非本人操作请致电95511。",
        )
        for (body in otpSamples) {
            val res = gate("com.android.mms", "95555", body)
            assertFalse("Should drop OTP SMS: $body", res.accepted)
            assertEquals(GatekeeperRejectReason.SMS_OTP, res.rejectReason)
        }
    }

    @Test
    fun `drops non-bank SMS and Alipay promotional notifications`() {
        assertEquals(
            GatekeeperRejectReason.SMS_NOT_BANK,
            gate("com.android.mms", "10658123", "【某外卖】您的订单已支付35.00元").rejectReason,
        )
        val promos = listOf(
            "蚂蚁森林：你的能量被偷走了，快去看看",
            "领红包啦！最高领取88元现金红包",
            "支付宝积分兑换星巴克优惠券",
            "双11活动火热进行中，消费满200返50",
            "你有1张10元优惠券即将过期",
        )
        for (body in promos) {
            assertEquals(
                GatekeeperRejectReason.PROMO_NOISE,
                gate(PackageCatalog.ALIPAY, "支付宝", body).rejectReason,
            )
        }
    }

    @Test
    fun `commerce apps are disabled by default and accepted when explicitly enabled`() {
        assertEquals(
            GatekeeperRejectReason.PACKAGE_DISABLED,
            gate(PackageCatalog.MEITUAN, "美团", "您已支付订单¥28.50").rejectReason,
        )
        assertEquals(
            GatekeeperRejectReason.PACKAGE_DISABLED,
            gate(PackageCatalog.JINGDONG, "京东", "订单支付成功，实付¥199.00").rejectReason,
        )

        val enabled = PackageCatalog.DEFAULT_ENABLED_PACKAGES + PackageCatalog.OPTIONAL_COMMERCE_APPS
        assertTrue(gate(PackageCatalog.MEITUAN, "美团", "您已支付订单¥28.50", enabledPackages = enabled).accepted)
        assertTrue(gate(PackageCatalog.JINGDONG, "京东", "订单支付成功，实付¥199.00", enabledPackages = enabled).accepted)
    }

    @Test
    fun `same-channel dedup suppresses duplicate notifications within 15s`() {
        val dedup = SameChannelDedupCache()
        assertTrue(gate(PackageCatalog.WECHAT, "微信支付", "向星巴克付款¥35.00", sbnKey = "s1", nowMs = baseNow, dedup = dedup).accepted)
        assertEquals(
            GatekeeperRejectReason.DUPLICATE,
            gate(PackageCatalog.WECHAT, "微信支付", "向星巴克付款¥35.00", sbnKey = "s2", nowMs = baseNow + 10_000L, dedup = dedup).rejectReason,
        )
        assertTrue(
            gate(PackageCatalog.WECHAT, "微信支付", "向星巴克付款¥35.00", sbnKey = "s3", nowMs = baseNow + 16_000L, dedup = dedup).accepted,
        )
    }

    @Test
    fun `extracts longest non-blank notification body`() {
        val longest = PaymentCaptureGatekeeper.extractLongestBody(
            bigText = "【招商银行】您尾号8848信用卡消费人民币128.50元，商户财付通，可用额度19871.50元。",
            textLines = listOf("短行1", "短行2"),
            text = "短摘要",
        )
        assertTrue(longest.contains("128.50"))
    }

    // -------------------------------- Stage 2: 30+ Real Chinese Templates --------------------------------

    @Test
    fun `parses WeChat payment, collection, and service notification templates`() {
        val wx1 = parse(PackageCatalog.WECHAT, "[2条] 微信支付", "[2条] 向星巴克付款¥35.00，已支付成功")
        assertEquals(3500L, wx1.amountCents)
        assertEquals("CNY", wx1.currency)
        assertEquals(CaptureDirection.EXPENSE, wx1.direction)
        assertEquals("星巴克", wx1.merchant)
        assertEquals(CaptureConfidence.HIGH, wx1.confidence)

        val wx2 = parse(PackageCatalog.WECHAT, "微信收款助手", "收款到账¥128.80，来自顾客扫码")
        assertEquals(12880L, wx2.amountCents)
        assertEquals(CaptureDirection.INCOME, wx2.direction)
        assertEquals("微信", wx2.institution)

        val wx3 = parse(PackageCatalog.WECHAT, "服务通知", "扣款成功：已使用微信零钱支付¥18.50，商户名称：美团外卖")
        assertEquals(1850L, wx3.amountCents)
        assertEquals(CaptureDirection.EXPENSE, wx3.direction)
        assertEquals("美团外卖", wx3.merchant)
        assertEquals("微信零钱", wx3.walletHint)

        val wx4 = parse(PackageCatalog.WECHAT, "微信支付", "零钱通转入成功，金额500.00元")
        assertEquals(50000L, wx4.amountCents)
        assertEquals(CaptureDirection.TRANSFER, wx4.direction)
        assertEquals("零钱通", wx4.walletHint)

        val wx5 = parse(PackageCatalog.WECHAT, "微信支付", "退款通知：来自京东商城的退款¥99.90已退回至零钱")
        assertEquals(9990L, wx5.amountCents)
        assertEquals(CaptureDirection.REFUND, wx5.direction)
        assertEquals("京东商城", wx5.merchant)
        assertEquals("微信零钱", wx5.walletHint)

        val wx6 = parse(PackageCatalog.WECHAT, "微信支付", "向你付款¥66.00，已存入零钱")
        assertEquals(6600L, wx6.amountCents)
        assertEquals(CaptureDirection.INCOME, wx6.direction)
    }

    @Test
    fun `parses Alipay and UnionPay notification templates`() {
        val ali1 = parse(PackageCatalog.ALIPAY, "支付宝", "向瑞幸咖啡付款¥16.80，已使用花呗支付")
        assertEquals(1680L, ali1.amountCents)
        assertEquals(CaptureDirection.EXPENSE, ali1.direction)
        assertEquals("瑞幸咖啡", ali1.merchant)
        assertEquals("花呗", ali1.walletHint)

        val ali2 = parse(PackageCatalog.ALIPAY, "支付宝", "交易提醒：付款¥249.00，收款方：Apple Store")
        assertEquals(24900L, ali2.amountCents)
        assertEquals(CaptureDirection.EXPENSE, ali2.direction)
        assertEquals("Apple Store", ali2.merchant)

        val ali3 = parse(PackageCatalog.ALIPAY, "支付宝", "收款成功：收到张三的转账¥200.00")
        assertEquals(20000L, ali3.amountCents)
        assertEquals(CaptureDirection.INCOME, ali3.direction)
        assertEquals("张三", ali3.merchant)

        val ali4 = parse(PackageCatalog.ALIPAY, "支付宝", "余额宝转入成功，金额1,000.00元")
        assertEquals(100000L, ali4.amountCents)
        assertEquals(CaptureDirection.TRANSFER, ali4.direction)
        assertEquals("余额宝", ali4.walletHint)

        val ali5 = parse(PackageCatalog.ALIPAY, "支付宝", "退款成功：¥42.50已退回至支付宝余额")
        assertEquals(4250L, ali5.amountCents)
        assertEquals(CaptureDirection.REFUND, ali5.direction)
        assertEquals("支付宝余额", ali5.walletHint)

        val ali6 = parse(PackageCatalog.ALIPAY, "支付宝", "信用卡还款成功，还款金额2,350.00元")
        assertEquals(235000L, ali6.amountCents)
        assertEquals(CaptureDirection.TRANSFER, ali6.direction)

        val up1 = parse(PackageCatalog.UNIONPAY, "云闪付", "您在盒马鲜生消费人民币156.40元，使用尾号8848卡支付")
        assertEquals(15640L, up1.amountCents)
        assertEquals(CaptureDirection.EXPENSE, up1.direction)
        assertEquals("盒马鲜生", up1.merchant)
        assertEquals("8848", up1.cardLast4)
        assertEquals("云闪付", up1.walletHint)
    }

    @Test
    fun `parses major Chinese bank app and SMS templates and excludes balances`() {
        data class Case(
            val pkg: String,
            val title: String,
            val body: String,
            val cents: Long,
            val currency: String,
            val direction: String,
            val institution: String,
            val last4: String?,
        )

        val cases = listOf(
            Case("com.android.mms", "95555", "【招商银行】您尾号8848的信用卡于10月18日12:30消费人民币35.00元，商户财付通，可用额度19965.00元。", 3500L, "CNY", CaptureDirection.EXPENSE, "招商银行", "8848"),
            Case("com.android.mms", "95555", "【招商银行】您账户1234于10月18日15:00银联入账人民币5,000.00元，余额18,234.56元。", 500000L, "CNY", CaptureDirection.INCOME, "招商银行", "1234"),
            Case("com.android.mms", "95588", "【工商银行】您尾号1122卡10月18日14:20支出(快捷支付)88.00元，余额2,500.00元。", 8800L, "CNY", CaptureDirection.EXPENSE, "工商银行", "1122"),
            Case("com.android.mms", "95588", "【工商银行】您尾号1122卡10月18日工资入账12,345.67元，可用余额34,567.89元。", 1234567L, "CNY", CaptureDirection.INCOME, "工商银行", "1122"),
            Case("com.android.mms", "95533", "【建设银行】您尾号5678储蓄卡10月18日消费支出人民币218.50元，活期余额9,876.50元。", 21850L, "CNY", CaptureDirection.EXPENSE, "建设银行", "5678"),
            Case("com.android.mms", "95599", "【农业银行】您尾号4321账户于10月18日向支付宝转账500.00元，可用余额1,000.00元。", 50000L, "CNY", CaptureDirection.TRANSFER, "农业银行", "4321"),
            Case("com.android.mms", "95566", "【中国银行】您的借记卡尾号3344于10月18日网上支付199.99元，账户余额6,000.01元。", 19999L, "CNY", CaptureDirection.EXPENSE, "中国银行", "3344"),
            Case("com.android.mms", "95559", "【交通银行】尾号6677信用卡已收到还款人民币1,200.00元，当前可用额度20,000.00元。", 120000L, "CNY", CaptureDirection.TRANSFER, "交通银行", "6677"),
            Case("com.android.mms", "95511", "【平安银行】您尾号7788信用卡消费68.00元，商户：滴滴出行，剩余额度15,000.00元。", 6800L, "CNY", CaptureDirection.EXPENSE, "平安银行", "7788"),
            Case("com.android.mms", "95528", "【浦发银行】尾号2233信用卡10月18日消费人民币320.00元，可用额度8,680.00元。", 32000L, "CNY", CaptureDirection.EXPENSE, "浦发银行", "2233"),
            Case("com.android.mms", "95558", "【中信银行】您尾号9900信用卡交易消费人民币15.50元，商户财付通，可用额度12,000.00元。", 1550L, "CNY", CaptureDirection.EXPENSE, "中信银行", "9900"),
            Case("com.android.mms", "95508", "【广发银行】您尾号4455信用卡10月18日刷卡消费88.88元，可用额度9,911.12元。", 8888L, "CNY", CaptureDirection.EXPENSE, "广发银行", "4455"),
            Case("com.android.mms", "95561", "【兴业银行】您尾号5566卡10月18日扣款人民币79.00元，余额4,321.00元。", 7900L, "CNY", CaptureDirection.EXPENSE, "兴业银行", "5566"),
            Case("com.android.mms", "95568", "【民生银行】您尾号7799信用卡10月18日退款人民币120.00元，可用额度11,120.00元。", 12000L, "CNY", CaptureDirection.REFUND, "民生银行", "7799"),
            Case("com.android.mms", "95595", "【光大银行】尾号1357信用卡消费人民币64.20元，可用额度7,935.80元。", 6420L, "CNY", CaptureDirection.EXPENSE, "光大银行", "1357"),
            Case("com.android.mms", "95580", "【邮储银行】您尾号2468账户支出人民币45.00元，余额1,555.00元。", 4500L, "CNY", CaptureDirection.EXPENSE, "邮储银行", "2468"),
            Case("com.android.mms", "10690123456", "【招商银行信用卡】您尾号8848消费USD 19.99，可用额度USD 2800.01。", 1999L, "USD", CaptureDirection.EXPENSE, "招商银行", "8848"),
            Case("com.android.mms", "95555", "【招商银行】您尾号8848信用卡消费HKD 158.00，可用额度20000.00元。", 15800L, "HKD", CaptureDirection.EXPENSE, "招商银行", "8848"),
            Case("com.android.mms", "95555", "【招商银行】您尾号8848信用卡消费1280日元，可用额度20000.00元。", 128000L, "JPY", CaptureDirection.EXPENSE, "招商银行", "8848"),
            Case("com.android.mms", "95566", "【中国银行】您尾号3344信用卡消费EUR 42.50，余额1000.00元。", 4250L, "EUR", CaptureDirection.EXPENSE, "中国银行", "3344"),
            Case("cmb.pb", "招商银行", "您尾号8848信用卡消费人民币35.00元，商户财付通", 3500L, "CNY", CaptureDirection.EXPENSE, "招商银行", "8848"),
            Case("com.icbc", "中国工商银行", "您尾号1122储蓄卡快捷支付62.00元，余额1800.00元", 6200L, "CNY", CaptureDirection.EXPENSE, "工商银行", "1122"),
            Case("com.chinamworld.main", "中国建设银行", "尾号5678账户消费人民币128.00元，余额3000.00元", 12800L, "CNY", CaptureDirection.EXPENSE, "建设银行", "5678"),
            Case("com.android.bankabc", "中国农业银行", "尾号4321卡代发工资8500.00元，余额9200.00元", 850000L, "CNY", CaptureDirection.INCOME, "农业银行", "4321"),
            Case("com.chinamworld.bocmbci", "中国银行", "尾号3344借记卡消费人民币25.00元，余额500.00元", 2500L, "CNY", CaptureDirection.EXPENSE, "中国银行", "3344"),
            Case("com.bankcomm.Bankcomm", "交通银行", "尾号6677信用卡消费人民币99.00元，可用额度10000.00元", 9900L, "CNY", CaptureDirection.EXPENSE, "交通银行", "6677"),
            Case("com.pingan.paces.ccms", "平安口袋银行", "尾号7788信用卡消费人民币38.50元，可用额度8000.00元", 3850L, "CNY", CaptureDirection.EXPENSE, "平安银行", "7788"),
            // Full-width digits and punctuation
            Case("com.android.mms", "95555", "【招商银行】您尾号８８４８信用卡消费人民币３５．５０元，可用额度１９９６４．５０元。", 3550L, "CNY", CaptureDirection.EXPENSE, "招商银行", "8848"),
        )

        for (c in cases) {
            val event = parse(c.pkg, c.title, c.body)
            assertEquals("amount mismatch for ${c.body}", c.cents, event.amountCents)
            assertEquals("currency mismatch for ${c.body}", c.currency, event.currency)
            assertEquals("direction mismatch for ${c.body}", c.direction, event.direction)
            assertEquals("institution mismatch for ${c.body}", c.institution, event.institution)
            assertEquals("last4 mismatch for ${c.body}", c.last4, event.cardLast4)
        }
    }

    @Test
    fun `never parses balance or limit as transaction amount when real amount missing`() {
        assertNull(
            PaymentCaptureParser.parse(
                "com.android.mms",
                "95555",
                "【招商银行】提醒：您尾号8848信用卡当前可用额度19,965.00元，余额2,500.00元。",
                baseNow,
            ),
        )
    }

    // -------------------------------- Tier-A Cross-Channel Merge --------------------------------

    private fun stagedFrom(parsed: ParsedPaymentEvent, id: String = "s1", notifId: Int = 10001) =
        StagedCaptureEvent(
            id = id,
            notificationId = notifId,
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
            matchedAccountId = null,
            matchedCategoryId = null,
            drained = false,
            createdAt = parsed.occurredAt,
            updatedAt = parsed.occurredAt,
        )

    @Test
    fun `merges WeChat expense with CMB SMS enriching merchant and card while preserving notificationId`() {
        val wx = parse(PackageCatalog.WECHAT, "微信支付", "向星巴克付款¥35.00，已支付成功", at = baseNow)
        val cmb = parse("com.android.mms", "95555", "【招商银行】您尾号8848的信用卡消费人民币35.00元，商户财付通，可用额度19965.00元。", at = baseNow + 2_000L)

        val existing = stagedFrom(wx, id = "e1", notifId = 42001)
        assertTrue(PaymentCaptureMerger.canMerge(existing, cmb))
        val merged = PaymentCaptureMerger.merge(existing, cmb, nowMs = baseNow + 2_000L)

        assertEquals(42001, merged.notificationId)
        assertEquals("星巴克", merged.merchant)
        assertEquals("招商银行", merged.institution)
        assertEquals("8848", merged.cardLast4)
        assertEquals(listOf("wechat", "cmb_sms"), merged.sourceChannels)
        assertEquals("微信 + 招行短信", merged.channelLabel)
        assertFalse(merged.drained)

        // Reverse arrival order (SMS first, WeChat second) produces equally rich result.
        val existingSms = stagedFrom(cmb, id = "e2", notifId = 42002)
        assertTrue(PaymentCaptureMerger.canMerge(existingSms, wx))
        val mergedRev = PaymentCaptureMerger.merge(existingSms, wx, nowMs = baseNow + 5_000L)
        assertEquals(42002, mergedRev.notificationId)
        assertEquals("星巴克", mergedRev.merchant)
        assertEquals("招商银行", mergedRev.institution)
        assertEquals("8848", mergedRev.cardLast4)
        assertEquals(listOf("cmb_sms", "wechat"), mergedRev.sourceChannels)
    }

    @Test
    fun `does not merge same channel, WeChat self-fund, or conflicting cards`() {
        val wx1 = parse(PackageCatalog.WECHAT, "微信支付", "向星巴克付款¥35.00", at = baseNow)
        val wx2 = parse(PackageCatalog.WECHAT, "微信支付", "向瑞幸咖啡付款¥35.00", at = baseNow + 3_000L)
        assertFalse(PaymentCaptureMerger.canMerge(stagedFrom(wx1), wx2))

        val wxBalance = parse(PackageCatalog.WECHAT, "微信支付", "使用微信零钱向星巴克付款¥35.00", at = baseNow)
        val cmb = parse("com.android.mms", "95555", "【招商银行】您尾号8848信用卡消费35.00元，商户财付通", at = baseNow + 2_000L)
        assertFalse(PaymentCaptureMerger.canMerge(stagedFrom(wxBalance), cmb))

        val cmbApp = parse("cmb.pb", "招商银行", "您尾号8848信用卡消费人民币35.00元", at = baseNow)
        val cmbSmsSame = parse("com.android.mms", "95555", "【招商银行】您尾号8848信用卡消费人民币35.00元", at = baseNow + 2_000L)
        val cmbSmsOtherCard = parse("com.android.mms", "95555", "【招商银行】您尾号9999信用卡消费人民币35.00元", at = baseNow + 2_000L)
        val icbcSms = parse("com.android.mms", "95588", "【工商银行】您尾号8848卡消费人民币35.00元", at = baseNow + 2_000L)

        assertTrue(PaymentCaptureMerger.canMerge(stagedFrom(cmbApp), cmbSmsSame))
        assertFalse(PaymentCaptureMerger.canMerge(stagedFrom(cmbApp), cmbSmsOtherCard))
        assertFalse(PaymentCaptureMerger.canMerge(stagedFrom(cmbApp), icbcSms))
    }

    @Test
    fun `matches runtime snapshot account and category safely`() {
        val config = RuntimeConfigSnapshot(
            enabled = true,
            notificationQuickConfirm = true,
            accounts = listOf(
                AccountSnapshot("acc-cmb", "招行信用卡 8848", "credit_card", "CNY"),
                AccountSnapshot("acc-wx", "微信零钱", "digital_wallet", "CNY"),
            ),
            mappings = listOf(
                AccountMappingSnapshot("card_last4", "招商银行", "8848", "acc-cmb"),
            ),
            rules = listOf(
                RuleSnapshot("星巴克", "expense", null, null, "cat-coffee"),
            ),
        )
        val wx = parse(PackageCatalog.WECHAT, "微信支付", "向星巴克付款¥35.00")
        val cmb = parse("com.android.mms", "95555", "【招商银行】您尾号8848信用卡消费35.00元，商户财付通")
        val merged = PaymentCaptureMerger.merge(stagedFrom(wx), cmb, baseNow + 1_000L)
        val match = CaptureSnapshotMatcher.match(
            merchant = merged.merchant,
            institution = merged.institution,
            cardLast4 = merged.cardLast4,
            walletHint = merged.walletHint,
            direction = merged.direction,
            amountCents = merged.amountCents,
            config = config,
        )
        assertEquals("acc-cmb", match.matchedAccountId)
        assertEquals("cat-coffee", match.matchedCategoryId)
        assertTrue(CaptureNotificationPoster.formatNotificationTitle(merged).contains("星巴克"))
        assertTrue(CaptureNotificationPoster.formatNotificationTitle(merged).contains("招行8848"))
    }
}
