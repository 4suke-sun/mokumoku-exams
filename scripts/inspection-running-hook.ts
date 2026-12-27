#!/usr/bin/env node
/**
 * SubagentStart・SubagentStop のフック本体。検査役が走っている間の印を付け外しする(scripts/lib/inspection-running.ts)。
 * 失敗しても終了コードは 1 にする。2 を返すと、SubagentStop では検査役が終われなくなる。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { applySubagentEvent, type SubagentEvent } from "./lib/inspection-running.ts";

try {
  const input = JSON.parse(readFileSync(0, "utf8")) as SubagentEvent & { cwd?: string };
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: input.cwd ?? process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
  applySubagentEvent(input, root);
} catch (error) {
  process.stderr.write(`検査役の印を更新できませんでした: ${(error as Error).message}\n`);
  process.exitCode = 1;
}
