import { execFileSync } from "node:child_process";
import { git, logByCommit } from "./git-check.ts";
import { isCovered, isReusable, ledgerPath, readLedger, requiredKinds, rulesHash } from "./inspection-ledger.ts";
import { findDenylistPaths } from "./local-denylist.ts";

/**
 * 範囲のうち、検査済みで読み直さなくてよいコミット(マージを除く)を、古い順に返す。
 * 台帳が読めないなどで判定できないときは例外を投げる。呼び出し側は、すべて読み直す。
 * 範囲の代わりに、`git rev-list` の引数の並び(`--no-walk` とコミットなど)も渡せる。
 * `anyRules` は、いまと違う基準で検査した記録も使う(公開済みの内容の見直し。scripts/scan-public.ts)。
 */
export function coveredCommits(range: string | string[], root: string, { anyRules = false } = {}): string[] {
  const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8",
  }).trim();
  const ledger = readLedger(ledgerPath(common));
  const rules = anyRules ? null : rulesHash(root, findDenylistPaths());
  const shas = git(["rev-list", "--reverse", "--no-merges", ...[range].flat()])
    .split("\n")
    .filter(Boolean);
  const diffs = logByCommit(["--patch"], shas);
  const names = logByCommit(["--name-only"], shas);
  const patchIds = patchIdsOf(diffs);
  return shas.filter((sha) => {
    const patchId = patchIds.get(sha);
    const files = (names.get(sha) as string).split("\n").filter(Boolean);
    return patchId && isReusable(diffs.get(sha) as string) && isCovered(ledger, patchId, requiredKinds(files), rules);
  });
}

/** コミットごとの差分の patch-id。patch-id は、`commit <SHA>` の見出しでコミットを区切って、まとめて計算できる。 */
function patchIdsOf(diffs: Map<string, string>): Map<string, string> {
  const input = [...diffs].map(([sha, diff]) => `commit ${sha}\n${diff}`).join("");
  const out = execFileSync("git", ["patch-id", "--stable"], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return new Map(
    out
      .split("\n")
      .filter(Boolean)
      .map((row) => {
        const [patchId = "", sha = ""] = row.split(" ");
        return [sha, patchId];
      }),
  );
}
