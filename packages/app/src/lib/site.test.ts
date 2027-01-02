import { describe, expect, it } from "vitest";
import { isPublicPath } from "@/lib/auth/guard.ts";
import { isGuestPage } from "@/lib/guest-pages.ts";
import { plainText, robotsOf, SHARE_IMAGE, shareMetadataOf, sitemapOf, siteUrl } from "./site.ts";

describe("siteUrl", () => {
  it("https のホストだけの形_その値を使う", () => {
    expect(siteUrl({ SITE_URL: "https://example.com" })).toBe("https://example.com");
    expect(siteUrl({ SITE_URL: "https://example.com:8443" })).toBe("https://example.com:8443");
  });

  it.each([undefined, "", "http://example.com", "https://example.com/", "https://example.com/path", "example.com"])(
    "形が違う_使わない_%s",
    (value) => {
      expect(siteUrl({ SITE_URL: value })).toBeNull();
    },
  );
});

const ORIGIN = "https://example.com";

const EXAMS = [
  { examCode: "EX-SMP-XX", notebook: null },
  { examCode: "EX-NTB-XX", notebook: { units: ["domain1-1"], entries: [{ unit: "domain1-1", id: "first-term" }] } },
];

/** robots.txt の書き方(`*` は任意の文字、`$` は終わり、ほかは前方一致)で、許す画面かを確かめる */
function isAllowed(path: string): boolean {
  const rules = robotsOf(ORIGIN, EXAMS).rules;
  const allow = (Array.isArray(rules) ? [] : [rules.allow ?? []]).flat();
  return allow.some((rule) => (rule.endsWith("$") ? path === rule.slice(0, -1) : path.startsWith(rule)));
}

/** 問題を解く画面と、利用者の記録の画面 */
const NOT_INDEXED = [
  "/account",
  "/admin",
  "/bookmarks",
  "/review",
  "/achievements",
  "/api/history",
  "/exams/EX-SMP-XX/play",
  "/exams/EX-SMP-XX/result",
  "/exams/EX-SMP-XX/sections",
  "/exams/EX-SMP-XX/dashboard",
  "/exams/EX-SMP-XX/cards",
  "/exams/EX-SMP-XX/study",
  "/exams/EX-NTB-XX/code-drill",
];

describe("sitemap", () => {
  const paths = sitemapOf(ORIGIN, EXAMS).map((e) => new URL(e.url).pathname);

  it("ログインなしで開ける画面と_ゲストで見られる読み物の画面を載せる", () => {
    expect(paths.sort()).toEqual(
      [
        "/",
        "/contact",
        "/exams",
        "/exams/EX-NTB-XX",
        "/exams/EX-NTB-XX/info",
        "/exams/EX-NTB-XX/notebook",
        "/exams/EX-NTB-XX/notebook/domain1-1",
        "/exams/EX-NTB-XX/notebook/domain1-1/first-term",
        "/exams/EX-SMP-XX",
        "/exams/EX-SMP-XX/info",
        "/forgot-password",
        "/help",
        "/login",
        "/privacy",
        "/release-notes",
        "/signup",
      ].sort(),
    );
  });

  it("載せる画面_ログインなしで開けて_robots でも許している", () => {
    for (const path of paths) {
      expect(isPublicPath(path) || isGuestPage(path), path).toBe(true);
      expect(isAllowed(path), path).toBe(true);
    }
  });

  it("公開の URL が設定されていない_空にする", () => {
    expect(sitemapOf(null, EXAMS)).toEqual([]);
  });
});

describe("robots", () => {
  it("問題を解く画面と記録の画面_対象外にする", () => {
    for (const path of NOT_INDEXED) expect(isAllowed(path), path).toBe(false);
  });

  it("画面の表示に使うファイルと共有のカードの画像_許す", () => {
    for (const path of ["/_next/static/chunks/app.js", "/brand/mascot.png", SHARE_IMAGE.path]) {
      expect(isAllowed(path), path).toBe(true);
    }
  });

  it("sitemap のファイル_許す", () => {
    expect(isAllowed("/sitemap.xml")).toBe(true);
  });

  it("全体は対象外にして_sitemap の場所を案内する", () => {
    const robots = robotsOf(ORIGIN, EXAMS);
    expect(robots.rules).toMatchObject({ userAgent: "*", disallow: "/" });
    expect(robots.sitemap).toBe("https://example.com/sitemap.xml");
  });

  it("公開の URL が設定されていない_sitemap の案内を書かない", () => {
    expect(robotsOf(null, EXAMS).sitemap).toBeUndefined();
  });
});

describe("plainText", () => {
  it("強調とコードの記号がある_外す", () => {
    expect(plainText("**表**は `MERGE` で更新する")).toBe("表は MERGE で更新する");
  });
});

describe("shareMetadataOf", () => {
  const text = { title: "題", description: "説明", siteName: "サイト" };

  it("公開の URL がある_カードの画像にアイコンの絶対 URL を付け_X のカードは summary にする", () => {
    const meta = shareMetadataOf("https://example.com", text);
    expect(meta.metadataBase?.toString()).toBe("https://example.com/");
    expect(meta.openGraph).toMatchObject({
      title: "題",
      siteName: "サイト",
      images: [{ url: "https://example.com/icons/icon-512.png", width: 512, height: 512 }],
    });
    expect(meta.twitter).toMatchObject({ card: "summary", images: ["https://example.com/icons/icon-512.png"] });
  });

  it("公開の URL がない_画像を付けず_相対の URL も出さない", () => {
    const meta = shareMetadataOf(null, text);
    expect(meta.metadataBase).toBeUndefined();
    expect(meta.openGraph).not.toHaveProperty("images");
    expect(meta.twitter).not.toHaveProperty("images");
    expect(meta.twitter).toMatchObject({ card: "summary" });
  });

  it("カードの画像_ログインなしで取れる公開のファイルである", () => {
    expect(isPublicPath(SHARE_IMAGE.path)).toBe(true);
  });
});
