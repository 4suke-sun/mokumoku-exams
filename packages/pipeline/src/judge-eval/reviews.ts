import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { EXAM_CODE } from "../contract.ts";
import { DRAFT_ID } from "../decisions/decisions.ts";
import { JUDGE_CODES } from "../judge/schema.ts";
import { PathsError } from "../shared/errors.ts";

/**
 * 判定役の評価で誤検出に数えた対照を、人が読んだ判断の記録。資格ごとに 1 つの JSON をコミットする(判断の記録のそばに置く)。
 * 承認した下書きにも、判定の基準から外れたものがありうる。人が「問題に欠陥がある」とした下書きは、評価用のデータの元にしない。
 * 持つのは、下書きの ID、判定役が挙げた理由コード、判断だけ(本文は持たない)。人が手で書く。
 */
export const JudgeReviewsFileSchema = z.strictObject({
  examCode: z.string().regex(EXAM_CODE),
  reviews: z.array(
    z.strictObject({
      draftId: DRAFT_ID,
      /** 判定役が挙げた理由コード */
      codes: z.array(z.enum(JUDGE_CODES)).min(1),
      /** defective: 判定役が正しい(問題に欠陥がある)。acceptable: 判定役が厳しすぎる(問題はこのままでよい) */
      ruling: z.enum(["defective", "acceptable"]),
    }),
  ),
});

export type JudgeReviewsFile = z.infer<typeof JudgeReviewsFileSchema>;

/** 記録の読み込みの誤り。場所(項目のパス)だけを持つ */
export class JudgeReviewsError extends PathsError {
  constructor(paths: string[]) {
    super("判断の記録の誤り", paths);
  }
}

export function judgeReviewsPath(decisionsDir: string, examCode: string): string {
  return join(decisionsDir, `${examCode.toLowerCase()}.judge-eval.json`);
}

/** 人の判断の記録を読む。ファイルがなければ、判断なしとして扱う。資格の食い違いと、同じ下書きの重複を落とす */
export function readJudgeReviews(path: string, examCode: string): JudgeReviewsFile {
  if (!existsSync(path)) return { examCode, reviews: [] };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw new JudgeReviewsError(["(JSON)"]);
  }
  const parsed = JudgeReviewsFileSchema.safeParse(raw);
  if (!parsed.success) throw new JudgeReviewsError(parsed.error.issues.map((i) => i.path.join(".") || "(全体)"));
  const problems = parsed.data.examCode === examCode ? [] : ["examCode"];
  const seen = new Set<string>();
  parsed.data.reviews.forEach((r, i) => {
    if (seen.has(r.draftId)) problems.push(`reviews.${i}.draftId`);
    seen.add(r.draftId);
  });
  if (problems.length > 0) throw new JudgeReviewsError(problems);
  return parsed.data;
}
