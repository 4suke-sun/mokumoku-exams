// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/release-notes.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/release-notes.ts")>();
  return {
    ...actual,
    listReleases: () => [
      {
        version: "v0.0.3",
        date: "2026-10-09",
        title: "題 3",
        items: [{ type: "feat", text: "機能の説明" }],
        summary: ["要約 1", "要約 2"],
      },
      { version: "v0.0.2", date: "2026-10-08", title: "題 2", items: [{ type: "feat", text: "要約のない版" }] },
    ],
  };
});
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);
vi.mock("next/navigation", () => ({ notFound }));

const { default: ReleasePage, generateMetadata } = await import("./page.tsx");

const props = (version: string) => ({ params: Promise.resolve({ version }) });

afterEach(() => {
  cleanup();
  notFound.mockClear();
  vi.unstubAllEnvs();
});

describe("generateMetadata", () => {
  it("共有できる版と公開の URL_カードのタイトル・説明・横長の画像を版ごとに付け_検索には出さない", async () => {
    vi.stubEnv("SITE_URL", "https://example.com");
    const meta = await generateMetadata(props("v0.0.3"));
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.openGraph).toMatchObject({
      title: "もくもく問題集 v0.0.3 アップデート!",
      description: "・要約 1 ・要約 2",
      url: "https://example.com/release-notes/v0.0.3",
      images: [
        {
          url: "https://example.com/release-notes/v0.0.3/card",
          width: 1200,
          height: 630,
          alt: "もくもく問題集 v0.0.3 アップデート!",
        },
      ],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "もくもく問題集 v0.0.3 アップデート!",
      description: "・要約 1 ・要約 2",
      images: ["https://example.com/release-notes/v0.0.3/card"],
    });
  });

  it("公開の URL がない環境_画像を付けず_文字だけのカードにする", async () => {
    vi.stubEnv("SITE_URL", "");
    const meta = await generateMetadata(props("v0.0.3"));
    expect(meta.openGraph).not.toHaveProperty("images");
    expect(meta.twitter).toMatchObject({ card: "summary" });
    expect(meta.twitter).not.toHaveProperty("images");
  });

  it.each(["v0.0.2", "v9.9.9", "not-a-version"])(
    "共有できない版と版でない名前_カードを付けず検索にも出さない_%s",
    async (version) => {
      const meta = await generateMetadata(props(version));
      expect(meta.robots).toEqual({ index: false, follow: false });
      expect(meta.openGraph).toBeUndefined();
      expect(meta.twitter).toBeUndefined();
    },
  );
});

describe("ReleasePage", () => {
  it("共有できる版_その版だけのリリースノートと一覧へのリンクを出し_共有のボタンは出さない", async () => {
    render(await ReleasePage(props("v0.0.3")));
    expect(screen.getByRole("heading", { level: 1, name: "v0.0.3 のリリースノート" })).toBeTruthy();
    expect(screen.getByText("題 3")).toBeTruthy();
    expect(screen.getByText("機能の説明")).toBeTruthy();
    expect(screen.queryByText("題 2")).toBeNull();
    expect(screen.queryByRole("link", { name: /X で共有/ })).toBeNull();
    expect(screen.getByRole("link", { name: "リリースノートの一覧へ" }).getAttribute("href")).toBe("/release-notes");
  });

  it.each(["v0.0.2", "v9.9.9", "not-a-version"])(
    "共有できない版と版でない名前_not found にする_%s",
    async (version) => {
      await expect(ReleasePage(props(version))).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFound).toHaveBeenCalledOnce();
    },
  );
});
