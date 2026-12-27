/**
 * いまのブランチが、origin/main をすべて含むか。含まなければ、理由を返す(含めば null)。
 * 検証環境へのデプロイ(scripts/deploy.ts --staging)と、本番に出る差分の下調べ(--preview)が、同じ確認に使う。
 * リモートの main とタグを取得するだけで、作業ツリーとブランチは変えない。
 * `tryGit` は、git の出力を返し、失敗したら null を返す関数。
 */
export function mainRelationProblem(tryGit: (args: string[]) => string | null): string | null {
  if (tryGit(["fetch", "--quiet", "origin", "main", "--tags"]) === null) return "origin/main を取得できない";
  if (tryGit(["merge-base", "--is-ancestor", "origin/main", "HEAD"]) === null)
    return "origin/main の変更を取り込んでいない。取り込んで、検査をやり直してから、検証環境へ出すところからやり直す";
  return null;
}
