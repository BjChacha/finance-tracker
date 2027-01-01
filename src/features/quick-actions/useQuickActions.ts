import { useEffect, useRef } from "react";
import { AppState, Platform, type AppStateStatus } from "react-native";
import {
  useGlobalSearchParams,
  useNavigationContainerRef,
  usePathname,
  useRootNavigationState,
  useRouter,
} from "expo-router";
import * as QuickActions from "expo-quick-actions";
import type { Action } from "expo-quick-actions";
import { store as routerStore } from "expo-router/build/global-state/store";
import { getNavigateAction } from "expo-router/build/global-state/getNavigationAction";
import { resolveHref } from "expo-router/build/link/href";
import { useResidentEditorDismiss } from "@/components/navigation/resident-editor-sheet-host";
import { zh } from "@/i18n/zh";
import {
  getPendingQuickAddLaunch,
  consumePendingNaturalLanguageLaunch,
} from "@/lib/quickKeypad";
import {
  NATURAL_LANGUAGE_PATH,
  QUICK_ADD_TRANSACTION_PATH,
  toNaturalLanguageHref,
  toQuickAddTransactionHref,
} from "./pendingQuickAdd";

const IOS_ADD_TRANSACTION_PATH = "/add-transaction";

/**
 * The navigation ref owned by the most recently rendered app root. A fresh MainActivity
 * (CLEAR_TASK) starts a new React root in the same JS runtime while the previous root is still
 * tearing down; the stale root's AppState listener must not consume the handoff into the shared
 * routing queue, or the new root flushes it before its own navigator has mounted.
 */
let activeNavigationOwner: object | null = null;

/** iOS launcher shortcut for the standard card-based add flow. */
const ITEMS: Action[] = [
  {
    id: "add-transaction",
    title: zh.shortcut.addTransaction,
    icon: "add",
    params: { href: IOS_ADD_TRANSACTION_PATH },
  },
];

/**
 * Android quick-add launches are consumed pull-only:
 * - The deep link carried by MainActivity's intent is the primary channel.
 * - getPendingQuickAddLaunch() is the fallback for when ReactActivityDelegateWrapper drops the
 *   onNewIntent/deep-link callback, pulled exactly when the router root is ready and again when
 *   the app returns to the foreground.
 *
 * The previous event-push delivery reached whichever React root happened to be alive when the
 * keypad confirmed — often a stale root that CLEAR_TASK was about to destroy — racing the new
 * root's own navigation (ghost forms with stale amounts, lost forms, handoff timeouts).
 */
export function useQuickActionsBootstrap() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useGlobalSearchParams<{ handoffId?: string }>();
  const rootNavigationState = useRootNavigationState();
  const navigationRef = useNavigationContainerRef();
  const dismissResidentEditor = useResidentEditorDismiss();
  activeNavigationOwner = navigationRef ?? null;
  const lastRoutedHandoffId = useRef<string | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryNaturalRef = useRef(false);
  const retryAttemptsRef = useRef(0);
  const ROUTE_RETRY_MAX_ATTEMPTS = 100;
  const consumePendingLaunchRef = useRef<() => void>(() => {});
  const consumePendingNaturalLanguageRef = useRef<() => void>(() => {});

  const isNavigationReady = () => navigationRef?.isReady?.() ?? false;
  const isActiveNavigationOwner = () => {
    if (activeNavigationOwner !== (navigationRef ?? null)) return false;
    // expo-router keeps the active root's navigation ref in its global store. A stale
    // MainActivity root (CLEAR_TASK teardown) still holds a ready ref of its own, so comparing
    // against the store is what stops it from queueing work into a freshly mounting root.
    const currentStoreRef = routerStore.navigationRef;
    return currentStoreRef == null || currentStoreRef === navigationRef;
  };

  /**
   * Dispatches directly to this root's navigation container instead of going through
   * expo-router's global routingQueue. During a CLEAR_TASK handoff the old and new React roots
   * both subscribe to that queue, and the stale root (whose navigator is still mounted briefly)
   * consumes the queued link first, leaving the fresh root on its initial route. Dispatching on
   * the active root's ref bypasses the shared queue and lands on the visible navigator.
   */
  const dispatchNavigation = (
    href: Parameters<typeof resolveHref>[0],
    event: "REPLACE" | "NAVIGATE",
  ): boolean => {
    if (!isActiveNavigationOwner() || !isNavigationReady()) return false;
    const action = getNavigateAction(resolveHref(href), { event }, event);
    // A redirect may resolve the href to undefined and handle navigation itself.
    if (!action) return true;
    navigationRef.dispatch(action);
    return true;
  };

  const scheduleRouteRetry = () => {
    if (retryTimerRef.current !== null) return;
    if (retryAttemptsRef.current >= ROUTE_RETRY_MAX_ATTEMPTS) return;
    retryAttemptsRef.current += 1;
    // Navigation was attempted before the (new) root navigator mounted (expo-router queues
    // the action and its useEffect throws "Attempted to navigate before mounting the Root
    // Layout component"). Wait until the navigation ref reports ready, retrying shortly
    // with the latest pathname/handoff state instead of dropping the handoff forever.
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      consumePendingLaunchRef.current();
      consumePendingNaturalLanguageRef.current();
    }, 120);
  };

  const noteNavigationReady = () => {
    if (isNavigationReady()) retryAttemptsRef.current = 0;
  };

  useEffect(
    () => () => {
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (activeNavigationOwner === (navigationRef ?? null)) {
        activeNavigationOwner = null;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const handle = (action?: Action | null) => {
      if (action?.id !== "add-transaction") return;
      router.navigate(IOS_ADD_TRANSACTION_PATH);
    };

    handle(QuickActions.initial);
    void QuickActions.setItems(ITEMS).catch(() => {});
    const subscription = QuickActions.addListener(handle);
    return () => subscription.remove();
  }, [router]);

  useEffect(() => {
    if (Platform.OS !== "android" || !rootNavigationState?.key) return;
    consumePendingLaunch();
    consumePendingNaturalLanguage();
    // rootNavigationState.key changes when the router remounts (new root after CLEAR_TASK);
    // re-pulling then covers the startup race where the deep link was dropped entirely.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootNavigationState?.key]);

  useEffect(() => {
    if (Platform.OS !== "android" || !rootNavigationState?.key) return;
    const subscription = AppState.addEventListener(
      "change",
      (state: AppStateStatus) => {
        if (state !== "active") return;
        // Foreground pull: a reused singleTask MainActivity can drop its onNewIntent deep link
        // while React is still settling; by the time the user is back, the root is stable.
        // The pendingLaunch native side keeps a 30s TTL and is cleared once routed/completed.
        consumePendingLaunch();
        consumePendingNaturalLanguage();
      },
    );
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, params.handoffId, rootNavigationState?.key]);

  /** Idempotent: skips when this launch was already routed or the deep link already landed. */
  const consumePendingLaunch = () => {
    if (!isActiveNavigationOwner()) return;
    const launch = getPendingQuickAddLaunch();
    if (!launch) return;
    if (
      pathname === QUICK_ADD_TRANSACTION_PATH &&
      params.handoffId === launch.handoffId
    ) {
      lastRoutedHandoffId.current = launch.handoffId;
      return;
    }
    if (lastRoutedHandoffId.current === launch.handoffId) return;

    // The router queues actions and runs them in a passive effect inside NavigationContainer;
    // before the navigator ref reports ready that flush throws asynchronously and crashes RN.
    // Wait for readiness before queueing instead of relying on a synchronous try/catch.
    if (!isNavigationReady()) {
      scheduleRouteRetry();
      return;
    }

    // The resident editor lives outside the router stack and must be hidden before replacement.
    // A single replace avoids exposing an intermediate root route during the handoff.
    dismissResidentEditor();
    try {
      if (!dispatchNavigation(toQuickAddTransactionHref(launch), "REPLACE")) {
        scheduleRouteRetry();
        return;
      }
      // Only mark routed once navigation was accepted; a throw before the root mounted must
      // stay retryable instead of silently swallowing the launch.
      lastRoutedHandoffId.current = launch.handoffId;
      noteNavigationReady();
    } catch {
      scheduleRouteRetry();
    }
  };
  consumePendingLaunchRef.current = consumePendingLaunch;

  /**
   * Fallback for the 一句话记账 shortcut. Expo's activity delegate can swallow onNewIntent, in
   * which case the deep link never reaches the router and the previous route stays on screen.
   * The native side records the launch, so pull it and route ourselves.
   */
  const consumePendingNaturalLanguage = () => {
    if (!isActiveNavigationOwner()) return;
    if (pathname === NATURAL_LANGUAGE_PATH) {
      // Already routed by the deep link; just drop the flag so it cannot fire later.
      retryNaturalRef.current = false;
      consumePendingNaturalLanguageLaunch();
      return;
    }
    if (!consumePendingNaturalLanguageLaunch() && !retryNaturalRef.current) return;
    if (!isNavigationReady()) {
      retryNaturalRef.current = true;
      scheduleRouteRetry();
      return;
    }
    try {
      dismissResidentEditor();
      if (!dispatchNavigation(toNaturalLanguageHref(), "NAVIGATE")) {
        retryNaturalRef.current = true;
        scheduleRouteRetry();
        return;
      }
      retryNaturalRef.current = false;
      noteNavigationReady();
    } catch {
      retryNaturalRef.current = true;
      scheduleRouteRetry();
    }
  };
  consumePendingNaturalLanguageRef.current = consumePendingNaturalLanguage;
}
