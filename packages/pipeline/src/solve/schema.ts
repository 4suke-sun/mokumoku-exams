import { z } from "zod";
import type { Difficulty } from "../plan/schema.ts";
import { AgentStampSchema } from "../shared/agents.ts";

/** 依頼の形が変わったら上げる。鍵に入るので、上げると依頼のキャッシュが切れる */
export const SOLVE_REQUEST_VERSION = 1;

const KEY = z.string().regex(/^[0-9a-f]{16}$/);
const HASH = z.string().regex(/^[0-9a-f]{64}$/);
const ChoiceKey = z.string().regex(/^[A-Z]$/);

/** 出典なしの解答の依頼。設問文と選択肢だけを載せる。出典・正解・解説・誤答の設計は載せない */
export const SolveRequestSchema = z.strictObject({
  examCode: z.string().min(1),
  requestKey: KEY,
  questionId: z.string().min(1),
  contentHash: HASH,
  kind: z.enum(["single", "multiple"]),
  questionText: z.string().min(1),
  choices: z.array(z.strictObject({ key: ChoiceKey, text: z.string().min(1) })).min(2),
  outputPath: z.string().min(1),
  agent: AgentStampSchema,
});
export type SolveRequest = z.infer<typeof SolveRequestSchema>;

/** 解答役の出力。選択肢ごとの正誤 */
export const SolveOutputSchema = z.strictObject({
  examCode: z.string().min(1),
  requestKey: KEY,
  questionId: z.string().min(1),
  choices: z.array(z.strictObject({ key: ChoiceKey, correct: z.boolean() })).min(2),
});

export const SolveEntrySchema = z.strictObject({
  questionId: z.string().min(1),
  contentHash: HASH,
  solved: z.boolean(),
  agent: AgentStampSchema,
});
export type SolveEntry = z.infer<typeof SolveEntrySchema>;

/** 解答の結果。問題の ID・正答できたか・ハッシュだけを持ち、本文を含まない */
export const SolveResultsSchema = z.strictObject({
  examCode: z.string().min(1),
  entries: z.array(SolveEntrySchema),
});

export type { Difficulty };
