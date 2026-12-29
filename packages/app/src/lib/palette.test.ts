import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { STANDARD_THEME_COLORS, THEME_COLORS } from "./pwa.ts";

// globals.css の色の値(レガシー / 標準 × ライト / ダーク)から、配色の約束を確かめる(docs/app/design-tone.md の「色の変数」)。
// - 文字に使う色は、背景と面の両方に対して 4.5:1 以上(WCAG AA)
// - 正誤・注意・補助色の面は、本文の色と、同じ組の色の両方に対して 4.5:1 以上
// - 面の上の文字(--on-primary)は、主要な色に対して 4.5:1 以上
// - 補助の文字(--muted)は、面(--soft と正誤・注意・補助色の面)の上でも 4.5:1 以上。選択肢の記号の塗り(--correct・--incorrect)の上の文字(--surface)も 4.5:1 以上
// - 進み具合のバーの塗り(--primary)は、溝(--border)に対して 3:1 以上
// - ダークの面は、背景より明るくなりすぎない(背景との比 1.5:1 以下)。面の上の本文は 10:1 以上(基準 4.5:1 より厳しく、面が本文に近づかないようにする)
// - ロゴを載せる面(--plate)は、ロゴの紺の文字に対して 4.5:1 以上。ダークでは、本文の色より明るくしない
// - グラデーションの変数(--accent-from・--accent-to)は持たない(強調は、--primary の単色で使う)
// - ライトの背景はホワイト。カードは、影か縁で、背景と区別できる
// - 端末の設定に従うブロックと、手動の選択のブロックで、値が食い違わない

const css = readFileSync(resolve(import.meta.dirname, "../app/globals.css"), "utf8");

/** セレクターの直後の `{ … }` の中の、色(#rrggbb)のカスタムプロパティと、影の値を読む */
function block(selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(^|\\n)\\s*${escaped}\\s*\\{`).exec(css);
  if (!match) throw new Error(`見つかりません: ${selector}`);
  const open = css.indexOf("{", match.index);
  // ブロックの中に、入れ子の波括弧はない(最初の閉じ括弧が、ブロックの終わり)
  const body = css.slice(open + 1, css.indexOf("}", open));
  return new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? "", (m[2] ?? "").trim()]));
}

const overlay = (...maps: Map<string, string>[]) => new Map(maps.flatMap((m) => [...m]));

const richLight = block(":root");
const richDarkManual = block(':root[data-theme="dark"]');
const richDarkSystem = block(":root:not([data-theme])");
const standardLightOwn = block(':root:not([data-style="legacy"])');
const standardDarkManualOwn = block(':root:not([data-style="legacy"])[data-theme="dark"]');
const standardDarkSystemOwn = block(':root:not([data-style="legacy"]):not([data-theme])');

/** 4 通りの値(標準は、レガシーの値に、自分の値を重ねたもの) */
const MODES: [string, Map<string, string>][] = [
  ["レガシー × ライト", richLight],
  ["レガシー × ダーク", richDarkManual],
  ["標準 × ライト", overlay(richLight, standardLightOwn)],
  ["標準 × ダーク", overlay(richDarkManual, standardDarkManualOwn)],
];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** `color-mix(in srgb, a <percent>%, b)` と同じ混ぜ方(sRGB の各成分を、割合で混ぜる) */
function mix(a: string, percent: number, b: string): string {
  const channel = (i: number) => {
    const ca = Number.parseInt(a.slice(i, i + 2), 16);
    const cb = Number.parseInt(b.slice(i, i + 2), 16);
    return Math.round((ca * percent) / 100 + (cb * (100 - percent)) / 100)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

const color = (vars: Map<string, string>, name: string): string => {
  const value = vars.get(name);
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`色の値がありません: --${name}`);
  return value;
};

/** 文字に使う色 */
const TEXT_COLORS = [
  "text",
  "muted",
  "primary",
  "correct",
  "incorrect",
  "warn",
  "violet",
  "orange",
  ...[1, 2, 3, 4, 5, 6].map((n) => `domain-${n}`),
];

/** 面の色と、その上に載せる、同じ組の文字の色 */
const SURFACE_PAIRS: [string, string][] = [
  ["correct-bg", "correct"],
  ["incorrect-bg", "incorrect"],
  ["warn-bg", "warn"],
  ["soft", "primary"],
  ["violet-soft", "violet"],
  ["orange-soft", "orange"],
];

/** ダークの面の明るさの基準(docs/app/design-tone.md の「ライト / ダーク」) */
const DARK_FACE_MAX_RATIO_TO_BG = 1.5;
const DARK_FACE_MIN_RATIO_TO_TEXT = 10;

/** ダークで、背景より明るくなりすぎてはいけない面(広い面に使う色) */
const DARK_FACES = ["surface", ...SURFACE_PAIRS.map(([surface]) => surface)];

/** ロゴの画像(public/brand/logo-full.png)の、いちばん薄い文字の紺。画像から測った値 */
const LOGO_INK = "#2f537a";

/** ラベル(.chip)の色の段階 */
const TONES = [
  "primary",
  "correct",
  "incorrect",
  "warn",
  "violet",
  "orange",
  "muted",
  "domain-1",
  "domain-2",
  "domain-3",
  "domain-4",
  "domain-5",
  "domain-6",
];

describe.each(MODES)("配色_%s", (_, vars) => {
  it("文字に使う色_背景と面の両方で 4.5:1 以上", () => {
    for (const name of TEXT_COLORS) {
      for (const base of ["bg", "surface"]) {
        expect(contrast(color(vars, name), color(vars, base)), `--${name} と --${base}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("正誤・注意・補助色の面_本文の色と同じ組の色の両方で 4.5:1 以上", () => {
    for (const [surface, pair] of SURFACE_PAIRS) {
      expect(contrast(color(vars, surface), color(vars, "text")), `--${surface} と --text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color(vars, surface), color(vars, pair)), `--${surface} と --${pair}`).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("補助の文字(--muted)_面(--soft と正誤・注意・補助色の面)の上でも 4.5:1 以上", () => {
    for (const face of ["soft", ...SURFACE_PAIRS.map(([surface]) => surface)]) {
      expect(contrast(color(vars, "muted"), color(vars, face)), `--muted と --${face}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("選択肢の記号(正解・不正解の塗り)_面の色の文字が、塗りの色に対して 4.5:1 以上", () => {
    for (const fill of ["correct", "incorrect"]) {
      expect(contrast(color(vars, "surface"), color(vars, fill)), `--surface と --${fill}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("ボタンの文字_主要な色に対して 4.5:1 以上", () => {
    expect(
      contrast(color(vars, "on-primary"), color(vars, "primary")),
      "--on-primary と --primary",
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("進み具合のバー_塗りの色(--primary)が、溝(--border)から 3:1 以上で見分けられる", () => {
    expect(contrast(color(vars, "primary"), color(vars, "border")), "--primary と --border").toBeGreaterThanOrEqual(3);
  });

  it("ロゴを載せる面_ロゴの紺の文字に対して 4.5:1 以上", () => {
    expect(contrast(color(vars, "plate"), LOGO_INK), "--plate とロゴの紺").toBeGreaterThanOrEqual(4.5);
  });

  it("グラデーション_変数を持たない(強調は --primary の単色で使う)", () => {
    expect(vars.has("accent-from")).toBe(false);
    expect(vars.has("accent-to")).toBe(false);
  });

  it("面が背景から浮いて見える_正誤・注意・補助色の面は、背景と違う色", () => {
    for (const [surface] of SURFACE_PAIRS) {
      expect(color(vars, surface).toLowerCase(), `--${surface}`).not.toBe(color(vars, "bg").toLowerCase());
    }
  });

  it("ラベル(.chip)_色の段階ごとに、面と文字が 4.5:1 以上", () => {
    for (const tone of TONES) {
      const toneColor = color(vars, tone);
      const face = mix(toneColor, 16, color(vars, "surface"));
      const text = mix(toneColor, 80, color(vars, "text"));
      expect(contrast(face, text), `.chip の ${tone}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe.each(MODES.filter(([name]) => name.includes("ダーク")))("ダークの面の明るさ_%s", (_, vars) => {
  it("面_背景より明るくなりすぎない(背景との比が 1.5:1 以下)", () => {
    for (const face of DARK_FACES) {
      expect(contrast(color(vars, face), color(vars, "bg")), `--${face} と --bg`).toBeLessThanOrEqual(
        DARK_FACE_MAX_RATIO_TO_BG,
      );
    }
  });

  it("面_本文(--text)を載せたとき 10:1 以上になる暗さ", () => {
    for (const face of DARK_FACES) {
      expect(contrast(color(vars, face), color(vars, "text")), `--${face} と --text`).toBeGreaterThanOrEqual(
        DARK_FACE_MIN_RATIO_TO_TEXT,
      );
    }
  });

  it("ロゴを載せる面_本文の色より明るくしない(白に近い面をダークに置かない)", () => {
    expect(luminance(color(vars, "plate"))).toBeLessThanOrEqual(luminance(color(vars, "text")));
    expect(contrast(color(vars, "plate"), color(vars, "bg")), "--plate と --bg").toBeLessThan(
      contrast("#ffffff", color(vars, "bg")),
    );
  });

  it("強調の色_面には使わない(主要な操作の色は、広い面の色になっていない)", () => {
    for (const face of DARK_FACES) {
      expect(color(vars, face).toLowerCase(), `--${face}`).not.toBe(color(vars, "primary").toLowerCase());
    }
  });
});

describe("ライトの背景とカード", () => {
  it("レガシー × ライト_ページの背景はホワイト", () => {
    expect(color(richLight, "bg").toLowerCase()).toBe("#ffffff");
  });

  it("標準 × ライト_白いカードを、色のある背景に載せる", () => {
    const vars = overlay(richLight, standardLightOwn);
    expect(color(vars, "surface").toLowerCase()).toBe("#ffffff");
    expect(color(vars, "bg").toLowerCase()).not.toBe("#ffffff");
  });

  it("ブラウザのバーの色_ページの背景と同じ(ライトはホワイト、ダークはレガシーのダークの背景)", () => {
    expect(THEME_COLORS.light.toLowerCase()).toBe(color(richLight, "bg").toLowerCase());
    expect(THEME_COLORS.dark.toLowerCase()).toBe(color(richDarkManual, "bg").toLowerCase());
  });

  it("標準の表示のブラウザのバーの色_ページの背景と同じ", () => {
    expect(STANDARD_THEME_COLORS.light).toBe(color(overlay(richLight, standardLightOwn), "bg").toLowerCase());
    expect(STANDARD_THEME_COLORS.dark).toBe(color(overlay(richDarkManual, standardDarkManualOwn), "bg").toLowerCase());
  });

  it("レガシー × ライト_カードは影と縁で背景と区別する", () => {
    expect(richLight.get("shadow-card")).not.toBe("none");
    expect(contrast(color(richLight, "border"), color(richLight, "bg"))).toBeGreaterThanOrEqual(1.5);
  });

  it("標準 × ライト_影がないので、縁で背景と区別する(縁は、背景に対して 1.5:1 以上)", () => {
    const vars = overlay(richLight, standardLightOwn);
    expect(vars.get("shadow-card")).toBe("none");
    expect(contrast(color(vars, "border"), color(vars, "bg"))).toBeGreaterThanOrEqual(1.5);
  });

  it("ダーク_面は背景と違う色で、縁も背景と区別できる", () => {
    for (const [name, vars] of MODES.filter(([n]) => n.includes("ダーク"))) {
      expect(color(vars, "surface").toLowerCase(), name).not.toBe(color(vars, "bg").toLowerCase());
      expect(contrast(color(vars, "border"), color(vars, "bg")), name).toBeGreaterThanOrEqual(1.5);
    }
  });
});

describe("端末の設定に従うブロックと手動の選択", () => {
  it("レガシーのダーク_同じ役割の値がすべて同じ", () => {
    for (const [name, value] of richDarkManual) {
      expect(richDarkSystem.get(name), `--${name}`).toBe(value);
    }
    expect([...richDarkSystem.keys()].sort()).toEqual([...richDarkManual.keys()].sort());
  });

  it("標準のダーク_同じ役割の値がすべて同じ", () => {
    for (const [name, value] of standardDarkManualOwn) {
      expect(standardDarkSystemOwn.get(name), `--${name}`).toBe(value);
    }
    expect([...standardDarkSystemOwn.keys()].sort()).toEqual([...standardDarkManualOwn.keys()].sort());
  });

  it("4 通りすべてが_同じ役割の色の組を持つ", () => {
    const roles = [...TEXT_COLORS, "bg", "surface", "border", "on-primary", "plate", ...SURFACE_PAIRS.map(([s]) => s)];
    for (const [name, vars] of MODES) {
      for (const role of roles) expect(vars.has(role), `${name} の --${role}`).toBe(true);
    }
  });
});
