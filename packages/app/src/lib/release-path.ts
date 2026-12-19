/**
 * 版ごとの公開ページ(`/release-notes/<版>`)と、共有のカード画像(`/release-notes/<版>/card`)の経路。
 * ログインなしで開ける経路の判定(入口の `proxy`)が読むので、ほかの処理を読み込まない小さなファイルにする。
 * 版の形は、`scripts/lib/release-notes-check.ts` の `isVersion` と同じ(先頭ゼロを認めず、桁数に上限がある)。
 */
const VERSION_SOURCE = "v(?:0|[1-9]\\d{0,5})\\.(?:0|[1-9]\\d{0,5})\\.(?:0|[1-9]\\d{0,5})";
const VERSION = new RegExp(`^${VERSION_SOURCE}$`);
const RELEASE_PATH = new RegExp(`^/release-notes/${VERSION_SOURCE}(?:/card)?$`);

/** `vX.Y.Z` の形か */
export function isReleaseVersion(value: string): boolean {
  return VERSION.test(value);
}

/** 版ごとの公開ページの経路 */
export function releasePagePath(version: string): string {
  return `/release-notes/${version}`;
}

/** 共有のカード画像の経路 */
export function releaseCardPath(version: string): string {
  return `${releasePagePath(version)}/card`;
}

/** 版ごとの公開ページか、そのカード画像の経路か(末尾のスラッシュや符号化された文字は認めない) */
export function isReleaseSharePath(pathname: string): boolean {
  return RELEASE_PATH.test(pathname);
}
