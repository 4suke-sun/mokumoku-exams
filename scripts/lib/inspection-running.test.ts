import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applySubagentEvent,
  INSPECTOR_ROLES,
  RUNNING_DIR,
  RUNNING_TTL_MS,
  runningInspectors,
} from "./inspection-running.ts";
import { repoTemplates } from "./repo-template.ts";

const path = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const fromTemplate = repoTemplates("inspect-running-");

const makeRepo = (): string =>
  fromTemplate("base", (dir) => {
    for (const args of [
      ["init", "-q", "-b", "work"],
      ["config", "user.email", "1+x@users.noreply.github.com"],
    ])
      expect(spawnSync("git", args, { cwd: dir }).status).toBe(0);
    writeFileSync(join(dir, "a.txt"), "first\n");
    expect(spawnSync("git", ["add", "-A"], { cwd: dir }).status).toBe(0);
  });

const prepare = (dir: string, ...args: string[]) =>
  spawnSync("node", [path("../prepare-inspection.ts"), ...args], { cwd: dir, encoding: "utf8" });
const hook = (dir: string, event: string, id: string, role = "inspector") =>
  spawnSync("node", [path("../inspection-running-hook.ts")], {
    encoding: "utf8",
    input: JSON.stringify({ cwd: dir, hook_event_name: event, agent_id: id, agent_type: role }),
  });

describe("走っている検査役の印", () => {
  it("検査役が走っている_書き出しと片づけを断り、入力を変えない", () => {
    const dir = makeRepo();
    expect(prepare(dir, "--cached").status).toBe(0);
    const before = readFileSync(join(dir, ".drafts/inspect/stamp.txt"), "utf8");
    expect(hook(dir, "SubagentStart", "a1").status).toBe(0);
    writeFileSync(join(dir, "a.txt"), "changed\n");
    spawnSync("git", ["add", "-A"], { cwd: dir });
    for (const flag of ["--cached", "--clean"]) {
      const r = prepare(dir, flag);
      expect(r.status, flag).toBe(3);
      expect(r.stderr).toContain("--release");
    }
    expect(readFileSync(join(dir, ".drafts/inspect/stamp.txt"), "utf8")).toBe(before);
  });

  it("2 つの検査役の片方だけが終わる_断り続け、両方が終わると書き出せる", () => {
    const dir = makeRepo();
    hook(dir, "SubagentStart", "a1");
    hook(dir, "SubagentStart", "a2", "inspector-deep");
    hook(dir, "SubagentStop", "a1");
    expect(prepare(dir, "--cached").status).toBe(3);
    hook(dir, "SubagentStop", "a2", "inspector-deep");
    expect(prepare(dir, "--cached").status).toBe(0);
  });

  it("終了のフックが動かず印が残る_--release で外して書き出せる", () => {
    const dir = makeRepo();
    hook(dir, "SubagentStart", "a1");
    expect(prepare(dir, "--release").status).toBe(0);
    expect(prepare(dir, "--cached").status).toBe(0);
  });

  it("期限を過ぎた印_数えない", () => {
    const dir = mkdtempSync(join(tmpdir(), "running-"));
    applySubagentEvent({ hook_event_name: "SubagentStart", agent_id: "a1", agent_type: "inspector" }, dir);
    const marked = 1_800_000_000;
    utimesSync(join(dir, RUNNING_DIR, "a1"), marked, marked);
    expect(runningInspectors(dir, marked * 1000 + RUNNING_TTL_MS - 1)).toBe(1);
    expect(runningInspectors(dir, marked * 1000 + RUNNING_TTL_MS)).toBe(0);
  });

  it("検査役でない役_印を付けない", () => {
    const dir = makeRepo();
    expect(hook(dir, "SubagentStart", "a1", "Explore").status).toBe(0);
    expect(existsSync(join(dir, RUNNING_DIR))).toBe(false);
  });

  it("agent_id がパスの形_印を付けず、検査役の終了を妨げない終了コード 1 で終わる", () => {
    const dir = makeRepo();
    expect(hook(dir, "SubagentStart", "../x").status).toBe(1);
    expect(existsSync(join(dir, ".drafts"))).toBe(false);
  });

  it("settings.json のフック_開始と終了の両方が、検査役の役の一覧と同じ", () => {
    const settings = JSON.parse(readFileSync(path("../../.claude/settings.json"), "utf8")) as {
      hooks: Record<string, { matcher: string; hooks: { command: string }[] }[]>;
    };
    for (const event of ["SubagentStart", "SubagentStop"]) {
      const [entry] = settings.hooks[event] ?? [];
      expect(entry?.matcher.split("|"), event).toEqual(INSPECTOR_ROLES);
      expect(entry?.hooks[0]?.command).toContain("scripts/inspection-running-hook.ts");
    }
  });
});
