import { QUESTION_ID } from "@mokumoku-exams/data-schema/exam-data/shape";
import { z } from "zod";
import type { GradableQuestion } from "@/lib/quiz.ts";
import {
  type KeyValueStore,
  loadResults,
  type RecordKind,
  type Result,
  readJson,
  recordKey,
  saveResult,
  writeJson,
} from "@/lib/storage.ts";
import { DATE_PATTERN, jstDate, type StudyDay } from "@/lib/study-days.ts";
import { addRecent, outcomesOf, REVIEW_AFTER_WRONG, reviewAfterCorrect, reviewChangeOf, tallyOf } from "./rules.ts";

// ゲスト(ログインしていない利用者)の記録。アカウントではサーバーに置く記録を、この端末にだけ残す。
// 更新の規則は、サーバーと共通(rules.ts)。保存先は、ゲストの印を付けたもの(storage.ts の browserStore・guestStore)を渡す。

const questionId = z.string().regex(QUESTION_ID);
const count = z.int().min(0);
const stamp = z.string().max(64);
const slug = z.string().max(64);

const BookmarksSchema = z.array(questionId).max(10_000);
const ReviewSchema = z.record(questionId, z.strictObject({ streak: count, mastered: z.boolean() }));
const StatsSchema = z.record(
  questionId,
  z.strictObject({ count, recent: z.array(z.strictObject({ at: stamp, correct: z.boolean() })).max(5) }),
);
const DaysSchema = z.array(z.strictObject({ date: z.string().regex(DATE_PATTERN), answered: count, correct: count }));
const GoalSchema = z.strictObject({ date: z.string().regex(DATE_PATTERN) });
const NotebookSchema = z.array(z.strictObject({ unit: slug, entry: slug, completedAt: stamp })).max(5000);

export type GuestNotebookEntry = z.infer<typeof NotebookSchema>[number];

function remove(store: KeyValueStore, kind: RecordKind, examCode: string): boolean {
  try {
    store.removeItem(recordKey(kind, examCode));
    return true;
  } catch {
    return false;
  }
}

export function guestBookmarks(store: KeyValueStore, examCode: string): string[] {
  return readJson(store, recordKey("bookmarks", examCode), BookmarksSchema) ?? [];
}

export function setGuestBookmark(store: KeyValueStore, examCode: string, id: string, on: boolean): boolean {
  const rest = guestBookmarks(store, examCode).filter((other) => other !== id);
  return writeJson(store, recordKey("bookmarks", examCode), on ? [...rest, id].sort() : rest);
}

export type GuestReviewItem = { examCode: string; questionId: string; streak: number; mastered: boolean };

/** 復習の項目(マスター済みを含む)。問題 ID の順 */
export function guestReviewItems(store: KeyValueStore, examCode: string): GuestReviewItem[] {
  const review = readJson(store, recordKey("review", examCode), ReviewSchema) ?? {};
  return Object.entries(review)
    .map(([id, state]) => ({ examCode, questionId: id, ...state }))
    .sort((a, b) => (a.questionId < b.questionId ? -1 : 1));
}

export function removeGuestReview(store: KeyValueStore, examCode: string, id: string): boolean {
  const { [id]: _removed, ...rest } = readJson(store, recordKey("review", examCode), ReviewSchema) ?? {};
  return writeJson(store, recordKey("review", examCode), rest);
}

export function guestStats(store: KeyValueStore, examCode: string): Map<string, { count: number; recent: boolean[] }> {
  const stats = readJson(store, recordKey("stats", examCode), StatsSchema) ?? {};
  return new Map(
    Object.entries(stats).map(([id, s]) => [id, { count: s.count, recent: s.recent.map((entry) => entry.correct) }]),
  );
}

export function guestDays(store: KeyValueStore, examCode: string): StudyDay[] {
  return readJson(store, recordKey("days", examCode), DaysSchema) ?? [];
}

export function guestGoal(store: KeyValueStore, examCode: string): string | null {
  return readJson(store, recordKey("goal", examCode), GoalSchema)?.date ?? null;
}

export function setGuestGoal(store: KeyValueStore, examCode: string, date: string | null): boolean {
  return date === null
    ? remove(store, "goal", examCode)
    : writeJson(store, recordKey("goal", examCode), { date } satisfies z.infer<typeof GoalSchema>);
}

export function guestNotebook(store: KeyValueStore, examCode: string): GuestNotebookEntry[] {
  return readJson(store, recordKey("notebook", examCode), NotebookSchema) ?? [];
}

/** 節を完了にする。最初に完了した時刻を残す */
export function completeGuestEntry(
  store: KeyValueStore,
  examCode: string,
  unit: string,
  entry: string,
  now: Date = new Date(),
): boolean {
  const entries = guestNotebook(store, examCode);
  if (entries.some((e) => e.unit === unit && e.entry === entry)) return true;
  return writeJson(store, recordKey("notebook", examCode), [
    ...entries,
    { unit, entry, completedAt: now.toISOString() },
  ]);
}

/** 節の完了を 1 つ消す(アカウントへ移したあと) */
export function removeGuestEntry(store: KeyValueStore, examCode: string, unit: string, entry: string): boolean {
  const rest = guestNotebook(store, examCode).filter((e) => !(e.unit === unit && e.entry === entry));
  return writeJson(store, recordKey("notebook", examCode), rest);
}

/**
 * 採点した結果を残し、復習プール・解答回数・日ごとの学習量を更新する(サーバーの `handlePostResult` と同じ)。
 * 同じ完了時刻の結果がすでにあるときは、何も足さない。`questions` は、出題した問題の正解と採点基準。
 * 結果を残せなければ false。結果のあとの更新に失敗しても、結果は残っているので true。
 */
export function recordGuestResult(
  store: KeyValueStore,
  result: Result,
  questions: readonly GradableQuestion[],
): boolean {
  const { examCode } = result;
  if (loadResults(store, examCode).some((r) => r.finishedAt === result.finishedAt)) return true;
  if (!saveResult(store, result)) return false;

  const tally = tallyOf(result, questions);
  if (tally.answered > 0) {
    const date = jstDate(result.finishedAt);
    const days = guestDays(store, examCode);
    const before = days.find((d) => d.date === date) ?? { date, answered: 0, correct: 0 };
    const after = { date, answered: before.answered + tally.answered, correct: before.correct + tally.correct };
    writeJson(
      store,
      recordKey("days", examCode),
      [...days.filter((d) => d.date !== date), after].sort((a, b) => (a.date < b.date ? -1 : 1)),
    );
  }

  const stats = { ...(readJson(store, recordKey("stats", examCode), StatsSchema) ?? {}) };
  for (const { questionId: id, correct } of outcomesOf(result, questions)) {
    const before = stats[id] ?? { count: 0, recent: [] };
    const recent = addRecent(before.recent, { at: result.finishedAt, correct });
    if (recent) stats[id] = { count: before.count + 1, recent };
  }
  writeJson(store, recordKey("stats", examCode), stats);

  const review = { ...(readJson(store, recordKey("review", examCode), ReviewSchema) ?? {}) };
  const change = reviewChangeOf(result, questions);
  for (const id of change.wrong) review[id] = REVIEW_AFTER_WRONG;
  for (const id of change.correct) {
    const next = reviewAfterCorrect(review[id]);
    if (next) review[id] = next;
  }
  writeJson(store, recordKey("review", examCode), review);
  return true;
}
