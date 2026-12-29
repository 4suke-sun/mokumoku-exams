import { afterEach, beforeEach } from "vitest";

/** このファイルのテストを、レガシーの表示(`<html data-style="legacy">`)で動かす。標準の表示は standard-screens.test.tsx で確かめる */
export function runInLegacyStyle(): void {
  beforeEach(() => document.documentElement.setAttribute("data-style", "legacy"));
  afterEach(() => document.documentElement.removeAttribute("data-style"));
}
