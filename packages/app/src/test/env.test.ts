import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { appEnvReadNames } from "../../../../scripts/lib/app-env-sources.ts";
import { clearEnv, envNamesToClear, RUNTIME_ENV } from "./env.ts";

const ROOT = resolve(import.meta.dirname, "../../../..");

describe("テストの前に消す環境変数", () => {
  it("設定が渡す名前_アプリのソースから集めた名前と同じ", () => {
    expect(inject("appEnvNames")).toEqual(appEnvReadNames(ROOT));
  });

  it("集めた名前と消す名前の差_除外の一覧にある名前だけになる", () => {
    const names = inject("appEnvNames");
    const cleared = new Set(envNamesToClear(names));
    const kept = names.filter((name) => !cleared.has(name));
    expect(kept).toEqual(names.filter((name) => Object.hasOwn(RUNTIME_ENV, name)));
    // 除外の一覧の名前は、アプリが読む名前にある(読まない名前を一覧に残さない)
    expect(Object.keys(RUNTIME_ENV).every((name) => names.includes(name))).toBe(true);
  });

  describe("消す名前の変数が、テストの前から入っている", () => {
    const toClear = envNamesToClear(inject("appEnvNames"));
    // .env のない環境(CI)でも確かめられるよう、この describe の始め(beforeAll)に入れておく。各テストの前の消す処理より先に動く
    beforeAll(() => {
      for (const name of toClear) process.env[name] = "example-value";
    });
    afterAll(() => {
      clearEnv(toClear);
    });

    it("各テストの始め_消す名前の変数はどれも残っていない", () => {
      // 値は比べない(失敗の出力に値を出さない)。残った名前だけを見る
      expect(toClear.filter((name) => Object.hasOwn(process.env, name))).toEqual([]);
    });
  });

  it("消す名前と除外の名前が入った環境_消す名前だけを消し、除外の名前とほかの変数を残す", () => {
    const env: NodeJS.ProcessEnv = { ORIGIN_VERIFY_VALUE: "example-value", NODE_ENV: "test", OTHER: "kept" };
    clearEnv(envNamesToClear(["ORIGIN_VERIFY_VALUE", "NODE_ENV"]), env);
    expect(env).toEqual({ NODE_ENV: "test", OTHER: "kept" });
  });
});
