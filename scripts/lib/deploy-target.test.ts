import { describe, expect, it } from "vitest";
import { deployEnv, deployTarget, distributionDomain, envFileName, stagingProblems } from "./deploy-target.ts";

describe("deployTarget", () => {
  it("指定がない_本番の .env を読む", () => {
    expect(envFileName(deployTarget({}))).toBe(".env");
  });

  it("staging を指定する_.env.staging を読む", () => {
    expect(envFileName(deployTarget({ DEPLOY_TARGET: "staging" }))).toBe(".env.staging");
  });

  it("知らない値_本番とみなさずに例外を投げる", () => {
    expect(() => deployTarget({ DEPLOY_TARGET: "stagng" })).toThrow("DEPLOY_TARGET");
  });
});

describe("deployEnv", () => {
  it("設定ファイルとシェルに別のデプロイ先がある_引数のデプロイ先になる", () => {
    const env = deployEnv("staging", { DEPLOY_TARGET: "production" }, ["DEPLOY_TARGET=production"]);
    expect(deployTarget(env)).toBe("staging");
  });

  it("シェルに設定ファイルの名前の値が残っている_消して、認証の指定とほかの値は残す", () => {
    const base = { PATH: "/usr/bin", AWS_PROFILE: "example-profile", STACK_PREFIX: "x", ORIGIN_VERIFY_VALUE: "y" };
    expect(deployEnv("staging", base, ["AWS_PROFILE=example-other\nORIGIN_VERIFY_VALUE=z"])).toEqual({
      PATH: "/usr/bin",
      AWS_PROFILE: "example-profile",
      DEPLOY_TARGET: "staging",
    });
  });
});

describe("stagingProblems", () => {
  const PRODUCTION = "ORIGIN_VERIFY_VALUE=example-a\nSITE_URL=https://app.example.com";

  it("名前の先頭と合言葉が本番と違う_問題がない", () => {
    expect(
      stagingProblems(PRODUCTION, "STACK_PREFIX=example-stg\nSELF_SIGN_UP=disabled\nORIGIN_VERIFY_VALUE=example-b"),
    ).toEqual([]);
  });

  it("STACK_PREFIX がない_止める", () => {
    expect(stagingProblems(PRODUCTION, "SELF_SIGN_UP=disabled\nORIGIN_VERIFY_VALUE=example-b")[0]).toContain(
      "STACK_PREFIX",
    );
  });

  it("STACK_PREFIX が本番の既定と同じ_止める", () => {
    expect(stagingProblems(PRODUCTION, "STACK_PREFIX=mokumoku-exams\nSELF_SIGN_UP=disabled")).toEqual([
      "STACK_PREFIX が本番と同じ",
    ]);
  });

  it.each(["", "\nSELF_SIGN_UP=enabled"])("自己登録を止める指定がない(%j)_止める", (line) => {
    const problems = stagingProblems(PRODUCTION, `STACK_PREFIX=example-stg\nORIGIN_VERIFY_VALUE=example-b${line}`);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("SELF_SIGN_UP");
  });

  it("合言葉が本番と同じで起票の設定もある_名前だけを報告し値は書かない", () => {
    const text =
      "STACK_PREFIX=example-stg\nSELF_SIGN_UP=disabled\nORIGIN_VERIFY_VALUE=example-a\nFEEDBACK_GITHUB_APP_ID=1";
    const problems = stagingProblems(PRODUCTION, text);
    expect(problems).toHaveLength(2);
    expect(problems.join()).not.toContain("example-a");
  });
});

describe("distributionDomain", () => {
  it("出力の行がある_ドメインを読む", () => {
    expect(distributionDomain("Outputs:\n  example-stg-web.DistributionDomainName = d1.example.net\n")).toBe(
      "d1.example.net",
    );
  });

  it("出力の行がない_null を返す", () => {
    expect(distributionDomain("Outputs:\n")).toBeNull();
  });
});
