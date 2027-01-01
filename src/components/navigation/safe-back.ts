type BackCapableRouter = {
	back: () => void;
	canGoBack?: () => boolean;
	replace?: (href: "/") => void;
};

/**
 * Dismiss the current screen, falling back to the home tab when the screen was opened as the
 * root of a deep link (cold start on `/add-transaction`, `/recurring/edit`, `/import`, …).
 * `router.back()` is a silent no-op in that case and leaves the user on a dead screen.
 */
export function navigateBackOrHome(router: BackCapableRouter): void {
	let canGoBack = false;
	try {
		canGoBack = router.canGoBack?.() ?? false;
	} catch {
		canGoBack = false;
	}
	if (canGoBack) {
		router.back();
		return;
	}
	if (router.replace) {
		router.replace("/");
		return;
	}
	router.back();
}
