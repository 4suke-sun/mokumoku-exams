import { describe, expect, it } from "vitest";
import {
  acceptFindings,
  appendRecord,
  type Boundary,
  changedTexts,
  EMPTY_BOUNDARY,
  hashOf,
  mergeFindings,
  openFindings,
  packReview,
  readBoundary,
} from "./public-scan.ts";
import { collectPublicTexts, type Query } from "./public-texts.ts";

const boundary = (patch: Partial<Boundary> = {}): Boundary => ({ ...EMPTY_BOUNDARY, scannedAt: "t", ...patch });
const text = (key: string, body: string) => ({ key, updatedAt: "2026-01-02", text: body });

describe("changedTexts", () => {
  it("前回と同じ文章と、増えた文章と、変わった文章_増えたものと変わったものだけを返す", () => {
    const known = {
      a: { updatedAt: "2026-01-01", hash: hashOf("a") },
      b: { updatedAt: "2026-01-01", hash: hashOf("b") },
    };
    const texts = [text("a", "a"), text("b", "b2"), text("c", "c")];
    expect(changedTexts(texts, known).map((t) => t.key)).toEqual(["b", "c"]);
  });
});

describe("mergeFindings", () => {
  const scope = { rechecked: new Set<string>(), changed: new Set<string>(), exists: () => true };

  it("確かめ直していない場所の指摘_次の検査にも残る", () => {
    expect(mergeFindings([{ from: "a", hit: "x: a:1" }], [], scope)).toEqual([{ from: "a", hit: "x: a:1" }]);
  });

  it("確かめ直して見つからなかった指摘と、なくなった文章の指摘_残らない", () => {
    const before = [
      { from: "a", hit: "x: a:1" },
      { from: "gone", hit: "x: gone:1" },
    ];
    const exists = (from: string) => from !== "gone";
    expect(mergeFindings(before, [], { ...scope, rechecked: new Set(["a"]), exists })).toEqual([]);
  });

  it("認めた指摘_中身が同じなら認めたままで、中身が変わったらまた報告する", () => {
    const before = [{ from: "a", hit: "x: a:1", accepted: true as const }];
    const found = [{ from: "a", hit: "x: a:1" }];
    const rechecked = new Set(["a"]);
    expect(mergeFindings(before, found, { ...scope, rechecked })).toEqual(before);
    expect(mergeFindings(before, found, { ...scope, rechecked, changed: new Set(["a"]) })).toEqual(found);
  });
});

describe("acceptFindings", () => {
  const two = boundary({
    findings: [
      { from: "a", hit: "x: a:1", accepted: true },
      { from: "b", hit: "x: b:1" },
      { from: "c", hit: "x: c:1" },
    ],
  });

  it("残っている指摘の番号_その指摘だけを認める", () => {
    expect(openFindings(acceptFindings(two, [2])).map((f) => f.from)).toEqual(["b"]);
  });

  it("ない番号_例外にする", () => {
    expect(() => acceptFindings(two, [3])).toThrow("3 番");
  });
});

describe("記録の読み書き", () => {
  it("同じ日に 2 回書く_節は両方残り、境界は新しいものだけになる", () => {
    const first = appendRecord(null, "2026-01-02", "## 1 回目", boundary({ refs: { main: "old" } }));
    const second = appendRecord(first, "2026-01-02", "## 2 回目", boundary({ refs: { main: "new" } }));
    expect(second).toMatch(/## 1 回目[\s\S]*## 2 回目/);
    expect(second.match(/```json/g)).toHaveLength(1);
    expect(readBoundary(second).refs).toEqual({ main: "new" });
  });

  it("境界の節がないか、形が違う記録_例外にする", () => {
    expect(() => readBoundary("# 記録\n")).toThrow("境界");
    expect(() => readBoundary('# 記録\n\n```json\n{"refs":{}}\n```\n')).toThrow("境界");
  });
});

describe("packReview", () => {
  const unit = (id: string, lines: number) => ({ id, text: `${id}\n`.repeat(lines) });

  it("小さいものと大きいもの_上限の内でまとめ、大きい 1 件は分け、つなぐと元に戻る", () => {
    const units = [unit("a", 2), unit("b", 2), unit("c", 9), unit("d", 1)];
    const parts = packReview(units, { maxLines: 4 });
    expect(parts.map((p) => p.ids)).toEqual([["a", "b"], ["c"], ["c"], ["c", "d"]]);
    expect(parts.map((p) => p.text).join("")).toBe(units.map((u) => u.text).join(""));
  });

  it("分担の数の上限_1 件の途中では切らずに止める", () => {
    const units = [unit("a", 4), unit("b", 8), unit("c", 1)];
    expect(packReview(units, { maxLines: 4, maxParts: 2 }).map((p) => p.ids)).toEqual([["a"]]);
    expect(packReview(units.slice(1), { maxLines: 4, maxParts: 1 }).map((p) => p.ids)).toEqual([["b"], ["b"]]);
  });
});

describe("collectPublicTexts", () => {
  const list = (nodes: unknown[], endCursor: string | null = null) => ({
    pageInfo: { hasNextPage: endCursor !== null, endCursor },
    nodes,
  });
  const body = (id: string, value: string, lastEditedAt: string | null = null) => ({
    ...{ id, body: value, updatedAt: "2026-01-02", lastEditedAt },
  });
  const issue = (number: number, extra = {}) => ({
    number,
    title: "題",
    ...body(`i${number}`, "いま", "2026-01-02"),
    comments: list([{ databaseId: 7, ...body(`c${number}`, "コメント") }]),
    timelineItems: list([{ id: "t0", createdAt: "2026-01-01", previousTitle: "前の題" }]),
    ...extra,
  });
  const answer =
    (issues: (after: string | null) => unknown): Query =>
    (query, { after }) => {
      const ids = /nodes\(ids: (\[.*?\])\)/.exec(query)?.[1];
      if (ids !== undefined) {
        const edits = list(["前", "いま"].map((diff, i) => ({ id: `e${i}`, editedAt: "2026-01-01", diff })));
        return { data: { nodes: (JSON.parse(ids) as string[]).map((id) => ({ id, userContentEdits: edits })) } };
      }
      let found: unknown = list([]);
      if (query.includes("list: issues(")) found = issues(after ?? null);
      if (query.includes("list: pullRequests("))
        found = list([
          issue(9, {
            reviews: list([{ databaseId: 8, ...body("r1", "レビュー") }]),
            reviewThreads: list([{ comments: list([{ databaseId: 6, ...body("r2", "行へのコメント") }]) }]),
          }),
        ]);
      if (query.includes("list: releases("))
        found = list([{ tagName: "v1", name: "v1", description: "説明", updatedAt: "2026-01-02" }]);
      return { data: { repository: { list: found } } };
    };

  it("Issue と PR と Release_本文、コメント、レビュー、編集前の本文と題を、続きのページも含めて集める", () => {
    const query = answer((after) => (after === null ? list([issue(1)], "next") : list([issue(2)])));
    expect(collectPublicTexts(query, "o", "r").map((t) => t.key)).toEqual([
      ...["issue/1", "issue/2", "pr/9"].flatMap((k) => [k, `${k}/title/t0`, `${k}/comment/7`]),
      "pr/9/review/8",
      "pr/9/review-comment/6",
      "release/v1",
      ...["issue/1/edit/e0", "issue/2/edit/e0", "pr/9/edit/e0"], // 編集されたものだけ、いまの本文と違う編集を足す
    ]);
  });

  it("取り切れない入れ子の一覧_検査できたことにせず例外にする", () => {
    const query = answer(() => list([issue(1, { comments: list([], "more") })]));
    expect(() => collectPublicTexts(query, "o", "r")).toThrow("取り切れない項目があります: issue/1");
  });
});
