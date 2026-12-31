import { useSyncExternalStore } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { softZoomIn, softZoomOut } from '@/components/motion/enter';
import { ScalePressable } from '@/components/motion/scale-pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { elevation, motion, radius, typography, useTheme } from '@/theme';
import {
  dismissDialog,
  getDialogSnapshot,
  subscribeDialog,
  type DialogButton,
  type DialogButtonStyle,
} from './dialog-store';

/**
 * 全局对话框/轻提示的宿主：挂在应用根视图的最后一层，弹窗用透明 `Modal`
 * 盖住整屏（含底部页签），轻提示用绝对定位浮层，避免额外开一扇原生窗口。
 */
export function DialogHost() {
  const { dialog, toast } = useSyncExternalStore(
    subscribeDialog,
    getDialogSnapshot,
  );
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const { colors } = theme;
  const stacked = (dialog?.buttons.length ?? 0) > 2;

  return (
    <>
      <Modal
        visible={dialog !== null}
        transparent
        statusBarTranslucent
        animationType="fade"
        onRequestClose={() => {
          if (dialog?.cancelable) dismissDialog(null);
        }}
      >
        {dialog && (
          <View
            style={[
              styles.overlay,
              {
                backgroundColor: theme.dark
                  ? 'rgba(3, 7, 13, 0.66)'
                  : 'rgba(15, 23, 35, 0.4)',
              },
            ]}
          >
            <Pressable
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={StyleSheet.absoluteFill}
              onPress={() => {
                if (dialog.cancelable) dismissDialog(null);
              }}
            />
            <Animated.View
              accessibilityViewIsModal
              entering={softZoomIn(motion.base)}
              style={[
                styles.card,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.body}>
                <Text
                  accessibilityRole="header"
                  style={[styles.title, { color: colors.text }]}
                >
                  {dialog.title}
                </Text>
                {dialog.message ? (
                  <Text style={[styles.message, { color: colors.textSecondary }]}>
                    {dialog.message}
                  </Text>
                ) : null}
              </View>
              <View
                style={[
                  styles.actions,
                  stacked ? styles.actionsStacked : styles.actionsRow,
                  { borderTopColor: colors.border },
                ]}
              >
                {dialog.buttons.map((button, index) => (
                  <ScalePressable
                    key={`${button.text}-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={button.text}
                    onPress={() => dismissDialog(index)}
                    pressedScale={0.97}
                    style={[
                      styles.button,
                      stacked ? styles.buttonStacked : styles.buttonRow,
                      index > 0 &&
                        (stacked
                          ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }
                          : {
                              borderLeftWidth: StyleSheet.hairlineWidth,
                              borderLeftColor: colors.border,
                            }),
                    ]}
                  >
                    <Text
                      style={[
                        styles.buttonText,
                        { color: buttonColor(button, colors) },
                      ]}
                    >
                      {button.text}
                    </Text>
                  </ScalePressable>
                ))}
              </View>
            </Animated.View>
          </View>
        )}
      </Modal>
      {toast ? (
        <Animated.View
          key={toast.id}
          pointerEvents="none"
          entering={softZoomIn(motion.base)}
          exiting={softZoomOut(motion.exit)}
          style={[styles.toastLayer, { bottom: insets.bottom + 96 }]}
        >
          <View style={[styles.toast, { backgroundColor: colors.text }]}>
            <Text style={[styles.toastText, { color: colors.background }]}>
              {toast.text}
            </Text>
          </View>
        </Animated.View>
      ) : null}
    </>
  );
}

function buttonColor(
  button: DialogButton,
  colors: { primary: string; textSecondary: string; expense: string },
): string {
  const style: DialogButtonStyle = button.style ?? 'default';
  if (style === 'destructive') return colors.expense;
  if (style === 'cancel') return colors.textSecondary;
  return colors.primary;
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 320,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    boxShadow: elevation.overlay,
  },
  body: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 18, gap: 6 },
  title: { ...typography.title, textAlign: 'center' },
  message: { ...typography.callout, lineHeight: 21, textAlign: 'center' },
  actions: { borderTopWidth: StyleSheet.hairlineWidth },
  actionsRow: { flexDirection: 'row' },
  actionsStacked: { flexDirection: 'column' },
  button: { alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  buttonRow: { flex: 1 },
  buttonStacked: { minHeight: 46 },
  buttonText: { ...typography.bodyStrong },
  toastLayer: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  toast: {
    maxWidth: '86%',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.pill,
    opacity: 0.94,
  },
  toastText: { ...typography.subhead },
});
