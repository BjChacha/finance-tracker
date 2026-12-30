import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { showDialog, showToast } from '@/components/dialog';
import { useAccountBalances } from '@/features/accounts';
import {
  captureDirectionToTxType,
  captureLabels as copy,
  formatSourceBadges,
  invalidateCaptureQueries,
  updateInboxStatus,
  useCaptureItem,
  useDrainCaptureEvents,
  useUpsertCaptureMapping,
} from '@/features/payment-capture';
import { keywordFromNote, useUpsertRule } from '@/features/rules';
import {
  TransactionForm,
  useCreateTransaction,
  type TxFormInitialValues,
  type TxInput,
} from '@/features/transactions';
import { AUTO_CAPTURE_TAG } from '@/features/transactions/tags';
import type { CaptureInboxRow, CaptureMatchKind } from '@/db/schema';
import { useTheme, withAlpha } from '@/theme';

function mappingCandidate(
  row: CaptureInboxRow,
): { matchKind: CaptureMatchKind; institution: string; matchKey: string; displayLabel: string } | null {
  if (row.cardLast4) {
    return {
      matchKind: 'card_last4',
      institution: row.institution ?? '',
      matchKey: row.cardLast4,
      displayLabel: row.institution ? `${row.institution}尾号${row.cardLast4}` : `尾号${row.cardLast4}`,
    };
  }
  if (row.walletHint) {
    return {
      matchKind: 'wallet_hint',
      institution: '',
      matchKey: row.walletHint,
      displayLabel: row.walletHint,
    };
  }
  if (row.institution) {
    return {
      matchKind: 'institution',
      institution: '',
      matchKey: row.institution,
      displayLabel: row.institution,
    };
  }
  return null;
}

export default function AutoCaptureReviewScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ id?: string }>();
  const targetId = typeof params.id === 'string' ? params.id : '';

  const itemQuery = useCaptureItem(targetId);
  const drain = useDrainCaptureEvents();
  const accountsQuery = useAccountBalances();
  const createTx = useCreateTransaction();
  const upsertMapping = useUpsertCaptureMapping();
  const upsertRule = useUpsertRule();
  const [attemptedDrain, setAttemptedDrain] = useState(false);

  // Cold-start deep link from notification: event may still sit in native staging DB.
  useEffect(() => {
    if (!targetId || itemQuery.isPending || itemQuery.data || attemptedDrain) return;
    setAttemptedDrain(true);
    drain.mutate(undefined, {
      onSuccess: () => {
        void itemQuery.refetch();
      },
    });
  }, [attemptedDrain, drain, itemQuery, targetId]);

  const row = itemQuery.data ?? null;
  const accountNames = useMemo(
    () => new Map((accountsQuery.data ?? []).map((a) => [a.id, a.name])),
    [accountsQuery.data],
  );

  const initialValues = useMemo<Partial<TxFormInitialValues> | undefined>(() => {
    if (!row) return undefined;
    return {
      type: captureDirectionToTxType(row.direction),
      typeLocked: true,
      amount: row.amountCents,
      fee: 0,
      accountId: row.matchedAccountId ?? '',
      toAccountId: null,
      categoryId: row.matchedCategoryId ?? null,
      projectId: null,
      dateMs: row.occurredAt,
      note: row.merchant ?? row.channelLabel,
      tags: [AUTO_CAPTURE_TAG],
      currency: row.currency,
    };
  }, [row]);

  const close = useCallback(() => {
    router.back();
  }, [router]);

  const promptPostConfirmHelpers = useCallback(
    (item: CaptureInboxRow, submitted: TxInput) => {
      const candidate = mappingCandidate(item);
      const shouldAskMapping =
        candidate !== null &&
        submitted.accountId !== item.matchedAccountId &&
        Boolean(submitted.accountId);
      const keyword = keywordFromNote(submitted.note ?? '');
      const shouldAskRule =
        keyword.length >= 2 &&
        Boolean(submitted.categoryId) &&
        submitted.categoryId !== item.matchedCategoryId;

      const askRule = () => {
        if (!shouldAskRule) {
          close();
          return;
        }
        showDialog(
          copy.reviewCreateRuleTitle,
          copy.reviewCreateRuleBody(keyword),
          [
            { text: copy.reviewSkip, style: 'cancel', onPress: close },
            {
              text: copy.reviewCreateRuleAction,
              onPress: () => {
                void upsertRule
                  .mutateAsync({
                    name: keyword,
                    keyword,
                    matchType: submitted.type,
                    amountMin: null,
                    amountMax: null,
                    categoryId: submitted.categoryId,
                  })
                  .then(() => showToast('已创建分类规则'))
                  .catch(() => {})
                  .finally(close);
              },
            },
          ],
          { cancelable: false },
        );
      };

      if (shouldAskMapping && candidate) {
        const accountName = accountNames.get(submitted.accountId) ?? '所选账户';
        showDialog(
          copy.reviewSaveMappingTitle,
          copy.reviewSaveMappingBody(candidate.displayLabel, accountName),
          [
            { text: copy.reviewSkip, style: 'cancel', onPress: askRule },
            {
              text: copy.reviewSaveMappingAction,
              onPress: () => {
                void upsertMapping
                  .mutateAsync({
                    matchKind: candidate.matchKind,
                    institution: candidate.institution,
                    matchKey: candidate.matchKey,
                    accountId: submitted.accountId,
                  })
                  .then(() => showToast('已记住账户映射'))
                  .catch(() => {})
                  .finally(askRule);
              },
            },
          ],
          { cancelable: false },
        );
        return;
      }

      if (shouldAskRule) {
        askRule();
        return;
      }
      close();
    },
    [accountNames, close, upsertMapping, upsertRule],
  );

  const handleSubmit = useCallback(
    async (input: TxInput) => {
      if (!row) return;
      const tags = input.tags?.includes(AUTO_CAPTURE_TAG)
        ? input.tags
        : [...(input.tags ?? []), AUTO_CAPTURE_TAG];
      const finalInput: TxInput = {
        ...input,
        tags,
        clientTag: `capture:${row.stagedId}`,
      };
      const txId = await createTx.mutateAsync(finalInput);
      await updateInboxStatus(row.id, 'confirmed', txId);
      await invalidateCaptureQueries(qc);
      showToast(copy.reviewSaved);
      promptPostConfirmHelpers(row, finalInput);
    },
    [createTx, promptPostConfirmHelpers, qc, row],
  );

  if (itemQuery.isPending || (drain.isPending && !row)) {
    return (
      <SecondarySheetScreen title={copy.reviewTitle} variant="large">
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
          <Text style={[styles.hint, { color: colors.textSecondary }]}>{copy.reviewLoading}</Text>
        </View>
      </SecondarySheetScreen>
    );
  }

  if (!row || !initialValues) {
    return (
      <SecondarySheetScreen title={copy.reviewTitle} variant="compact">
        <View style={styles.center}>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>{copy.reviewMissing}</Text>
        </View>
      </SecondarySheetScreen>
    );
  }

  return (
    <SecondarySheetScreen title={copy.reviewTitle} variant="large">
      <View style={[styles.sourceBanner, { backgroundColor: withAlpha(colors.primary, 0.08) }]}>
        <View style={[styles.sourcePill, { backgroundColor: colors.primary }]}>
          <Text style={[styles.sourcePillText, { color: colors.onPrimary }]}>
            {formatSourceBadges(row)}
          </Text>
        </View>
        <Text style={[styles.previewText, { color: colors.textSecondary }]} numberOfLines={2}>
          {row.rawPreview || row.channelLabel}
        </Text>
      </View>

      <TransactionForm
        mode="create"
        initialValues={initialValues}
        clientTag={`capture:${row.stagedId}`}
        submitting={createTx.isPending}
        onSubmit={handleSubmit}
      />
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  center: {
    paddingVertical: 48,
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  hint: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  sourceBanner: {
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sourcePill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  sourcePillText: { fontSize: 11, fontWeight: '700' },
  previewText: { flex: 1, fontSize: 12, lineHeight: 16 },
});
