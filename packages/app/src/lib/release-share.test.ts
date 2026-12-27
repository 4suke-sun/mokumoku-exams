import { describe, expect, it, vi } from "vitest";
import type { Release } from "./release-notes.ts";

vi.mock("./release-notes.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./release-notes.ts")>();
  return {
    ...actual,
    listReleases: () => [
      {
        version: "v0.2.0",
        date: "2026-12-19",
        title: "題",
        items: [{ type: "feat", text: "機能" }],
        summary: ["一つ目", "二つ目", "三つ目"],
      },
      { version: "v0.1.2", date: "2026-12-18", title: "題", items: [{ type: "feat", text: "機能" }] },
      { version: "v0.1.1", date: "2026-12-17", title: "題", items: [{ type: "dev", text: "開発" }], summary: ["要約"] },
    ],
  };
});

const { cardDescription, cardTitle, isShareable, shareableRelease, shareOriginOf, tweetIntentUrl, tweetText } =
  await import("./release-share.ts");

const release: Pick<Release, "version" | "summary"> = { version: "v0.2.0", summary: ["一つ目", "二つ目", "三つ目"] };

describe("isShareable", () => {
  it("利用者向けの項目とサマリがある版_真", () => {
    expect(isShareable({ items: [{ type: "fix", text: "修正" }], summary: ["要約"] })).toBe(true);
  });

  it("サマリがない版と空のサマリの版_偽", () => {
    expect(isShareable({ items: [{ type: "feat", text: "機能" }] })).toBe(false);
    expect(isShareable({ items: [{ type: "feat", text: "機能" }], summary: [] })).toBe(false);
  });

  it("開発の項目だけの版_サマリがあっても偽", () => {
    expect(isShareable({ items: [{ type: "dev", text: "開発" }], summary: ["要約"] })).toBe(false);
  });
});

describe("shareableRelease", () => {
  it("共有できる版_その版を返す", () => {
    expect(shareableRelease("v0.2.0")?.version).toBe("v0.2.0");
  });

  it("サマリのない版・開発だけの版・存在しない版_null", () => {
    expect(shareableRelease("v0.1.2")).toBeNull();
    expect(shareableRelease("v0.1.1")).toBeNull();
    expect(shareableRelease("v9.9.9")).toBeNull();
  });
});

describe("shareOriginOf", () => {
  it("独自ドメイン_起点をそのまま返す", () => {
    expect(shareOriginOf("https://example.com")).toBe("https://example.com");
    expect(shareOriginOf("https://cloudfront.net.example.com")).toBe("https://cloudfront.net.example.com");
  });

  it("起点がない・CloudFront の既定のドメイン_null", () => {
    expect(shareOriginOf(null)).toBeNull();
    expect(shareOriginOf("https://example.cloudfront.net")).toBeNull();
    expect(shareOriginOf("https://EXAMPLE.CloudFront.net:443")).toBeNull();
  });
});

describe("共有の文面", () => {
  it("タイトルと説明_版の名前とサマリから作る", () => {
    expect(cardTitle(release)).toBe("もくもく問題集 v0.2.0 アップデート!");
    expect(cardDescription(release)).toBe("・一つ目 ・二つ目 ・三つ目");
  });

  it("投稿の本文_URL はサマリの次の行、ハッシュタグは空行をはさんだ最後の行に置く", () => {
    expect(tweetText(release, "https://example.com")).toBe(
      "【もくもく問題集 v0.2.0】\n・一つ目\n・二つ目\n・三つ目\nhttps://example.com/release-notes/v0.2.0\n\n#もくもく問題集",
    );
  });

  it("サマリが 1 件_箇条書きも 1 件", () => {
    expect(tweetText({ version: "v0.2.0", summary: ["だけ"] }, "https://example.com")).toBe(
      "【もくもく問題集 v0.2.0】\n・だけ\nhttps://example.com/release-notes/v0.2.0\n\n#もくもく問題集",
    );
  });
});

describe("tweetIntentUrl", () => {
  it("版と起点_X の投稿画面に、公開ページの URL を含む本文だけを符号化して渡す", () => {
    const url = new URL(tweetIntentUrl(release, "https://example.com"));
    expect(url.origin + url.pathname).toBe("https://x.com/intent/tweet");
    expect(url.searchParams.get("text")).toBe(tweetText(release, "https://example.com"));
    expect(url.searchParams.has("url")).toBe(false);
  });
});
