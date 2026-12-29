import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Guards the chart tooltip: for every theme x accent, the tooltip's text colours must stay readable on its own
 * surface. Reads the real styles.css, so changing a token (or adding a theme / accent) is checked automatically.
 */
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

function declarations(selectorPattern: string): Record<string, string> {
  const out: Record<string, string> = {};
  const block = new RegExp(`(?:^|\\n)${selectorPattern}\\s*\\{([^}]*)\\}`, "g");
  for (const m of css.matchAll(block)) for (const d of m[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
  return out;
}

const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const themes = ["dark", "oled", "light"] as const;
const accents = ["lime", "blue", "red", "amber", "purple", "cyan"] as const;

function tokens(theme: (typeof themes)[number], accent: (typeof accents)[number]): Record<string, string> {
  return {
    ...declarations("@theme"),
    ...declarations(":root,\\s*\\[data-theme=\"dark\"\\]"),
    ...(theme === "dark" ? {} : declarations(`\\[data-theme="${theme}"\\]`)),
    ...declarations(`\\[data-accent="${accent}"\\]`),
    ...(theme === "light" ? declarations(`\\[data-theme="light"\\]\\[data-accent="${accent}"\\]`) : {}),
  };
}

test("tooltip text is readable (>= 4.5:1) on the tooltip surface in every theme x accent", () => {
  for (const theme of themes) {
    for (const accent of accents) {
      const t = tokens(theme, accent);
      const bg = t["--color-tooltip-bg"];
      assert.ok(bg && t["--color-tooltip-border"], `${theme}/${accent}: tooltip tokens missing`);
      const where = `${theme}/${accent}`;
      assert.ok(ratio(t["--color-primary"], bg) >= 4.5, `${where} value text ${ratio(t["--color-primary"], bg).toFixed(2)}:1`);
      assert.ok(ratio(t["--color-fg"], bg) >= 4.5, `${where} body text`);
      assert.ok(ratio(t["--color-muted"], bg) >= 4.5, `${where} label text ${ratio(t["--color-muted"], bg).toFixed(2)}:1`);
    }
  }
});

test("the lime accent on dark and OLED (the reported case) is high contrast", () => {
  for (const theme of ["dark", "oled"] as const) {
    const t = tokens(theme, "lime");
    assert.ok(ratio(t["--color-primary"], t["--color-tooltip-bg"]) >= 10, theme); // lime on a dark surface, not lime on white
    assert.ok(lum(t["--color-tooltip-bg"]) < 0.02, `${theme} tooltip surface must be dark`);
  }
});

test("the tooltip edge is visible against the card it floats over", () => {
  for (const theme of themes) {
    const t = tokens(theme, "lime");
    assert.ok(ratio(t["--color-tooltip-border"], t["--color-surface"]) >= 2.5, `${theme} border vs card`);
  }
});
