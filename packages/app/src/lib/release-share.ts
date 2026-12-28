import { listReleases, type Release, userItems } from "./release-notes.ts";
import { releaseCardPath, releasePagePath } from "./release-path.ts";

/** 共有の文面とカードに出すサービスの名前 */
export const SHARE_BRAND = "もくもく問題集";

/** カード画像の最後の行 */
export const SHARE_CARD_FOOTER = "詳しくはリリースノートを確認ください";

/** 投稿の最後の行に置くハッシュタグ */
const SHARE_HASHTAG = `#${SHARE_BRAND}`;

/** X の投稿画面の入口(本文を渡して開く。API のキーは要らない) */
const X_INTENT_URL = "https://x.com/intent/tweet";

/** 共有できるバージョンか: 利用者向けの項目があり、サマリがある。開発者向けだけのバージョンと、サマリのないバージョンは、共有しない。 */
export function isShareable(release: Pick<Release, "items" | "summary">): boolean {
  return userItems(release).length > 0 && (release.summary?.length ?? 0) > 0;
}

/** バージョンの名前から、共有できるバージョンを返す。ないバージョン、共有できないバージョンは null。 */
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

/** CloudFront の既定のドメイン。独自ドメインを使わない環境(検証環境など)の配信のドメイン */
const DEFAULT_DISTRIBUTION_HOST = /\.cloudfront\.net$/i;

/** 共有の URL の起点。起点がない環境と、CloudFront の既定のドメインで配る環境は null(「X で共有」を出さない)。 */
export function shareOriginOf(origin: string | null): string | null {
  return origin && !DEFAULT_DISTRIBUTION_HOST.test(new URL(origin).hostname) ? origin : null;
}

/** バージョンごとの公開ページの絶対 URL */
export function releasePageUrl(origin: string, version: string): string {
  return `${origin}${releasePagePath(version)}`;
}

/** カード画像の絶対 URL */
export function releaseCardUrl(origin: string, version: string): string {
  return `${origin}${releaseCardPath(version)}`;
}

/** 投稿の本文。見出し、サマリの箇条書き、公開ページの URL を 1 行ずつ並べ、空行をはさんでハッシュタグを最後に置く。 */
export function tweetText(release: Pick<Release, "version" | "summary">, origin: string): string {
  return [
    `【${SHARE_BRAND} ${release.version}】`,
    ...(release.summary ?? []).map((line) => `・${line}`),
    releasePageUrl(origin, release.version),
    "",
    SHARE_HASHTAG,
  ].join("\n");
}

/** X の投稿画面を開く URL。公開ページの URL(カードになる)は本文に含める。別に渡すと、X が本文の最後の行の横につなぐ。 */
export function tweetIntentUrl(release: Pick<Release, "version" | "summary">, origin: string): string {
  const params = new URLSearchParams({ text: tweetText(release, origin) });
  return `${X_INTENT_URL}?${params.toString()}`;
}
