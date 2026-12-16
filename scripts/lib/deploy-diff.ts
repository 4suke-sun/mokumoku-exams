/**
 * cdkd の差分の出力(伏せたあとのもの)から、人に聞かずにデプロイを続けてよいかを判定する。副作用のない関数だけを置く。
 * 結果は、スタック名、リソースの種類、論理名、プロパティの名前、件数だけで、値の行は持たない。
 * 読み取れない形は、続けてよいとは判定しない。
 */
import { createHash } from "node:crypto";

export type ChangeAction = "add" | "change" | "remove";

export interface ResourceChange {
  stack: string;
  logicalId: string;
  type: string;
  action: ChangeAction;
  /** 変わるプロパティ。置き換えを伴うものは replace が true */
  properties: { name: string; replace: boolean }[];
}

export interface CdkdDiff {
  /** スタックごとの表示と件数の集計が、読み取った変更と合っている */
  understood: boolean;
  changes: ResourceChange[];
}

// スタックの名前は、伏せた形(`<伏せた値>-web`)でも読む
const STACK = /^Stack (\S+):\s*$/;
const NO_CHANGE = /^✓ No changes detected for stack \S+\s*$/;
const RESOURCE = /^ {2}\[([+~-])\] (\S+) \(([A-Za-z0-9]+::[A-Za-z0-9:@_-]+)\)(.*)$/;
const PROPERTY = /^ {6}- ([A-Za-z0-9_.[\]-]+):(?: \[([^\]]*)\])?/;
const TOTAL = /^(\d+) to create, (\d+) to update, (\d+) to delete\s*$/;
const ACTION: Record<string, ChangeAction> = { "+": "add", "~": "change", "-": "remove" };

export function parseCdkdDiff(masked: string): CdkdDiff {
  const changes: ResourceChange[] = [];
  const total = { add: 0, change: 0, remove: 0 };
  let stack = "";
  let current: ResourceChange | null = null;
  let seen = false;
  let totals = 0;
  let headers = 0;
  let strayResource = false;
  for (const line of masked.split("\n")) {
    const stackName = STACK.exec(line)?.[1];
    if (stackName) {
      stack = stackName;
      headers++;
      current = null;
      seen = true;
      continue;
    }
    if (NO_CHANGE.test(line)) {
      seen = true;
      continue;
    }
    const sum = TOTAL.exec(line);
    if (sum) {
      total.add += Number(sum[1]);
      total.change += Number(sum[2]);
      total.remove += Number(sum[3]);
      totals++;
      continue;
    }
    const resource = RESOURCE.exec(line);
    if (resource) {
      current = {
        stack,
        logicalId: resource[2] ?? "",
        type: resource[3] ?? "",
        action: ACTION[resource[1] ?? ""] ?? "change",
        properties: /replace/i.test(resource[4] ?? "") ? [{ name: "(全体)", replace: true }] : [],
      };
      if (stack === "") strayResource = true;
      changes.push(current);
      continue;
    }
    const property = PROPERTY.exec(line);
    if (property && current)
      current.properties.push({ name: property[1] ?? "", replace: /replace/i.test(property[2] ?? "") });
  }
  const count = (action: ChangeAction) => changes.filter((c) => c.action === action).length;
  const matches = count("add") === total.add && count("change") === total.change && count("remove") === total.remove;
  // 変更の行には、中身(プロパティ)が必ず付く。付かないものは、読み落としとみなす
  const detailed = changes.every((c) => c.action !== "change" || c.properties.length > 0);
  // 変更のあるスタックには、集計の行が 1 つずつ付く。見出しだけなら、出力の形が変わって読めていない
  return { understood: seen && matches && detailed && !strayResource && totals === headers, changes };
}

/** 置き換えると、利用者のデータか、配信のファイルが失われるリソース */
const DATA_TYPES = new Set([
  "AWS::DynamoDB::Table",
  "AWS::DynamoDB::GlobalTable",
  "AWS::Cognito::UserPool",
  "AWS::Cognito::UserPoolClient",
  "AWS::S3::Bucket",
  "AWS::SSM::Parameter",
  "AWS::SecretsManager::Secret",
]);
/** だれが届くかと、どう認証するかを決めるリソース */
const PUBLIC_TYPES = new Set([
  "AWS::CloudFront::Distribution",
  "AWS::CloudFront::OriginAccessControl",
  "AWS::Lambda::Url",
  "AWS::Lambda::Permission",
  "AWS::S3::BucketPolicy",
  "AWS::CloudFront::ResponseHeadersPolicy",
  "AWS::Route53::RecordSet",
  "AWS::Cognito::UserPool",
  "AWS::Cognito::UserPoolClient",
  "AWS::Cognito::UserPoolGroup",
]);
const PUBLIC_PROPERTIES = /^(PublicAccessBlockConfiguration|AccessControl|AuthType|OwnershipControls)\b/;
/** 権限を決めないプロパティ */
const IAM_HARMLESS = new Set(["Tags", "Description"]);

/** 人に聞かずに続けてはいけない理由。空なら続けてよい。値は書かない。 */
export function stopReasons(diff: CdkdDiff): string[] {
  if (!diff.understood) return ["差分の形を解釈できない"];
  const reasons: string[] = [];
  for (const c of diff.changes) {
    const at = `${c.type}(${c.stack} の ${c.logicalId})`;
    if (c.action === "remove") reasons.push(`削除: ${at}`);
    if (DATA_TYPES.has(c.type) && c.properties.some((p) => p.replace)) reasons.push(`データの置き換え: ${at}`);
    if (
      (c.type.startsWith("AWS::IAM::") &&
        (c.action === "add" || c.properties.some((p) => !IAM_HARMLESS.has(p.name)))) ||
      // 使うロールの差し替えも、権限の変更になる
      (c.action === "change" && c.properties.some((p) => p.name === "Role"))
    )
      reasons.push(`IAM の変更: ${at}`);
    if (
      c.action !== "remove" &&
      ((PUBLIC_TYPES.has(c.type) && (c.action === "add" || c.properties.some((p) => p.name !== "Tags"))) ||
        c.properties.some((p) => PUBLIC_PROPERTIES.test(p.name)))
    )
      reasons.push(`公開か認証の設定の変更: ${at}`);
  }
  return reasons;
}

const ASSET_HASH = /\b[0-9a-f]{64}\b/g;

/**
 * 承認した差分と、本番へ出す直前の差分が同じかを比べるためのハッシュ。
 * アセットのハッシュはビルドのたびに変わるので除く(中身が同じことは、コミットの内容の一致で確かめる)。
 * 差分の表示のほかの行(npm の表示や、値の解決の知らせ)も除く。
 */
export function comparableDiffHash(masked: string): string {
  const lines = masked.split("\n");
  const start = lines.findIndex((l) => STACK.test(l) || NO_CHANGE.test(l));
  const body = (start < 0 ? lines : lines.slice(start)).map((l) => l.replace(ASSET_HASH, "<アセット>").trimEnd());
  return createHash("sha256").update(body.join("\n").trim()).digest("hex");
}

const ACTION_LABEL: Record<ChangeAction, string> = { add: "作成", change: "更新", remove: "削除" };

export function formatCdkdDiff(diff: CdkdDiff): string[] {
  if (!diff.understood) return ["差分の形を解釈できなかった。伏せた全文を読む"];
  if (diff.changes.length === 0) return ["変更のあるリソース: なし"];
  return diff.changes.map((c) => {
    const names = c.properties.map((p) => `${p.name}${p.replace ? "(置き換え)" : ""}`).join("、");
    return `${ACTION_LABEL[c.action]}: ${c.type}(${c.stack} の ${c.logicalId})${names ? ` ${names}` : ""}`;
  });
}
