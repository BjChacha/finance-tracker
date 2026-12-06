import { AutomaticBackupPanel } from '@/features/backup/AutomaticBackupPanel';
import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { showDialog } from '@/components/dialog';
import { HoldToConfirmButton } from '@/components/form/hold-to-confirm-button';
import { Icon, type IconName } from '@/components/Icon';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { useExportBackup, useExportCsv, useLastBackupAt, useRestoreBackup } from '@/features/backup';
import { zh } from '@/i18n/zh';
import { dayjs } from '@/lib/date';
import { pickDocument } from '@/lib/fs';
import { useTheme } from '@/theme';

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function fileNameFromUri(uri: string): string {
  const raw = uri.split('/').pop() ?? '';
  try {
    return decodeURIComponent(raw) || raw;
  } catch {
    return raw;
  }
}

export default function BackupScreen() {
  const { colors } = useTheme();
  const { data: lastBackupAt } = useLastBackupAt();
  const exportBackup = useExportBackup();
  const exportCsv = useExportCsv();
  const restore = useRestoreBackup();
  const [busy, setBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{ uri: string; name: string } | null>(null);

  const working = busy || exportBackup.isPending || exportCsv.isPending || restore.isPending;

  async function onExportBackup() {
    try {
      await exportBackup.mutateAsync();
      showDialog(zh.backup.exportJson, zh.backup.exportDone);
    } catch (e) {
      showDialog(zh.common.error, errorMessage(e));
    }
  }

  async function onExportCsv() {
    try {
      const n = await exportCsv.mutateAsync();
      if (n === 0) showDialog(zh.backup.exportCsv, zh.backup.csvEmpty);
      else showDialog(zh.backup.exportCsv, zh.backup.csvDone(n));
    } catch (e) {
      showDialog(zh.common.error, errorMessage(e));
    }
  }

  async function onRestore(fileUri?: string) {
    setBusy(true);
    try {
      const picked = fileUri
        ? { uri: fileUri, name: fileNameFromUri(fileUri) }
        : await pickDocument(['.json']);
      if (!picked) return;
      setRestoreTarget({
        uri: picked.uri,
        name: picked.name || fileNameFromUri(picked.uri),
      });
    } catch (e) {
      showDialog(zh.common.error, errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmRestore() {
    if (!restoreTarget) return;
    const result = await restore.mutateAsync(restoreTarget.uri);
    setRestoreTarget(null);
    showDialog(
      zh.backup.restoreDone,
      zh.backup.restoreDoneDesc(result.counts.transactions),
    );
  }

  const actions: { icon: IconName; title: string; desc: string; onPress: () => void }[] = [
    {
      icon: 'upload',
      title: zh.backup.exportJson,
      desc: zh.backup.exportJsonDesc,
      onPress: onExportBackup,
    },
    { icon: 'file-text', title: zh.backup.exportCsv, desc: zh.backup.exportCsvDesc, onPress: onExportCsv },
    { icon: 'recycle', title: zh.backup.restore, desc: zh.backup.restoreDesc, onPress: () => { void onRestore(); } },
  ];

  return (
    <SecondarySheetScreen title={zh.backup.title}>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={{ padding: 16 }}
      >
        <View style={[styles.infoCard, { backgroundColor: colors.card }]}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{zh.backup.lastBackupAt}</Text>
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: '600', marginTop: 4 }}>
            {lastBackupAt ? dayjs(lastBackupAt).format('YYYY-MM-DD HH:mm') : zh.backup.never}
          </Text>
        </View>

        <AutomaticBackupPanel working={working} onRestore={(uri) => { void onRestore(uri); }} />

        {actions.map((action) => (
          <Pressable
            key={action.title}
            style={[styles.actionCard, { backgroundColor: colors.card, opacity: working ? 0.5 : 1 }]}
            disabled={working}
            onPress={action.onPress}
          >
            <Icon name={action.icon} size={24} color={colors.primary} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>
                {action.title}
              </Text>
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 3, lineHeight: 17 }}>
                {action.desc}
              </Text>
            </View>
            {working ? <ActivityIndicator color={colors.primary} /> : null}
          </Pressable>
        ))}

        <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: 12, lineHeight: 18 }}>
          {zh.backup.hint}
        </Text>
      </ScrollView>

      <Modal
        visible={restoreTarget !== null}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => {
          if (!restore.isPending) setRestoreTarget(null);
        }}
      >
        <View style={styles.confirmMask}>
          <Pressable
            accessible={false}
            style={StyleSheet.absoluteFill}
            onPress={() => {
              if (!restore.isPending) setRestoreTarget(null);
            }}
          />
          <View style={[styles.confirmCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.confirmTitle, { color: colors.text }]}>
              {zh.backup.restoreConfirmTitle}
            </Text>
            {restoreTarget?.name ? (
              <View style={[styles.fileBadge, { backgroundColor: colors.background }]}>
                <Icon name="file-text" size={14} color={colors.textSecondary} />
                <Text style={[styles.fileName, { color: colors.text }]} numberOfLines={1}>
                  {restoreTarget.name}
                </Text>
              </View>
            ) : null}
            <Text style={[styles.confirmBody, { color: colors.textSecondary }]}>
              {zh.backup.restoreConfirm1}
            </Text>
            <Text style={[styles.confirmSafety, { color: colors.textSecondary }]}>
              {zh.backup.restoreAutoSafetyHint}
            </Text>
            <View style={{ marginTop: 16 }}>
              <HoldToConfirmButton
                label={zh.backup.holdToRestore}
                holdingLabel={zh.backup.holdingToRestore}
                shortTapHint={zh.backup.holdToRestoreHint}
                busy={restore.isPending}
                onConfirm={confirmRestore}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={restore.isPending}
              onPress={() => setRestoreTarget(null)}
              style={[styles.cancelBtn, { opacity: restore.isPending ? 0.45 : 1 }]}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 15, fontWeight: '600' }}>
                {zh.common.cancel}
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  infoCard: { borderRadius: 12, padding: 16, marginBottom: 16 },
  actionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
  },
  confirmMask: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
  },
  confirmCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    padding: 20,
    boxShadow: '0 12px 40px rgba(0, 0, 0, 0.24)',
  },
  confirmTitle: { fontSize: 18, fontWeight: '700' },
  fileBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    marginTop: 12,
  },
  fileName: { flex: 1, fontSize: 13, fontWeight: '500' },
  confirmBody: { fontSize: 14, lineHeight: 20, marginTop: 12 },
  confirmSafety: { fontSize: 12, lineHeight: 18, marginTop: 6 },
  cancelBtn: { alignItems: 'center', paddingVertical: 12, marginTop: 6 },
});
