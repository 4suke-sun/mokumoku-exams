import { RECENT_STAT_LIMIT } from "@/lib/question-stats.ts";
import { type GradableQuestion, isQuestionCorrect } from "@/lib/quiz.ts";
import type { Result } from "@/lib/storage.ts";
import { MASTER_STREAK } from "./schema.ts";

// 採点した結果から、復習プール・解答回数・日ごとの学習量を更新する規則。
// アカウントの記録(サーバー)と、ゲストの記録(端末)が、同じ規則で動くように、ここにまとめる。

/** 1 回の結果の学習量(解いた問題の数と、そのうちの正解の数)。 */
export type DayTally = { answered: number; correct: number };

/** 復習プールの更新。`at` は、もとにした結果の完了時刻。 */
export type ReviewChange = { wrong: readonly string[]; correct: readonly string[]; at: string };

/** 1 回の結果での、1 問の正誤 */
export type QuestionOutcome = { questionId: string; correct: boolean };

export type RecentEntry = { at: string; correct: boolean };

/** 直近の正誤に 1 回分を足す(同じ時刻は足さない)。完了時刻の順に並べ、新しい `RECENT_STAT_LIMIT` 回分を残す */
export function addRecent(recent: readonly RecentEntry[], entry: RecentEntry): RecentEntry[] | null {
  if (recent.some((e) => e.at === entry.at)) return null;
  return [...recent, entry].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).slice(-RECENT_STAT_LIMIT);
}

/** 復習の問題 1 つの状態。`streak` は連続正解の数 */
export type ReviewState = { streak: number; mastered: boolean };

/** 間違えた問題の、復習の状態(プールに入れるか、連続正解を 0 に戻す) */
export const REVIEW_AFTER_WRONG: ReviewState = { streak: 0, mastered: false };

/** 正解したあとの復習の状態。プールにない問題とマスター済みの問題は変えない(null) */
export function reviewAfterCorrect(state: ReviewState | undefined): ReviewState | null {
  if (!state || state.mastered) return null;
  const streak = state.streak + 1;
  return { streak, mastered: streak >= MASTER_STREAK };
}

/**
 * 結果を、いまの問題データで採点し直して、復習プールの変更にする(送られた正誤は使わない)。
 * 判定は、画面の採点と同じ関数(自由記述は採点基準の判定)。
 * 未回答は不正解として数える。自信なしの印を付けた問題は、正解でも復習に残す(`wrong` に入れる)。
 * いまのデータにない問題は、どちらにも入れない。
 */
export function reviewChangeOf(result: Result, questions: readonly GradableQuestion[]): ReviewChange {
  const byId = new Map(questions.map((q) => [q.questionId, q]));
  const change = { wrong: [] as string[], correct: [] as string[], at: result.finishedAt };
  result.questionIds.forEach((id, index) => {
    const question = byId.get(id);
    if (!question) return;
    const correct = isQuestionCorrect(question, result.answers, result.textAnswers);
    const unsure = result.unsure?.[index] === true;
    (correct && !unsure ? change.correct : change.wrong).push(id);
  });
  return change;
}

/** 採点し直した、問題ごとの正誤(自信なしの印によらない)。いまのデータにない問題は含めない。同じ問題は 1 回だけ */
export function outcomesOf(result: Result, questions: readonly GradableQuestion[]): QuestionOutcome[] {
  const byId = new Map(questions.map((q) => [q.questionId, q]));
  return [...new Set(result.questionIds)].flatMap((id) => {
    const question = byId.get(id);
    return question
      ? [{ questionId: id, correct: isQuestionCorrect(question, result.answers, result.textAnswers) }]
      : [];
  });
}

/** 採点し直した結果の学習量(正答数は、自信なしの印によらず、正誤で数える)。いまのデータにない問題は数えない。 */
export function tallyOf(result: Result, questions: readonly GradableQuestion[]): DayTally {
  const change = reviewChangeOf({ ...result, unsure: undefined }, questions);
  return { answered: change.wrong.length + change.correct.length, correct: change.correct.length };
}
