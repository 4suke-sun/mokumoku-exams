import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * テストで使う一時のリポジトリを、最初の 1 回だけ git で組み立て、2 回目からは写しを返す。
 * git の子プロセスを起動する回数を減らし、負荷の高い端末でテストが上限の時間を超えないようにする。
 * 返す置き場は毎回別なので、テストが中身を変えても、ほかのテストに影響しない。
 */
export function repoTemplates(prefix: string): (key: string, build: (dir: string) => void) => string {
  const templates = new Map<string, string>();
  return (key, build) => {
    let template = templates.get(key);
    if (template === undefined) {
      template = mkdtempSync(join(tmpdir(), `${prefix}template-`));
      build(template);
      templates.set(key, template);
    }
    const dir = mkdtempSync(join(tmpdir(), prefix));
    cpSync(template, dir, { recursive: true, preserveTimestamps: true });
    return dir;
  };
}
