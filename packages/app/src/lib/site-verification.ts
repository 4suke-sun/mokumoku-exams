/**
 * Google Search Console の所有権の確認(HTML ファイル)。ファイル名はサイトごとの値なので、ファイルは置かず、
 * 環境変数 `GOOGLE_SITE_VERIFICATION` の名前で、中身を返す。
 */
const FILE_NAME = /^google[0-9a-f]{1,64}\.html$/;

/** その経路が確認のファイルなら中身を返す。違う経路、未設定、名前の形が違う値では null */
export function siteVerificationBody(pathname: string, fileName: string | undefined): string | null {
  if (!fileName || !FILE_NAME.test(fileName) || pathname !== `/${fileName}`) return null;
  return `google-site-verification: ${fileName}`;
}
