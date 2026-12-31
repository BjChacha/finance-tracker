import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { SecondarySheetScreen } from '@/components/navigation/secondary-sheet-screen';
import { showDialog, showToast } from '@/components/dialog';
import { SingleLineTextInput } from '@/components/single-line-text-input';
import { useAccountBalances } from '@/features/accounts';
import {
  captureLabels as copy,
  useCaptureMappings,
  useRemoveCaptureMapping,
  useUpsertCaptureMapping,
} from '@/features/payment-capture';
import type { CaptureMatchKind } from '@/db/schema';
import { useTheme } from '@/theme';

const KIND_OPTIONS: ReadonlyArray<{ value: CaptureMatchKind; label: string; placeholder: string }> = [
  { value: 'card_last4', label: copy.mappingsKindCard, placeholder: '4 位尾号，如 8848' },
  { value: 'wallet_hint', label: copy.mappingsKindWallet, placeholder: '如 微信零钱 / 花呗' },
  { value: 'institution', label: copy.mappingsKindInst, placeholder: '如 招商银行' },
];

function kindLabel(kind: CaptureMatchKind): string {
  return KIND_OPTIONS.find((k) => k.value === kind)?.label ?? kind;
}

export default function AutoCaptureMappingsScreen() {
  const { colors } = useTheme();
  const mappingsQuery = useCaptureMappings();
  const accountsQuery = useAccountBalances();
  const upsert = useUpsertCaptureMapping();
  const remove = useRemoveCaptureMapping();

  const [editorOpen, setEditorOpen] = useState(false);
  const [matchKind, setMatchKind] = useState<CaptureMatchKind>('card_last4');
  const [institution, setInstitution] = useState('');
  const [matchKey, setMatchKey] = useState('');
  const [accountId, setAccountId] = useState('');

  const mappings = mappingsQuery.data ?? [];
  const accounts = accountsQuery.data ?? [];

  const openAdd = () => {
    setMatchKind('card_last4');
    setInstitution('');
    setMatchKey('');
    setAccountId(accounts[0]?.id ?? '');
    setEditorOpen(true);
  };

  const handleSave = () => {
    if (!accountId) {
      showDialog('提示', '请先选择目标账户');
      return;
    }
    upsert.mutate(
      { matchKind, institution, matchKey, accountId },
      {
        onSuccess: () => {
          setEditorOpen(false);
          showToast('映射已保存');
        },
        onError: (err) =>
          showDialog('保存失败', err instanceof Error ? err.message : String(err)),
      },
    );
  };

  const handleDelete = (id: string) => {
    showDialog(copy.mappingsDeleteTitle, copy.mappingsDeleteConfirm, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => remove.mutate(id),
      },
    ]);
  };

  return (
    <SecondarySheetScreen title={copy.mappingsTitle} variant="large">
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }}
      >
        <Text style={[styles.desc, { color: colors.textSecondary }]}>{copy.mappingsDesc}</Text>

        {mappings.length === 0 ? (
          <View style={[styles.emptyCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              {copy.mappingsEmpty}
            </Text>
          </View>
        ) : (
          <View style={[styles.card, { backgroundColor: colors.card }]}>
            {mappings.map((item, idx) => (
              <View key={item.id}>
                {idx > 0 && <View style={[styles.divider, { backgroundColor: colors.border }]} />}
                <View style={styles.row}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={[styles.rowTitle, { color: colors.text }]}>
                      {kindLabel(item.matchKind)}：{item.institution ? `${item.institution} ` : ''}
                      {item.matchKey}
                    </Text>
                    <Text style={[styles.rowMeta, { color: colors.textSecondary }]}>
                      → {item.accountName}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="删除映射"
                    hitSlop={8}
                    onPress={() => handleDelete(item.id)}
                    style={{ padding: 6 }}
                  >
                    <Icon name="trash-2" size={18} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>
            ))}
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          onPress={openAdd}
          style={[styles.addBtn, { backgroundColor: colors.primary }]}
        >
          <Icon name="plus" size={18} color={colors.onPrimary} />
          <Text style={[styles.addBtnText, { color: colors.onPrimary }]}>{copy.mappingsAdd}</Text>
        </Pressable>
      </ScrollView>

      <Modal visible={editorOpen} transparent animationType="fade" onRequestClose={() => setEditorOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: colors.card }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>{copy.mappingsAdd}</Text>

            <View style={styles.segmentRow}>
              {KIND_OPTIONS.map((opt) => {
                const selected = opt.value === matchKind;
                return (
                  <Pressable
                    key={opt.value}
                    onPress={() => setMatchKind(opt.value)}
                    style={[
                      styles.segmentBtn,
                      {
                        borderColor: selected ? colors.primary : colors.border,
                        backgroundColor: selected ? colors.primary : 'transparent',
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: selected ? colors.onPrimary : colors.text,
                        fontSize: 13,
                        fontWeight: '600',
                      }}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {matchKind === 'card_last4' && (
              <SingleLineTextInput
                value={institution}
                onChangeText={setInstitution}
                placeholder="银行机构名（可选，如 招商银行）"
                placeholderTextColor={colors.textSecondary}
                style={[styles.input, { color: colors.text, borderColor: colors.border }]}
              />
            )}

            <SingleLineTextInput
              value={matchKey}
              onChangeText={setMatchKey}
              placeholder={KIND_OPTIONS.find((k) => k.value === matchKind)?.placeholder}
              placeholderTextColor={colors.textSecondary}
              keyboardType={matchKind === 'card_last4' ? 'number-pad' : 'default'}
              style={[styles.input, { color: colors.text, borderColor: colors.border }]}
            />

            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>目标账户</Text>
            <ScrollView style={{ maxHeight: 160 }}>
              <View style={{ gap: 6 }}>
                {accounts.map((acc) => {
                  const selected = acc.id === accountId;
                  return (
                    <Pressable
                      key={acc.id}
                      onPress={() => setAccountId(acc.id)}
                      style={[
                        styles.accountOption,
                        {
                          borderColor: selected ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text style={{ color: colors.text, fontSize: 14, flex: 1 }}>{acc.name}</Text>
                      {selected && <Icon name="check" size={16} color={colors.primary} />}
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setEditorOpen(false)}
                style={[styles.modalBtn, { borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth }]}
              >
                <Text style={{ color: colors.text, fontSize: 14 }}>取消</Text>
              </Pressable>
              <Pressable
                disabled={upsert.isPending}
                onPress={handleSave}
                style={[styles.modalBtn, { backgroundColor: colors.primary }]}
              >
                <Text style={{ color: colors.onPrimary, fontSize: 14, fontWeight: '600' }}>保存</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SecondarySheetScreen>
  );
}

const styles = StyleSheet.create({
  desc: { fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  emptyCard: { borderRadius: 16, padding: 28, alignItems: 'center' },
  emptyText: { fontSize: 13, textAlign: 'center', lineHeight: 20 },
  card: { borderRadius: 16, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  rowTitle: { fontSize: 15, fontWeight: '600' },
  rowMeta: { fontSize: 12 },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
    borderRadius: 16,
  },
  addBtnText: { fontSize: 15, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: { borderRadius: 16, padding: 18, gap: 12 },
  modalTitle: { fontSize: 16, fontWeight: '700' },
  segmentRow: { flexDirection: 'row', gap: 8 },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  fieldLabel: { fontSize: 12, fontWeight: '600' },
  accountOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  modalBtn: { flex: 1, paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
});
