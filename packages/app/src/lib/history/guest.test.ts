// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GradableQuestion } from "@/lib/quiz.ts";
import {
  browserStore,
  GUEST_OWNER,
  loadResults,
  MAX_RESULTS,
  type Result,
  recordedExamCodes,
  setStorageOwner,
} from "@/lib/storage.ts";
import * as client from "./client.ts";
import { recordGuestResult } from "./guest.ts";
import { createMemoryRepository } from "./repository.ts";
import { outcomesOf, reviewChangeOf, tallyOf } from "./rules.ts";

const EXAM = "EX-SMP-XX";
const ids = ["SAMPLE-0001", "SAMPLE-0002", "SAMPLE-0003"] as const;
const questions: GradableQuestion[] = ids.map((questionId) => ({
  questionId,
  questionType: "single",
  correctAnswers: ["A"],
}));

/** `right` は、問題ごとに正解したか */
const result = (finishedAt: string, right: boolean[], unsure?: boolean[]): Result => ({
  examCode: EXAM,
  questionIds: [...ids],
  answers: Object.fromEntries(ids.map((id, i) => [id, [right[i] ? "A" : "B"]])),
  finishedAt,
  ...(unsure ? { unsure } : {}),
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  setStorageOwner(GUEST_OWNER);
  fetchMock = vi.fn().mockRejectedValue(new Error("通信しない"));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ゲストの記録", () => {
  it("採点を重ねる_復習・解答回数・日ごとの学習量が_サーバーの保存先と同じになる", async () => {
    const rounds = [
      result("2026-12-01T00:00:00.000Z", [false, true, false]),
      result("2026-12-01T01:00:00.000Z", [true, true, false], [false, true, false]),
      result("2026-12-01T16:00:00.000Z", [true, false, true]),
      result("2026-12-02T00:00:00.000Z", [false, true, true]),
    ];
    const server = createMemoryRepository();
    for (const r of rounds) {
      expect(await client.postServerResult(r, questions)).toBe(true);
      await server.putResult("u", r, tallyOf(r, questions));
      await server.updateStats("u", EXAM, outcomesOf(r, questions), r.finishedAt);
      await server.updateReview("u", EXAM, reviewChangeOf(r, questions));
    }
    expect(await client.fetchReviewItems()).toEqual(await server.listReviewItems("u"));
    expect(await client.fetchReview(EXAM)).toEqual(await server.listReview("u", EXAM));
    expect(await client.fetchDays(EXAM)).toEqual(await server.listDays("u", EXAM));
    const stats = await server.listStats("u", EXAM);
    expect(await client.fetchStats(EXAM)).toEqual(
      new Map(stats.map((s) => [s.questionId, { count: s.count, recent: s.recent }])),
    );
    // 比べる相手が空でないこと
    expect(stats).toHaveLength(3);
    expect(await client.fetchDays(EXAM)).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("同じ完了時刻の結果を 2 回残す_1 回だけ数える", async () => {
    const r = result("2026-12-01T00:00:00.000Z", [true, false, true]);
    await client.postServerResult(r, questions);
    await client.postServerResult(r, questions);
    expect((await client.fetchServerResultsPage(EXAM))?.results).toHaveLength(1);
    expect(await client.fetchDays(EXAM)).toEqual([{ date: "2026-12-01", answered: 3, correct: 2 }]);
  });

  it("上限を超えて解く_新しい結果だけを残し_学習量は全部を数える", () => {
    for (let i = 0; i <= MAX_RESULTS; i++) {
      const at = new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString();
      recordGuestResult(browserStore(), result(at, [true, true, true]), questions);
    }
    expect(loadResults(browserStore(), EXAM)).toHaveLength(MAX_RESULTS);
    return expect(client.fetchDays(EXAM)).resolves.toEqual([{ date: "2026-12-01", answered: 153, correct: 153 }]);
  });

  it("ブックマーク・目標日・節の完了・復習の手での取り外し_この端末にだけ残り_通信しない", async () => {
    expect(await client.putBookmark(EXAM, ids[1], true)).toBe(true);
    expect(await client.putBookmark(EXAM, ids[0], true)).toBe(true);
    expect(await client.putBookmark(EXAM, ids[1], false)).toBe(true);
    expect(await client.fetchBookmarks(EXAM)).toEqual([ids[0]]);

    expect(await client.fetchGoal(EXAM)).toEqual({ date: null });
    expect(await client.putGoal(EXAM, "2027-01-31")).toBe(true);
    expect(await client.fetchGoal(EXAM)).toEqual({ date: "2027-01-31" });
    expect(await client.putGoal(EXAM, null)).toBe(true);
    expect(await client.fetchGoal(EXAM)).toEqual({ date: null });

    expect(await client.putNotebookEntry(EXAM, "domain1-1", "first")).toBe(true);
    const first = (await client.fetchNotebook(EXAM))?.entries.get("domain1-1#first");
    expect(await client.putNotebookEntry(EXAM, "domain1-1", "first")).toBe(true);
    expect((await client.fetchNotebook(EXAM))?.entries).toEqual(new Map([["domain1-1#first", first]]));

    await client.postServerResult(result("2026-12-01T00:00:00.000Z", [false, false, true]), questions);
    expect(await client.removeReview(EXAM, ids[0])).toBe(true);
    expect(await client.fetchReview(EXAM)).toEqual([ids[1]]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(Object.keys(localStorage).every((key) => key.startsWith("mokumoku:v1:guest:"))).toBe(true);
    expect(recordedExamCodes(localStorage, GUEST_OWNER)).toEqual([EXAM]);
  });

  it("端末の値が壊れている_記録がないものとして扱う", async () => {
    for (const kind of ["bookmarks", "review", "stats", "days", "goal", "notebook"]) {
      localStorage.setItem(`mokumoku:v1:guest:${kind}:${EXAM}`, '{"x":1}');
    }
    expect(await client.fetchBookmarks(EXAM)).toEqual([]);
    expect(await client.fetchReview(EXAM)).toEqual([]);
    expect((await client.fetchStats(EXAM))?.size).toBe(0);
    expect(await client.fetchDays(EXAM)).toEqual([]);
    expect(await client.fetchGoal(EXAM)).toEqual({ date: null });
    expect((await client.fetchNotebook(EXAM))?.entries.size).toBe(0);
  });

  it("保存が禁止されている_保存の失敗を返す", async () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(await client.postServerResult(result("2026-12-01T00:00:00.000Z", [true, true, true]), questions)).toBe(
      false,
    );
    expect(await client.putBookmark(EXAM, ids[0], true)).toBe(false);
    spy.mockRestore();
  });
});

describe("記録の置き場所の切り替え", () => {
  it("ログイン状態を確かめている間_決まるまで待ち_ゲストなら通信しない", async () => {
    setStorageOwner(undefined);
    const pending = client.fetchBookmarks(EXAM);
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    setStorageOwner(GUEST_OWNER);
    expect(await pending).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["ログイン中", "0123456789abcdef"],
    ["印が取れない", null],
  ])("%s_サーバーへ問い合わせ_ゲストの記録を読まない", async (_name, owner) => {
    await client.putBookmark(EXAM, ids[0], true);
    setStorageOwner(owner);
    expect(await client.fetchBookmarks(EXAM)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
