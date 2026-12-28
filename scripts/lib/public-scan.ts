/**
 * 公開済みの内容(コミットと、Issue・PR・コメント・レビュー・Release の文章)の検査の、記録と集計。
 * 記録には、場所と種類と件数だけを書く。値と、拒否リストの語は書かない。
 */
import { createHash } from "node:crypto";
import { checkEntries, DEPENDABOT_SIGNOFF, textToEntries } from "./pr-secrets-check.ts";
import type { PublicText } from "./public-texts.ts";

export interface Finding {
  /** 見つけた場所。コミットの SHA、文章の key、ブランチかタグの先頭の SHA */
  from: string;
  /** 種類と場所(`種類: 場所`) */
  hit: string;
  /** 人が「問題なし」と認めたもの。次から報告しない */
  accepted?: true;
}

/** 確かめ終えたところ(境界)と、残っている指摘。記録の末尾の JSON の節に入れ、次の検査が読む。 */
export interface Boundary {
  scannedAt: string;
  /** 機械検査の基準のハッシュ */
  rules: string;
  /** ブランチ・タグ・PR の先頭のうち、確かめ終えたコミット */
  refs: Record<string, string>;
  texts: Record<string, { updatedAt: string; hash: string }>;
  findings: Finding[];
  /** 検査役がまだ読んでいないコミットと文章 */
  pending: { commits: string[]; texts: string[] };
}

export const EMPTY_BOUNDARY: Boundary = {
  scannedAt: "",
  rules: "",
  refs: {},
  texts: {},
  findings: [],
  pending: { commits: [], texts: [] },
};

export const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 32);

/** 境界のあとに増えたか、中身が変わった文章。更新日時だけが変わったものは含めない。 */
export function changedTexts(texts: PublicText[], known: Boundary["texts"]): PublicText[] {
  return texts.filter((t) => known[t.key]?.hash !== hashOf(t.text));
}

/** 文章 1 つの機械検査。すでに公開したものなので、履歴と同じ扱いにする(持ち主しか開けないセッションへのリンクは見ない)。 */
export function checkText(text: PublicText, denylist: string[]): string[] {
  return checkEntries(textToEntries(text.text, text.key), denylist, {
    message: true,
    history: true,
    signoffEmail: DEPENDABOT_SIGNOFF,
  }).blocks;
}

/**
 * 前回までの指摘と、今回の指摘を合わせる。今回確かめ直した場所と、なくなった文章の指摘は、今回の結果に置き換える。
 * 認めた指摘は、中身が変わっていない場所のものだけ引き継ぐ。
 */
export function mergeFindings(
  before: Finding[],
  found: Finding[],
  { rechecked, changed, exists }: { rechecked: Set<string>; changed: Set<string>; exists: (from: string) => boolean },
): Finding[] {
  const accepted = before.filter((f) => f.accepted && !changed.has(f.from));
  const isAccepted = (f: Finding) => accepted.some((a) => a.from === f.from && a.hit === f.hit);
  return [
    ...before.filter((f) => !rechecked.has(f.from) && exists(f.from)),
    ...found.map((f) => (isAccepted(f) ? { ...f, accepted: true as const } : f)),
  ];
}

export const openFindings = (boundary: Boundary): Finding[] => boundary.findings.filter((f) => !f.accepted);

/** 番号(1 から)で選んだ指摘を、認めたものにする。番号は、残っている指摘の並び。 */
export function acceptFindings(boundary: Boundary, numbers: number[]): Boundary {
  const open = openFindings(boundary);
  for (const n of numbers) if (!open[n - 1]) throw new Error(`${n} 番の指摘はありません`);
  const chosen = new Set(numbers.map((n) => open[n - 1]));
  return { ...boundary, findings: boundary.findings.map((f) => (chosen.has(f) ? { ...f, accepted: true } : f)) };
}

/** 種類ごとの件数。 */
export function countByKind(findings: Finding[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const { hit } of findings) {
    const kind = hit.split(": ")[0] as string;
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]);
}

const JSON_BLOCK = /\n```json\n([\s\S]*?)\n```\n/g;

/** 記録の末尾の JSON の節を、境界として読む。読めないときは例外にする(最初からの検査と取り違えない)。 */
export function readBoundary(markdown: string): Boundary {
  const json = [...markdown.matchAll(JSON_BLOCK)].at(-1)?.[1];
  const value = json === undefined ? null : (JSON.parse(json) as Partial<Boundary> | null);
  const ok =
    value &&
    typeof value.scannedAt === "string" &&
    typeof value.rules === "string" &&
    [value.refs, value.texts].every((v) => typeof v === "object" && v !== null) &&
    [value.findings, value.pending?.commits, value.pending?.texts].every(Array.isArray);
  if (!ok) throw new Error("記録の境界(JSON の節)の形が合いません");
  return value as Boundary;
}

/** その日の記録に節を足し、境界を新しいものに入れ替える。 */
export function appendRecord(existing: string | null, date: string, section: string, boundary: Boundary): string {
  const before = (existing ?? `# 公開済みの内容の検査(${date})\n`).replace(JSON_BLOCK, "\n").trimEnd();
  return `${before}\n\n${section.trim()}\n\n\`\`\`json\n${JSON.stringify(boundary)}\n\`\`\`\n`;
}

/** 検査役に読ませるもの 1 つ(コミットか文章)。 */
export interface ReviewUnit {
  id: string;
  text: string;
}

export interface ReviewPart {
  ids: string[];
  text: string;
}

export const REVIEW_PART_LINES = 4000;
export const REVIEW_PART_CHARS = 120_000;

const linesOf = (text: string) => text.split(/(?<=\n)/);

function cutLong(text: string, maxLines: number, maxChars: number): string[] {
  const chunks: string[] = [];
  let lines = 0;
  let chunk = "";
  for (const line of linesOf(text)) {
    if (chunk !== "" && (lines >= maxLines || chunk.length + line.length > maxChars)) {
      chunks.push(chunk);
      chunk = "";
      lines = 0;
    }
    chunk += line;
    lines++;
  }
  chunks.push(chunk);
  return chunks;
}

/**
 * 検査役 1 つが読み切れる大きさの分担に分ける。大きすぎる 1 件は、行の境目で複数の分担に分ける。
 * `maxParts` を渡すと、その数に収まる分だけを返す(1 件の途中では切らない。最初の 1 件は、収まらなくても入れる)。
 */
export function packReview(
  units: ReviewUnit[],
  {
    maxParts = Number.POSITIVE_INFINITY,
    maxLines = REVIEW_PART_LINES,
    maxChars = REVIEW_PART_CHARS,
  }: { maxParts?: number; maxLines?: number; maxChars?: number } = {},
): ReviewPart[] {
  const parts: ReviewPart[] = [];
  let lastLines = 0;
  for (const { id, text: raw } of units) {
    const text = raw.endsWith("\n") ? raw : `${raw}\n`;
    const lines = linesOf(text).length;
    const last = parts.at(-1);
    if (last && lastLines + lines <= maxLines && last.text.length + text.length <= maxChars) {
      last.ids.push(id);
      last.text += text;
      lastLines += lines;
      continue;
    }
    const chunks = cutLong(text, maxLines, maxChars);
    if (parts.length > 0 && parts.length + chunks.length > maxParts) break;
    for (const chunk of chunks) parts.push({ ids: [id], text: chunk });
    lastLines = linesOf(chunks.at(-1) as string).length;
  }
  return parts;
}
