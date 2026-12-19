import { describe, expect, it, vi } from "vitest";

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

const { GET } = await import("./route.tsx");

const call = (version: string) =>
  GET(new Request(`http://localhost/release-notes/${version}/card`), { params: Promise.resolve({ version }) });

describe("GET /release-notes/<版>/card", () => {
  it("共有できる版_横長の PNG の画像を返す", async () => {
    const response = await call("v0.0.3");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
  });

  it.each(["v0.0.2", "v9.9.9", "not-a-version"])("共有できない版と版でない名前_404 を返す_%s", async (version) => {
    const response = await call(version);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).not.toBe("image/png");
  });
});
