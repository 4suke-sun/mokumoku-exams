import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import { appEnvReadNames } from "../../scripts/lib/app-env-sources.ts";

declare module "vitest" {
  export interface ProvidedContext {
    /** アプリのソースが読む環境変数の名前。src/test/setup.ts が、各テストの前に消す(src/test/env.ts) */
    appEnvNames: string[];
  }
}

export default defineConfig({
  resolve: {
    // アプリ内の `@/` を、テストでも同じように解決する
    alias: { "@": resolve(import.meta.dirname, "src") },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    // 既定は Node。画面部品のテストは、ファイルの先頭に `// @vitest-environment jsdom` を書いて切り替える
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    // 名前は、設定を読むときに 1 回だけ、アプリのソースから集める(テストのファイルごとに読み直さない)
    provide: { appEnvNames: appEnvReadNames(resolve(import.meta.dirname, "../..")) },
    // `npm run test:coverage` で測る。値を見るだけで、しきい値は設けない(CONTRIBUTING.md の「テスト」)
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/test/**"],
      reporter: ["text-summary", "json-summary"],
    },
  },
});
