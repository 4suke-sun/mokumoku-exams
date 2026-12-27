// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { releaseUrl } from "@/lib/site.ts";
import ReleaseNotesPage from "./page.tsx";

vi.mock("@/lib/release-notes.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/release-notes.ts")>();
  return {
    ...actual,
    listReleases: () => [
      {
        version: "v0.0.3",
        date: "2026-10-09",
        title: "題 3",
        items: [
          { type: "feat", text: "機能の説明" },
          { type: "dev", text: "開発の説明" },
          { type: "fix", text: "修正の説明" },
        ],
        summary: ["要約 1", "要約 2"],
      },
      { version: "v0.0.2", date: "2026-10-08", title: "題 2", items: [{ type: "dev", text: "開発だけの説明" }] },
      { version: "v0.0.1", date: "2026-10-07", title: "題 1", items: [{ type: "feat", text: "要約のない版の機能" }] },
    ],
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function section(version: string): HTMLElement {
  const heading = screen.getByRole("heading", { level: 2, name: new RegExp(version.replace(/\./g, "\\.")) });
  const el = heading.closest("section");
  if (!el) throw new Error("section がありません");
  return el;
}

describe("ReleaseNotesPage", () => {
  it("開発の項目が混ざった版_利用者向けの項目だけを種類のラベルつきで出す", () => {
    render(ReleaseNotesPage());
    const items = within(section("v0.0.3"))
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(items).toEqual(["機能機能の説明", "修正修正の説明"]);
    expect(screen.queryByText("開発の説明")).toBeNull();
  });

  it("開発の項目だけの版_版とタイトルを出し_項目の代わりに開発者向けである旨とその版の Release へのリンクを出す", () => {
    render(ReleaseNotesPage());
    const el = section("v0.0.2");
    expect(within(el).getByText("題 2")).toBeTruthy();
    expect(within(el).queryByRole("list")).toBeNull();
    expect(el.querySelector("p.text-muted")?.textContent).toBe(
      "開発者向けのアップデートです。詳細はこちら(外部サイト)をご確認ください。",
    );
    const link = within(el).getByRole("link", { name: "こちら(外部サイト)" });
    expect(link.getAttribute("href")).toBe(releaseUrl("v0.0.2"));
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.queryByText("開発だけの説明")).toBeNull();
  });

  it("利用者向けの項目のある版_Release へのリンクを出さない", () => {
    render(ReleaseNotesPage());
    expect(within(section("v0.0.3")).queryByRole("link")).toBeNull();
  });

  describe("X で共有", () => {
    const SHARE = /X で共有/;

    it("公開の URL がある_ログインの有無にかかわらず共有できる版にだけ_X の投稿画面を新しいタブで開くリンクを出す", () => {
      vi.stubEnv("SITE_URL", "https://example.com");
      render(ReleaseNotesPage());
      const links = screen.getAllByRole("link", { name: SHARE });
      expect(links).toHaveLength(1);
      const link = within(section("v0.0.3")).getByRole("link", { name: "v0.0.3 を X で共有(新しいタブで開きます)" });
      expect(link).toBe(links[0]);
      const url = new URL(link.getAttribute("href") ?? "");
      expect(url.origin + url.pathname).toBe("https://x.com/intent/tweet");
      expect(url.searchParams.get("text")).toBe(
        "【もくもく問題集 v0.0.3】\n・要約 1\n・要約 2\nhttps://example.com/release-notes/v0.0.3\n\n#もくもく問題集",
      );
      expect(url.searchParams.has("url")).toBe(false);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    });

    it("公開の URL が CloudFront の既定のドメイン_出さない", () => {
      vi.stubEnv("SITE_URL", "https://example.cloudfront.net");
      render(ReleaseNotesPage());
      expect(screen.queryByRole("link", { name: SHARE })).toBeNull();
    });

    it("公開の URL がない_出さない", () => {
      vi.stubEnv("SITE_URL", "");
      render(ReleaseNotesPage());
      expect(screen.queryByRole("link", { name: SHARE })).toBeNull();
    });
  });
});
