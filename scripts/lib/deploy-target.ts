/**
 * デプロイ先の環境(本番と検証)の切り替え。環境変数 DEPLOY_TARGET が staging のときだけ、.env.staging を読む。
 * 検証環境は、STACK_PREFIX を変えた別のスタックの組で、認証、データ、配信を本番と分ける。
 * 報告には、変数の名前だけを書き、値は書かない。
 */
import { parseEnv } from "node:util";

export type DeployTarget = "production" | "staging";
export const PRODUCTION_ENV_FILE = ".env";
export const STAGING_ENV_FILE = ".env.staging";

export function deployTarget(env: NodeJS.ProcessEnv): DeployTarget {
  const value = env.DEPLOY_TARGET;
  if (value === undefined || value === "" || value === "production") return "production";
  if (value === "staging") return "staging";
  // 書き間違いで本番に向けない
  throw new Error("DEPLOY_TARGET は production か staging にしてください");
}

export const envFileName = (target: DeployTarget): string =>
  target === "staging" ? STAGING_ENV_FILE : PRODUCTION_ENV_FILE;

/** ファイルに書いていなくても、シェルに残った値を使わない名前 */
const FROM_FILE_ONLY = [
  "STACK_PREFIX",
  "SELF_SIGN_UP",
  "SITE_URL",
  "FUNCTION_URL",
  "DOMAIN_NAME",
  "CERTIFICATE_ARN",
  "HOSTED_ZONE_ID",
];

/**
 * デプロイの子プロセスに渡す環境。設定ファイルにある名前は、シェルに残った値を消し、必ずデプロイ先のファイルから読ませる
 * (AWS の認証の指定は除く)。デプロイ先の指定は、最後に入れる。ファイルに DEPLOY_TARGET があっても、向きは変わらない。
 */
export function deployEnv(target: DeployTarget, base: NodeJS.ProcessEnv, envTexts: string[]): NodeJS.ProcessEnv {
  const env = { ...base };
  const names = envTexts.flatMap((text) => Object.keys(parseEnv(text))).filter((name) => !name.startsWith("AWS_"));
  for (const name of [...names, ...FROM_FILE_ONLY]) delete env[name];
  env.DEPLOY_TARGET = target;
  return env;
}

const DEFAULT_PREFIX = "mokumoku-exams";
/** 本番と同じ値だと、検証環境が本番のものに触れるか、本番の合言葉が漏れる範囲が広がる変数 */
const MUST_DIFFER = ["ORIGIN_VERIFY_VALUE", "DOMAIN_NAME", "SITE_URL", "FUNCTION_URL"] as const;
/** 検証環境のファイルに書かない変数。デプロイ先は、引数だけで決める。送信フォームの起票は、実際のリポジトリに Issue を作る */
const NOT_IN_STAGING = [
  "DEPLOY_TARGET",
  "FEEDBACK_GITHUB_APP_ID",
  "FEEDBACK_GITHUB_INSTALLATION_ID",
  "FEEDBACK_GITHUB_PRIVATE_KEY_PARAMETER",
] as const;

/** .env.staging が、本番と分かれているか。問題の一覧(空なら通る)。 */
export function stagingProblems(productionText: string, stagingText: string): string[] {
  const production = parseEnv(productionText);
  const staging = parseEnv(stagingText);
  const problems: string[] = [];
  if (!staging.STACK_PREFIX) problems.push("STACK_PREFIX がない(本番のスタックを書き換えてしまう)");
  else if (staging.STACK_PREFIX === (production.STACK_PREFIX || DEFAULT_PREFIX))
    problems.push("STACK_PREFIX が本番と同じ");
  // 書き忘れると、検証環境の URL を知るだれでもアカウントを作れる状態に戻る
  if (staging.SELF_SIGN_UP !== "disabled") problems.push("SELF_SIGN_UP が disabled でない(だれでも登録できる)");
  for (const name of MUST_DIFFER)
    if (staging[name] && staging[name] === production[name]) problems.push(`${name} が本番と同じ`);
  for (const name of NOT_IN_STAGING) if (staging[name]) problems.push(`${name} は検証環境に書かない`);
  return problems;
}

/** デプロイの出力から、配信のドメインを読む。値なので、表示や記録には使わない。 */
export function distributionDomain(rawOutput: string): string | null {
  return /^\s*[A-Za-z0-9-]+-web\.DistributionDomainName = ([a-z0-9.-]+)\s*$/m.exec(rawOutput)?.[1] ?? null;
}
