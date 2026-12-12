/**
 * アプリが読む環境変数を集めるための、アプリのソースの読み込み。
 * 環境変数の対応の検査(scripts/check-env-contract.ts)と、アプリのテストの共通の設定(packages/app/vitest.config.ts)が使う。
 * どちらも同じ範囲のソースから、同じ抽出(env-contract-check.ts の extractAppEnvReads)で名前を集める。
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractAppEnvReads, type Source } from "./env-contract-check.ts";

/** アプリのソースと設定。テストと E2E は対象にしない(テストの環境変数は、実行時に Lambda から読まれない) */
const PATHSPECS = ["packages/app/src/*.ts", "packages/app/src/*.tsx", "packages/app/*.ts", "packages/app/*.mjs"];

/** 対象のソースか(テストと E2E を除く)。`file` はリポジトリの直下からの相対パス */
export function isAppEnvSource(file: string): boolean {
  return file !== "" && !/\.(test|spec)\.tsx?$/.test(file) && !file.startsWith("packages/app/e2e/");
}

/** リポジトリの直下 `root` で、追跡されているアプリのソースを読む。`file` は `root` からの相対パス */
export function appEnvSources(root: string): Source[] {
  const listed = execFileSync("git", ["-c", "core.quotePath=false", "ls-files", "--", ...PATHSPECS], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return listed
    .split("\n")
    .filter(isAppEnvSource)
    .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));
}

/** アプリが読む環境変数の名前(重複を除き、名前の順) */
export function appEnvReadNames(root: string): string[] {
  return [...new Set(extractAppEnvReads(appEnvSources(root)).map((r) => r.name))].sort();
}
