import { describe, expect, it } from "vitest";
import { isExamEnded } from "./last-exam-date.ts";

describe("isExamEnded", () => {
  it.each([
    ["最終日の前日", "2026-11-29T12:00:00+09:00", false],
    ["最終日の終わりの直前", "2026-11-30T23:59:59+09:00", false],
    ["最終日の翌日の始まり", "2026-12-01T00:00:00+09:00", true],
    ["年をまたいだあと", "2027-01-01T00:00:00+09:00", true],
  ])("%s_日本時間の日付で判定する", (_, now, ended) => {
    expect(isExamEnded("2026-11-30", now)).toBe(ended);
    expect(isExamEnded("2026-11-30", Date.parse(now))).toBe(ended);
  });
});
