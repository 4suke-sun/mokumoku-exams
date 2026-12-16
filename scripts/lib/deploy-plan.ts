/**
 * デプロイの手順(scripts/deploy.ts)の判定。副作用のない関数にして、フィクスチャで単体テストする。
 * 報告は場所と種類だけ(値は扱わない)。差分は、伏せた出力だけを渡す。
 */
import { parseEnv } from "node:util";
import { isVersion } from "./release-plan.ts";

export type DeployStatus = "ok" | "done" | "skip" | "fail" | "wait";

export interface DeployStep {
  name: string;
  status: DeployStatus;
  note: string;
}

const MARK: Record<DeployStatus, string> = { ok: "成功", done: "済み", skip: "省略", fail: "失敗", wait: "待ち" };

export function formatDeployTable(results: DeployStep[]): string {
  const rows = results.map((r) => `| ${r.name} | ${MARK[r.status]} | ${r.note} |`);
  return ["| 段階 | 結果 | 内容 |", "| --- | --- | --- |", ...rows].join("\n");
}

/** 失敗がない(待ちは、失敗ではない)。 */
export const canContinue = (results: DeployStep[]): boolean => results.every((r) => r.status !== "fail");

export const DEPLOY_COMMAND = "npm run deploy -w @mokumoku-exams/infra -- --all";

/** `vX.Y.Z` の並びで、版の 1 つ前のタグ。ない(最初の版)ときは null。 */
export function previousTag(tags: string[], version: string): string | null {
  const key = (tag: string) => tag.slice(1).split(".").map(Number);
  const compare = (a: string, b: string) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  };
  const older = tags.filter((t) => isVersion(t) && compare(t, version) < 0).sort(compare);
  return older.at(-1) ?? null;
}

/**
 * デプロイに影響するパス。CI の `changes` ジョブ(.github/workflows/ci.yml)の区分を参考にするが、同じではない:
 * CI は scripts/ と .github/ の変更でも全ジョブを動かすが、デプロイには影響しない。
 * `data/release-notes.json` は、CI の e2e では除くが、画面に版のタイトルが出るので、デプロイには影響する。
 */
const IMPACT = /^(?:packages\/app\/|packages\/infra\/|packages\/data-schema\/|data\/|[^/]+$)/;

export interface DeployNeed {
  needed: boolean;
  /** 影響するパスの数 */
  count: number;
  /** `data/release-notes.json` だけが影響する(人が省くと選べる) */
  releaseNotesOnly: boolean;
}

export function judgeDeployNeed(changedFiles: string[]): DeployNeed {
  const impacting = changedFiles.filter((f) => IMPACT.test(f));
  return {
    needed: impacting.length > 0,
    count: impacting.length,
    releaseNotesOnly: impacting.length > 0 && impacting.every((f) => f === "data/release-notes.json"),
  };
}

export interface PrerequisiteInput {
  version: string;
  /** タグが指すコミット。タグがなければ null */
  tagCommit: string | null;
  headCommit: string;
  /** リポジトリにある最新のタグ */
  latestTag: string;
  dirty: boolean;
  envFileExists: boolean;
  /** .env が git に追跡されている */
  envTracked: boolean;
  /** AWS の認証の確認。確かめられなかった(CLI がない)ときは null */
  awsAuthorized: boolean | null;
}

/** 認証の確認(`aws sts get-caller-identity`)の子プロセスにだけ渡す、.env の AWS の設定の名前 */
export const AWS_AUTH_ENV_NAMES = ["AWS_PROFILE", "AWS_REGION"] as const;

/**
 * 認証の確認の子プロセスに渡す環境。.env の本文(ないときは null)から AWS_AUTH_ENV_NAMES の値だけを足す。
 * すでに環境変数にある値は上書きしない(scripts/with-env.ts と同じ)。ほかの .env の値は渡さない。
 */
export function awsAuthEnv(envText: string | null, base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base };
  if (envText === null) return env;
  const parsed = parseEnv(envText);
  for (const name of AWS_AUTH_ENV_NAMES) {
    const value = parsed[name];
    if (value !== undefined && env[name] === undefined) env[name] = value;
  }
  return env;
}

/** 前提の確認。失敗の理由の一覧(空なら通る)。 */
export function checkPrerequisites(input: PrerequisiteInput): string[] {
  const errors: string[] = [];
  if (!isVersion(input.version)) errors.push("版が vX.Y.Z の形でない");
  if (input.tagCommit === null) errors.push(`タグ ${input.version} がない(先に /dev-release で版を切る)`);
  else if (input.tagCommit !== input.headCommit) errors.push("作業ツリーの先頭が、版のタグのコミットでない");
  if (input.latestTag !== "" && input.latestTag !== input.version)
    errors.push("版が最新のタグでない(古い版は、前の版のタグを指定した再デプロイとして、人が判断する)");
  if (input.dirty) errors.push("作業ツリーに未コミットの変更がある");
  if (!input.envFileExists) errors.push(".env がない");
  if (input.envTracked) errors.push(".env が git に追跡されている");
  if (input.awsAuthorized === false) errors.push("AWS の認証が使えない");
  return errors;
}

/** 版の形のタグのうち、最新のもの。版の形でないタグは数えない。ないときは空。 */
export function latestVersionTag(tags: string[]): string {
  const versions = tags.filter(isVersion);
  return versions.reduce(
    (latest, tag) => (previousTag([latest, tag], tag) === latest ? tag : latest),
    versions[0] ?? "",
  );
}

/**
 * デプロイ後の画面確認(docs/post-deploy-smoke.md)の「3. 確認する流れ」の表から、項目名を取り出す。
 * 人が確かめる項目の一覧を、文書から作る(スクリプトに写さない)。
 */
export function humanChecklist(doc: string): string[] {
  const lines = doc.split("\n");
  const start = lines.findIndex((l) => /^##\s+3\./.test(l));
  if (start < 0) return [];
  const items: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^##\s/.test(line)) break;
    if (!line.startsWith("|")) continue;
    const cell = line.split("|")[1]?.trim() ?? "";
    if (cell === "" || cell === "項目" || /^-+$/.test(cell)) continue;
    items.push(cell);
  }
  return items;
}
