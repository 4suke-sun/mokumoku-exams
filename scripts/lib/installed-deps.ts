/**
 * 入っている依存(node_modules)が、package-lock.json と同じか。違えば、理由を返す(同じなら null)。
 * ビルドは node_modules のものを成果物に入れるので、違うままデプロイすると、指定と違う版が本番に載る。
 * 確認は、scripts/deploy.ts の前提の確認が使う。
 */
interface LockEntry {
  version?: string;
  link?: boolean;
  optional?: boolean;
}

/** 報告に名前を出す件数の上限 */
const SHOWN = 5;

/**
 * `installedVersion` は、ロックファイルの場所(例: `node_modules/next`)に入っている版を返し、入っていなければ null を返す関数。
 * ワークスペースへのリンクは見ない。OS などで入らないことがある任意の依存は、入っているときだけ版を見る。
 */
export function installedDepsProblem(
  lockText: string,
  installedVersion: (path: string) => string | null,
): string | null {
  const { packages = {} } = JSON.parse(lockText) as { packages?: Record<string, LockEntry> };
  const different: string[] = [];
  let checked = 0;
  for (const [path, entry] of Object.entries(packages)) {
    if (!path.includes("node_modules/") || entry.link) continue;
    checked += 1;
    const installed = installedVersion(path);
    if (installed === null ? !entry.optional : installed !== entry.version)
      different.push(path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length));
  }
  if (checked === 0) return "package-lock.json から依存を読めない";
  if (different.length === 0) return null;
  const names = different.slice(0, SHOWN).join("、");
  const rest = different.length > SHOWN ? ` ほか ${different.length - SHOWN} 件` : "";
  return `入っている依存が package-lock.json と違う(${names}${rest})。npm ci で入れ直す`;
}
