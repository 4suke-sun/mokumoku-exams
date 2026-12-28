import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./deploy.ts", import.meta.url));
const run = (args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

describe("deploy", () => {
  it("引数がない_使い方を示して終了コード2で終わる", () => {
    const result = run([]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("使い方");
  });

  it("版がvX.Y.Zの形でない_終了コード2で終わる", () => {
    expect(run(["90"]).status).toBe(2);
  });

  it("未知のオプション_終了コード2で終わる", () => {
    expect(run(["v0.90.0", "--force"]).status).toBe(2);
  });
});

describe("deploy --staging の main の取り込みの確認", () => {
  const repoRoot = fileURLToPath(new URL("..", import.meta.url));
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=tester", "-c", "user.email=1+x@users.noreply.github.com", ...args], {
      cwd,
      encoding: "utf8",
    });
    if (r.status !== 0) throw new Error(r.stderr);
  };

  /** デプロイのスクリプトの写しを持つ一時のリポジトリ。origin/main は、作業のブランチの分岐のあとに 1 つ進んでいる。`.env` はない */
  function repoBehindMain(): string {
    const dir = mkdtempSync(join(tmpdir(), "deploy-main-"));
    const origin = join(dir, "origin.git");
    const work = join(dir, "work");
    git(dir, "init", "-q", "--bare", origin);
    git(dir, "init", "-q", "-b", "main", work);
    for (const path of ["scripts/deploy.ts", "scripts/lib", "packages/app/src/lib/auth"])
      cpSync(join(repoRoot, path), join(work, path), { recursive: true });
    writeFileSync(join(work, "package.json"), '{ "type": "module" }\n');
    // 入っていない依存を 1 つ書いておく(依存の確認で、違いとして出る)
    const lock = { packages: { "node_modules/example-lib": { version: "1.0.0" } } };
    writeFileSync(join(work, "package-lock.json"), `${JSON.stringify(lock)}\n`);
    writeFileSync(join(work, ".gitignore"), ".drafts/\n");
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", "chore: base");
    git(work, "switch", "-q", "-c", "work");
    git(work, "switch", "-q", "main");
    git(work, "commit", "-q", "--allow-empty", "-m", "chore: ahead");
    git(work, "remote", "add", "origin", origin);
    git(work, "push", "-q", "origin", "main");
    git(work, "switch", "-q", "work");
    return work;
  }
  const staging = (work: string) =>
    spawnSync(process.execPath, [join(work, "scripts/deploy.ts"), "--staging"], { cwd: work, encoding: "utf8" });

  it("取り込んでいない_ほかの確認とデプロイの前に、終了コード1で止まる", () => {
    const result = staging(repoBehindMain());
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain("origin/main の変更を取り込んでいない");
    expect(result.stdout).not.toContain("前提の確認");
  });

  it("取り込み済み_次の前提の確認へ進む", () => {
    const work = repoBehindMain();
    git(work, "merge", "-q", "--ff-only", "main");
    const result = staging(work);
    expect(result.stdout).toContain("origin/main をすべて含む");
    expect(result.stdout).toContain("前提の確認: .env.staging がない");
  });

  it("依存がロックファイルと違う_静的な確認の前に、終了コード1で止まる", () => {
    const work = repoBehindMain();
    git(work, "merge", "-q", "--ff-only", "main");
    const result = staging(work);
    expect(result.status, result.stderr).toBe(1);
    expect(result.stdout).toContain("入っている依存が package-lock.json と違う(example-lib)");
    expect(result.stdout).not.toContain("静的な確認");
  });

  it("origin/main を取得できない_止まる", () => {
    const work = repoBehindMain();
    git(work, "remote", "set-url", "origin", join(work, "missing.git"));
    const result = staging(work);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("origin/main を取得できない");
  });
});
