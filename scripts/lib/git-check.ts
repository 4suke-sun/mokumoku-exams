import { execFileSync } from "node:child_process";
import { checkImageMetadata } from "./image-metadata-check.ts";
import { readLocalDenylist } from "./local-denylist.ts";
import type { CheckResult, CommitAuthor } from "./pr-secrets-check.ts";
import {
  checkAuthors,
  checkEntries,
  checkSensitiveFilenames,
  checkUnexpectedPaths,
  DEPENDABOT_NOREPLY,
  DEPENDABOT_SIGNOFF,
  parseAddedLines,
  textToEntries,
} from "./pr-secrets-check.ts";

export const ZERO_SHA = "0000000000000000000000000000000000000000";
// 空の木。基準になるブランチが無いとき(最初の push)は、履歴の最初からを検査範囲にする。
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** git を実行する。失敗したら例外を投げる(検査できなかったものを、成功として扱わない)。 */
export function git(args: string[]): string {
  return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 256 * 1024 * 1024,
  });
}

function gitBuffer(args: string[]): Buffer {
  return execFileSync("git", args, { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
}

export function tryGit(args: string[]): string {
  try {
    return git(args);
  } catch {
    return "";
  }
}

/** 差分 1 つ(追加行・ファイル名・追加か変更された画像)を検査する。 */
function checkContent(
  diff: string,
  files: string[],
  added: string[],
  readFile: (file: string) => Buffer,
  denylist: string[],
): CheckResult {
  // テストファイルも除外しない。テストのダミー値は、文字列の連結で組み立てて、検査に当たらないようにする。
  const { blocks, warns } = checkEntries(parseAddedLines(diff), denylist);
  // 画像の中身は差分に出ない(Binary files … differ)ので、追加・変更されたものを読んで調べる。
  const images = checkImageMetadata(added, readFile);
  return {
    blocks: [...checkSensitiveFilenames(files), ...checkUnexpectedPaths(files), ...images, ...blocks],
    warns,
  };
}

/**
 * diffArgs(例: ["--cached"] や ["abc", "def"])の差分を検査する。追加行だけを見る。
 * git の実行に失敗したら例外を投げる。
 */
export function checkDiff(diffArgs: string[]): CheckResult {
  const names = (...options: string[]) =>
    git(["diff", "--name-only", ...options, ...diffArgs])
      .split("\n")
      .filter(Boolean);
  const blobRef = (file: string) => (diffArgs.length >= 2 ? `${diffArgs[1]}:${file}` : `:${file}`);
  return checkContent(
    git(["diff", "-U0", ...diffArgs]),
    names(),
    names("--diff-filter=AMR"),
    (file) => gitBuffer(["show", blobRef(file)]),
    readLocalDenylist(),
  );
}

/** 1 回の git で読むコミットの数。多すぎると、出力が文字列の上限に近づく。 */
const COMMITS_PER_GIT = 50;

/**
 * コミットごとの `git log` の出力(差分など)を、まとめて読む(コミットごとに git を起動すると、件数が多いときに遅い)。
 * 差分の行は必ず記号か空白で始まるので、行頭の見出しは、差分の内容と取り違えない。最初のコミットの差分は、git の設定によらず出す。
 */
export function logByCommit(options: string[], shas: string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (let i = 0; i < shas.length; i += COMMITS_PER_GIT) {
    const chunk = shas.slice(i, i + COMMITS_PER_GIT);
    const out = git(["log", "--root", "--no-walk=unsorted", "--format=commit %H", ...options, ...chunk]);
    const [, ...pieces] = out.split(/^commit ([0-9a-f]{40})$/m);
    for (let j = 0; j < pieces.length; j += 2) found.set(pieces[j] as string, pieces[j + 1] as string);
  }
  if (shas.some((sha) => !found.has(sha))) throw new Error("読めなかったコミットがあります");
  return found;
}

/** 各コミットの差分を、最初の親(なければ空の木)と比べて検査する。 */
function checkCommitDiffs(shas: string[]): Map<string, CheckResult> {
  const denylist = readLocalDenylist();
  const first = "--diff-merges=first-parent";
  const diffs = logByCommit([first, "-p", "-U0"], shas);
  const names = logByCommit([first, "--name-status"], shas);
  return new Map(
    shas.map((sha) => {
      const rows = (names.get(sha) as string)
        .split("\n")
        .filter(Boolean)
        .map((row) => row.split("\t"));
      const added = rows.filter(([status]) => /^[AMR]/.test(status as string));
      const last = (list: string[][]) => list.map((row) => row.at(-1) as string);
      const read = (file: string) => gitBuffer(["show", `${sha}:${file}`]);
      return [sha, checkContent(diffs.get(sha) as string, last(rows), last(added), read, denylist)];
    }),
  );
}

/** 各コミットの、差分・ファイル名・メッセージ・作者をすべて検査し、止める対象(場所と種類)をコミットごとに返す。 */
export function checkWholeCommits(shas: string[]): Map<string, string[]> {
  const found = new Map([...checkCommitDiffs(shas)].map(([sha, result]) => [sha, result.blocks]));
  for (let i = 0; i < shas.length; i += COMMITS_PER_GIT) {
    const chunk = shas.slice(i, i + COMMITS_PER_GIT);
    // 問題があるときだけ、どのコミットかを 1 つずつ確かめる
    if (checkMessages(["--no-walk", ...chunk]).length === 0) continue;
    for (const sha of chunk) found.get(sha)?.push(...checkMessages(["--no-walk", sha]));
  }
  return found;
}

/** 範囲 start..end の、コミットメッセージと作者・コミッターを検査する。start が null なら、end までの全コミット。 */
export function checkCommits(start: string | null, end: string): string[] {
  return checkMessages([start ? `${start}..${end}` : end]);
}

/** `git log` の引数(範囲か、`--no-walk` とコミット)で選んだコミットの、メッセージと作者・コミッターを検査する。 */
function checkMessages(revArgs: string[]): string[] {
  const out = git(["log", "--format=%H%x1f%ae%x1f%ce%x1f%B%x1e", ...revArgs]);
  const denylist = readLocalDenylist();
  const blocks: string[] = [];
  const authors: CommitAuthor[] = [];
  for (const record of out
    .split("\x1e")
    .map((r) => r.trim())
    .filter(Boolean)) {
    const [sha = "", authorEmail = "", committerEmail = "", body = ""] = record.split("\x1f");
    const short = sha.slice(0, 7);
    authors.push({ sha: short, authorEmail, committerEmail });
    // Dependabot のコミットだけ、メッセージの末尾の署名の行(Signed-off-by:)の、Dependabot のアドレスを認める
    const signoffEmail =
      authorEmail.toLowerCase() === DEPENDABOT_NOREPLY.toLowerCase() ? DEPENDABOT_SIGNOFF : undefined;
    blocks.push(
      ...checkEntries(textToEntries(body, `message:${short}`), denylist, {
        message: true,
        history: true,
        signoffEmail,
      }).blocks,
    );
  }
  return [...checkAuthors(authors), ...blocks];
}

/**
 * 検査すべき範囲の開始点。新規ブランチなら、リモートの main(origin/main)との共通の祖先。
 * origin/main が無い(最初の push)ときは null を返し、履歴の最初からを検査する。
 * ローカルの main は、リモートに何があるかの根拠にならないので、基準にしない。
 */
export function baseFor(localSha: string): string | null {
  const merge = tryGit(["merge-base", "origin/main", localSha]).trim();
  return merge || null;
}

/**
 * 範囲内の各コミットの差分を、コミットごとに検査する(あとで消した値も、途中のコミットから見つける)。
 * start が null なら、end までの全コミット。
 */
export function checkEachCommit(start: string | null, end: string): CheckResult {
  const shas = git(["rev-list", "--reverse", start ? `${start}..${end}` : end])
    .split("\n")
    .filter(Boolean);
  const blocks: string[] = [];
  const warns: string[] = [];
  for (const [sha, result] of checkCommitDiffs(shas)) {
    const short = sha.slice(0, 7);
    blocks.push(...result.blocks.map((b) => `${b} (コミット ${short})`));
    warns.push(...result.warns.map((w) => `${w} (コミット ${short})`));
  }
  return { blocks, warns };
}

export function report(title: string, blocks: string[], warns: string[], hint: string): void {
  if (warns.length > 0) {
    process.stderr.write("警告(止めてはいません。内容を確認してください):\n");
    for (const w of [...new Set(warns)].slice(0, 20)) process.stderr.write(`- ${w}\n`);
  }
  if (blocks.length > 0) {
    process.stderr.write(`${title}\n`);
    for (const b of [...new Set(blocks)].slice(0, 20)) process.stderr.write(`- ${b}\n`);
    process.stderr.write(`${hint}\n`);
    process.exitCode = 1;
  }
}
