#!/usr/bin/env node
/**
 * 公開済みの内容に、認証情報・環境固有の値・個人情報がないかを確かめる。2 回目からは、前回のあとに増えたものと変わったものだけを見る。
 *   node scripts/scan-public.ts                      機械検査(コミットと、Issue・PR・コメント・レビュー・Release)
 *   node scripts/scan-public.ts --full               機械検査を、最初からやり直す(検査の基準か拒否リストが前回と違うときは、付けなくても全件になる)
 *   node scripts/scan-public.ts --accept <番号,…>    人が「問題なし」と認めた指摘を、次から報告しない
 *   node scripts/scan-public.ts --review [<分担の数>] 検査役がまだ読んでいないものを、.drafts/public-review/ に書き出す
 *   node scripts/scan-public.ts --reviewed <スタンプ> 検査役の報告のスタンプが入力と一致することを確かめ、読み終えたことを記録する
 * 記録は、主の作業ツリーの .security-checks/YYYY-MM-DD.md(gitignore 済み)。出力と記録は、場所と種類と件数だけ。
 * 残っている指摘があれば、終了コード 1。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkWholeCommits, git, logByCommit, tryGit } from "./lib/git-check.ts";
import { coveredCommits } from "./lib/inspection-covered.ts";
import { STAMP_FILE, stampOf } from "./lib/inspection-input.ts";
import { rulesHash } from "./lib/inspection-ledger.ts";
import { runningInspectors } from "./lib/inspection-running.ts";
import { findDenylistPaths, readLocalDenylist } from "./lib/local-denylist.ts";
import { checkEntries, textToEntries } from "./lib/pr-secrets-check.ts";
import {
  acceptFindings,
  appendRecord,
  type Boundary,
  changedTexts,
  checkText,
  countByKind,
  EMPTY_BOUNDARY,
  type Finding,
  hashOf,
  mergeFindings,
  openFindings,
  packReview,
  type ReviewUnit,
  readBoundary,
} from "./lib/public-scan.ts";
import { collectPublicTexts, type PublicText } from "./lib/public-texts.ts";

const REFS = "refs/public-scan";
const REVIEW_DIR = ".drafts/public-review";
/** メッセージは字下げして、見出しの行(commit …)と取り違えないようにする */
const COMMIT_FORMAT = "commit %H%n作者: %ae%nコミッター: %ce%n%n%w(0,1,1)%B";
/** 検査役には読ませないファイル(機械が作る一覧。機械検査では見る) */
const REVIEW_EXCLUDED = /^diff --(?:git a\/|cc )package-lock\.json(?: |$)/m;

const root = git(["rev-parse", "--show-toplevel"]).trim();
const recordDir = join(
  dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim()),
  ".security-checks",
);
const say = (line = "") => process.stdout.write(`${line}\n`);
const lines = (out: string) => out.split("\n").filter(Boolean);

function recordNames(): string[] {
  mkdirSync(recordDir, { recursive: true });
  return readdirSync(recordDir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.md$/.test(name))
    .sort();
}

function loadBoundary(): Boundary | null {
  const latest = recordNames().at(-1);
  return latest ? readBoundary(readFileSync(join(recordDir, latest), "utf8")) : null;
}

function requireBoundary(): Boundary {
  const boundary = loadBoundary();
  if (!boundary) throw new Error("記録がありません。先に、引数なしで機械検査を実行してください");
  return boundary;
}

function save(title: string, body: string[], boundary: Boundary): void {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const path = join(recordDir, `${date}.md`);
  const existing = recordNames().includes(`${date}.md`) ? readFileSync(path, "utf8") : null;
  const section = `## ${two(now.getHours())}:${two(now.getMinutes())} ${title}\n\n${body.join("\n")}`;
  writeFileSync(path, appendRecord(existing, date, section, boundary));
}

/** 残っている指摘の、件数と一覧。番号は `--accept` に渡す番号。 */
function findingLines(boundary: Boundary): string[] {
  const open = openFindings(boundary);
  return [
    `- 残っている指摘: ${open.length} 件(ほかに、認めたもの ${boundary.findings.length - open.length} 件)`,
    ...countByKind(open).map(([kind, count]) => `    - ${kind}: ${count} 件`),
    ...(open.length > 0 ? ["", ...open.map((f, i) => `${i + 1}. ${f.hit}`)] : []),
  ];
}

const pendingLine = ({ pending }: Boundary) =>
  `- 検査役がまだ読んでいないもの: コミット ${pending.commits.length} 件、文章 ${pending.texts.length} 件`;

function repository(): [string, string] {
  const url = git(["remote", "get-url", "origin"]).trim();
  const [, owner, name] = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?$/.exec(url) ?? [];
  if (!owner || !name) throw new Error("origin から、GitHub のリポジトリの名前を読めません");
  return [owner, name];
}

function fetchTexts(): PublicText[] {
  const [owner, name] = repository();
  return collectPublicTexts(
    (query, variables) => {
      const fields = Object.entries({ query, ...variables }).filter(([, value]) => value !== null);
      const out = execFileSync("gh", ["api", "graphql", ...fields.flatMap(([k, v]) => ["-f", `${k}=${v}`])], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
        maxBuffer: 256 * 1024 * 1024,
      });
      return JSON.parse(out);
    },
    owner,
    name,
  );
}

/** リモートにあるブランチ・タグ・PR の先頭を、手元の追跡の参照とは別の置き場に取り、先頭の一覧を返す。 */
function fetchRefs(): { name: string; type: string; sha: string }[] {
  const sources = [
    ["refs/heads/*", "heads/*"],
    ["refs/tags/*", "tags/*"],
    ["refs/pull/*/head", "pull/*"],
  ];
  git(["fetch", "--quiet", "--prune", "--no-tags", "origin", ...sources.map(([from, to]) => `+${from}:${REFS}/${to}`)]);
  return lines(git(["for-each-ref", "--format=%(objecttype) %(objectname) %(refname)", REFS])).map((line) => {
    const [type = "", sha = "", ...name] = line.split(" ");
    return { type, sha, name: name.join(" ").slice(REFS.length + 1) };
  });
}

const exists = (sha: string) => tryGit(["cat-file", "-t", sha]) !== "";

/** `shas` から届き、`known` から届かないコミット。手元にもう無い `known` は、除く対象に使わない(その分を読み直す)。 */
function newCommits(shas: string[], known: string[]): string[] {
  const usable = [...new Set(known)].filter(exists);
  if (shas.length === 0) return [];
  return lines(git(["rev-list", "--reverse", ...new Set(shas), "--not", ...usable]));
}

function scan(forceFull: boolean): Boundary {
  const previous = loadBoundary();
  const before = previous ?? EMPTY_BOUNDARY;
  const denylist = readLocalDenylist();
  const rules = rulesHash(root, findDenylistPaths());
  // 検査の基準か拒否リストが変わったら、前に確かめたものも、新しい基準で見直す
  const rulesChanged = previous !== null && previous.rules !== rules;
  const full = forceFull || rulesChanged;
  const found: Finding[] = [];

  const refs = fetchRefs();
  const shas = refs.map((r) => r.sha);
  const fresh = newCommits(shas, Object.values(before.refs));
  const commits = full ? newCommits(shas, []) : fresh;
  for (const [sha, hits] of checkWholeCommits(commits))
    found.push(...hits.map((hit) => ({ from: sha, hit: withSha(hit, sha) })));
  const boundaryRefs: Boundary["refs"] = {};
  for (const { name, type, sha } of refs) {
    // 名前そのものに指摘があるときは、記録にも出力にも、名前を書かない
    const label = `ブランチかタグの名前(先頭 ${sha.slice(0, 7)})`;
    const hits = checkEntries(textToEntries(name, label), denylist).blocks;
    found.push(...hits.map((hit) => ({ from: `ref/${sha}`, hit })));
    boundaryRefs[hits.length > 0 ? `ref/${sha}` : name] = sha;
    if (type === "tag" && (full || !Object.values(before.refs).includes(sha)))
      found.push(
        ...checkText(
          { key: `tag/${sha.slice(0, 7)}`, updatedAt: "", text: git(["cat-file", "tag", sha]) },
          denylist,
        ).map((hit) => ({ from: sha, hit })),
      );
  }

  const texts = fetchTexts();
  const changed = changedTexts(texts, before.texts);
  const targets = full ? texts : changed;
  for (const text of targets) found.push(...checkText(text, denylist).map((hit) => ({ from: text.key, hit })));

  const textKeys = new Set(texts.map((t) => t.key));
  const checkedRefs = refs.map((r) => `ref/${r.sha}`);
  const tagShas = refs.filter((r) => r.type === "tag").map((r) => r.sha);
  const covered = new Set(fresh.length > 0 ? coveredCommits(["--no-walk", ...fresh], root, { anyRules: true }) : []);
  const boundary: Boundary = {
    scannedAt: new Date().toISOString(),
    rules,
    refs: boundaryRefs,
    texts: Object.fromEntries(texts.map((t) => [t.key, { updatedAt: t.updatedAt, hash: hashOf(t.text) }])),
    findings: mergeFindings(before.findings, found, {
      rechecked: new Set([...commits, ...targets.map((t) => t.key), ...checkedRefs, ...(full ? tagShas : [])]),
      changed: new Set(changed.map((t) => t.key)),
      exists: (from) => (from.startsWith("ref/") ? checkedRefs.includes(from) : isSha(from) || textKeys.has(from)),
    }),
    pending: {
      commits: [...new Set([...before.pending.commits.filter(exists), ...fresh.filter((sha) => !covered.has(sha))])],
      texts: [...new Set([...before.pending.texts, ...changed.map((t) => t.key)])].filter((key) => textKeys.has(key)),
    },
  };
  const body = [
    ...(rulesChanged ? ["- 検査の基準か拒否リストが前回と違うため、全件を見直した"] : []),
    `- 確かめたコミット: ${commits.length} 件(ブランチ・タグ・PR の先頭 ${refs.length} 件から届くもののうち、${full ? "すべて" : "前回のあとに増えたもの"})`,
    `- 確かめた文章: ${targets.length} 件(公開されている ${texts.length} 件のうち、${full ? "すべて" : "前回のあとに増えたか変わったもの"})`,
    ...findingLines(boundary),
    "",
    pendingLine(boundary),
  ];
  save(full || !previous ? "機械検査(全件)" : "機械検査(増分)", body, boundary);
  say(body.join("\n"));
  return boundary;
}

const isSha = (from: string) => /^[0-9a-f]{40}$/.test(from);
const withSha = (hit: string, sha: string) =>
  hit.includes(sha.slice(0, 7)) ? hit : `${hit} (コミット ${sha.slice(0, 7)})`;

function review(maxParts: number | undefined): void {
  if (runningInspectors(root, Date.now()) > 0) throw new Error("検査役が走っている間は、入力を書き出し直せません");
  const boundary = requireBoundary();
  const texts = new Map(fetchTexts().map((t) => [t.key, t.text]));
  const units: ReviewUnit[] = [
    // 台帳の検査を一度も通っていない文章を先に読ませる(分担の数で絞ったとき)
    ...boundary.pending.texts.flatMap((key) => {
      const text = texts.get(key);
      // 機械検査のあとに変わった文章は、次の機械検査のあとに読ませる
      return text !== undefined && hashOf(text) === boundary.texts[key]?.hash
        ? [{ id: key, text: `=== 文章 ${key}\n${text}` }]
        : [];
    }),
    ...[...logByCommit(["--cc", `--format=${COMMIT_FORMAT}`], boundary.pending.commits)].map(([sha, body]) => ({
      id: sha,
      text: `=== コミット ${sha}${body
        .split(/^(?=diff --(?:git|cc) )/m)
        .filter((block) => !REVIEW_EXCLUDED.test(block))
        .join("")}`,
    })),
  ];
  const parts = packReview(units, { maxParts });
  const denylist = findDenylistPaths();
  const ids = [...new Set(parts.flatMap((p) => p.ids))];
  const count = (text: string) => text.split(/(?<=\n)/).length;
  const files: Record<string, string> = {
    ...Object.fromEntries(parts.map((p, i) => [`part-${i + 1}.txt`, p.text])),
    "parts.txt": parts.map((p, i) => `part-${i + 1}.txt\t${count(p.text)} 行\t${p.text.length} 字\n`).join(""),
    "units.json": JSON.stringify(ids.map((id) => ({ id, hash: boundary.texts[id]?.hash ?? null }))),
    "denylist.txt":
      denylist.length > 0
        ? `${denylist.join("\n")}\n`
        : "なし(拒否リストが見つからない。照合できなかったと報告すること)\n",
  };
  const dir = join(root, REVIEW_DIR);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const stamp = stampOf(files);
  writeFileSync(join(dir, STAMP_FILE), `スタンプ: ${stamp}\n`);
  const chars = parts.reduce((sum, p) => sum + p.text.length, 0);
  say(
    `${REVIEW_DIR}/ に、${ids.length} 件(残り ${units.length - ids.length} 件)を、${parts.length} の分担、${chars} 字で書き出しました。`,
  );
  say(`スタンプ: ${stamp}`);
}

function reviewed(reported: string): void {
  const dir = join(root, REVIEW_DIR);
  const files = Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name !== STAMP_FILE)
      .map((name) => [name, readFileSync(join(dir, name), "utf8")]),
  );
  if (stampOf(files) !== reported)
    throw new Error("報告のスタンプが、いまの入力と一致しません。検査をやり直してください");
  const boundary = requireBoundary();
  const units = JSON.parse(files["units.json"] as string) as { id: string; hash: string | null }[];
  const done = new Set(units.filter((u) => (boundary.texts[u.id]?.hash ?? null) === u.hash).map((u) => u.id));
  const rest = (ids: string[]) => ids.filter((id) => !done.has(id));
  const next: Boundary = {
    ...boundary,
    pending: { commits: rest(boundary.pending.commits), texts: rest(boundary.pending.texts) },
  };
  const body = [`- 検査役が読み終えたもの: ${done.size} 件`, pendingLine(next)];
  save("検査役の確認", body, next);
  say(body.join("\n"));
}

function accept(list: string): Boundary {
  const numbers = list.split(",").map(Number);
  if (!numbers.every((n) => Number.isInteger(n) && n > 0))
    throw new Error("--accept には、指摘の番号をコンマでつないで渡します");
  const next = acceptFindings(requireBoundary(), numbers);
  const body = [`- 人が「問題なし」と認めた指摘: ${new Set(numbers).size} 件`, ...findingLines(next)];
  save("指摘の確認", body, next);
  say(body.join("\n"));
  return next;
}

const USAGE =
  "使い方: node scripts/scan-public.ts [--full | --accept <番号,…> | --review [<分担の数>] | --reviewed <スタンプ>]";

try {
  const [flag, value, ...rest] = process.argv.slice(2);
  const alone = value === undefined && rest.length === 0;
  let result: Boundary | null = null;
  if ((flag === undefined || flag === "--full") && alone) result = scan(flag === "--full");
  else if (flag === "--accept" && value && rest.length === 0) result = accept(value);
  else if (flag === "--review" && (alone || (/^[1-9]\d*$/.test(value ?? "") && rest.length === 0)))
    review(value ? Number(value) : undefined);
  else if (flag === "--reviewed" && value && rest.length === 0) reviewed(value);
  else throw new Error(USAGE);
  if (result && openFindings(result).length > 0) process.exitCode = 1;
} catch (error) {
  // git の失敗の内容(引数)には値が入りうるので、自分で投げた文だけを出す
  const own = error instanceof Error && !("status" in error) && !(error instanceof SyntaxError);
  process.stderr.write(
    `検査を中止しました。${own ? (error as Error).message : "git か gh の実行、または記録の読み込みに失敗しました"}\n`,
  );
  process.exitCode = 2;
}
