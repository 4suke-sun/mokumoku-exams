import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { sha256 } from "../collect/fetcher.ts";
import type { Config } from "../config.ts";
import { QuestionsFileSchema } from "../contract.ts";
import { EXIT, type ExitCode } from "../exit-codes.ts";
import { type Output, report } from "../log.ts";
import { DIFFICULTIES } from "../plan/schema.ts";
import { type AgentStamp, readAgentStampOrReport } from "../shared/agents.ts";
import { prepareExam } from "../shared/exam.ts";
import { writeJson } from "../shared/fs.ts";
import {
  cleanupImported,
  definitionChanged,
  discardStale,
  type FlowContext,
  failOutput,
  listRequestFiles,
  readJsonFile,
  reportStop,
} from "../shared/request-flow.ts";
import {
  type Difficulty,
  SOLVE_REQUEST_VERSION,
  type SolveEntry,
  SolveOutputSchema,
  type SolveRequest,
  SolveRequestSchema,
  SolveResultsSchema,
} from "./schema.ts";

/**
 * solve コマンド: 公開している選択式の問題を、出典を渡さずに解かせて、正答できた割合を測る。
 * - solve <資格コード>            解答の依頼を作業用の置き場に書く(同じ入力は依頼しない)
 * - solve <資格コード> --import   解答役の出力を、宣言した正解と照合して取り込み、レポートを書く
 * モデルは呼ばない。解くのはエージェント(question-solver)。問題データも判定も変えない。
 * 結果とレポートは、件数・割合・問題の ID・ハッシュだけを持ち、本文を含まない。
 */

export type SolveMode = "request" | "import";

export interface SolveOptions {
  config: Config;
  rootDir: string;
  examCode: string;
  mode: SolveMode;
  dryRun: boolean;
  output: Output;
}

interface Item {
  questionId: string;
  domain: string;
  /** 宣言した難易度。宣言のない問題もある */
  difficulty: Difficulty | undefined;
  kind: "single" | "multiple";
  questionText: string;
  choices: { key: string; text: string }[];
  correctAnswers: string[];
  contentHash: string;
}

interface Context {
  options: SolveOptions;
  dir: string;
  items: Item[];
  stamp: AgentStamp;
  entries: SolveEntry[];
}

/** 公開している選択式の問題。自由記述は解かせない。読めなければ null */
function loadItems(file: string): Item[] | null {
  const parsed = QuestionsFileSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) return null;
  return parsed.data.questions.flatMap((q) => {
    if (q.questionType !== "single" && q.questionType !== "multiple") return [];
    const choices = q.choices.map((c) => ({ key: c.key, text: c.text }));
    const correctAnswers = [...q.correctAnswers].sort();
    return [
      {
        questionId: q.questionId,
        domain: q.domain,
        difficulty: q.difficulty,
        kind: q.questionType,
        questionText: q.questionText,
        choices,
        correctAnswers,
        contentHash: sha256(
          Buffer.from(JSON.stringify([q.questionId, q.questionType, q.questionText, choices, correctAnswers])),
        ),
      },
    ];
  });
}

const keyOf = (item: Item, stamp: AgentStamp): string =>
  sha256(
    Buffer.from(JSON.stringify([item.questionId, item.contentHash, stamp.definitionHash, SOLVE_REQUEST_VERSION])),
  ).slice(0, 16);

const isCurrent = (entry: SolveEntry | undefined, item: Item, stamp: AgentStamp): boolean =>
  entry !== undefined && entry.contentHash === item.contentHash && entry.agent.definitionHash === stamp.definitionHash;

function readAttempts(path: string): Record<string, number> {
  const raw = existsSync(path) ? readJsonFile(path) : undefined;
  if (raw === null || typeof raw !== "object") return {};
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number")) as Record<string, number>;
}

export function runSolve(options: SolveOptions): ExitCode {
  const { config, rootDir, examCode, output } = options;
  const exam = prepareExam(options);
  if (!exam.ok) return exam.exit;
  const questions = resolve(rootDir, dirname(config.examsFile), `questions.${examCode.toLowerCase()}.json`);
  if (!existsSync(questions)) {
    report(output, "入力の誤り", "問題データがない");
    return EXIT.inputError;
  }
  const items = loadItems(questions);
  if (items === null) {
    report(output, "問題データの誤り", relative(rootDir, questions));
    return EXIT.inputError;
  }
  if (items.length === 0) {
    report(output, "入力の誤り", "選択式の問題がない");
    return EXIT.inputError;
  }
  const stamp = readAgentStampOrReport(output, rootDir, "question-solver");
  if (stamp === null) return EXIT.checkFailed;
  const dir = join(resolve(rootDir, config.workDir), "solve", examCode.toLowerCase());
  const resultsPath = join(dir, "results.json");
  let entries: SolveEntry[] = [];
  if (existsSync(resultsPath)) {
    const parsed = SolveResultsSchema.safeParse(readJsonFile(resultsPath));
    if (!parsed.success || parsed.data.examCode !== examCode) {
      report(output, "入力の誤り", "解答の結果が読めない");
      return EXIT.checkFailed;
    }
    entries = parsed.data.entries;
  }
  const ctx: Context = { options, dir, items, stamp, entries };
  return options.mode === "request" ? requestStep(ctx) : importStep(ctx);
}

function requestStep({ options, dir, items, stamp, entries }: Context): ExitCode {
  const { config, rootDir, examCode, output, dryRun } = options;
  const attempts = readAttempts(join(dir, "state.json"));
  let requested = 0;
  let current = 0;
  let pending = 0;
  let exhausted = 0;
  let limited = false;
  // 依頼の鍵の順にする。1 回の上限で区切っても、分野が偏らない
  const ordered = items.map((item) => ({ item, key: keyOf(item, stamp) })).sort((a, b) => (a.key < b.key ? -1 : 1));
  for (const { item, key } of ordered) {
    if (
      isCurrent(
        entries.find((e) => e.questionId === item.questionId),
        item,
        stamp,
      )
    ) {
      current++;
      continue;
    }
    if ((attempts[key] ?? 0) >= config.solve.maxAttempts) {
      report(output, "再試行の上限", `${item.questionId} max-attempts`);
      exhausted++;
      continue;
    }
    const requestPath = join(dir, "requests", `${key}.json`);
    if (existsSync(requestPath)) {
      pending++;
      continue;
    }
    if (requested >= config.maxItemsPerRun) {
      limited = true;
      break;
    }
    const request: SolveRequest = {
      examCode,
      requestKey: key,
      questionId: item.questionId,
      contentHash: item.contentHash,
      kind: item.kind,
      questionText: item.questionText,
      choices: item.choices,
      outputPath: relative(rootDir, join(dir, "out", `${key}.json`)),
      agent: stamp,
    };
    if (!dryRun) writeJson(requestPath, request);
    report(output, "解答の依頼", relative(rootDir, requestPath));
    requested++;
  }
  report(output, "情報", `依頼 ${requested} 件、依頼済みで待っている ${pending} 件、解答済みで飛ばした ${current} 件`);
  if (dryRun) report(output, "書き込みをしない(dry-run)");
  if (limited) report(output, "件数の上限", "maxItemsPerRun(再実行で続きから進む)");
  return limited || exhausted > 0 ? EXIT.checkFailed : EXIT.ok;
}

function importStep({ options, dir, items, stamp, entries: before }: Context): ExitCode {
  const { rootDir, examCode, output, dryRun } = options;
  const flow: FlowContext = { output, stopLabel: "解答の取り込みの停止", dryRun };
  const requestsDir = join(dir, "requests");
  const outDir = join(dir, "out");
  const attempts = readAttempts(join(dir, "state.json"));
  let entries = before;
  const doneFiles: string[] = [];
  let failures = 0;

  for (const file of listRequestFiles(requestsDir)) {
    const key = file.replace(/\.json$/, "");
    const outPath = join(outDir, file);
    if (!existsSync(outPath)) {
      report(output, "解答の出力なし", key);
      continue;
    }
    const requestPath = join(requestsDir, file);
    const parsedRequest = SolveRequestSchema.safeParse(readJsonFile(requestPath));
    if (!parsedRequest.success || parsedRequest.data.requestKey !== key) {
      reportStop(flow, key, "request-invalid");
      failures++;
      continue;
    }
    const request = parsedRequest.data;
    const item = items.find((i) => i.questionId === request.questionId);
    // 依頼のあとに、定義か問題の内容が変わった
    if (definitionChanged(request, stamp) || item === undefined || item.contentHash !== request.contentHash) {
      discardStale(flow, key, requestPath, outPath);
      continue;
    }
    const fail = (reason: string) => {
      failOutput(flow, key, reason, outPath, attempts);
      failures++;
    };
    const parsed = SolveOutputSchema.safeParse(readJsonFile(outPath));
    if (!parsed.success) {
      fail("output-invalid");
      continue;
    }
    const answer = parsed.data;
    if (
      answer.examCode !== examCode ||
      answer.requestKey !== key ||
      answer.questionId !== item.questionId ||
      answer.choices
        .map((c) => c.key)
        .sort()
        .join() !==
        item.choices
          .map((c) => c.key)
          .sort()
          .join()
    ) {
      fail("output-mismatch");
      continue;
    }
    const chosen = answer.choices
      .filter((c) => c.correct)
      .map((c) => c.key)
      .sort();
    const entry: SolveEntry = {
      questionId: item.questionId,
      contentHash: item.contentHash,
      solved: chosen.join() === item.correctAnswers.join(),
      agent: stamp,
    };
    entries = [...entries.filter((e) => e.questionId !== entry.questionId), entry];
    doneFiles.push(file);
  }

  const known = new Set(items.map((i) => i.questionId));
  entries = entries.filter((e) => known.has(e.questionId)).sort((a, b) => (a.questionId < b.questionId ? -1 : 1));
  report(output, "情報", `取り込み: ${doneFiles.length} 件、停止 ${failures} 件`);
  const text = renderReport(options, items, entries, stamp);
  if (dryRun) {
    report(output, "書き込みをしない(dry-run)");
    return failures > 0 ? EXIT.checkFailed : EXIT.ok;
  }
  writeJson(join(dir, "results.json"), { examCode, entries });
  writeJson(join(dir, "state.json"), attempts);
  writeFileSync(join(dir, "report.md"), text);
  report(output, "情報", `レポート ${relative(rootDir, join(dir, "report.md"))}`);
  cleanupImported(doneFiles, requestsDir, outDir);
  return failures > 0 ? EXIT.checkFailed : EXIT.ok;
}

/** レポート。件数・割合・問題の ID と、解答役の定義のハッシュとモデルの ID だけを持つ */
function renderReport(options: SolveOptions, items: Item[], entries: SolveEntry[], stamp: AgentStamp): string {
  const { config, examCode } = options;
  const current = items.flatMap((item) => {
    const entry = entries.find((e) => e.questionId === item.questionId);
    return entry !== undefined && isCurrent(entry, item, stamp) ? [{ item, solved: entry.solved }] : [];
  });
  const rate = (rows: typeof current): string => {
    const solved = rows.filter((r) => r.solved).length;
    return rows.length === 0 ? "-" : `${Math.round((solved / rows.length) * 100)}% (${solved}/${rows.length})`;
  };
  const table = (title: string, header: string, of: (i: Item) => string): string[] => [
    `## ${title}`,
    "",
    `| ${header} | 正答できた割合 |`,
    "| --- | --- |",
    ...[...new Set(current.map((r) => of(r.item)))]
      .sort()
      .map((v) => `| ${v} | ${rate(current.filter((r) => of(r.item) === v))} |`),
    "",
  ];
  const mix = config.plan.overrides?.[examCode]?.difficultyMix ?? config.plan.difficultyMix;
  const difficultyRows = [...DIFFICULTIES, undefined].flatMap((d) => {
    const n = items.filter((i) => i.difficulty === d).length;
    if (d === undefined && n === 0) return [];
    const planned = d === undefined ? "-" : `${Math.round(mix[d] * 100)}%`;
    const share = `${Math.round((n / items.length) * 100)}% (${n}/${items.length})`;
    return [`| ${d ?? "宣言なし"} | ${rate(current.filter((r) => r.item.difficulty === d))} | ${share} | ${planned} |`];
  });
  return [
    `# 出典なしの解答 ${examCode}`,
    "",
    `- 解答役: ${stamp.role}、モデル ${stamp.model}、定義 ${stamp.definitionHash}`,
    `- 対象の選択式: ${items.length} 問、解答済み ${current.length} 問`,
    `- 全体: ${rate(current)}`,
    "",
    ...table("分野ごと", "分野", (i) => i.domain),
    ...table("種別ごと", "種別", (i) => i.kind),
    "## 宣言した難易度ごと",
    "",
    "| 難易度 | 正答できた割合 | 問題の配分 | 計画の配分 |",
    "| --- | --- | --- | --- |",
    ...difficultyRows,
    "",
    "## 正答できた問題(人の確認の候補)",
    "",
    ...current.filter((r) => r.solved).map((r) => `- ${r.item.questionId}`),
    "",
    "正答できたことは、誤りを示さない。読み方と限界は docs/question-production.md の「出典を渡さない解答」。",
    "",
  ].join("\n");
}
