import { listReleases, type Release, userItems } from "./release-notes.ts";
import { releaseCardPath, releasePagePath } from "./release-path.ts";

/** 共有の文面とカードに出すサービスの名前 */
export const SHARE_BRAND = "もくもく問題集";

/** カード画像の最後の行 */
export const SHARE_CARD_FOOTER = "詳しくはリリースノートを確認ください";

/** X の投稿画面の入口(本文と URL を渡して開く。API のキーは要らない) */
const X_INTENT_URL = "https://x.com/intent/tweet";

/** 共有できる版か: 利用者向けの項目があり、サマリがある。開発者向けだけの版と、サマリのない版は、共有しない。 */
export function isShareable(release: Pick<Release, "items" | "summary">): boolean {
  return userItems(release).length > 0 && (release.summary?.length ?? 0) > 0;
}

/** 版の名前から、共有できる版を返す。ない版、共有できない版は null。 */
export function shareableRelease(version: string): Release | null {
  const release = listReleases().find((r) => r.version === version);
  return release && isShareable(release) ? release : null;
}

/** カードのタイトル */
export function cardTitle(release: Pick<Release, "version">): string {
  return `${SHARE_BRAND} ${release.version} アップデート!`;
}

/** カードの説明(サマリを「・」でつないだ文) */
export function cardDescription(release: Pick<Release, "summary">): string {
  return (release.summary ?? []).map((line) => `・${line}`).join(" ");
}

/** 投稿の本文(URL は含めない。X の投稿画面へ別に渡す) */
export function tweetText(release: Pick<Release, "version" | "summary">): string {
  return [`【${SHARE_BRAND} ${release.version}】`, ...(release.summary ?? []).map((line) => `・${line}`)].join("\n");
}

/** 版ごとの公開ページの絶対 URL */
export function releasePageUrl(origin: string, version: string): string {
  return `${origin}${releasePagePath(version)}`;
}

/** カード画像の絶対 URL */
export function releaseCardUrl(origin: string, version: string): string {
  return `${origin}${releaseCardPath(version)}`;
}

/** X の投稿画面を開く URL。本文と、版ごとの公開ページの URL(カードになる)を渡す。 */
export function tweetIntentUrl(release: Pick<Release, "version" | "summary">, origin: string): string {
  const params = new URLSearchParams({ text: tweetText(release), url: releasePageUrl(origin, release.version) });
  return `${X_INTENT_URL}?${params.toString()}`;
}
