import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { captureLabels, usePendingCaptureCount } from '@/features/payment-capture';
import { LedgerScreen } from '@/features/transactions/components/ledger-screen';
import { useTheme, withAlpha } from '@/theme';

export default function LedgerTab() {
  const { colors } = useTheme();
  const router = useRouter();
  const pendingCount = usePendingCaptureCount().data ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {pendingCount > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={captureLabels.inboxPendingBadge(pendingCount)}
          onPress={() => router.push('/auto-capture/inbox')}
          style={[
            styles.pill,
            {
              backgroundColor: withAlpha(colors.primary, 0.12),
              borderColor: withAlpha(colors.primary, 0.28),
            },
          ]}
        >
          <Icon name="smartphone" size={16} color={colors.primary} />
          <Text style={[styles.pillText, { color: colors.primary }]}>
            {captureLabels.inboxPendingBadge(pendingCount)}
          </Text>
          <Icon name="chevron-right" size={16} color={colors.primary} />
        </Pressable>
      )}
      <LedgerScreen filters={{}} tab />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 2,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pillText: { flex: 1, fontSize: 13, fontWeight: '600' },
});
