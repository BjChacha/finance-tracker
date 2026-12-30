package expo.modules.paymentcapture

/**
 * Pure JVM matcher using the JS-synced runtime snapshot so opt-in quick-confirm mode
 * can verify both account and category are unambiguously resolved before posting the action.
 */
object CaptureSnapshotMatcher {
    fun match(
        event: ParsedPaymentEvent,
        config: RuntimeConfigSnapshot,
    ): SnapshotMatchResult = match(
        merchant = event.merchant,
        institution = event.institution,
        cardLast4 = event.cardLast4,
        walletHint = event.walletHint,
        direction = event.direction,
        amountCents = event.amountCents,
        config = config,
    )

    fun match(
        merchant: String?,
        institution: String?,
        cardLast4: String?,
        walletHint: String?,
        direction: String,
        amountCents: Long,
        config: RuntimeConfigSnapshot,
    ): SnapshotMatchResult {
        val accountIds = config.accounts.map { it.id }.toSet()
        val matchedAccountId = resolveAccountId(institution, cardLast4, walletHint, config, accountIds)
        val matchedCategoryId = resolveCategoryId(merchant, direction, amountCents, config.rules)
        return SnapshotMatchResult(
            matchedAccountId = matchedAccountId,
            matchedCategoryId = matchedCategoryId,
        )
    }

    private fun resolveAccountId(
        institution: String?,
        cardLast4: String?,
        walletHint: String?,
        config: RuntimeConfigSnapshot,
        validIds: Set<String>,
    ): String? {
        val mappings = config.mappings.filter { it.accountId in validIds }
        // Tier 1: explicit saved mappings
        if (!cardLast4.isNullOrBlank()) {
            val inst = institution.orEmpty()
            val exact = mappings.firstOrNull {
                it.matchKind == "card_last4" && it.matchKey == cardLast4 && it.institution == inst && inst.isNotEmpty()
            } ?: mappings.firstOrNull {
                it.matchKind == "card_last4" && it.matchKey == cardLast4 && it.institution.isEmpty()
            }
            if (exact != null) return exact.accountId
        }
        if (!walletHint.isNullOrBlank()) {
            val exact = mappings.firstOrNull { it.matchKind == "wallet_hint" && it.matchKey == walletHint }
            if (exact != null) return exact.accountId
        }
        if (!institution.isNullOrBlank()) {
            val exact = mappings.firstOrNull { it.matchKind == "institution" && it.matchKey == institution }
            if (exact != null) return exact.accountId
        }

        // Tier 2: unique cardLast4 in active account name
        if (!cardLast4.isNullOrBlank()) {
            val pattern = Regex("(?<!\\d)${Regex.escape(cardLast4)}(?!\\d)")
            val hits = config.accounts.filter { pattern.containsMatchIn(it.name) }
            if (hits.size == 1) return hits.first().id
        }

        // Tier 3: unambiguous wallet alias match
        val hint = walletHint.orEmpty()
        if (hint.isNotEmpty()) {
            val keywords = when {
                hint.contains("微信") || hint.contains("零钱") -> listOf("微信", "零钱")
                hint.contains("花呗") -> listOf("花呗")
                hint.contains("余额宝") -> listOf("余额宝", "支付宝")
                hint.contains("支付宝") -> listOf("支付宝")
                hint.contains("白条") -> listOf("白条", "京东")
                hint.contains("云闪付") -> listOf("云闪付")
                else -> emptyList()
            }
            for (keyword in keywords) {
                val hits = config.accounts.filter { it.name.contains(keyword, ignoreCase = true) }
                if (hits.size == 1) return hits.first().id
            }
        }
        return null
    }

    private fun resolveCategoryId(
        merchant: String?,
        direction: String,
        amountCents: Long,
        rules: List<RuleSnapshot>,
    ): String? {
        val note = merchant?.trim().orEmpty()
        if (note.isEmpty()) return null
        val txType = when (direction) {
            CaptureDirection.REFUND, CaptureDirection.INCOME -> "income"
            CaptureDirection.TRANSFER -> "transfer"
            else -> "expense"
        }
        val loweredNote = note.lowercase()
        return rules.firstOrNull { rule ->
            val kw = rule.keyword.trim()
            if (kw.isEmpty()) return@firstOrNull false
            if (!loweredNote.contains(kw.lowercase())) return@firstOrNull false
            if (rule.matchType != null && rule.matchType != txType) return@firstOrNull false
            if (rule.amountMin != null && amountCents < rule.amountMin) return@firstOrNull false
            if (rule.amountMax != null && amountCents > rule.amountMax) return@firstOrNull false
            true
        }?.categoryId
    }
}
