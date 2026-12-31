import { DEFAULT_THEME_PREF, resolveTheme, type ThemePref } from "../themes";

function luminance(hex: string) {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

const ALL_PREFS: ThemePref[] = [
  "graphite",
  "slate",
  "mono",
  "dark",
  "light",
  "tiffany",
  "mint",
];

function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("Filled action contrast", () => {
  it("defaults to the graphite (mist blue) dark theme", () => {
    expect(DEFAULT_THEME_PREF).toBe("graphite");
  });

  it.each<ThemePref>(ALL_PREFS)("keeps text readable on %s action surfaces", (preference) => {
    const { colors } = resolveTheme(preference, "light");
    const foreground = luminance(colors.onPrimary);
    for (const background of [colors.primary, colors.expense, colors.income, colors.transfer]) {
      const surface = luminance(background);
      const ratio = (Math.max(surface, foreground) + 0.05) / (Math.min(surface, foreground) + 0.05);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }

    expect(colors.raised).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(colors.rail).toMatch(/^rgba\(/);

    const textLum = luminance(colors.text);
    const raisedLum = luminance(colors.raised);
    const raisedRatio = (Math.max(raisedLum, textLum) + 0.05) / (Math.min(raisedLum, textLum) + 0.05);
    expect(raisedRatio).toBeGreaterThanOrEqual(4.5);
  });

  it.each<ThemePref>(ALL_PREFS)("keeps accents and data readable on %s card surfaces", (preference) => {
    const { colors } = resolveTheme(preference, "light");
    expect(contrast(colors.primary, colors.card)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.primary, colors.selection)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.textSecondary, colors.card)).toBeGreaterThanOrEqual(4.5);
    for (const semantic of [colors.expense, colors.income, colors.transfer, colors.warning]) {
      expect(contrast(semantic, colors.card)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
