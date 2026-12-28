#!/usr/bin/env node
/**
 * デプロイの手順(スキル: .claude/skills/dev-deploy、.claude/skills/dev-cycle)。
 *   node scripts/deploy.ts --staging [--accept <ハッシュ>]   検証環境: main の取り込みの確認 → 静的な確認 → 差分 → 判定 → デプロイ → スモーク
 *   node scripts/deploy.ts --preview                         本番に出る差分を調べる(何も変えない)。マージの許可を求めるときに見せる
 *   node scripts/deploy.ts <版> --run                        本番: マージの許可の印と、内容と差分の一致を確かめて、デプロイ → スモーク
 *   node scripts/deploy.ts <版>                              本番の前提 → 要否 → 静的な確認 → 差分まで(何も変えない)
 *   node scripts/deploy.ts <版> --after                      本番のスモークと、人が確かめる項目の一覧
 * 検証環境の差分に、削除、データの置き換え、IAM か公開の設定の変更、解釈できない形があるときは、人に聞くために止まる。
 * 人が認めたら、表示したハッシュを --accept に渡す。
 * 出力はすべて `npm run -s mask` を通す。記録には、場所と種類だけを書き、値は載せない。再実行してよい。
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  approvalPath,
  DEPLOY_DIFF_PATH,
  PREVIEW_PATH,
  productionDeployProblems,
  readApprovals,
} from "./lib/approval.ts";
import { comparableDiffHash, formatCdkdDiff, parseCdkdDiff, stopReasons } from "./lib/deploy-diff.ts";
import {
  awsAuthEnv,
  canContinue,
  checkPrerequisites,
  DEPLOY_COMMAND,
  type DeployStep,
  formatDeployTable,
  humanChecklist,
  judgeDeployNeed,
  latestVersionTag,
  previousTag,
} from "./lib/deploy-plan.ts";
import { type DeployTarget, deployEnv, distributionDomain, envFileName, stagingProblems } from "./lib/deploy-target.ts";
import { git } from "./lib/git-check.ts";
import { installedDepsProblem } from "./lib/installed-deps.ts";
import { mainRelationProblem } from "./lib/main-relation.ts";
import { humanItemsAfterSmoke, parseSmokeTable } from "./lib/smoke-plan.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = `${root}.drafts/deploy/`;

const args = process.argv.slice(2);
const isVersionArg = /^v\d+\.\d+\.\d+$/.test(args[0] ?? "");
const version = isVersionArg ? (args[0] ?? "") : "";
const rest = isVersionArg ? args.slice(1) : args;
const mode = { "--staging": "staging", "--preview": "preview", "--run": "run", "--after": "after" }[rest[0] ?? ""];
const accepted = mode === "staging" && rest[1] === "--accept" ? (rest[2] ?? "") : null;
const validArgs = isVersionArg
  ? rest.length === 0 || (rest.length === 1 && (mode === "run" || mode === "after"))
  : (mode === "preview" && rest.length === 1) ||
    (mode === "staging" && (rest.length === 1 || (rest.length === 3 && /^[0-9a-f]{12}$/.test(accepted ?? ""))));
if (!validArgs) {
  process.stderr.write(
    "使い方: node scripts/deploy.ts --staging [--accept <ハッシュ>] | --preview | <版 vX.Y.Z> [--run | --after]\n",
  );
  process.exit(2);
}
const after = mode === "after";
const target: DeployTarget = mode === "staging" ? "staging" : "production";
/** 子プロセスの環境。デプロイ先は、引数だけで決める */
const childEnv = deployEnv(
  target,
  process.env,
  [".env", ".env.staging"].filter((f) => existsSync(`${root}${f}`)).map((f) => readFileSync(`${root}${f}`, "utf8")),
);
/** デプロイの時間の上限。確認の問いが出ても、待ち続けない */
const DEPLOY_TIMEOUT_MS = 45 * 60 * 1000;

const results: DeployStep[] = [];
const finish = (): never => {
  process.stdout.write(`\n${formatDeployTable(results)}\n`);
  process.exit(canContinue(results) ? 0 : 1);
};
/** 結果を記録して表示する。失敗なら、ここで止まる。 */
const record = (name: string, status: DeployStep["status"], note: string): void => {
  results.push({ name, status, note });
  process.stdout.write(`- ${name}: ${note}\n`);
  if (status === "fail") finish();
};

const tryGit = (a: string[]): string | null => {
  try {
    return git(a).trim();
  } catch {
    return null;
  }
};

/** コマンドを、標準エラーも合わせて `mask` に通して実行する。終了コード(pipefail)と、伏せた出力を返す。 */
function runMasked(command: string): { code: number; text: string } {
  const result = spawnSync("bash", ["-c", `set -o pipefail; ${command} 2>&1 | npm run -s mask`], {
    cwd: root,
    env: childEnv,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  return { code: result.status ?? 1, text: result.stdout ?? "" };
}

/**
 * AWS の認証が使えるか。.env(検証環境では .env.staging)の AWS の設定(AWS_AUTH_ENV_NAMES)を、この子プロセスにだけ渡す。
 * このスクリプト自身は .env を読み込まないので、静的な確認などのほかの子プロセスには、.env の値が入らない。
 * 出力は捨てる(アカウントなどの値を出さない)。
 */
function awsAuthorized(): boolean | null {
  const envFile = `${root}${envFileName(target)}`;
  const envText = existsSync(envFile) ? readFileSync(envFile, "utf8") : null;
  const result = spawnSync("aws", ["sts", "get-caller-identity"], {
    stdio: "ignore",
    cwd: root,
    env: awsAuthEnv(envText, process.env),
  });
  if (result.error) return null;
  return result.status === 0;
}

function latestTag(): string {
  return latestVersionTag(versionTags());
}

/** 入っている依存が、ロックファイルと違うか。違えば、指定と違う版をビルドしてしまう */
function dependencyProblem(): string | null {
  return installedDepsProblem(readFileSync(`${root}package-lock.json`, "utf8"), (path) => {
    const file = `${root}${path}/package.json`;
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).version ?? "") : null;
  });
}

function prerequisites(): void {
  const errors = checkPrerequisites({
    version,
    tagCommit: tryGit(["rev-list", "-n", "1", `refs/tags/${version}`]),
    headCommit: tryGit(["rev-parse", "HEAD"]) ?? "",
    dirty: (tryGit(["status", "--porcelain"]) ?? "x") !== "",
    latestTag: latestTag(),
    envFileExists: existsSync(`${root}.env`),
    envTracked: (tryGit(["ls-files", ".env"]) ?? "") !== "",
    awsAuthorized: after ? true : awsAuthorized(),
  });
  // デプロイのあとの確認(--after)は、ビルドしないので見ない
  const dependencies = after ? null : dependencyProblem();
  if (dependencies !== null) errors.push(dependencies);
  if (errors.length > 0) record("前提の確認", "fail", errors.join(" / "));
  record("前提の確認", "ok", "最新のタグのコミットで、変更がなく、.env がある");
}

/** 静的な確認: docs/pre-deploy-checklist.md の、機械で確かめられる項目。最後の 3 つは、デプロイする成果物を作って確かめる */
const STATIC: [string, string][] = [
  ["環境変数の契約", "npm run check:env"],
  ["lint", "npm run lint"],
  ["型検査", "npm run typecheck"],
  ["テスト", "npm test"],
  ["ビルド", "npm run build"],
  ["Lambda の成果物", "npm run build:lambda"],
  ["非公開の問題の混入", "npm run check:unpublished-bundle"],
];

function staticChecks(checks: [string, string][]): void {
  for (const [index, [name, command]] of checks.entries()) {
    const run = runMasked(command);
    writeFileSync(`${out}static-${index + 1}.log`, run.text);
    if (run.code !== 0) record(`静的な確認: ${name}`, "fail", `${command} が失敗(伏せた出力は .drafts/deploy/ に保存)`);
  }
  record("静的な確認", "ok", `${checks.length} 項目が通った`);
}

/** 差分を調べて、伏せた全文を保存する。続けてよいかの判定と、比べるためのハッシュを返す。 */
function examineDiff(path: string): { reasons: string[]; hash: string; changed: boolean } {
  const diff = runMasked("npm run diff -w @mokumoku-exams/infra -- --all");
  writeFileSync(`${root}${path}`, diff.text);
  if (diff.code !== 0) record("差分", "fail", `差分の確認が失敗(伏せた出力は ${path})`);
  const parsed = parseCdkdDiff(diff.text);
  const hash = comparableDiffHash(diff.text);
  const reasons = stopReasons(parsed);
  record("差分", parsed.understood ? "ok" : "wait", `伏せた全文は ${path}、ハッシュ ${hash.slice(0, 12)}`);
  for (const line of formatCdkdDiff(parsed)) process.stdout.write(`  - ${line}\n`);
  for (const reason of reasons) process.stdout.write(`  - 注意: ${reason}\n`);
  return { reasons, hash, changed: !parsed.understood || parsed.changes.length > 0 };
}

/** デプロイする。入力は閉じ、時間の上限を付ける。伏せていない出力は、メモリの中だけで扱う。 */
function deploy(): void {
  const raw = spawnSync("bash", ["-c", `${DEPLOY_COMMAND} 2>&1`], {
    cwd: root,
    env: childEnv,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: DEPLOY_TIMEOUT_MS,
    maxBuffer: 256 * 1024 * 1024,
  });
  const masked = spawnSync("npm", ["run", "-s", "mask"], { cwd: root, input: raw.stdout ?? "", encoding: "utf8" });
  const path = `.drafts/deploy/deploy-${target}.masked.txt`;
  writeFileSync(`${root}${path}`, masked.stdout ?? "");
  if (raw.status !== 0) record("デプロイ", "fail", `失敗、または時間切れ(伏せた出力は ${path})`);
  // 検証環境は、初めて作るまで配信のドメインが決まらない。スモークのために、ドメインを .env.staging へ足す
  if (target === "staging" && !/^SITE_URL=/m.test(readFileSync(`${root}${envFileName(target)}`, "utf8"))) {
    const domain = distributionDomain(raw.stdout ?? "");
    if (domain) appendFileSync(`${root}${envFileName(target)}`, `\nSITE_URL=https://${domain}\n`);
  }
  record("デプロイ", "ok", target === "staging" ? "検証環境に出した" : "本番に出した");
}

/** 自動のスモーク。出力は、項目・成否・属性だけ(値を出さない作り)。結果の項目を返す。 */
function smoke(): ReturnType<typeof parseSmokeTable> {
  const run = spawnSync(process.execPath, [`${root}scripts/smoke.ts`], { cwd: root, env: childEnv, encoding: "utf8" });
  process.stdout.write(run.stdout ?? "");
  const items = parseSmokeTable(run.stdout ?? "");
  const failed = run.status !== 0;
  results.push({
    name: "自動のスモーク",
    status: failed ? "fail" : items.some((i) => i.status === "skip") ? "skip" : "ok",
    note: failed ? "失敗した項目がある(上の表)" : "上の表のとおり(省略した項目は、別に確かめる)",
  });
  return failed ? [] : items;
}

/** 検証環境と、本番の差分の下調べの前提。タグは要らないが、コミットした内容だけを対象にする。 */
function branchPrerequisites(): string {
  const errors: string[] = [];
  if ((tryGit(["status", "--porcelain"]) ?? "x") !== "") errors.push("作業ツリーに未コミットの変更がある");
  const file = envFileName(target);
  if (!existsSync(`${root}${file}`)) errors.push(`${file} がない`);
  else if (target === "staging" && !existsSync(`${root}.env`)) errors.push(".env がなく、本番と違う値か確かめられない");
  else if (target === "staging")
    errors.push(...stagingProblems(readFileSync(`${root}.env`, "utf8"), readFileSync(`${root}${file}`, "utf8")));
  if ((tryGit(["ls-files", file]) ?? "") !== "") errors.push(`${file} が git に追跡されている`);
  const dependencies = dependencyProblem();
  if (dependencies !== null) errors.push(dependencies);
  if (errors.length === 0 && awsAuthorized() === false) errors.push("AWS の認証が使えない");
  if (errors.length > 0) record("前提の確認", "fail", errors.join(" / "));
  record("前提の確認", "ok", `${file} があり、未コミットの変更がない`);
  return tryGit(["rev-parse", "HEAD"]) ?? "";
}

/** origin/main を取り込んでいなければ止まる。main が進んでいると、マージ後の内容が、確かめた内容と変わる */
function requireMainIncluded(): void {
  const problem = mainRelationProblem(tryGit);
  if (problem !== null) record("main との関係", "fail", problem);
  record("main との関係", "ok", "origin/main をすべて含む");
}

const versionTags = (): string[] => (tryGit(["tag", "--list", "v*"]) ?? "").split("\n").filter(Boolean);

mkdirSync(out, { recursive: true });

if (mode === "staging") {
  // 時間のかかる確認とデプロイの前に止める
  requireMainIncluded();
  branchPrerequisites();
  staticChecks(STATIC);
  const { reasons, hash, changed } = examineDiff(".drafts/deploy/diff-staging.masked.txt");
  if (reasons.length > 0 && accepted !== hash.slice(0, 12)) {
    record("判定", "wait", `人に聞いてから続ける。認められたら --accept ${hash.slice(0, 12)}`);
    process.stdout.write(`\n${formatDeployTable(results)}\n`);
    process.exit(3);
  }
  record("判定", "ok", reasons.length > 0 ? "人が認めた差分と同じ" : "人に聞かずに続けてよい差分");
  if (changed) deploy();
  else record("デプロイ", "skip", "変更がない");
  smoke();
  finish();
}

if (mode === "preview") {
  rmSync(`${root}${PREVIEW_PATH}`, { force: true });
  const head = branchPrerequisites();
  requireMainIncluded();
  const latest = latestTag();
  const files = (tryGit(["diff", "--name-only", "--no-renames", `${latest}..HEAD`]) ?? "").split("\n").filter(Boolean);
  const needed = latest === "" || judgeDeployNeed(files).needed;
  let hash = "";
  if (needed) {
    staticChecks(STATIC.slice(-3));
    hash = examineDiff(".drafts/deploy/diff-preview.masked.txt").hash;
  } else record("要否の判定", "skip", `${latest} からの変更に、デプロイへ影響するパスがない。デプロイは不要`);
  writeFileSync(`${root}${PREVIEW_PATH}`, `${JSON.stringify({ head, needed, diffHash: hash })}\n`);
  record("マージの許可", "wait", "この差分と確認の結果を人に見せ、許可を得てから approval.ts grant merge <PR の番号>");
  finish();
}

prerequisites();

if (after) {
  const smokeItems = smoke();
  const doc = readFileSync(`${root}docs/post-deploy-smoke.md`, "utf8");
  const items = humanItemsAfterSmoke(humanChecklist(doc), smokeItems);
  record(
    "人の確認の一覧",
    "wait",
    `docs/post-deploy-smoke.md の「3. 確認する流れ」から、人が確かめる ${items.length} 項目`,
  );
  for (const item of items) process.stdout.write(`  - ${item}\n`);
  process.stdout.write("  - 新規登録の確認コードのメールの届き方(自動では送らない)\n");
  process.stdout.write("  - デプロイした版(アプリが版を返さないため、画面のリリースノートの先頭で確かめる)\n");
  finish();
}

// 要否の判定: 前の版のタグとの差分のパス
const tags = versionTags();
const previous = previousTag(tags, version);
if (previous === null) record("要否の判定", "ok", "最初の版のため、デプロイが要る");
else {
  const files = (tryGit(["diff", "--name-only", "--no-renames", `${previous}..${version}`]) ?? "")
    .split("\n")
    .filter(Boolean);
  const need = judgeDeployNeed(files);
  if (!need.needed) {
    record("要否の判定", "skip", `${previous} からの変更に、デプロイへ影響するパスがない。デプロイは不要`);
    finish();
  }
  record(
    "要否の判定",
    "ok",
    need.releaseNotesOnly
      ? `影響は data/release-notes.json だけ(画面に版のタイトルが出る)。省くなら、ここで止める(次の版でまとめて出る)`
      : `${previous} から、影響するパスが ${need.count} 件`,
  );
}

if (mode === "run") {
  // 人は、マージの前に差分を見ている。内容と差分が、そのときと同じことを確かめて、聞かずに続ける
  staticChecks(STATIC);
  const { hash } = examineDiff(DEPLOY_DIFF_PATH);
  // タグはマージコミットなので、2 番目の親が、許可した PR の先頭になる
  const merged = tryGit(["rev-parse", `${version}^2`]);
  const common = tryGit(["rev-parse", "--path-format=absolute", "--git-common-dir"]) ?? "";
  const approval =
    readApprovals(approvalPath(common)).entries.find(
      (e) => e.kind === "merge" && e.head === merged && e.expiresAt > Date.now(),
    ) ?? null;
  const problems = productionDeployProblems({
    approval,
    approvedTree: merged === null ? null : tryGit(["rev-parse", `${merged}^{tree}`]),
    tagTree: tryGit(["rev-parse", `${version}^{tree}`]),
    diffHash: hash,
  });
  if (problems.length > 0) record("許可との一致", "fail", problems.join(" / "));
  record("許可との一致", "ok", "内容と差分が、許可のときと同じ");
  deploy();
  smoke();
  finish();
}

staticChecks(STATIC);
examineDiff(DEPLOY_DIFF_PATH);
record(
  "デプロイ",
  "wait",
  `人の承認のあと、approval.ts grant deploy ${version} で印を書いて実行する: ${DEPLOY_COMMAND}`,
);
process.stdout.write(`\nデプロイが終わったら: node scripts/deploy.ts ${version} --after\n`);
finish();
