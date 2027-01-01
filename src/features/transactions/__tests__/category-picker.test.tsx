import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Keyboard, StyleSheet } from "react-native";
import { CategoryPickerModal } from "../components/CategoryPickerModal";
import type { CategoryNode } from "@/features/categories";

jest.mock("@/features/categories", () => ({
  useCreateCategory: () => ({
    isPending: false,
    mutateAsync: jest.fn(),
  }),
}));

jest.mock("@/components/Icon", () => ({
  Icon: () => null,
}));

const category = (id: string, name: string, parentId: string | null = null) => ({
  id,
  name,
  type: "expense" as const,
  icon: "utensils",
  color: "#F97316",
  parentId,
  sortOrder: 0,
  isPreset: 0,
  archived: 0,
});

const tree: CategoryNode[] = [
  {
    ...category("food", "餐饮"),
    children: [category("lunch", "正餐", "food")],
  },
];

function marginBottomOfSheet() {
  const style = StyleSheet.flatten(
    screen.getByTestId("category-picker-sheet").props.style,
  );
  return style.marginBottom as number;
}

describe("CategoryPickerModal keyboard avoidance", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("seeds the keyboard height when the keyboard is already visible before opening", () => {
    jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    jest.spyOn(Keyboard, "metrics").mockReturnValue({ height: 900 } as ReturnType<typeof Keyboard.metrics>);
    jest
      .spyOn(Keyboard, "addListener")
      .mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>);

    render(
      <CategoryPickerModal
        visible
        tree={tree}
        categoryType="expense"
        selectedId={null}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    expect(marginBottomOfSheet()).toBe(980);
  });

  it("does not add keyboard offset when the modal window already resized above the keyboard", () => {
    jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    jest.spyOn(Keyboard, "metrics").mockReturnValue({ height: 900 } as ReturnType<typeof Keyboard.metrics>);
    jest
      .spyOn(Keyboard, "addListener")
      .mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>);

    render(
      <CategoryPickerModal
        visible
        tree={tree}
        categoryType="expense"
        selectedId={null}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />,
    );
    expect(marginBottomOfSheet()).toBe(980);

    fireEvent(screen.getByTestId("category-picker-mask"), "layout", {
      nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 434 } },
    });
    act(() => {});
    expect(marginBottomOfSheet()).toBe(0);
  });

  it("ignores small toolbar/IME heights below the real keyboard threshold", () => {
    jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    jest.spyOn(Keyboard, "metrics").mockReturnValue({ height: 260 } as ReturnType<typeof Keyboard.metrics>);
    jest
      .spyOn(Keyboard, "addListener")
      .mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<typeof Keyboard.addListener>);

    render(
      <CategoryPickerModal
        visible
        tree={tree}
        categoryType="expense"
        selectedId={null}
        onSelect={jest.fn()}
        onClose={jest.fn()}
      />,
    );

    expect(marginBottomOfSheet()).toBe(0);
  });
});
