/**
 * アプリのテストの前提を、実行の環境の変数(リポジトリ直下の .env を読み込んだ状態など)に左右されないようにする。
 * アプリのソースが読む環境変数の名前(vitest.config.ts が、scripts/lib/app-env-sources.ts で集めて渡す)から、
 * 実行環境が与える変数を除いたものを、各テストの前に消す(setup.ts)。値が要るテストは、そのテストの中で vi.stubEnv で明示する。
 */

/** 消さない変数と、その理由。テストの実行環境が自分で設定する変数だけを置く */
export const RUNTIME_ENV: Readonly<Record<string, string>> = {
  NODE_ENV: "テストの実行環境(Vitest)が設定する。本番かどうかの分岐の既定を、実行環境のままにする",
};

/** アプリが読む名前から、消す名前を選ぶ(除外の一覧にある名前を除く) */
export function envNamesToClear(names: readonly string[]): string[] {
  return names.filter((name) => !Object.hasOwn(RUNTIME_ENV, name));
}

/** 名前の変数を、環境から消す */
export function clearEnv(names: readonly string[], env: NodeJS.ProcessEnv = process.env): void {
  for (const name of names) delete env[name];
}
