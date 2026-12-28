import { describe, expect, it } from "vitest";
import { installedDepsProblem } from "./installed-deps.ts";

const lock = (packages: Record<string, object>) => JSON.stringify({ packages });
const from = (versions: Record<string, string>) => (path: string) => versions[path] ?? null;

describe("installedDepsProblem", () => {
  const base = lock({
    "": { version: "0.0.0" },
    "packages/app": { version: "0.0.0" },
    "node_modules/@example/app": { link: true },
    "node_modules/next": { version: "2.0.1" },
    "packages/app/node_modules/@example/lib": { version: "1.0.0" },
  });

  it("すべて同じ版_nullを返す", () => {
    const installed = from({ "node_modules/next": "2.0.1", "packages/app/node_modules/@example/lib": "1.0.0" });
    expect(installedDepsProblem(base, installed)).toBeNull();
  });

  it("古い版が入っている_名前と直し方を返す", () => {
    const installed = from({ "node_modules/next": "2.0.0", "packages/app/node_modules/@example/lib": "1.0.0" });
    expect(installedDepsProblem(base, installed)).toBe(
      "入っている依存が package-lock.json と違う(next)。npm ci で入れ直す",
    );
  });

  it("ワークスペースの下の依存が入っていない_スコープつきの名前を返す", () => {
    expect(installedDepsProblem(base, from({ "node_modules/next": "2.0.1" }))).toContain("(@example/lib)");
  });

  it("任意の依存が入っていない_問題にしない", () => {
    const text = lock({
      "node_modules/a": { version: "1.0.0" },
      "node_modules/b": { version: "1.0.0", optional: true },
    });
    expect(installedDepsProblem(text, from({ "node_modules/a": "1.0.0" }))).toBeNull();
  });

  it("任意の依存に違う版が入っている_問題にする", () => {
    const text = lock({ "node_modules/b": { version: "1.0.0", optional: true } });
    expect(installedDepsProblem(text, from({ "node_modules/b": "0.9.0" }))).toContain("(b)");
  });

  it("違いが5件_すべての名前を出す", () => {
    const text = lock(Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`node_modules/p${n}`, { version: "1.0.0" }])));
    expect(installedDepsProblem(text, () => null)).toContain("(p1、p2、p3、p4、p5)");
  });

  it("違いが6件_5件の名前と残りの件数を出す", () => {
    const text = lock(Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`node_modules/p${n}`, { version: "1.0.0" }])));
    expect(installedDepsProblem(text, () => null)).toContain("(p1、p2、p3、p4、p5 ほか 1 件)");
  });

  it("ロックファイルに依存がない_確かめられないと返す", () => {
    expect(installedDepsProblem("{}", () => null)).toBe("package-lock.json から依存を読めない");
  });
});
