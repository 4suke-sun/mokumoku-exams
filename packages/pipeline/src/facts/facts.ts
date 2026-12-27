import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { BodyCache } from "../collect/cache.ts";
import { clearRecheck } from "../collect/changes.ts";
import { LedgerError, type LedgerFile, ledgerPath, readLedger, writeLedger } from "../collect/ledger.ts";
import type { Config } from "../config.ts";
import {
  DecisionsError,
  type DecisionsFile,
  decisionsPath,
  factDecision,
  orphanDecisions,
  readDecisions,
} from "../decisions/decisions.ts";
import { EXIT, type ExitCode } from "../exit-codes.ts";
import { type Output, report } from "../log.ts";
import { loadPlan } from "../sampling/load.ts";
import { readSampling, samplingPath } from "../sampling/store.ts";
import { type AgentStamp, readAgentStampOrReport, sameDefinition } from "../shared/agents.ts";
import { detectCopy } from "../shared/copy.ts";
import { prepareExam } from "../shared/exam.ts";
import { writeJson } from "../shared/fs.ts";
import {
  cleanupImported,
  definitionChanged,
  discardStale,
  type FlowContext,
  failOutput,
  listRequestFiles,
  reportStop,
} from "../shared/request-flow.ts";
import { computeCoverage } from "./coverage.ts";
import { detectConflicts, mergeDuplicates } from "./dedupe.ts";
import { type BuiltCard, buildCards, FactsOutputSchema, type FactsRequest, partKey, requestKey } from "./extract.ts";
import { checkGrounding } from "./grounding.ts";
import { COPY_PLACEHOLDER } from "./overlap.ts";
import { splitBody } from "./parts.ts";
import { buildReview, renderCardTable, renderReview } from "./review.ts";
import {
  checkFactsContext,
  type FactCard,
  FactsError,
  type FactsFile,
  factsPath,
  readFacts,
  writeFacts,
} from "./schema.ts";

/**
 * facts コマンド: 出典から事実カードを作る。
 * - facts <資格コード>              抽出の依頼を作業用の置き場に書く(同じ入力は依頼しない)
 * - facts <資格コード> --import     エージェントの出力を検査して取り込む(照合・写し・重複・矛盾)
 * - facts <資格コード> --coverage   分野ごとの件数と、試験ガイドの範囲に対する抜けを報告する
 * - facts <資格コード> --report     本文を含まないレビューレポートを作業用の置き場に書く
 */

export type FactsMode = "request" | "import" | "coverage" | "report";

export interface FactsDeps {
  today(): string;
  now(): number;
}

export interface FactsOptions {
  config: Config;
  rootDir: string;
  examCode: string;
  mode: FactsMode;
  dryRun: boolean;
  output: Output;
  deps: FactsDeps;
}

interface Paths {
  ledger: string;
  facts: string;
  cacheDir: string;
  requestsDir: string;
  outDir: string;
  /** 長い本文を分けた部分の置き場 */
  partsDir: string;
  stateFile: string;
  reviewJson: string;
  reviewMd: string;
  cardsMd: string;
}

/** 事実カードの作業用の置き場(資格ごと) */
export function factsWorkDir(config: Config, rootDir: string, examCode: string): string {
  return resolve(rootDir, config.workDir, "facts", examCode.toLowerCase());
}

function pathsFor(config: Config, rootDir: string, examCode: string): Paths {
  const work = factsWorkDir(config, rootDir, examCode);
  return {
    ledger: ledgerPath(resolve(rootDir, config.ledgerDir), examCode),
    facts: factsPath(resolve(rootDir, config.factsDir), examCode),
    cacheDir: join(resolve(rootDir, config.workDir), "cache"),
    requestsDir: join(work, "requests"),
    outDir: join(work, "out"),
    partsDir: join(work, "parts"),
    stateFile: join(work, "state.json"),
    reviewJson: join(work, "review.json"),
    reviewMd: join(work, "review.md"),
    cardsMd: join(work, "cards.md"),
  };
}

type State = Record<string, number>;

/** 依頼の鍵ごとの失敗の回数を読む */
export function readState(path: string): State {
  if (!existsSync(path)) return {};
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
    if (raw === null || typeof raw !== "object") return {};
    return Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number")) as State;
  } catch {
    return {};
  }
}

/**
 * まだ事実カードを抽出していない出典の URL。依頼の段と同じ見分け方で、取得済みの active な出典(試験ガイドを除く)のうち、
 * 今の本文と今のエージェントの定義で抽出済みでないもの。再試行の上限に達した出典は除く(依頼しないので、繰り返しても減らない)。
 */
export function pendingSources(
  ledger: LedgerFile,
  facts: FactsFile,
  stamp: AgentStamp,
  state: State,
  maxAttempts: number,
): string[] {
  return ledger.sources
    .filter((source) => {
      if (!needsExtraction(source, facts, stamp)) return false;
      const key = requestKey(source.url, source.contentHash as string, stamp.definitionHash);
      return (state[key] ?? 0) < maxAttempts;
    })
    .map((s) => s.url)
    .sort();
}

/** 依頼の対象の出典か(取得済みの active な出典で、試験ガイドでなく、今の本文と定義で抽出済みでない) */
function needsExtraction(source: LedgerFile["sources"][number], facts: FactsFile, stamp: AgentStamp): boolean {
  if (source.status !== "active" || source.contentHash === null) return false;
  // 試験ガイドのページは、分野・出題範囲・対象サービスの一覧の材料(台帳の guide)で、事実カードの根拠にしない
  if (source.kind === "exam-guide") return false;
  const hash = source.contentHash;
  return !facts.extracted.some((e) => e.url === source.url && e.contentHash === hash && sameDefinition(e.agent, stamp));
}

export async function runFacts(options: FactsOptions): Promise<ExitCode> {
  const { config, rootDir, examCode, output } = options;
  const exam = prepareExam(options);
  if (!exam.ok) return exam.exit;
  const master = exam.master;
  const paths = pathsFor(config, rootDir, examCode);
  let ledger: LedgerFile;
  let facts: FactsFile;
  let decisions: DecisionsFile;
  try {
    ledger = readLedger(paths.ledger, examCode);
    facts = readFacts(paths.facts, examCode);
    decisions = readDecisions(decisionsPath(resolve(rootDir, config.decisionsDir), examCode), examCode);
  } catch (error) {
    if (error instanceof LedgerError) for (const p of error.paths) report(output, "台帳の誤り", p);
    else if (error instanceof FactsError) for (const p of error.paths) report(output, "事実カードの誤り", p);
    else if (error instanceof DecisionsError) for (const p of error.paths) report(output, "判断の記録の誤り", p);
    else throw error;
    return EXIT.checkFailed;
  }
  const domains = master.domains.map((d) => d.code);
  const stamp =
    options.mode === "request" || options.mode === "import"
      ? readAgentStampOrReport(output, rootDir, "fact-extractor")
      : null;
  if ((options.mode === "request" || options.mode === "import") && stamp === null) return EXIT.checkFailed;
  switch (options.mode) {
    case "request":
      return requestStep(options, paths, ledger, facts, master.domains, stamp as AgentStamp);
    case "import":
      return importStep(options, paths, ledger, facts, domains, decisions, stamp as AgentStamp);
    case "coverage":
      return coverageStep(options, ledger, facts, domains);
    case "report":
      return reportStep(options, paths, facts, domains);
  }
}

function requestStep(
  options: FactsOptions,
  paths: Paths,
  ledger: LedgerFile,
  facts: FactsFile,
  masterDomains: { code: string; name: string }[],
  stamp: AgentStamp,
): ExitCode {
  const { config, rootDir, examCode, output, deps, dryRun } = options;
  const cache = new BodyCache(paths.cacheDir, config.cache, deps.now);
  const state = readState(paths.stateFile);
  const domains = masterDomains.map((d) => ({
    code: d.code,
    name: d.name,
    scope: ledger.guide?.domains.find((g) => g.code === d.code)?.scope ?? [],
  }));
  let requested = 0;
  let skipped = 0;
  let exhausted = 0;
  let missingBody = 0;
  let waiting = 0;
  let limited = false;
  for (const source of [...ledger.sources].sort((a, b) => (a.url < b.url ? -1 : 1))) {
    if (source.status !== "active" || source.contentHash === null || source.kind === "exam-guide") continue;
    const hash = source.contentHash;
    if (!needsExtraction(source, facts, stamp)) {
      skipped++;
      continue;
    }
    const body = cache.has(hash) ? (cache.read(hash)?.toString("utf8") ?? null) : null;
    if (body === null) {
      report(output, "事実カードの本文なし", source.url);
      missingBody++;
      continue;
    }
    const key = requestKey(source.url, hash, stamp.definitionHash);
    if ((state[key] ?? 0) >= config.facts.maxAttempts) {
      report(output, "再試行の上限", source.url);
      exhausted++;
      continue;
    }
    // 長い本文は、節の区切りで分けて、部分ごとに依頼する(1 件の依頼が読む量に上限を置く)
    const texts = splitBody(body, config.facts.maxCharsPerRequest);
    for (const [index, text] of texts.entries()) {
      const split = texts.length > 1;
      const fileKey = split ? partKey(key, index, texts.length, text) : key;
      // 出力のある部分は、残りの部分がそろうのを待っている。数えると、上限より多く分かれた出典が先へ進まない
      if (split && existsSync(join(paths.outDir, `${fileKey}.json`))) {
        waiting++;
        continue;
      }
      if (requested >= config.maxItemsPerRun) {
        limited = true;
        break;
      }
      const partPath = join(paths.partsDir, `${fileKey}.html`);
      const request: FactsRequest = {
        examCode,
        sourceUrl: source.url,
        contentHash: hash,
        bodyPath: relative(rootDir, split ? partPath : join(paths.cacheDir, `${hash}.body`)),
        ...(split ? { part: { index, count: texts.length } } : {}),
        outputPath: relative(rootDir, join(paths.outDir, `${fileKey}.json`)),
        target: {
          ...(source.target.edition !== undefined ? { edition: source.target.edition } : {}),
          ...(source.target.region !== undefined ? { region: source.target.region } : {}),
        },
        domains,
        agent: stamp,
      };
      const requestPath = join(paths.requestsDir, `${fileKey}.json`);
      if (!dryRun) {
        if (split) {
          mkdirSync(paths.partsDir, { recursive: true });
          writeFileSync(partPath, text);
        }
        writeJson(requestPath, request);
      }
      report(output, "事実カードの依頼", relative(rootDir, requestPath));
      requested++;
    }
    if (limited) break;
  }
  report(output, "情報", `依頼 ${requested} 件、抽出済みで飛ばした ${skipped} 件`);
  if (waiting > 0) report(output, "情報", `分けた依頼のうち、出力があり、残りの部分を待っている ${waiting} 件`);
  if (dryRun) report(output, "書き込みをしない(dry-run)");
  if (limited) report(output, "件数の上限", "maxItemsPerRun(再実行で続きから進む)");
  // 本文がない出典は、依頼を書けなかった失敗として数える(ほかの出典の依頼は書く)
  return limited || exhausted > 0 || missingBody > 0 ? EXIT.checkFailed : EXIT.ok;
}

/** 検査に通った出力 1 件(分けた依頼では、部分 1 つ) */
interface Accepted {
  file: string;
  request: FactsRequest;
  source: LedgerFile["sources"][number];
  body: string | null;
  cards: BuiltCard[];
}

/** 依頼が、今の本文の分け方のとおりか。分けない本文では部分を持たず、分ける本文では、部分の番号と中身が今の分け方と同じ */
function currentSplit(request: FactsRequest, key: string, body: string, max: number, stamp: AgentStamp): boolean {
  const texts = splitBody(body, max);
  if (texts.length === 1) return request.part === undefined;
  const text = request.part === undefined ? undefined : texts[request.part.index];
  if (request.part === undefined || text === undefined) return false;
  const sourceKey = requestKey(request.sourceUrl, request.contentHash, stamp.definitionHash);
  return key === partKey(sourceKey, request.part.index, texts.length, text);
}

function importStep(
  options: FactsOptions,
  paths: Paths,
  initialLedger: LedgerFile,
  facts: FactsFile,
  domains: string[],
  decisions: DecisionsFile,
  stamp: AgentStamp,
): ExitCode {
  const { config, examCode, output, deps, dryRun } = options;
  const ctx: FlowContext = { output, stopLabel: "事実カードの取り込みの停止", dryRun };
  const cache = new BodyCache(paths.cacheDir, config.cache, deps.now);
  const state = readState(paths.stateFile);
  const requestFiles = listRequestFiles(paths.requestsDir);

  const incoming: FactCard[] = [];
  const extracted: FactsFile["extracted"] = [];
  const doneFiles: string[] = [];
  // 検査に通った出力。長い本文を分けた出典は、部分がすべてそろうまで取り込まない
  const accepted = new Map<string, Accepted[]>();
  let failures = 0;
  const discard = (key: string, file: string, outPath: string) => {
    discardStale(ctx, key, join(paths.requestsDir, file), outPath);
    if (!dryRun) rmSync(join(paths.partsDir, `${key}.html`), { force: true });
  };

  for (const file of requestFiles) {
    const key = file.replace(/\.json$/, "");
    const outPath = join(paths.outDir, file);
    if (!existsSync(outPath)) {
      report(output, "事実カードの出力なし", key);
      continue;
    }
    let request: FactsRequest;
    try {
      const raw = JSON.parse(readFileSync(join(paths.requestsDir, file), "utf8")) as unknown;
      if (raw === null || typeof raw !== "object") throw new Error("request-invalid");
      request = raw as FactsRequest;
    } catch {
      reportStop(ctx, key, "request-invalid");
      failures++;
      continue;
    }
    // 依頼のあとにエージェントの定義が変わった(記録のない古い依頼を含む)。出力の形を見る前に、依頼を作り直す
    if (definitionChanged(request, stamp)) {
      discard(key, file, outPath);
      continue;
    }
    const fail = (reason: string) => {
      failOutput(ctx, key, reason, outPath, state);
      failures++;
      // 分けた部分の 1 つが上限に達したら、出典ごと上限に達したものとして数える(残りがそろっても取り込めない)
      if (request.part !== undefined && (state[key] ?? 0) >= config.facts.maxAttempts) {
        state[requestKey(request.sourceUrl, request.contentHash, stamp.definitionHash)] = state[key] ?? 0;
      }
    };
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(outPath, "utf8"));
    } catch {
      fail("extract-invalid");
      continue;
    }
    const parsed = FactsOutputSchema.safeParse(raw);
    if (!parsed.success) {
      fail("extract-invalid");
      continue;
    }
    const out = parsed.data;
    if (out.examCode !== examCode || out.sourceUrl !== request.sourceUrl || out.contentHash !== request.contentHash) {
      fail("request-mismatch");
      continue;
    }
    const source = initialLedger.sources.find((s) => s.url === request.sourceUrl);
    // 収集が進んで、依頼のもとにした本文が古くなった。依頼を作り直す
    if (source?.status !== "active" || source.contentHash !== request.contentHash) {
      discard(key, file, outPath);
      continue;
    }
    const body = cache.has(request.contentHash) ? (cache.read(request.contentHash)?.toString("utf8") ?? null) : null;
    // 依頼の分け方が、今の分け方と違う(分けずに出した長い本文の依頼を含む)。本文の一部だけで済んだ扱いにしないよう、依頼を作り直す
    if (body !== null && !currentSplit(request, key, body, config.facts.maxCharsPerRequest, stamp)) {
      discard(key, file, outPath);
      continue;
    }
    const cards = buildCards(out, { url: source.url, contentHash: request.contentHash, target: source.target });
    accepted.set(source.url, [...(accepted.get(source.url) ?? []), { file, request, source, body, cards }]);
  }

  const guide = initialLedger.guide?.domains;
  for (const group of accepted.values()) {
    const { request, source, body } = group[0] as Accepted;
    const count = request.part?.count ?? 1;
    if (group.length < count) {
      report(output, "事実カードの部分の不足", `${source.url} ${group.length}/${count}`);
      continue;
    }
    // 部分の先頭に足した見出しから、同じカードが 2 つの部分に出ることがある。最初の 1 件だけを残す
    const seen = new Set<string>();
    for (const { card, quote } of group.flatMap((g) => g.cards)) {
      if (seen.has(card.id)) continue;
      seen.add(card.id);
      const reasons = new Set<string>();
      if (!domains.includes(card.domain)) reasons.add("unknown-domain");
      const size = guide?.find((g) => g.code === card.domain)?.scope.length;
      if (size !== undefined && card.scopeItems.some((n) => n >= size)) reasons.add("scope-item-out-of-range");
      if (body !== null && detectCopy(card.claim, [body]) !== null) reasons.add("long-copy");
      const evidence = card.sources[0] as FactCard["sources"][number];
      for (const r of checkGrounding(card.claim, evidence, quote, source, body)) reasons.add(r);
      incoming.push({
        ...card,
        // 本文の写しは、不採用でも台帳に残さない
        claim: reasons.has("long-copy") ? COPY_PLACEHOLDER : card.claim,
        status: reasons.size > 0 ? "rejected" : "passed",
        reasons: [...reasons],
      });
    }
    extracted.push({ url: source.url, contentHash: request.contentHash, agent: stamp });
    doneFiles.push(...group.map((g) => g.file));
  }

  // 再抽出した出典の古いカードは、新しい抽出で置き換える(複数の出典を持つカードは、その出典の根拠だけを外す)
  const replacedUrls = new Set(extracted.map((e) => e.url));
  const removedIds: string[] = [];
  const retained: FactCard[] = [];
  for (const card of facts.cards) {
    if (!card.sources.some((s) => replacedUrls.has(s.url))) {
      retained.push(card);
      continue;
    }
    removedIds.push(card.id);
    const rest = card.sources.filter((s) => !replacedUrls.has(s.url));
    if (rest.length > 0) retained.push({ ...card, sources: rest });
  }

  // 保留の判定は毎回やり直す(不採用は変えない)
  const pool = [...retained, ...incoming].map((c) =>
    c.status === "rejected" ? c : { ...c, status: "passed" as const, reasons: [] },
  );
  const merged = mergeDuplicates(pool);
  const pairs = detectConflicts(merged.cards);
  const conflicted = new Set(pairs.flatMap((p) => [p.a, p.b]));
  // 人の判断を反映する。却下したカードは、再抽出しても不採用のまま。保留を解いたカードは、保留にしない
  const cards = merged.cards.map((c) => {
    const decision = factDecision(decisions, c.id);
    if (decision === "reject") return { ...c, status: "rejected" as const, reasons: ["human-rejected"] };
    if (conflicted.has(c.id) && decision !== "release") {
      return { ...c, status: "held" as const, reasons: ["conflict"] };
    }
    return c;
  });
  const held = new Set(cards.filter((c) => c.status === "held").map((c) => c.id));
  for (const d of orphanDecisions(decisions, { factIds: cards.map((c) => c.id) })) {
    if (d.target === "fact") report(output, "判断の対象なし", `fact ${d.id}`);
  }

  const rejectedNow = incoming.filter((c) => c.status === "rejected");
  const reasonCounts = new Map<string, number>();
  for (const c of rejectedNow) for (const r of c.reasons) reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1);
  for (const [reason, n] of [...reasonCounts].sort(([a], [b]) => (a < b ? -1 : 1))) {
    report(output, "事実カードの不採用", `${reason} ${n} 件`);
  }
  for (const p of pairs) {
    if (held.has(p.a) || held.has(p.b)) report(output, "事実カードの保留", `conflict ${p.a} ${p.b}`);
  }
  report(
    output,
    "情報",
    `取り込み: 抽出 ${incoming.length} 件、通過 ${incoming.length - rejectedNow.length} 件、不採用 ${rejectedNow.length} 件、重複をまとめた ${merged.merged} 件、保留 ${held.size} 件`,
  );

  const next: FactsFile = {
    examCode,
    extracted: [...facts.extracted.filter((e) => !replacedUrls.has(e.url)), ...extracted],
    cards,
  };
  const problems = checkFactsContext(next, {
    domains,
    scopeSizes: initialLedger.guide
      ? Object.fromEntries(initialLedger.guide.domains.map((g) => [g.code, g.scope.length]))
      : null,
  });
  // マスタにない分野などは、取り込みの前に不採用にしてあるので、ここに残るのは想定外の誤り
  const unexpected = problems.filter((p) => !rejectedIndexes(next, p));

  if (dryRun) {
    report(output, "書き込みをしない(dry-run)");
    return failures > 0 || unexpected.length > 0 ? EXIT.checkFailed : EXIT.ok;
  }
  if (unexpected.length > 0) {
    for (const p of unexpected) report(output, "事実カードの誤り", p);
    return EXIT.checkFailed;
  }
  // 取り込めたものがなく、人の判断でも状態が変わらなければ、事実カードの台帳は変えない(失敗の回数だけ記録する)
  const statusOf = (list: readonly FactCard[]) =>
    list
      .map((c) => `${c.id} ${c.status}`)
      .sort()
      .join("\n");
  const decided = statusOf(cards) !== statusOf(facts.cards);
  if (decided) report(output, "判断の反映", "事実カードの状態を、人の判断の記録に合わせた");
  if (extracted.length > 0 || decided) writeFacts(paths.facts, next);
  writeJson(paths.stateFile, state);
  if (removedIds.length > 0) {
    writeLedger(paths.ledger, clearRecheck(initialLedger, { facts: removedIds }));
  }
  cleanupImported(doneFiles, paths.requestsDir, paths.outDir);
  for (const file of doneFiles) rmSync(join(paths.partsDir, file.replace(/\.json$/, ".html")), { force: true });
  return failures > 0 ? EXIT.checkFailed : EXIT.ok;
}

/** 検査の場所(cards.N.…)のカードが、不採用になっているか。不採用のカードの誤りは、理由コードで記録済み */
export function rejectedIndexes(file: FactsFile, path: string): boolean {
  const n = Number(/^cards\.(\d+)\./.exec(path)?.[1]);
  return Number.isInteger(n) && file.cards[n]?.status === "rejected";
}

function coverageStep(options: FactsOptions, ledger: LedgerFile, facts: FactsFile, domains: string[]): ExitCode {
  const { output } = options;
  const problems = checkFactsContext(facts, {
    domains,
    scopeSizes: ledger.guide ? Object.fromEntries(ledger.guide.domains.map((g) => [g.code, g.scope.length])) : null,
  });
  // 不採用のカードの誤りは、不採用の理由として残してある。通過・保留のカードの誤りだけを失敗にする
  const failing = problems.filter((p) => !rejectedIndexes(facts, p));
  if (failing.length > 0) {
    for (const p of failing) report(output, "事実カードの誤り", p);
    return EXIT.checkFailed;
  }
  const coverage = computeCoverage(facts.cards, domains, ledger.guide);
  for (const d of coverage.byDomain) {
    report(output, "カバレッジ", `${d.domain} 通過 ${d.passed} 件、保留 ${d.held} 件、不採用 ${d.rejected} 件`);
  }
  for (const g of coverage.gaps) report(output, "カバレッジの抜け", `${g.domain} 項目 ${g.item}`);
  if (ledger.guide === null) report(output, "情報", "試験ガイドが台帳にないので、範囲に対する抜けは調べていない");
  return EXIT.ok;
}

function reportStep(options: FactsOptions, paths: Paths, facts: FactsFile, domains: string[]): ExitCode {
  const { config, rootDir, examCode, output, dryRun } = options;
  const review = buildReview(examCode, facts.cards, domains, config.facts.sampleSeed, config.facts.samplePerDomain);
  if (dryRun) {
    report(output, "書き込みをしない(dry-run)");
    return EXIT.ok;
  }
  writeJson(paths.reviewJson, review);
  mkdirSync(dirname(paths.reviewMd), { recursive: true });
  writeFileSync(paths.reviewMd, renderReview(review));
  report(output, "レビューレポート", relative(rootDir, paths.reviewMd));
  // 人が通過・保留のカードをすべて確かめるための表
  // 抜き取りのとき、確認しないと決めた通過のカードは、表に載せない
  let skipped = new Set<string>();
  try {
    // 記録(`draft --review` が書いたもの)があれば、そのとおりにする。なければ、求める
    const record = readSampling(samplingPath(resolve(rootDir, config.decisionsDir), examCode), examCode);
    const plan = record ?? loadPlan(config, rootDir, examCode).plan;
    if (plan.mode === "sample") skipped = new Set(plan.fact.notReviewed);
  } catch {
    // 下書きなどが読めないときは、全件を載せる(表は、確認の材料を減らさない側に倒す)
  }
  writeFileSync(paths.cardsMd, renderCardTable(examCode, facts.cards, skipped));
  report(output, "レビューレポート", relative(rootDir, paths.cardsMd));
  return EXIT.ok;
}
