import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { HoldToConfirmButton } from "@/components/form/hold-to-confirm-button";
import { NotchSlider } from "@/components/form/notch-slider";
import { ChartStage } from "@/components/motion/chart-stage";
import { ContrastProgressBar } from "@/components/motion/contrast-progress-bar";
import { DownloadRingButton } from "@/components/motion/download-ring-button";
import { GeometricLoader } from "@/components/motion/geometric-loader";
import { GrowBar } from "@/components/motion/grow-bar";
import { RollingNumber } from "@/components/motion/rolling-number";
import { ScalePressable } from "@/components/motion/scale-pressable";
import { SlidingIndicator } from "@/components/motion/sliding-indicator";
import { StaggerItem } from "@/components/motion/stagger-item";
import { motion, rubberBand } from "../motion";

jest.mock("@/components/Icon", () => ({ Icon: () => null }));
jest.mock("@/components/dialog", () => ({
  showDialog: jest.fn(),
  showToast: jest.fn(),
}));
jest.mock("@/lib/haptics", () => ({
  fireSelectionHaptic: jest.fn(),
}));

describe("rubberBand invariants", () => {
  it("preserves values inside [min, max] and bounds all outliers asymptotically", () => {
    expect(rubberBand(0, 0, 1, 0.28)).toBe(0);
    expect(rubberBand(0.5, 0, 1, 0.28)).toBe(0.5);
    expect(rubberBand(1, 0, 1, 0.28)).toBe(1);

    let prevHigh = 1;
    for (const d of [0.05, 0.2, 1, 5, 100, 10_000]) {
      const out = rubberBand(1 + d, 0, 1, 0.28);
      expect(out).toBeGreaterThan(prevHigh);
      expect(out).toBeLessThan(1 + 0.28);
      expect(out - 1).toBeLessThan(d);
      prevHigh = out;
    }

    let prevLow = 0;
    for (const d of [0.05, 0.2, 1, 5, 100, 10_000]) {
      const out = rubberBand(-d, 0, 1, 0.28);
      expect(out).toBeLessThan(prevLow);
      expect(out).toBeGreaterThan(-0.28);
      expect(0 - out).toBeLessThan(d);
      prevLow = out;
    }
  });

  it("handles non-finite inputs and inverted bounds safely without producing NaN", () => {
    expect(Number.isNaN(rubberBand(Number.NaN, 0, 1, 0.28))).toBe(false);
    expect(rubberBand(Number.POSITIVE_INFINITY, 0, 1, 0.28)).toBeCloseTo(1.28, 6);
    expect(rubberBand(Number.NEGATIVE_INFINITY, 0, 1, 0.28)).toBeCloseTo(-0.28, 6);
    expect(rubberBand(0.5, 1, 0, 0.28)).toBe(0.5);
    expect(rubberBand(5, 0, 1, 0)).toBe(1);
  });
});

describe("Quick-add zero-latency architecture gate", () => {
  it("keeps CalcKeypad and AmountDisplay free of rolling digits or infinite loaders", () => {
    const repoRoot = path.resolve(__dirname, "..", "..", "..");
    const calcKeypad = fs.readFileSync(
      path.join(repoRoot, "src/features/transactions/components/CalcKeypad.tsx"),
      "utf8",
    );
    const amountDisplay = fs.readFileSync(
      path.join(repoRoot, "src/features/transactions/components/AmountDisplay.tsx"),
      "utf8",
    );

    for (const source of [calcKeypad, amountDisplay]) {
      expect(source).not.toMatch(/RollingNumber/);
      expect(source).not.toMatch(/GeometricLoader/);
      expect(source).not.toMatch(/withRepeat/);
      expect(source).not.toMatch(/useMotionActive/);
    }
  });
});

describe("Motion UI components smoke & recovery", () => {
  it("NotchSlider commits selected discrete options via tap", () => {
    const onChange = jest.fn();
    render(
      <NotchSlider
        options={[50, 80, 90, 100]}
        value={80}
        formatLabel={(v) => `${v}%`}
        accessibilityLabel="Alert threshold"
        onChange={onChange}
      />,
    );
    fireEvent.press(screen.getByRole("button", { name: "90%" }));
    expect(onChange).toHaveBeenCalledWith(90);
  });

  it("HoldToConfirmButton rejects short taps with hint and confirms after full hold", async () => {
    jest.useFakeTimers();
    const onConfirm = jest.fn();
    try {
      render(
        <HoldToConfirmButton
          label="长按恢复"
          shortTapHint="请按住 1.2 秒"
          durationMs={motion.hold.confirmMs}
          onConfirm={onConfirm}
        />,
      );
      const btn = screen.getByRole("button", { name: "长按恢复" });

      act(() => {
        fireEvent(btn, "pressIn");
        jest.advanceTimersByTime(100);
        fireEvent(btn, "pressOut");
      });
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.getByText("请按住 1.2 秒")).toBeTruthy();

      await act(async () => {
        fireEvent(btn, "pressIn");
        jest.advanceTimersByTime(motion.hold.confirmMs);
        await Promise.resolve();
      });
      expect(onConfirm).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("renders ContrastProgressBar, DownloadRingButton, GeometricLoader, and RollingNumber cleanly", () => {
    const onStart = jest.fn();
    const onCancel = jest.fn();
    render(
      <>
        <ContrastProgressBar percent={140} color="#EF4444" height={22} label="140%" />
        <DownloadRingButton
          state="downloading"
          progress={0.42}
          idleLabel="下载更新"
          progressText="下载中 42%"
          cancelHint="点击取消"
          onStart={onStart}
          onCancel={onCancel}
        />
        <GeometricLoader variant="paper-fold" accessibilityLabel="生成中" />
        <GeometricLoader variant="signal-return" accessibilityLabel="识别中" />
        <RollingNumber value={12345} formatted="¥123.45" fontSize={36} color="#1C1917" />
      </>,
    );

    expect(screen.getByText("140%")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "点击取消" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("生成中")).toBeTruthy();
    expect(screen.getByLabelText("识别中")).toBeTruthy();
    expect(screen.getByText("¥123.45")).toBeTruthy();
  });

  it("renders the shared entrance/press primitives without crashing and keeps presses wired", () => {
    const onPress = jest.fn();
    render(
      <>
        <ChartStage testID="chart-stage">
          <GrowBar percent={140} color="#EF4444" height={6} trackColor="#EEEEEE" />
        </ChartStage>
        <SlidingIndicator
          index={1}
          trackWidth={120}
          itemWidth={40}
          gap={4}
          height={2}
          color="#F59E0B"
        />
        <StaggerItem index={0}>
          <ScalePressable accessibilityRole="button" accessibilityLabel="入口" onPress={onPress}>
            <></>
          </ScalePressable>
        </StaggerItem>
      </>,
    );

    expect(screen.getByTestId("chart-stage")).toBeTruthy();
    fireEvent.press(screen.getByRole("button", { name: "入口" }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
