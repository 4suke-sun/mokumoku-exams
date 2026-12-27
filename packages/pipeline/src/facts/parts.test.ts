import { describe, expect, it } from "vitest";
import { splitBody } from "./parts.ts";

const para = (n: number) => `<p>${"x".repeat(n)}</p>\n`;

/** 先頭に足した見出しを除く。足した見出しは、本文の中の元の位置より前に出るので、部分ごとに外せる */
function rejoin(parts: string[], html: string): string {
  let at = 0;
  for (const part of parts) {
    // 元の本文の続きとして一致する、いちばん長い末尾を取る
    let from = 0;
    while (from < part.length && html.slice(at, at + part.length - from) !== part.slice(from)) from++;
    at += part.length - from;
  }
  return html.slice(0, at);
}

describe("長い本文の分割", () => {
  it("上限に収まる本文_そのまま 1 つで返す", () => {
    const html = `<h1>A</h1>${para(10)}`;
    expect(splitBody(html, html.length)).toEqual([html]);
  });

  it("上限を超える本文_見出しの前で切り_つなげると元の本文に戻る", () => {
    const html = `<h1 id="top">A</h1>${para(60)}<h2 id="b">B</h2>${para(60)}<h2 id="c">C</h2>${para(60)}`;
    const parts = splitBody(html, 120);
    expect(parts).toHaveLength(3);
    // 2 つめからは、その位置を含む見出しを先頭に足す
    expect(parts[1]).toBe(`<h1 id="top">A</h1>\n<h2 id="b">B</h2>${para(60)}`);
    expect(parts[2]).toBe(`<h1 id="top">A</h1>\n<h2 id="c">C</h2>${para(60)}`);
    expect(rejoin(parts, html)).toBe(html);
  });

  it("1 つの節が上限を超える_節の途中で切り_その節の見出しを続きの部分に足す", () => {
    const html = `<h1>A</h1><h2 id="long">B</h2>${para(40).repeat(6)}<h2>C</h2>${para(5)}`;
    const parts = splitBody(html, 120);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.slice(1).every((p) => p.startsWith("<h1>A</h1>\n"))).toBe(true);
    expect(parts[2]?.startsWith('<h1>A</h1>\n<h2 id="long">B</h2>\n<p>')).toBe(true);
    expect(rejoin(parts, html)).toBe(html);
  });

  it("見出しもタグも改行もない本文_上限の文字数で切る", () => {
    const parts = splitBody("x".repeat(250), 100);
    expect(parts.map((p) => p.length)).toEqual([100, 100, 50]);
  });
});
