import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isGuestPage } from "./guest-pages.ts";

const DATA_DIR = fileURLToPath(new URL("../../../../data/", import.meta.url));

describe("ゲストが開ける画面", () => {
  it("公開しているコードドリルのすべての問題_ゲストが開ける", () => {
    const paths = readdirSync(DATA_DIR)
      .filter((name) => /^code-drill\..+\.json$/.test(name))
      .flatMap((name) => {
        const data = JSON.parse(readFileSync(`${DATA_DIR}${name}`, "utf8"));
        return data.problems.map((p: { id: string }) => `/exams/${data.examCode}/code-drill/${p.id}`);
      });
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((path) => !isGuestPage(path))).toEqual([]);
  });
});
