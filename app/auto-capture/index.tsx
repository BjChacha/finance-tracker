import { useCallback, useEffect } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Icon } from '@/components/Icon';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { showDialog } from '@/components/dialog';
import {
  CHANNEL_GROUPS,
  captureLabels as copy,
  useCaptureConfig,
  useCaptureDiagnostics,
  useDrainCaptureEvents,
  usePendingCaptureCount,
  useUpdateCaptureConfig,
  type CaptureChannelPackage,
} from '@/features/payment-capture';
import { useTheme } from '@/theme';

function isGroupEnabled(enabledPackages: readonly string[], group: CaptureChannelPackage): boolean {
  return group.packages.every((pkg) => enabledPackages.includes(pkg));
}

function toggleGroupPackages(
  enabledPackages: readonly string[],
  group: CaptureChannelPackage,
  enabled: boolean,
): string[] {
  const next = new Set(enabledPackages);
  for (const pkg of group.packages) {
    if (enabled) next.add(pkg);
    else next.delete(pkg);
  }
  return [...next];
}

export default function AutoCaptureHubScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const configQuery = useCaptureConfig();
  const diagnosticsQuery = useCaptureDiagnostics();
  const pendingCountQuery = usePendingCaptureCount();
  const updateConfig = useUpdateCaptureConfig();
  const drain = useDrainCaptureEvents();

  const config = configQuery.data;
  const diag = diagnosticsQuery.data;
  const pendingCount = pendingCountQuery.data ?? 0;
  const isAndroid = Platform.OS === 'android';

  const refresh = useCallback(() => {
    void diagnosticsQuery.refetch();
    void pendingCountQuery.refetch();
    if (isAndroid) drain.mutate();
  }, [diagnosticsQuery, drain, isAndroid, pendingCountQuery]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const onToggleMaster = (next: boolean) => {
    if (next && isAndroid && !diag?.permissionGranted) {
      showDialog(
        copy.permissionWarningTitle,
        copy.permissionWarningDesc,
        [
          { text: '取消', style: 'cancel' },
          {
            text: copy.permissionOpenAction,
            onPress: () => {
              void updateConfig.mutateAsync({ enabled: true });
              router.push('/auto-capture/diagnostics');
            },
          },
        ],
      );
      return;
    }
    void updateConfig.mutateAsync({ enabled: next });
  };

  return (
    <SecondarySheetScreen title={copy.title} variant="large">
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 32 }}
      >
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {isAndroid ? copy.subtitle : copy.androidOnly}
        </Text>

        {/* Master switch */}
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.switchRow}>
            <View style={styles.switchText}>
              <Text style={[styles.rowTitle, { color: colors.text }]}>{copy.masterTitle}</Text>
              <Text style={[styles.rowDesc, { color: colors.textSecondary }]}>
                {config?.enabled ? copy.masterDescOn : copy.masterDescOff}
              </Text>
            </View>
            <Switch
              value={Boolean(config?.enabled)}
              disabled={!isAndroid || !config || updateConfig.isPending}
              onValueChange={onToggleMaster}
              trackColor={{ false: colors.border, true: colors.primary + '55' }}
              thumbColor={config?.enabled ? colors.primary : colors.card}
              ios_backgroundColor={colors.border}
            />
          </View>
        </View>

        {/* Permission warning banner */}
        {isAndroid && diag && !diag.permissionGranted && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={copy.permissionWarningTitle}
            onPress={() => router.push('/auto-capture/diagnostics')}
            style={[
              styles.warningCard,
              { backgroundColor: colors.card, borderColor: colors.expense },
            ]}
          >
            <Icon name="circle-alert" size={20} color={colors.expense} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.rowTitle, { color: colors.expense }]}>
                {copy.permissionWarningTitle}
              </Text>
              <Text style={[styles.rowDesc, { color: colors.textSecondary }]}>
                {copy.permissionWarningDesc}
              </Text>
            </View>
            <Icon name="chevron-right" size={18} color={colors.textSecondary} />
          </Pressable>
        )}

        {/* Navigation entries */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.entriesTitle}
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.inboxTitle}
              onPress={() => router.push('/auto-capture/inbox')}
              style={styles.navRow}
            >
              <Icon name="file-text" size={20} color={colors.primary} />
              <Text style={[styles.rowTitle, { color: colors.text, flex: 1 }]}>
                {copy.inboxTitle}
              </Text>
              {pendingCount > 0 && (
                <View style={[styles.badge, { backgroundColor: colors.primary }]}>
                  <Text style={[styles.badgeText, { color: colors.onPrimary }]}>
                    {pendingCount}
                  </Text>
                </View>
              )}
              <Icon name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.mappingsTitle}
              onPress={() => router.push('/auto-capture/mappings')}
              style={styles.navRow}
            >
              <Icon name="credit-card" size={20} color={colors.primary} />
              <Text style={[styles.rowTitle, { color: colors.text, flex: 1 }]}>
                {copy.mappingsTitle}
              </Text>
              <Icon name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.diagnosticsTitle}
              onPress={() => router.push('/auto-capture/diagnostics')}
              style={styles.navRow}
            >
              <Icon name="smartphone" size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, { color: colors.text }]}>
                  {copy.diagnosticsTitle}
                </Text>
                {isAndroid && diag && (
                  <Text style={[styles.rowDesc, { color: colors.textSecondary }]}>
                    {diag.listenerConnected ? '后台监听已连接' : '后台监听未连接'}
                  </Text>
                )}
              </View>
              <Icon name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>

        {/* Monitored channel switches */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.channelsTitle}
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            {CHANNEL_GROUPS.map((group, index) => {
              const checked = config ? isGroupEnabled(config.enabledPackages, group) : group.defaultEnabled;
              return (
                <View key={group.id}>
                  {index > 0 && (
                    <View style={[styles.divider, { backgroundColor: colors.border }]} />
                  )}
                  <View style={styles.switchRow}>
                    <View style={styles.switchText}>
                      <Text style={[styles.rowTitle, { color: colors.text }]}>{group.label}</Text>
                      <Text style={[styles.rowDesc, { color: colors.textSecondary }]}>
                        {group.description}
                      </Text>
                    </View>
                    <Switch
                      value={checked}
                      disabled={!isAndroid || !config || updateConfig.isPending}
                      onValueChange={(value) => {
                        if (!config) return;
                        void updateConfig.mutateAsync({
                          enabledPackages: toggleGroupPackages(config.enabledPackages, group, value),
                        });
                      }}
                      trackColor={{ false: colors.border, true: colors.primary + '55' }}
                      thumbColor={checked ? colors.primary : colors.card}
                      ios_backgroundColor={colors.border}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        </View>

        {/* Default-OFF optional enhancements */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.advancedTitle}
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={[styles.rowTitle, { color: colors.text }]}>
                  {copy.aiFallbackTitle}
                </Text>
                <Text style={[styles.rowDesc, { color: colors.textSecondary }]}>
                  {copy.aiFallbackDesc}
                </Text>
              </View>
              <Switch
                value={Boolean(config?.aiFallbackEnabled)}
                disabled={!isAndroid || !config || updateConfig.isPending}
                onValueChange={(value) =>
                  void updateConfig.mutateAsync({ aiFallbackEnabled: value })
                }
                trackColor={{ false: colors.border, true: colors.primary + '55' }}
                thumbColor={config?.aiFallbackEnabled ? colors.primary : colors.card}
                ios_backgroundColor={colors.border}
              />
            </View>

            <View style={[styles.divider, { backgroundColor: colors.border }]} />

            <View style={styles.switchRow}>
              <View style={styles.switchText}>
                <Text style={[styles.rowTitle, { color: colors.text }]}>
                  {copy.quickConfirmTitle}
                </Text>
                <Text style={[styles.rowDesc, { color: colors.textSecondary }]}>
                  {copy.quickConfirmDesc}
                </Text>
              </View>
              <Switch
                value={Boolean(config?.notificationQuickConfirm)}
                disabled={!isAndroid || !config || updateConfig.isPending}
                onValueChange={(value) =>
                  void updateConfig.mutateAsync({ notificationQuickConfirm: value })
                }
                trackColor={{ false: colors.border, true: colors.primary + '55' }}
                thumbColor={config?.notificationQuickConfirm ? colors.primary : colors.card}
                ios_backgroundColor={colors.border}
              />
            </View>
          </View>
        </View>
      </ScrollView>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  subtitle: { fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  sectionTitle: { fontSize: 12, fontWeight: '600', marginBottom: 8, marginLeft: 4 },
  card: { borderRadius: 14, overflow: 'hidden' },
  warningCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  switchText: { flex: 1, gap: 3 },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowDesc: { fontSize: 12, lineHeight: 17 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  badge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 12, fontWeight: '700' },
});
