import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ScalePressable } from '@/components/motion/scale-pressable';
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
        <ScalePressable
          accessibilityRole="button"
          accessibilityLabel={captureLabels.inboxPendingBadge(pendingCount)}
          onPress={() => router.push('/auto-capture/inbox')}
          style={[
            styles.pill,
            {
              backgroundColor: colors.selection,
              borderColor: withAlpha(colors.primary, 0.35),
            },
          ]}
        >
          <Icon name="smartphone" size={16} color={colors.primary} />
          <Text style={[styles.pillText, { color: colors.primary }]}>
            {captureLabels.inboxPendingBadge(pendingCount)}
          </Text>
          <Icon name="chevron-right" size={16} color={colors.primary} />
        </ScalePressable>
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
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pillText: { flex: 1, fontSize: 13, fontWeight: '600' },
});
