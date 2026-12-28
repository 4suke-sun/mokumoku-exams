import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("./scan-public.ts", import.meta.url));
// フィクスチャの値は、実在しない組み立て済みのダミー。
const fakeKey = "AK" + "IA" + "ABCDEFGHIJKLMNOP";
const deniedWord = "himitsugo";

// 一覧ごとの答えを、gh.json から返す代わりの gh
const FAKE_GH = `#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const field = /list: (\\w+)\\(/.exec(process.argv.join(" "))[1];
const nodes = JSON.parse(readFileSync(process.env.FAKE_GH_DATA, "utf8"))[field] ?? [];
console.log(JSON.stringify({ data: { repository: { list: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } }));
`;

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

function setup() {
  const base = mkdtempSync(join(tmpdir(), "scan-public-"));
  const remote = join(base, "owner", "repo.git");
  const dir = join(base, "work");
  const bin = join(base, "bin");
  mkdirSync(remote, { recursive: true });
  mkdirSync(bin);
  git(remote, "init", "-q", "--bare");
  git(base, "init", "-q", "-b", "main", dir);
  git(dir, "config", "user.email", "1+x@users.noreply.github.com");
  git(dir, "config", "user.name", "tester");
  git(dir, "remote", "add", "origin", remote);
  writeFileSync(join(dir, ".pr-secrets-denylist"), `${deniedWord}\n`);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  const data = join(base, "gh.json");
  const none = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] };
  const setIssues = (...bodies: string[]) =>
    writeFileSync(
      data,
      JSON.stringify({
        issues: bodies.map((body, i) => ({
          ...{ number: i + 1, title: "題", body, updatedAt: "2026-01-01" },
          ...{ id: `i${i}`, lastEditedAt: null, comments: none, timelineItems: none },
        })),
      }),
    );
  const commit = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    git(dir, "add", name);
    git(dir, "commit", "-q", "--no-verify", "-m", `chore: add ${name}`);
  };
  const run = (...args: string[]) =>
    spawnSync("node", [script, ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, FAKE_GH_DATA: data, PATH: `${bin}${delimiter}${process.env.PATH}` },
    });
  const record = () => {
    const names = readdirSync(join(dir, ".security-checks"));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^\d{4}-\d{2}-\d{2}\.md$/);
    return readFileSync(join(dir, ".security-checks", names[0] as string), "utf8");
  };
  return { dir, setIssues, commit, run, record };
}

describe("scan-public", () => {
  it("コミット・タグ・PR の先頭・ブランチ名・Issue にある値_場所と種類だけを出して記録し、2 回目は増えたものと変わったものだけを確かめる", () => {
    const { dir, setIssues, commit, run, record } = setup();
    commit("ok.txt", "ok\n");
    git(dir, "push", "-q", "origin", "main", `main:refs/heads/${deniedWord}`);
    commit("tagged.txt", `key = ${fakeKey}\n`);
    git(dir, "tag", "v1");
    git(dir, "push", "-q", "origin", "v1");
    commit("pull.txt", `${deniedWord}\n`);
    git(dir, "push", "-q", "origin", "HEAD:refs/pull/1/head");
    setIssues("問題のない本文", `1 行目\nkey = ${fakeKey}`);

    const first = run();
    expect(first.stderr).toBe("");
    expect(first.status).toBe(1);
    expect(first.stdout).toContain("確かめたコミット: 3 件");
    expect(first.stdout).toContain("残っている指摘: 4 件");
    expect(first.stdout).toMatch(/アクセスキー ID: tagged\.txt:1 \(コミット [0-9a-f]{7}\)/);
    expect(first.stdout).toMatch(/拒否リストの 1 番目の語: pull\.txt:1/);
    expect(first.stdout).toMatch(/拒否リストの 1 番目の語: ブランチかタグの名前/);
    expect(first.stdout).toContain("アクセスキー ID: issue/2:4");
    expect(record()).toContain("残っている指摘: 4 件");
    for (const value of [fakeKey, deniedWord]) {
      expect(first.stdout).not.toContain(value);
      expect(record()).not.toContain(value);
    }

    git(dir, "switch", "-q", "-c", "next", "main~2");
    commit("next.txt", "next\n");
    git(dir, "push", "-q", "origin", "next");
    setIssues("問題のない本文", "直した本文", "増えた本文");
    const second = run();
    expect(second.stdout).toContain("確かめたコミット: 1 件");
    expect(second.stdout).toContain("確かめた文章: 2 件(公開されている 3 件");
    expect(second.stdout).toContain("残っている指摘: 3 件"); // 直した Issue の指摘だけが消える

    const accepted = run("--accept", "1,2,3");
    expect(accepted.status).toBe(0);
    const third = run();
    expect(third.status).toBe(0);
    expect(third.stdout).toContain("確かめたコミット: 0 件");
    expect(third.stdout).toContain("残っている指摘: 0 件(ほかに、認めたもの 3 件)");

    // 拒否リストに語を足すと、前に確かめたコミットも見直す
    writeFileSync(join(dir, ".pr-secrets-denylist"), `${deniedWord}\nnext\n`);
    const fourth = run();
    expect(fourth.stdout).toContain("確かめたコミット: 4 件");
    expect(fourth.stdout).toMatch(/拒否リストの 2 番目の語: next\.txt:1/);
    expect(run().stdout).toContain("確かめたコミット: 0 件");
  });

  it("検査役の入力_スタンプが一致したときだけ、読み終えたことを記録する", () => {
    const { dir, setIssues, commit, run } = setup();
    commit("a.txt", "a\n");
    commit("package-lock.json", "locked\n");
    git(dir, "push", "-q", "origin", "main");
    setIssues("本文");
    expect(run("--review").status).toBe(2); // 機械検査の記録がない
    expect(run().stdout).toContain("検査役がまだ読んでいないもの: コミット 2 件、文章 1 件");

    const stamp = /スタンプ: ([0-9a-f]+)/.exec(run("--review").stdout)?.[1] as string;
    const part = join(dir, ".drafts", "public-review", "part-1.txt");
    const text = readFileSync(part, "utf8");
    expect(text).toContain("+a\n");
    expect(text).toContain("chore: add package-lock.json");
    expect(text).not.toContain("+locked");
    expect(text).toMatch(/^=== 文章 issue\/1\n題\n\n本文\n=== コミット /);

    expect(run("--reviewed", "0".repeat(16)).status).toBe(2);
    writeFileSync(part, `${text}変えた`);
    expect(run("--reviewed", stamp).status).toBe(2);
    writeFileSync(part, text);
    expect(run("--reviewed", stamp).stdout).toContain("コミット 0 件、文章 0 件");
    expect(run().stdout).toContain("コミット 0 件、文章 0 件");
  });
});

describe("記録の置き場", () => {
  it(".security-checks_gitignore の対象", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const r = spawnSync("git", ["check-ignore", "-q", ".security-checks/2026-01-01.md"], { cwd: root });
    expect(r.status).toBe(0);
  });
});
