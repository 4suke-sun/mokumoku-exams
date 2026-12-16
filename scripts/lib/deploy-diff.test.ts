import { describe, expect, it } from "vitest";
import { comparableDiffHash, formatCdkdDiff, parseCdkdDiff, stopReasons } from "./deploy-diff.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);

const diffOf = (resources: string, total: string) =>
  `Calculating diff...\n\n✓ No changes detected for stack example-data\n\nStack example-web:\n${resources}\n\n${total}\n`;

const CODE = `  [~] App (AWS::Lambda::Function)
      - Code:
          old: {
                "S3Key": "${A}.zip"
              }
          new: {
                "S3Key": "${B}.zip"
              }`;
const ROLE_TAG = `  [~] Role (AWS::IAM::Role)
      - Tags:
          old: undefined
          new: [
                {
                  "Key": "Service"
                }
              ]`;
const LAYER = `  [~] Layer (AWS::Lambda::LayerVersion)
      - Content: [requires replacement]
          old: {}
          new: {}`;

describe("parseCdkdDiff", () => {
  it("変更のあるスタック_種類と論理名とプロパティを読み取る", () => {
    const diff = parseCdkdDiff(diffOf(`${CODE}\n${LAYER}`, "0 to create, 2 to update, 0 to delete"));
    expect(diff.understood).toBe(true);
    expect(diff.changes).toEqual([
      {
        stack: "example-web",
        logicalId: "App",
        type: "AWS::Lambda::Function",
        action: "change",
        properties: [{ name: "Code", replace: false }],
      },
      {
        stack: "example-web",
        logicalId: "Layer",
        type: "AWS::Lambda::LayerVersion",
        action: "change",
        properties: [{ name: "Content", replace: true }],
      },
    ]);
  });

  it("すべてのスタックに変更がない_解釈できて変更は空になる", () => {
    const diff = parseCdkdDiff("✓ No changes detected for stack example-web\n");
    expect(diff).toEqual({ understood: true, changes: [] });
  });

  it("スタックの名前が伏せてある_変更を読み取る", () => {
    const text = diffOf(CODE, "0 to create, 1 to update, 0 to delete").replaceAll("example-", "<伏せた値>-");
    const diff = parseCdkdDiff(text);
    expect(diff.understood).toBe(true);
    expect(diff.changes[0]?.stack).toBe("<伏せた値>-web");
  });

  it("集計の件数が読み取った件数と合わない_解釈できないとする", () => {
    expect(parseCdkdDiff(diffOf(CODE, "0 to create, 2 to update, 0 to delete")).understood).toBe(false);
  });

  it("集計の行がない_解釈できないとする", () => {
    expect(parseCdkdDiff(diffOf(CODE, "")).understood).toBe(false);
  });

  it("スタックの見出しだけで変更の行も集計の行もない_変更なしとはみなさず、解釈できないとする", () => {
    expect(parseCdkdDiff("Stack example-web:\n  (知らない形の変更)\n").understood).toBe(false);
  });

  it("更新のリソースにプロパティの行がない_解釈できないとする", () => {
    const text = diffOf("  [~] App (AWS::Lambda::Function)", "0 to create, 1 to update, 0 to delete");
    expect(parseCdkdDiff(text).understood).toBe(false);
  });

  it("想定外の出力と空の出力_解釈できないとする", () => {
    expect(parseCdkdDiff("想定外\n").understood).toBe(false);
    expect(parseCdkdDiff("").understood).toBe(false);
  });
});

describe("stopReasons", () => {
  const reasons = (resource: string, total = "0 to create, 1 to update, 0 to delete") =>
    stopReasons(parseCdkdDiff(diffOf(resource, total)));

  it("コードの差し替えとタグの追加とレイヤーの作り直し_止めない", () => {
    expect(reasons(`${CODE}\n${ROLE_TAG}\n${LAYER}`, "0 to create, 3 to update, 0 to delete")).toEqual([]);
  });

  it("IAM の権限が変わる_止める", () => {
    expect(reasons("  [~] Policy (AWS::IAM::Policy)\n      - PolicyDocument:\n          old: {}")[0]).toContain("IAM");
    expect(reasons("  [+] Role (AWS::IAM::Role)", "1 to create, 0 to update, 0 to delete")[0]).toContain("IAM");
  });

  it("リソースを削除する_止める", () => {
    expect(reasons("  [-] Old (AWS::SNS::Topic)", "0 to create, 0 to update, 1 to delete")[0]).toContain("削除");
  });

  it("データを持つリソースの置き換え_止める", () => {
    const table = "  [~] Table (AWS::DynamoDB::Table)\n      - KeySchema: [requires replacement]\n          old: []";
    expect(reasons(table)[0]).toContain("データの置き換え");
  });

  it("公開の設定が変わる_止める", () => {
    expect(reasons("  [~] Dist (AWS::CloudFront::Distribution)\n      - DistributionConfig:")[0]).toContain("公開");
    expect(reasons("  [~] B (AWS::S3::Bucket)\n      - PublicAccessBlockConfiguration:")[0]).toContain("公開");
  });

  it("認証の設定と、使うロールの差し替え_止める", () => {
    expect(reasons("  [~] Pool (AWS::Cognito::UserPool)\n      - AdminCreateUserConfig:")[0]).toContain("認証");
    expect(reasons("  [~] App (AWS::Lambda::Function)\n      - Role:")[0]).toContain("IAM");
  });

  it("解釈できない差分_止める", () => {
    expect(stopReasons(parseCdkdDiff("想定外\n"))).toEqual(["差分の形を解釈できない"]);
  });
});

describe("comparableDiffHash", () => {
  const total = "0 to create, 1 to update, 0 to delete";

  it("アセットのハッシュと前置きだけが違う_同じハッシュになる", () => {
    const first = diffOf(CODE, total);
    const second = `別の前置き\n${first.replaceAll(B, "c".repeat(64))}`;
    expect(comparableDiffHash(second)).toBe(comparableDiffHash(first));
  });

  it("変わるプロパティが違う_違うハッシュになる", () => {
    expect(comparableDiffHash(diffOf(ROLE_TAG, total))).not.toBe(comparableDiffHash(diffOf(CODE, total)));
  });
});

describe("formatCdkdDiff", () => {
  it("値の行_要約に入れない", () => {
    const text = diffOf(CODE.replace(A, "example-secret"), "0 to create, 1 to update, 0 to delete");
    const lines = formatCdkdDiff(parseCdkdDiff(text));
    expect(lines).toEqual(["更新: AWS::Lambda::Function(example-web の App) Code"]);
  });
});
