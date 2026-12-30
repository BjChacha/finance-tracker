import { useEffect } from 'react';
import { AppState, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { showToast } from '@/components/dialog';
import {
  captureLabels as copy,
  emitNativeTestNotification,
  openCaptureSettings,
  requestListenerRebind,
  useCaptureDiagnostics,
  useDrainCaptureEvents,
  type CaptureTestSampleId,
} from '@/features/payment-capture';
import { useTheme } from '@/theme';

function StatusRow({
  label,
  ok,
  actionLabel,
  onAction,
}: {
  label: string;
  ok: boolean;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      <Icon
        name={ok ? 'circle-check-big' : 'circle-question-mark'}
        size={18}
        color={ok ? colors.income : colors.expense}
      />
      <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={[styles.pillBtn, { borderColor: colors.primary }]}
        >
          <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '600' }}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : (
        <Text
          style={{
            color: ok ? colors.income : colors.expense,
            fontSize: 13,
            fontWeight: '600',
          }}
        >
          {ok ? copy.diagnosticsGranted : copy.diagnosticsMissing}
        </Text>
      )}
    </View>
  );
}

export default function AutoCaptureDiagnosticsScreen() {
  const { colors } = useTheme();
  const diagQuery = useCaptureDiagnostics();
  const drain = useDrainCaptureEvents();
  const diag = diagQuery.data;
  const isAndroid = Platform.OS === 'android';

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void diagQuery.refetch();
    });
    return () => sub.remove();
  }, [diagQuery]);

  const handleRebind = () => {
    const ok = requestListenerRebind();
    showToast(ok ? copy.diagnosticsRebound : '请先开启通知使用权');
    setTimeout(() => void diagQuery.refetch(), 400);
  };

  const handleTest = (sampleId: CaptureTestSampleId) => {
    const res = emitNativeTestNotification(sampleId);
    if (!res.ok) {
      showToast(copy.diagnosticsTestFailed);
      return;
    }
    showToast(copy.diagnosticsTestSuccess(Boolean(res.merged), res.channelLabel));
    drain.mutate(undefined, {
      onSuccess: () => void diagQuery.refetch(),
    });
  };

  return (
    <SecondarySheetScreen title={copy.diagnosticsTitle} variant="large">
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 32 }}
      >
        {/* 2-step HyperOS sideload restricted-settings guide */}
        <View style={[styles.guideCard, { backgroundColor: colors.card }]}>
          <Text style={[styles.guideTitle, { color: colors.text }]}>
            {copy.diagnosticsGuideTitle}
          </Text>
          <Text style={[styles.guideStep, { color: colors.textSecondary }]}>
            {copy.diagnosticsGuideStep1}
          </Text>
          <Text style={[styles.guideStep, { color: colors.textSecondary }]}>
            {copy.diagnosticsGuideStep2}
          </Text>
          <View style={styles.btnRow}>
            <Pressable
              disabled={!isAndroid}
              onPress={() => openCaptureSettings('app_details')}
              style={[styles.secondaryBtn, { borderColor: colors.border }]}
            >
              <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
                打开应用详情
              </Text>
            </Pressable>
            <Pressable
              disabled={!isAndroid}
              onPress={() => openCaptureSettings('notification_listener')}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <Text style={{ color: colors.onPrimary, fontSize: 13, fontWeight: '600' }}>
                打开通知使用权
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Live connection & permission status */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.diagnosticsStatusTitle}
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <StatusRow
              label={copy.diagnosticsListenerPermission}
              ok={Boolean(diag?.permissionGranted)}
              actionLabel={diag?.permissionGranted ? undefined : '去开启'}
              onAction={() => openCaptureSettings('notification_listener')}
            />
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <StatusRow
              label={copy.diagnosticsListenerConnected}
              ok={Boolean(diag?.listenerConnected)}
              actionLabel={copy.diagnosticsRebind}
              onAction={handleRebind}
            />
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <StatusRow
              label={copy.diagnosticsPostNotification}
              ok={Boolean(diag?.notificationPermissionGranted)}
              actionLabel={diag?.notificationPermissionGranted ? undefined : '去开启'}
              onAction={() => openCaptureSettings('notifications')}
            />
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <StatusRow
              label={copy.diagnosticsBattery}
              ok={Boolean(diag?.batteryOptimizationIgnored)}
              actionLabel={diag?.batteryOptimizationIgnored ? undefined : '去设置'}
              onAction={() => openCaptureSettings('battery')}
            />
          </View>
        </View>

        {/* Privacy counters */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.diagnosticsCountersTitle}
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <View style={styles.counterRow}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>{copy.diagnosticsMasked}</Text>
              <Text style={[styles.counterVal, { color: (diag?.maskedNotificationsCount ?? 0) > 0 ? colors.expense : colors.text }]}>
                {diag?.maskedNotificationsCount ?? 0}
              </Text>
            </View>
            {(diag?.maskedNotificationsCount ?? 0) > 0 && (
              <Text style={[styles.maskedWarning, { color: colors.expense }]}>
                {copy.diagnosticsMaskedHint}
              </Text>
            )}
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <View style={styles.counterRow}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>{copy.diagnosticsOtp}</Text>
              <Text style={[styles.counterVal, { color: colors.text }]}>{diag?.droppedOtpCount ?? 0}</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <View style={styles.counterRow}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>{copy.diagnosticsChat}</Text>
              <Text style={[styles.counterVal, { color: colors.text }]}>{diag?.droppedChatCount ?? 0}</Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <View style={styles.counterRow}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>{copy.diagnosticsDedup}</Text>
              <Text style={[styles.counterVal, { color: colors.text }]}>{diag?.droppedDedupCount ?? 0}</Text>
            </View>
          </View>
        </View>

        {/* HyperOS 2 keep-alive checklist */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.diagnosticsKeepAliveTitle}
          </Text>
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            <Pressable
              disabled={!isAndroid}
              onPress={() => openCaptureSettings('autostart')}
              style={styles.row}
            >
              <Text style={[styles.rowLabel, { color: colors.text }]}>
                {copy.diagnosticsKeepAliveAutostart}
              </Text>
              <Icon name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <Pressable
              disabled={!isAndroid}
              onPress={() => openCaptureSettings('battery')}
              style={styles.row}
            >
              <Text style={[styles.rowLabel, { color: colors.text }]}>
                {copy.diagnosticsKeepAliveBattery}
              </Text>
              <Icon name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>
                {copy.diagnosticsKeepAliveLock}
              </Text>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <Pressable
              disabled={!isAndroid}
              onPress={() => openCaptureSettings('notifications')}
              style={styles.row}
            >
              <Text style={[styles.rowLabel, { color: colors.text }]}>
                {copy.diagnosticsKeepAliveLockscreen}
              </Text>
              <Icon name="chevron-right" size={18} color={colors.textSecondary} />
            </Pressable>
          </View>
        </View>

        {/* 3 Self-test buttons */}
        <View>
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            {copy.diagnosticsTestTitle}
          </Text>
          <View style={styles.testBtnGrid}>
            <Pressable
              disabled={!isAndroid}
              onPress={() => handleTest('wechat_expense')}
              style={[styles.testBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={[styles.testBtnText, { color: colors.text }]}>
                {copy.diagnosticsTestWechat}
              </Text>
            </Pressable>
            <Pressable
              disabled={!isAndroid}
              onPress={() => handleTest('cmb_sms')}
              style={[styles.testBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <Text style={[styles.testBtnText, { color: colors.text }]}>
                {copy.diagnosticsTestCmb}
              </Text>
            </Pressable>
            <Pressable
              disabled={!isAndroid}
              onPress={() => handleTest('merged_pair')}
              style={[styles.testBtn, { backgroundColor: colors.primary, borderColor: colors.primary }]}
            >
              <Text style={[styles.testBtnText, { color: colors.onPrimary }]}>
                {copy.diagnosticsTestPair}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  guideCard: { borderRadius: 14, padding: 16, gap: 8 },
  guideTitle: { fontSize: 15, fontWeight: '700' },
  guideStep: { fontSize: 13, lineHeight: 19 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  primaryBtn: { flex: 1, paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  sectionTitle: { fontSize: 12, fontWeight: '600', marginBottom: 8, marginLeft: 4 },
  card: { borderRadius: 14, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowLabel: { flex: 1, fontSize: 14, fontWeight: '500' },
  pillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  counterVal: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  maskedWarning: { fontSize: 12, paddingHorizontal: 16, paddingBottom: 12, lineHeight: 17 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  testBtnGrid: { gap: 8 },
  testBtn: {
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  testBtnText: { fontSize: 14, fontWeight: '600' },
});
