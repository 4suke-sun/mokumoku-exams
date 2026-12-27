import { EXAM_CODE } from "@mokumoku-exams/data-schema/exam-data/shape";
import { z } from "zod";
import { requestJson } from "@/lib/api/client.ts";
import type { GradableQuestion } from "@/lib/quiz.ts";
import {
  browserStore,
  GUEST_OWNER,
  type KeyValueStore,
  loadResults,
  loadSectionProgress,
  mergeSectionProgress,
  type Result,
  ResultSchema,
  recordedExamCodes,
  type SectionProgress,
  SectionProgressSchema,
  saveSectionProgress,
  whenStorageOwnerKnown,
} from "@/lib/storage.ts";
import { DATE_PATTERN, type StudyDay } from "@/lib/study-days.ts";
import {
  completeGuestEntry,
  guestBookmarks,
  guestDays,
  guestGoal,
  guestNotebook,
  guestReviewItems,
  guestStats,
  recordGuestResult,
  removeGuestReview,
  setGuestBookmark,
  setGuestGoal,
} from "./guest.ts";
import { RESULTS_PAGE_SIZE } from "./limits.ts";

// 学習の記録の読み書きの入口。ログイン中はアカウント(サーバー)、ゲストはこの端末の記録(guest.ts)を使う。
// どちらを使うかは、この入口だけで決める(画面では分けない)。

/** ゲストのときだけ、この端末の記録の保存先を返す。ログイン状態の確認が終わるまで待つ */
async function guestRecords(): Promise<KeyValueStore | null> {
  return (await whenStorageOwnerKnown()) === GUEST_OWNER ? browserStore() : null;
}

const ListSchema = z.object({
  results: z.array(ResultSchema).max(RESULTS_PAGE_SIZE),
  next: z.string().nullable().optional(),
});
const OneSchema = z.object({ result: ResultSchema });

/** 結果の一覧の 1 ページ。`next` は、続きを取るときに渡す位置(続きがなければ null) */
export type ResultsPage = { results: Result[]; next: string | null };

/**
 * サーバーに保存した自分の結果を、新しい順に 1 ページ取得する。`before` を渡すと、その続きを取る。
 * ログインが切れた・通信できない・サーバーが失敗したときは null(呼び出し側が、この端末の記録に切り替える)。
 * ゲストのときは、この端末の記録のすべて(続きはない)。
 */
export async function fetchServerResultsPage(examCode: string, before?: string): Promise<ResultsPage | null> {
  const guest = await guestRecords();
  if (guest) return { results: before ? [] : loadResults(guest, examCode), next: null };
  const query = `examCode=${encodeURIComponent(examCode)}${before ? `&before=${encodeURIComponent(before)}` : ""}`;
  const result = await requestJson(`/api/history/results?${query}`, { schema: ListSchema });
  return result.ok ? { results: result.data.results, next: result.data.next ?? null } : null;
}

/** サーバーに保存した自分の結果の、最初のページ。取得できなければ null。 */
export async function fetchServerResults(examCode: string): Promise<Result[] | null> {
  return (await fetchServerResultsPage(examCode))?.results ?? null;
}

/**
 * サーバーに保存した自分の 1 回分の結果。ないときは "not-found"、取得できないとき(ログイン切れ・通信の失敗など)は null。
 */
export async function fetchServerResult(examCode: string, finishedAt: string): Promise<Result | "not-found" | null> {
  const guest = await guestRecords();
  if (guest) return loadResults(guest, examCode).find((r) => r.finishedAt === finishedAt) ?? "not-found";
  const query = `examCode=${encodeURIComponent(examCode)}&finishedAt=${encodeURIComponent(finishedAt)}`;
  const result = await requestJson(`/api/history/result?${query}`, { schema: OneSchema });
  if (result.ok) return result.data.result;
  return result.status === 404 || result.status === 400 ? "not-found" : null;
}

/**
 * 結果を保存する。保存できたら true。
 * `questions` は、出題した問題の正解と採点基準。ゲストのときだけ、復習プールなどの更新に使う(アカウントでは、サーバーが採点し直す)。
 */
export async function postServerResult(result: Result, questions: readonly GradableQuestion[]): Promise<boolean> {
  const guest = await guestRecords();
  if (guest) return recordGuestResult(guest, result, questions);
  return (await requestJson("/api/history/results", { method: "POST", body: result })).ok;
}

const QuestionIdsSchema = z.object({ questionIds: z.array(z.string().max(64)).max(1000) });

async function fetchQuestionIds(path: string, examCode: string): Promise<string[] | null> {
  const result = await requestJson(`${path}?examCode=${encodeURIComponent(examCode)}`, { schema: QuestionIdsSchema });
  return result.ok ? result.data.questionIds : null;
}

/** ブックマークした問題 ID。取得できなければ null。 */
export async function fetchBookmarks(examCode: string): Promise<string[] | null> {
  const guest = await guestRecords();
  if (guest) return guestBookmarks(guest, examCode);
  return fetchQuestionIds("/api/history/bookmarks", examCode);
}

/** 復習プールの問題 ID。取得できなければ null。 */
export async function fetchReview(examCode: string): Promise<string[] | null> {
  const guest = await guestRecords();
  if (guest) {
    return guestReviewItems(guest, examCode)
      .filter((item) => !item.mastered)
      .map((item) => item.questionId);
  }
  return fetchQuestionIds("/api/history/review", examCode);
}

/** ブックマークを付ける・外す。保存できたら true。 */
export async function putBookmark(examCode: string, questionId: string, bookmarked: boolean): Promise<boolean> {
  const guest = await guestRecords();
  if (guest) return setGuestBookmark(guest, examCode, questionId, bookmarked);
  return (await requestJson("/api/history/bookmarks", { method: "PUT", body: { examCode, questionId, bookmarked } }))
    .ok;
}

const count = z.number().int().min(0);
const DaysSchema = z.object({
  days: z.array(z.object({ date: z.string().regex(DATE_PATTERN), answered: count, correct: count })).max(100_000),
});

/** 日ごとの学習量(日付の順)。取得できなければ null。 */
export async function fetchDays(examCode: string): Promise<StudyDay[] | null> {
  const guest = await guestRecords();
  if (guest) return guestDays(guest, examCode);
  const result = await requestJson(`/api/history/days?examCode=${encodeURIComponent(examCode)}`, {
    schema: DaysSchema,
  });
  return result.ok ? result.data.days : null;
}

const GoalSchema = z.object({ date: z.string().regex(DATE_PATTERN).nullable() });

/** 目標日。決めていなければ `{ date: null }`、取得できなければ null。 */
export async function fetchGoal(examCode: string): Promise<{ date: string | null } | null> {
  const guest = await guestRecords();
  if (guest) return { date: guestGoal(guest, examCode) };
  const result = await requestJson(`/api/history/goal?examCode=${encodeURIComponent(examCode)}`, {
    schema: GoalSchema,
  });
  return result.ok ? result.data : null;
}

/** 目標日を決める(null で消す)。保存できたら true。 */
export async function putGoal(examCode: string, date: string | null): Promise<boolean> {
  const guest = await guestRecords();
  if (guest) return setGuestGoal(guest, examCode, date);
  return (await requestJson("/api/history/goal", { method: "PUT", body: { examCode, date } })).ok;
}

const NotebookSchema = z.object({
  units: z.array(z.object({ unit: z.string().max(16), completedAt: z.string().max(40) })).max(1000),
  entries: z
    .array(z.object({ unit: z.string().max(16), entry: z.string().max(64), completedAt: z.string().max(40) }))
    .max(5000),
});

/** 体系ノートの完了の記録(節ごとと、旧い中分類の履修済み)。 */
export type NotebookProgressData = {
  /** 旧い中分類の履修済み(中分類の ID から、最初に履修した時刻) */
  units: Map<string, string>;
  /** 完了した節(`<中分類の ID>#<見出しの ID>` から、最初に完了した時刻) */
  entries: Map<string, string>;
};

/** 体系ノートの、完了した節と、旧い中分類の履修済み。取得できなければ null(ログイン切れ・通信の失敗など)。 */
export async function fetchNotebook(examCode: string): Promise<NotebookProgressData | null> {
  const guest = await guestRecords();
  if (guest) {
    const entries = guestNotebook(guest, examCode);
    return { units: new Map(), entries: new Map(entries.map((e) => [`${e.unit}#${e.entry}`, e.completedAt])) };
  }
  const result = await requestJson(`/api/history/notebook?examCode=${encodeURIComponent(examCode)}`, {
    schema: NotebookSchema,
  });
  if (!result.ok) return null;
  return {
    units: new Map(result.data.units.map((u) => [u.unit, u.completedAt])),
    entries: new Map(result.data.entries.map((e) => [`${e.unit}#${e.entry}`, e.completedAt])),
  };
}

/** 体系ノートの節を、完了として記録する。記録できたら true。 */
export async function putNotebookEntry(examCode: string, unit: string, entry: string): Promise<boolean> {
  const guest = await guestRecords();
  if (guest) return completeGuestEntry(guest, examCode, unit, entry);
  return (await requestJson("/api/history/notebook", { method: "PUT", body: { examCode, unit, entry } })).ok;
}

const SectionsSchema = z.object({ progress: SectionProgressSchema });

/** サーバーに保存したセクションの進捗。取得できなければ null(ログイン切れ・通信の失敗など)。 */
export async function fetchSectionProgress(examCode: string): Promise<SectionProgress | null> {
  const guest = await guestRecords();
  if (guest) return loadSectionProgress(guest, examCode);
  const result = await requestJson(`/api/history/sections?examCode=${encodeURIComponent(examCode)}`, {
    schema: SectionsSchema,
  });
  return result.ok && result.data.progress.examCode === examCode ? result.data.progress : null;
}

/** セクションの進捗を、サーバーの進捗と 1 つにして保存する。統合した進捗を返す。保存できなければ null。 */
export async function putSectionProgress(progress: SectionProgress): Promise<SectionProgress | null> {
  const guest = await guestRecords();
  // ゲストの進捗は、採点のときに端末へ残している。ここでは、合わせた進捗を返すだけ
  if (guest) return mergeSectionProgress(loadSectionProgress(guest, progress.examCode), progress);
  const result = await requestJson("/api/history/sections", { method: "PUT", body: progress, schema: SectionsSchema });
  return result.ok && result.data.progress.examCode === progress.examCode ? result.data.progress : null;
}

/**
 * 端末のセクションの進捗と、サーバーの進捗を 1 つにして、画面に出す進捗を返す。
 * - サーバーを読めないとき(未ログイン・通信の失敗)は、端末の進捗をそのまま返す。
 * - 端末に、サーバーにない記録(別の端末で解く前の記録や、保存に失敗した記録)があれば、サーバーに取り込む。
 * - 統合した進捗は、端末にも保存する。
 * 端末の記録は、`browserStore()` の持ち主の照合を通したものだけを扱う。ほかのアカウントの記録はキーが違うので読まず、取り込まない。
 * 持ち主の印が取れないときは、端末の記録を読まないので、サーバーの進捗だけになる。
 */
export async function syncSectionProgress(store: KeyValueStore, examCode: string): Promise<SectionProgress> {
  const local = loadSectionProgress(store, examCode);
  const server = await fetchSectionProgress(examCode);
  if (!server) return local;
  const merged = mergeSectionProgress(server, local);
  const result =
    JSON.stringify(merged) === JSON.stringify(server) ? server : ((await putSectionProgress(local)) ?? merged);
  saveSectionProgress(store, result);
  return result;
}

const StatsSchema = z.object({
  stats: z
    .array(
      z.object({
        questionId: z.string().max(64),
        count: z.number().int().min(0),
        recent: z.array(z.boolean()).max(5),
      }),
    )
    .max(100_000),
});

/** 問題ごとの解答回数と直近の正誤(古い順)。取得できなければ null。 */
export async function fetchStats(examCode: string): Promise<Map<string, { count: number; recent: boolean[] }> | null> {
  const guest = await guestRecords();
  if (guest) return guestStats(guest, examCode);
  const result = await requestJson(`/api/history/stats?examCode=${encodeURIComponent(examCode)}`, {
    schema: StatsSchema,
  });
  return result.ok ? new Map(result.data.stats.map((s) => [s.questionId, { count: s.count, recent: s.recent }])) : null;
}

const ReviewItemsSchema = z.object({
  items: z
    .array(
      z.object({
        examCode: z.string().regex(EXAM_CODE),
        questionId: z.string().max(64),
        streak: z.number().int().min(0),
        mastered: z.boolean(),
      }),
    )
    .max(100_000),
});

export type ReviewItemView = z.infer<typeof ReviewItemsSchema>["items"][number];

/** すべての資格の復習の項目。取得できなければ null。 */
export async function fetchReviewItems(): Promise<ReviewItemView[] | null> {
  const guest = await guestRecords();
  if (guest) {
    return recordedExamCodes(window.localStorage, GUEST_OWNER, "review").flatMap((code) =>
      guestReviewItems(guest, code),
    );
  }
  const result = await requestJson("/api/history/review/all", { schema: ReviewItemsSchema });
  return result.ok ? result.data.items : null;
}

/** 復習から、手で外す。外せたら true。 */
export async function removeReview(examCode: string, questionId: string): Promise<boolean> {
  const guest = await guestRecords();
  if (guest) return removeGuestReview(guest, examCode, questionId);
  return (await requestJson("/api/history/review", { method: "DELETE", body: { examCode, questionId } })).ok;
}
