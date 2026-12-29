import { describe, expect, it } from "vitest";
import type { KeyValueStore } from "./storage.ts";
import {
  DEFAULT_STYLE,
  effectsEnabled,
  loadStyle,
  parseStyle,
  STYLE_KEY,
  saveStyle,
  shouldShowConfetti,
} from "./visual-style.ts";

function memoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const brokenStore: KeyValueStore = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
  removeItem: () => {
    throw new Error("denied");
  },
};

describe("parseStyle", () => {
  it("legacy_そのまま返す", () => {
    expect(parseStyle("legacy")).toBe("legacy");
  });

  it("以前の値(rich・simple)・未保存・知らない値_既定の標準にする", () => {
    expect(DEFAULT_STYLE).toBe("standard");
    expect(parseStyle("standard")).toBe("standard");
    expect(parseStyle("rich")).toBe("standard");
    expect(parseStyle("simple")).toBe("standard");
    expect(parseStyle(null)).toBe("standard");
    expect(parseStyle("fancy")).toBe("standard");
  });
});

describe("loadStyle / saveStyle", () => {
  it("保存した選択を読み戻す", () => {
    const store = memoryStore();
    saveStyle(store, "legacy");
    expect(store.getItem(STYLE_KEY)).toBe("legacy");
    expect(loadStyle(store)).toBe("legacy");
  });

  it("保存が禁止されている_例外を出さず_既定を返す", () => {
    expect(() => saveStyle(brokenStore, "legacy")).not.toThrow();
    expect(loadStyle(brokenStore)).toBe("standard");
  });
});

describe("effectsEnabled", () => {
  it("動きを減らす設定でない_演出を出す", () => {
    expect(effectsEnabled(false)).toBe(true);
  });

  it("動きを減らす設定_演出を出さない", () => {
    expect(effectsEnabled(true)).toBe(false);
  });
});

describe("shouldShowConfetti", () => {
  it("合格ラインに届いた_出す", () => {
    expect(shouldShowConfetti(false, true)).toBe(true);
  });

  it("合格ラインに届いていない_出さない", () => {
    expect(shouldShowConfetti(false, false)).toBe(false);
  });

  it("動きを減らす設定_出さない", () => {
    expect(shouldShowConfetti(true, true)).toBe(false);
  });
});
