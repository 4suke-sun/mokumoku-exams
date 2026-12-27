/**
 * 長い本文を、見出しの区切りで分ける(事実カードの抽出の依頼)。1 件の依頼が読む量に上限を置き、
 * 抽出役が本文の一部だけを読んで書き終えるのを防ぐ。分けた部分がすべて取り込めるまで、出典は抽出済みにならない。
 */

/** 見出しの要素。level は深さ、html は要素そのもの */
interface Heading {
  start: number;
  level: number;
  html: string;
}

const HEADING = /<h([1-6])\b[^>]*>[\s\S]*?<\/h\1>/gi;

/** 範囲 from〜to を、max 文字以内に刻む。タグの前か改行のあとで切り、どちらもなければ max 文字で切る */
function chop(html: string, from: number, to: number, max: number): number[] {
  const cuts: number[] = [];
  let at = from;
  while (to - at > max) {
    const window = html.slice(at, at + max);
    const cut = Math.max(window.lastIndexOf("<"), window.lastIndexOf("\n") + 1);
    at += cut > 0 ? cut : max;
    cuts.push(at);
  }
  return cuts;
}

/**
 * 本文を、max 文字以内の部分に分ける。上限に収まる本文は、そのまま 1 つで返す。
 * 切るのは見出しの前。1 つの節が上限を超えるときだけ、節の途中で切る。
 * 2 つめからの部分には、その位置を含む見出しを先頭に足す(どの節の続きかを抽出役が読め、アンカーに使えるように。足した分は上限に数えない)。
 * 足した見出しを除いてつなげると、元の本文に戻る。
 */
export function splitBody(html: string, max: number): string[] {
  if (html.length <= max) return [html];
  const headings: Heading[] = [...html.matchAll(HEADING)].map((m) => ({
    start: m.index,
    level: Number(m[1]),
    html: m[0],
  }));
  const bounds = [...new Set([0, ...headings.map((h) => h.start), html.length])];
  // 部分の始まりの位置
  const starts: number[] = [0];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const from = bounds[i] as number;
    const to = bounds[i + 1] as number;
    if (to - (starts.at(-1) as number) <= max) continue;
    if (from > (starts.at(-1) as number)) starts.push(from);
    starts.push(...chop(html, from, to, max));
  }
  return starts.map((start, i) => {
    const text = html.slice(start, starts[i + 1] ?? html.length);
    return `${enclosing(headings, start)
      .map((h) => `${h.html}\n`)
      .join("")}${text}`;
  });
}

/** 位置を含む節の見出し(浅いものから)。その位置から始まる見出しは、含めない(部分の本文にある) */
function enclosing(headings: readonly Heading[], at: number): Heading[] {
  const stack: Heading[] = [];
  for (const h of headings) {
    if (h.start > at) break;
    while (stack.length > 0 && (stack.at(-1) as Heading).level >= h.level) stack.pop();
    if (h.start < at) stack.push(h);
  }
  return stack;
}
