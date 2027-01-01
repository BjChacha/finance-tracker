import { fireEvent, render, screen } from "@testing-library/react-native";
import { todayKey } from "@/lib/date";
import { ReportList } from "../components/report-list";
import { useReportList } from "../hooks";
import { reportsText as copy } from "../labels";
import { closedPeriodSelections } from "../periods";
import type { ReportSummary } from "../repository";

jest.mock("../hooks", () => ({
  useReportList: jest.fn(),
}));

const mockUseReportList = jest.mocked(useReportList);

const closed = closedPeriodSelections(todayKey());
const closedKey = (period: "month" | "quarter" | "year") =>
  closed.find((item) => item.period === period)!.key;

beforeEach(() => {
  jest.clearAllMocks();
  mockUseReportList.mockReturnValue({
    isPending: false,
    data: [],
  } as unknown as ReturnType<typeof useReportList>);
});

describe("ReportList", () => {
  it("switches between month, quarter and year and opens the closed period from an empty list", () => {
    const onOpenPeriod = jest.fn();
    render(<ReportList onOpen={jest.fn()} onOpenPeriod={onOpenPeriod} />);

    expect(
      screen.getByLabelText(copy.periodType.month).props.accessibilityState,
    ).toEqual({ selected: true });
    fireEvent.press(screen.getByLabelText(copy.openPeriod(copy.periodType.month)));
    expect(onOpenPeriod).toHaveBeenLastCalledWith("month", closedKey("month"));

    fireEvent.press(screen.getByLabelText(copy.periodType.quarter));
    expect(
      screen.getByLabelText(copy.periodType.quarter).props.accessibilityState,
    ).toEqual({ selected: true });
    fireEvent.press(screen.getByLabelText(copy.openPeriod(copy.periodType.quarter)));
    expect(onOpenPeriod).toHaveBeenLastCalledWith("quarter", closedKey("quarter"));

    fireEvent.press(screen.getByLabelText(copy.periodType.year));
    fireEvent.press(screen.getByLabelText(copy.openPeriod(copy.periodType.year)));
    expect(onOpenPeriod).toHaveBeenLastCalledWith("year", closedKey("year"));
  });

  it("shows only reports of the selected period type and opens the pressed report", () => {
    const monthReport = {
      period: "month",
      periodKey: "2026-12",
      moodLabel: "松弛感",
      headline: "十二月很松弛",
      generatedAt: Date.UTC(2027, 0, 1),
    } as ReportSummary;
    const quarterReport = {
      period: "quarter",
      periodKey: "2026-Q4",
      moodLabel: "稳步向前",
      headline: "第四季度稳住了",
      generatedAt: Date.UTC(2027, 0, 2),
    } as ReportSummary;
    mockUseReportList.mockReturnValue({
      isPending: false,
      data: [quarterReport, monthReport],
    } as unknown as ReturnType<typeof useReportList>);
    const onOpen = jest.fn();
    render(<ReportList onOpen={onOpen} onOpenPeriod={jest.fn()} />);

    expect(screen.getByText("十二月很松弛")).toBeTruthy();
    expect(screen.queryByText("第四季度稳住了")).toBeNull();
    fireEvent.press(screen.getByLabelText("2026年12月"));
    expect(onOpen).toHaveBeenCalledWith(monthReport);

    fireEvent.press(screen.getByLabelText(copy.periodType.quarter));
    expect(screen.queryByText("十二月很松弛")).toBeNull();
    expect(screen.getByText("第四季度稳住了")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("2026年 Q4"));
    expect(onOpen).toHaveBeenLastCalledWith(quarterReport);
  });
});
