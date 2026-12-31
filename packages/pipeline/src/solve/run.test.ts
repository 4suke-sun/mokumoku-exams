import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { baseConfig, runMain } from "../draft/test-helpers.ts";
import { EXIT } from "../exit-codes.ts";
import { EXAM, goodQuestion, setupJudgeRoot, type TestQuestion } from "../judge/test-helpers.ts";
import { type SolveRequest, SolveRequestSchema, SolveResultsSchema } from "./schema.ts";

const DIR = join(baseConfig.workDir, "solve", EXAM.toLowerCase());

const question = (n: number, domain: string, difficulty: string) =>
  ({ ...goodQuestion(n), domain, difficulty }) as TestQuestion;

const requestsOf = (root: string): SolveRequest[] => {
  const dir = join(root, DIR, "requests");
  return existsSync(dir)
    ? readdirSync(dir)
        .sort()
        .map((f) => SolveRequestSchema.parse(JSON.parse(readFileSync(join(dir, f), "utf8"))))
    : [];
};

/** 依頼の outputPath に、選んだ選択肢を true にした出力を書く */
function answer(root: string, request: SolveRequest, chosen: string): void {
  const path = join(root, request.outputPath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({
      examCode: request.examCode,
      requestKey: request.requestKey,
      questionId: request.questionId,
      choices: request.choices.map((c) => ({ key: c.key, correct: c.key === chosen })),
    }),
  );
}

const report = (root: string) => readFileSync(join(root, DIR, "report.md"), "utf8");

describe("solve", () => {
  it("公開している選択式の問題_依頼は設問文と選択肢だけを持ち_正解と解説と出典を含まない", async () => {
    const root = setupJudgeRoot([question(1, "domain1", "easy")]);
    const r = await runMain(root, ["solve", EXAM]);
    expect(r.code, r.err).toBe(EXIT.ok);
    const [request] = requestsOf(root);
    expect(Object.keys(request ?? {}).sort()).toEqual([
      "agent",
      "choices",
      "contentHash",
      "examCode",
      "kind",
      "outputPath",
      "questionId",
      "questionText",
      "requestKey",
    ]);
    expect(JSON.stringify(request)).not.toContain("正解の決め手");
    expect(request?.agent.role).toBe("question-solver");
  });

  it("3 問中 2 問を正答_分野と難易度と種別ごとの割合が手で数えた値と一致し_正答の ID が一覧になる", async () => {
    const root = setupJudgeRoot([
      question(1, "domain1", "easy"),
      question(2, "domain1", "medium"),
      question(3, "domain2", "medium"),
    ]);
    await runMain(root, ["solve", EXAM]);
    for (const request of requestsOf(root)) answer(root, request, request.questionId === "AIB-0002" ? "B" : "A");
    const r = await runMain(root, ["solve", EXAM, "--import"]);
    expect(r.code, r.err).toBe(EXIT.ok);
    const text = report(root);
    expect(text).toContain("- 全体: 67% (2/3)");
    expect(text).toContain("| domain1 | 50% (1/2) |");
    expect(text).toContain("| domain2 | 100% (1/1) |");
    expect(text).toContain("| single | 67% (2/3) |");
    expect(text).toContain("| easy | 100% (1/1) | 33% (1/3) |");
    expect(text).toContain("| medium | 50% (1/2) | 67% (2/3) |");
    expect(text).toContain("| hard | - | 0% (0/3) |");
    expect(text).toContain("- AIB-0001\n- AIB-0003\n");
    expect(text).not.toContain("- AIB-0002");
  });

  it("取り込みのあと_レポートと結果は本文を持たず_問題データは変わらず_解答役の定義とモデルを載せる", async () => {
    const root = setupJudgeRoot([question(1, "domain1", "easy")]);
    const data = join(root, "data/questions.aws-aib-c01.json");
    const before = readFileSync(data, "utf8");
    await runMain(root, ["solve", EXAM]);
    const [request] = requestsOf(root);
    answer(root, request as SolveRequest, "A");
    await runMain(root, ["solve", EXAM, "--import"]);
    const results = readFileSync(join(root, DIR, "results.json"), "utf8");
    for (const text of [report(root), results]) {
      expect(text).not.toContain("運用方針");
      expect(text).toContain(request?.agent.definitionHash);
      expect(text).toContain(request?.agent.model);
    }
    expect(SolveResultsSchema.parse(JSON.parse(results)).entries).toHaveLength(1);
    expect(readFileSync(data, "utf8")).toBe(before);
  });

  it("出力の形が違う_取り込みで止まり_出力を消して結果に数えない", async () => {
    const root = setupJudgeRoot([question(1, "domain1", "easy")]);
    await runMain(root, ["solve", EXAM]);
    const [request] = requestsOf(root);
    const path = join(root, (request as SolveRequest).outputPath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ answer: "A" }));
    const r = await runMain(root, ["solve", EXAM, "--import"]);
    expect(r.code).toBe(EXIT.checkFailed);
    expect(r.err).toContain("output-invalid");
    expect(existsSync(path)).toBe(false);
    expect(report(root)).toContain("解答済み 0 問");
  });

  it("解答済みの問題_もう一度実行しても依頼を書かない", async () => {
    const root = setupJudgeRoot([question(1, "domain1", "easy")]);
    await runMain(root, ["solve", EXAM]);
    answer(root, requestsOf(root)[0] as SolveRequest, "A");
    await runMain(root, ["solve", EXAM, "--import"]);
    const r = await runMain(root, ["solve", EXAM]);
    expect(r.out).toContain("依頼 0 件");
    expect(r.out).toContain("解答済みで飛ばした 1 件");
  });
});
