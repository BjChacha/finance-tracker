import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useCallback, useEffect, useState } from "react";
import { AppState, Platform, StyleSheet, Text, type AppStateStatus } from "react-native";
import {
	SecondarySheetScreen,
	SecondarySheetSurface,
} from "../secondary-sheet-screen";

const mockRouterBack = jest.fn();

jest.mock("expo-router", () => {
	const React = jest.requireActual<typeof import("react")>("react");
	return {
		useRouter: () => ({ back: mockRouterBack }),
		useFocusEffect: (effect: () => void | (() => void)) =>
			React.useEffect(effect, [effect]),
	};
});

function DeferredContentHarness(props: {
	onEntered: () => void;
	beforeEntry?: () => void | Promise<void>;
	initialScrimOpacity?: number;
	skipEntryAnimation?: boolean;
}) {
	const [entered, setEntered] = useState(false);
	const handleEntered = useCallback(() => {
		props.onEntered();
		setEntered(true);
	}, [props.onEntered]);

	return (
		<SecondarySheetScreen
			title="Details"
			onEntered={handleEntered}
			beforeEntry={props.beforeEntry}
			initialScrimOpacity={props.initialScrimOpacity}
			skipEntryAnimation={props.skipEntryAnimation}
		>
			{entered ? (
				<Text testID="heavy-content">Heavy content</Text>
			) : (
				<Text testID="business-summary">Business summary</Text>
			)}
		</SecondarySheetScreen>
	);
}

describe("SecondarySheetScreen entry barrier", () => {
	beforeEach(() => {
		jest.useFakeTimers();
		mockRouterBack.mockClear();
		jest.spyOn(global, "requestAnimationFrame").mockImplementation((callback) =>
			setTimeout(() => callback(Date.now()), 16) as unknown as number,
		);
		jest.spyOn(global, "cancelAnimationFrame").mockImplementation((handle) => {
			clearTimeout(handle);
		});
	});

	afterEach(() => {
		jest.runOnlyPendingTimers();
		jest.restoreAllMocks();
		jest.useRealTimers();
	});

	it("keeps the business summary visible until the measured entry animation completes", () => {
		const onEntered = jest.fn();
		render(<DeferredContentHarness onEntered={onEntered} />);

		expect(screen.getByTestId("business-summary")).toBeTruthy();
		expect(screen.queryByTestId("heavy-content")).toBeNull();

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		expect(onEntered).not.toHaveBeenCalled();

		act(() => {
			jest.runAllTimers();
		});

		expect(onEntered).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("heavy-content")).toBeTruthy();
		expect(screen.queryByTestId("business-summary")).toBeNull();
	});

	it("waits for asynchronous entry preparation before scheduling the animation", async () => {
		let resolvePreparation: (() => void) | undefined;
		const beforeEntry = jest.fn(
			() =>
				new Promise<void>((resolve) => {
					resolvePreparation = resolve;
				}),
		);
		const onEntered = jest.fn();
		render(
			<DeferredContentHarness
				onEntered={onEntered}
				beforeEntry={beforeEntry}
			/>,
		);

		expect(beforeEntry).not.toHaveBeenCalled();
		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		expect(beforeEntry).toHaveBeenCalledTimes(1);

		act(() => jest.runAllTimers());
		expect(onEntered).not.toHaveBeenCalled();

		await act(async () => {
			resolvePreparation?.();
			await Promise.resolve();
		});
		expect(onEntered).not.toHaveBeenCalled();

		act(() => jest.runAllTimers());
		expect(onEntered).toHaveBeenCalledTimes(1);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		expect(beforeEntry).toHaveBeenCalledTimes(1);
	});

	it("continues entry when asynchronous preparation rejects", async () => {
		const onEntered = jest.fn();
		render(
			<DeferredContentHarness
				onEntered={onEntered}
				beforeEntry={() => Promise.reject(new Error("reveal failed"))}
			/>,
		);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		await act(async () => {
			await Promise.resolve();
		});
		act(() => jest.runAllTimers());

		expect(onEntered).toHaveBeenCalledTimes(1);
	});

	it("ignores entry preparation that resolves after unmount", async () => {
		let resolvePreparation: (() => void) | undefined;
		const onEntered = jest.fn();
		const view = render(
			<DeferredContentHarness
				onEntered={onEntered}
				beforeEntry={() =>
					new Promise<void>((resolve) => {
						resolvePreparation = resolve;
					})
				}
			/>,
		);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		view.unmount();
		await act(async () => {
			resolvePreparation?.();
			await Promise.resolve();
		});
		act(() => jest.runAllTimers());

		expect(onEntered).not.toHaveBeenCalled();
	});

	it("forces entry completion when the animation frame callback never arrives", () => {
		const onEntered = jest.fn();
		(global.requestAnimationFrame as unknown as jest.Mock).mockImplementation(
			() => 42,
		);
		(global.cancelAnimationFrame as unknown as jest.Mock).mockImplementation(
			() => {},
		);
		render(<DeferredContentHarness onEntered={onEntered} />);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		expect(onEntered).not.toHaveBeenCalled();

		act(() => {
			jest.advanceTimersByTime(1499);
		});
		expect(onEntered).not.toHaveBeenCalled();

		act(() => {
			jest.advanceTimersByTime(1);
		});
		expect(onEntered).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("heavy-content")).toBeTruthy();

		act(() => {
			jest.advanceTimersByTime(5000);
		});
		expect(onEntered).toHaveBeenCalledTimes(1);
	});

	it("starts entry on foreground when layout never arrived", () => {
		const originalPlatform = Object.getOwnPropertyDescriptor(Platform, "OS");
		Object.defineProperty(Platform, "OS", {
			configurable: true,
			value: "android",
		});
		let listener: ((state: AppStateStatus) => void) | undefined;
		const addSpy = jest
			.spyOn(AppState, "addEventListener")
			.mockImplementation((_type, cb) => {
				listener = cb;
				return {
					remove: jest.fn(),
				} as unknown as ReturnType<typeof AppState.addEventListener>;
			});
		const onEntered = jest.fn();

		try {
			render(<DeferredContentHarness onEntered={onEntered} />);
			expect(onEntered).not.toHaveBeenCalled();
			expect(listener).toBeDefined();

			act(() => {
				listener?.("active");
			});
			act(() => {
				jest.advanceTimersByTime(16);
			});
			act(() => {
				jest.runAllTimers();
			});

			expect(onEntered).toHaveBeenCalledTimes(1);
			expect(screen.getByTestId("heavy-content")).toBeTruthy();
		} finally {
			addSpy.mockRestore();
			if (originalPlatform) {
				Object.defineProperty(Platform, "OS", originalPlatform);
			} else {
				Object.defineProperty(Platform, "OS", {
					configurable: true,
					value: "ios",
				});
			}
		}
	});

	it("keeps the quick handoff scrim at its final opacity during entry", () => {
		render(
			<DeferredContentHarness
				onEntered={jest.fn()}
				initialScrimOpacity={0.38}
			/>,
		);

		const style = StyleSheet.flatten(
			screen.getByTestId("secondary-sheet-scrim").props.style,
		);
		expect(style.opacity).toBe(0.38);
	});

	it("does not start a delayed entry after an immediate dismiss", async () => {
		const onEntered = jest.fn();
		render(<DeferredContentHarness onEntered={onEntered} />);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		await act(async () => {
			fireEvent.press(screen.getAllByLabelText("\u5173\u95ED")[0]);
			await Promise.resolve();
		});

		act(() => {
			jest.runAllTimers();
		});

		expect(onEntered).not.toHaveBeenCalled();
		expect(screen.queryByTestId("heavy-content")).toBeNull();
		expect(mockRouterBack).toHaveBeenCalledTimes(1);
	});

	it("commits an animation-free entry on the first frame after layout", () => {
		const onEntered = jest.fn();
		render(
			<DeferredContentHarness
				onEntered={onEntered}
				skipEntryAnimation
			/>,
		);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		expect(onEntered).not.toHaveBeenCalled();

		act(() => {
			jest.advanceTimersByTime(16);
		});

		expect(onEntered).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("heavy-content")).toBeTruthy();

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		act(() => {
			jest.runAllTimers();
		});
		expect(onEntered).toHaveBeenCalledTimes(1);
	});

	it("hands a still-visible sheet directly to the system exit action", async () => {
		const onDismiss = jest.fn();
		render(
			<SecondarySheetScreen
				title="Details"
				onDismiss={onDismiss}
				skipEntryAnimation
				skipExitAnimation
			>
				<Text testID="quick-add-content">Quick add</Text>
			</SecondarySheetScreen>,
		);

		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		await act(async () => {
			fireEvent.press(screen.getAllByLabelText("\u5173\u95ED")[0]);
			await Promise.resolve();
		});

		expect(onDismiss).toHaveBeenCalledTimes(1);
		expect(screen.getByTestId("quick-add-content")).toBeTruthy();
	});

	it("keeps controlled surface content mounted across open and close transitions", () => {
		const onEntered = jest.fn();
		const onExited = jest.fn();
		const onMount = jest.fn();
		const onUnmount = jest.fn();

		function MountProbe() {
			useEffect(() => {
				onMount();
				return onUnmount;
			}, []);
			return <Text testID="resident-editor">Resident editor</Text>;
		}

		const renderSurface = (visible: boolean) => (
			<SecondarySheetSurface
				visible={visible}
				title="Details"
				onRequestDismiss={jest.fn()}
				onEntered={onEntered}
				onExited={onExited}
			>
				<MountProbe />
			</SecondarySheetSurface>
		);

		const view = render(renderSurface(false));
		fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
			nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
		});
		expect(onMount).toHaveBeenCalledTimes(1);

		view.rerender(renderSurface(true));
		act(() => jest.runAllTimers());
		expect(onEntered).toHaveBeenCalledTimes(1);

		view.rerender(renderSurface(false));
		act(() => jest.runAllTimers());
		expect(onExited).toHaveBeenCalledTimes(1);
		expect(onMount).toHaveBeenCalledTimes(1);
		expect(onUnmount).not.toHaveBeenCalled();
		expect(screen.getByTestId("resident-editor")).toBeTruthy();
	});

	it("recovers sheet entry transition on Android when returning to active foreground", () => {
		const originalPlatform = Object.getOwnPropertyDescriptor(Platform, "OS");
		Object.defineProperty(Platform, "OS", {
			configurable: true,
			value: "android",
		});
		let listener: ((state: AppStateStatus) => void) | undefined;
		const addSpy = jest.spyOn(AppState, "addEventListener").mockImplementation((_type, cb) => {
			listener = cb;
			return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
		});
		const onEntered = jest.fn();

		try {
			render(
				<SecondarySheetSurface
					visible
					title="Details"
					onRequestDismiss={jest.fn()}
					onEntered={onEntered}
				>
					<Text>Body</Text>
				</SecondarySheetSurface>,
			);

			fireEvent(screen.getByTestId("secondary-sheet-card"), "layout", {
				nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 700 } },
			});
			expect(onEntered).not.toHaveBeenCalled();

			act(() => {
				listener?.("background");
				listener?.("active");
				jest.runAllTimers();
			});

			expect(onEntered).toHaveBeenCalled();
		} finally {
			addSpy.mockRestore();
			if (originalPlatform) {
				Object.defineProperty(Platform, "OS", originalPlatform);
			} else {
				Object.defineProperty(Platform, "OS", {
					configurable: true,
					value: "ios",
				});
			}
		}
	});
});
