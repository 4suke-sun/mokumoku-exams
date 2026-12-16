import { describe, expect, it } from "vitest";
import {
  type ApprovalEntry,
  decideHook,
  mergeApproval,
  parseApprovals,
  parsePreview,
  productionDeployProblems,
} from "./approval.ts";

const NOW = 1_000_000;
const mark = (over: Partial<ApprovalEntry> = {}): ApprovalEntry => ({
  kind: "merge",
  branch: "12",
  head: "c1",
  count: 0,
  base: "",
  draftHash: "d1",
  expiresAt: NOW + 1000,
  ...over,
});

describe("mergeApproval", () => {
  it("PR の番号と先頭のコミットが同じで期限内_承認を返す", () => {
    expect(mergeApproval({ entries: [mark()] }, "12", "c1", NOW)).toEqual(mark());
  });

  it("許可のあとに先頭が動いた_別の PR_期限切れ_どれも通さない", () => {
    expect(mergeApproval({ entries: [mark()] }, "12", "c2", NOW)).toBeNull();
    expect(mergeApproval({ entries: [mark()] }, "13", "c1", NOW)).toBeNull();
    expect(mergeApproval({ entries: [mark({ expiresAt: NOW })] }, "12", "c1", NOW)).toBeNull();
  });

  it("PR の作成の印だけがある_マージを通さない", () => {
    expect(mergeApproval({ entries: [mark({ kind: "pr" })] }, "12", "c1", NOW)).toBeNull();
  });

  it("保存した印を読み直す_マージの印が落ちない", () => {
    expect(parseApprovals(JSON.stringify({ entries: [mark()] })).entries).toHaveLength(1);
  });
});

describe("productionDeployProblems", () => {
  const ok = { approval: mark(), approvedTree: "t1", tagTree: "t1", diffHash: "d1" };

  it("内容と差分が許可のときと同じ_通す", () => {
    expect(productionDeployProblems(ok)).toEqual([]);
  });

  it("印がない_止める", () => {
    expect(productionDeployProblems({ ...ok, approval: null })).toHaveLength(1);
  });

  it("main に別の変更が入って内容が違う_止める", () => {
    expect(productionDeployProblems({ ...ok, tagTree: "t2" })[0]).toContain("内容");
  });

  it("内容を読めない_同じとみなさずに止める", () => {
    expect(productionDeployProblems({ ...ok, approvedTree: null, tagTree: null })).toHaveLength(1);
  });

  it("本番に出る差分が違う_止める", () => {
    expect(productionDeployProblems({ ...ok, diffHash: "d2" })[0]).toContain("差分");
  });
});

describe("parsePreview", () => {
  it("デプロイが要るのに差分のハッシュがない_受け付けない", () => {
    expect(parsePreview('{"head":"c1","needed":true,"diffHash":""}')).toBeNull();
  });

  it("形の合う下調べ_そのまま返す", () => {
    expect(parsePreview('{"head":"c1","needed":false,"diffHash":""}')).toEqual({
      head: "c1",
      needed: false,
      diffHash: "",
    });
  });
});

describe("decideHook", () => {
  it("サブエージェントがデプロイかマージのスクリプトを呼ぶ_止める", () => {
    for (const command of ["node scripts/deploy.ts --staging", "node scripts/release.ts 12", "npm run release -- 12"]) {
      const decision = decideHook(
        { tool_name: "Bash", tool_input: { command }, agent_id: "a", agent_type: "general-purpose" },
        () => ({ entries: [mark()] }),
        NOW,
        () => {
          throw new Error("呼ばれない");
        },
      );
      expect(decision.ok, command).toBe(false);
    }
  });
});
