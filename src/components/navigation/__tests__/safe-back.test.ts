import { navigateBackOrHome } from "../safe-back";

describe("navigateBackOrHome", () => {
  it("goes back when there is history to pop", () => {
    const back = jest.fn();
    const replace = jest.fn();
    navigateBackOrHome({ back, canGoBack: () => true, replace });
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it("replaces with home when the sheet is the root of a deep link", () => {
    const back = jest.fn();
    const replace = jest.fn();
    navigateBackOrHome({ back, canGoBack: () => false, replace });
    expect(replace).toHaveBeenCalledWith("/");
    expect(back).not.toHaveBeenCalled();
  });

  it("treats a throwing canGoBack as root and falls back to replace", () => {
    const back = jest.fn();
    const replace = jest.fn();
    navigateBackOrHome({
      back,
      canGoBack: () => {
        throw new Error("navigation not ready");
      },
      replace,
    });
    expect(replace).toHaveBeenCalledWith("/");
  });

  it("keeps calling back for legacy routers without canGoBack or replace", () => {
    const back = jest.fn();
    navigateBackOrHome({ back });
    expect(back).toHaveBeenCalledTimes(1);
  });
});
