import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PathsError } from "./errors.ts";

/**
 * 用語の辞書。ベンダーごとの文書(`docs/exam-style/<ベンダー>-terms.md`)の表を読む。
 * 作問役・書き直し役は、この文書を指針(`styleGuides`)として読み、判定の基準には使う語・使わない語の対を足し、
 * 取り込みの検査(`avoid-term`・`abbr-first-use`・`abbr-unlisted`)が同じ表を使う。表が定義元で、ほかの場所に写さない。
 */

export interface AvoidEntry {
  /** 使う語 */
  use: string;
  /** 使わない語(使う語の別の訳。一致したら止める) */
  avoid: string[];
  /** 使わない語を含むが、別の意味の語。検査の前に除く */
  exempt: string[];
  /** どのとき使うか(人が読む) */
  note: string;
}

export interface AbbreviationPair {
  abbr: string;
  full: string;
}

export interface Terms {
  vendor: string;
  entries: AvoidEntry[];
  /** 初出で、「略語(正式名称)」の形にする略語 */
  pairs: AbbreviationPair[];
  /** よく使われるので、補わない略語 */
  noExpand: string[];
  /** 略語ではない、大文字の語(命令、状態の名前など) */
  notAbbreviations: string[];
}

/** 辞書の誤り。場所(見出しと行の番号)だけを持つ */
export class TermsError extends PathsError {
  constructor(paths: string[]) {
    super("用語の辞書の誤り", paths);
  }
}

/** 辞書の文書のパス(リポジトリ直下からの相対パス) */
export const termsPath = (vendor: string): string => `docs/exam-style/${vendor.toLowerCase()}-terms.md`;

const HEADINGS = {
  entries: "使う訳語と使わない訳語",
  pairs: "略語と正式名称",
  noExpand: "補わない略語",
  notAbbreviations: "略語ではない大文字の語",
} as const;

/** 略語。同じ綴りの別の語があるものは、「AWS RAM」のように接頭辞を付けて書く */
const ABBR = /^(?:(?:AWS|Amazon) )?[A-Za-z][A-Za-z0-9-]*$/;
const SEPARATOR = "、";

const split = (cell: string): string[] =>
  cell
    .split(SEPARATOR)
    .map((s) => s.trim())
    .filter((s) => s !== "");

/** `## <見出し>` の下の表の、データ行(見出し行と区切り行を除く)。各行は、セルの配列と行の番号 */
function tableRows(lines: string[], heading: string): { cells: string[]; line: number }[] | null {
  const start = lines.findIndex((l) => l.trim() === `## ${heading}`);
  if (start < 0) return null;
  const rows: { cells: string[]; line: number }[] = [];
  let seenSeparator = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = (lines[i] ?? "").trim();
    if (line.startsWith("## ")) break;
    if (!line.startsWith("|")) {
      if (seenSeparator && line === "") break;
      continue;
    }
    if (/^\|[\s:|-]+\|$/.test(line)) {
      seenSeparator = true;
      continue;
    }
    if (!seenSeparator) continue;
    rows.push({
      cells: line
        .slice(1, line.endsWith("|") ? -1 : undefined)
        .split("|")
        .map((c) => c.trim()),
      line: i + 1,
    });
  }
  return rows;
}

/** 辞書の文書の本文を読む。形が違えば、場所だけを持つ TermsError。表のない節は空として扱う */
export function parseTerms(vendor: string, text: string): Terms {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const problems: string[] = [];
  const entries: AvoidEntry[] = [];
  for (const row of tableRows(lines, HEADINGS.entries) ?? []) {
    const [use = "", avoid = "", exempt = "", note = ""] = row.cells;
    const avoidList = split(avoid);
    if (use === "" || avoidList.length === 0) problems.push(`${HEADINGS.entries}:${row.line}`);
    else if (avoidList.includes(use)) problems.push(`${HEADINGS.entries}:${row.line}:使う語と使わない語が同じ`);
    else entries.push({ use, avoid: avoidList, exempt: split(exempt), note });
  }
  const pairs: AbbreviationPair[] = [];
  for (const row of tableRows(lines, HEADINGS.pairs) ?? []) {
    const [abbr = "", full = ""] = row.cells;
    if (!ABBR.test(abbr) || full === "" || /[()（）]/.test(full)) problems.push(`${HEADINGS.pairs}:${row.line}`);
    else pairs.push({ abbr, full });
  }
  // 1 行に、読点で区切って複数の語を書ける
  const words = (heading: string): string[] =>
    (tableRows(lines, heading) ?? []).flatMap((row) => {
      const list = split(row.cells[0] ?? "");
      if (list.length > 0 && list.every((w) => ABBR.test(w))) return list;
      problems.push(`${heading}:${row.line}`);
      return [];
    });
  const noExpand = words(HEADINGS.noExpand);
  const notAbbreviations = words(HEADINGS.notAbbreviations);
  const seen = new Set<string>();
  for (const abbr of [...pairs.map((p) => p.abbr), ...noExpand, ...notAbbreviations]) {
    if (seen.has(abbr))
      problems.push(`略語の重複:${HEADINGS.pairs}・${HEADINGS.noExpand}・${HEADINGS.notAbbreviations}`);
    seen.add(abbr);
  }
  if (problems.length > 0) throw new TermsError([...new Set(problems)]);
  return { vendor, entries, pairs, noExpand, notAbbreviations };
}

/** ベンダーの辞書を読む。文書がなければ null(辞書のないベンダーは、検査も受け渡しもしない) */
export function readTerms(rootDir: string, vendor: string): Terms | null {
  const file = resolve(rootDir, termsPath(vendor));
  if (!existsSync(file)) return null;
  return parseTerms(vendor, readFileSync(file, "utf8"));
}

/** 文章から、別の意味の語(対象外の語)を空白に置き換えて除く。長さを変えない */
function maskExempt(text: string, exempt: readonly string[]): string {
  let out = text;
  for (const word of [...exempt].sort((a, b) => b.length - a.length))
    out = out.split(word).join("　".repeat(word.length));
  return out;
}

/** 文章に出る、使わない語。対象外の語は除いて探す。見つけた使わない語の一覧(重複なし) */
export function findAvoidTerms(text: string, terms: Terms): string[] {
  const found = new Set<string>();
  for (const entry of terms.entries) {
    const masked = maskExempt(text, entry.exempt);
    for (const word of entry.avoid) if (masked.includes(word)) found.add(word);
  }
  return [...found];
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** コード(`` ` `` で囲んだ部分と、``` の囲み)を空白に置き換えて除く。長さを変えない */
const maskCode = (text: string): string => text.replace(/```[\s\S]*?```|`[^`\n]*`/g, (code) => " ".repeat(code.length));

/** 語の最初の出現の位置。前後が英数字・`_`・ハイフンにつながるものは数えない。なければ -1 */
function firstUse(text: string, word: string): number {
  return text.search(new RegExp(`(?<![A-Za-z0-9_-])${escapeRegex(word)}(?![A-Za-z0-9_-])`));
}

/** 位置の語が、「正式名称(略語)」のように、語に続く括弧の中に単独で書かれているか */
function introducedInParentheses(text: string, at: number, word: string): boolean {
  return /[^\s(（、。] ?[(（]$/.test(text.slice(0, at)) && /^[)）]/.test(text.slice(at + word.length));
}

/**
 * 読む順に並べた文章の中で、辞書の略語の最初の出現に、正式名称が付いていないものの場所。
 * 「略語(正式名称)」(括弧は半角か全角で、略語との間に空白を置かない)か、語に続く括弧の中の略語を、補ったものとみなす。
 */
export function findUnexpandedAbbreviations(
  ordered: readonly { path: string; text: string }[],
  terms: Terms,
): string[] {
  const paths: string[] = [];
  const masked = ordered.map(({ path, text }) => ({ path, text: maskCode(text) }));
  for (const { abbr, full } of terms.pairs) {
    const expanded = new RegExp(`^[(（]${escapeRegex(full)}[)）]`);
    for (const { path, text } of masked) {
      const at = firstUse(text, abbr);
      if (at < 0) continue;
      if (!expanded.test(text.slice(at + abbr.length)) && !introducedInParentheses(text, at, abbr)) paths.push(path);
      break;
    }
  }
  return paths;
}

/** 略語らしい語: 大文字を 2 つ以上含み、小文字は 1 つまで(「MWAA」「IaC」「EC2」)。「DynamoDB」のような名前は含まない */
const ABBR_LIKE = /(?<![A-Za-z0-9_-])[A-Z][A-Za-z0-9]+(?![A-Za-z0-9_-])/g;
const isAbbreviationLike = (word: string): boolean =>
  (word.match(/[A-Z]/g) ?? []).length >= 2 && (word.match(/[a-z]/g) ?? []).length <= 1;

/** 文章に出る、略語らしい語(重複なし)。コードの中は見ない */
export function abbreviationsIn(text: string): string[] {
  return [...new Set((maskCode(text).match(ABBR_LIKE) ?? []).filter(isAbbreviationLike))];
}

/** 語が、辞書のどれかの表にあるか。複数形の `s` と、「AWS RAM」のような項目の接頭辞は、除いて比べる */
export function isListedAbbreviation(word: string, terms: Terms): boolean {
  const listed = [...terms.pairs.map((p) => p.abbr), ...terms.noExpand, ...terms.notAbbreviations];
  const names = word.endsWith("s") ? [word, word.slice(0, -1)] : [word];
  return names.some((name) => listed.some((entry) => entry === name || entry.endsWith(` ${name}`)));
}

/**
 * 読む順に並べた文章の中で、辞書のどの表にもなく、最初の出現に括弧の説明もない略語。
 * 説明があるとみなすのは、「略語(…)」と「…(略語)」のどちらか。
 */
export function findUnlistedAbbreviations(
  ordered: readonly { path: string; text: string }[],
  terms: Terms,
): { path: string; word: string }[] {
  const found: { path: string; word: string }[] = [];
  const seen = new Set<string>();
  for (const { path, text } of ordered) {
    for (const word of abbreviationsIn(text)) {
      if (seen.has(word)) continue;
      seen.add(word);
      if (isListedAbbreviation(word, terms)) continue;
      const masked = maskCode(text);
      const at = firstUse(masked, word);
      if (/^[(（]/.test(masked.slice(at + word.length)) || introducedInParentheses(masked, at, word)) continue;
      found.push({ path, word });
    }
  }
  return found;
}

/** 判定の基準に足す、使う語と使わない語の対(略語は、取り込みの検査が決定的に止めるので、基準には載せない) */
export function termsForCriteria(terms: Terms): string[] {
  return terms.entries.map(
    (e) => `「${e.avoid.join("」「")}」は使わず、「${e.use}」を使う${e.note === "" ? "" : `(${e.note})`}`,
  );
}
