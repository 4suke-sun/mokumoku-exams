import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { repoTemplates } from "./repo-template.ts";

describe("repoTemplates", () => {
  const build = (text: string) => vi.fn((dir: string) => writeFileSync(join(dir, "a.txt"), text));
  const read = (dir: string) => readFileSync(join(dir, "a.txt"), "utf8");

  it("同じ鍵で 2 回呼ぶ_組み立ては 1 回で_前の写しを変えても次の写しは元のまま", () => {
    const from = repoTemplates("repo-template-");
    const make = build("first");
    const one = from("k", make);
    writeFileSync(join(one, "a.txt"), "changed");
    const two = from("k", make);
    expect(two).not.toBe(one);
    expect(read(two)).toBe("first");
    expect(make).toHaveBeenCalledTimes(1);
  });

  it("鍵が違う_別々に組み立てる", () => {
    const from = repoTemplates("repo-template-");
    expect(read(from("a", build("A")))).toBe("A");
    expect(read(from("b", build("B")))).toBe("B");
  });
});
