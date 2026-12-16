/**
 * コマンドの出力(デプロイと、デプロイ前の差分など)から、値を伏せる。伏せるのは次のものだけで、ほかの形は伏せない。
 * - コミット・push・PR の検査と同じ正規表現(認証情報、環境固有の値、個人情報)と、許可されていないメールアドレス。
 *   ホームの下のパスは、名前の部分だけでなく、続くパスの残り(空白・引用符・括弧・カンマ・セミコロンか行末まで)も含めて全体を伏せる
 * - 検査にはなく、ここでだけ伏せる形(数字だけの 12 桁。アカウント ID が前後の文脈なしで出る形)
 * - デプロイの出力の `Outputs:` の節の行(行頭の空白のあとに `<スタック名>.<出力名> = <値>`)の値。
 *   出力名や値の形で選ばず、値をすべて伏せる(クライアント ID など、キーの名前なしで出る値を取りこぼさないため)
 * - 渡された値(.env の値と、拒否リストの語。大文字小文字は区別しない)
 * 伏せたあとも、上のどれかに掛かる行は、表示しない(通過した行だけを出す)。
 * 純粋な関数だけを置く(標準入出力、.env と拒否リストの読み込みは scripts/mask-output.ts)。
 */
import {
  disallowedEmails,
  ENV_INFO_PATTERNS,
  PII_CONTENT_PATTERNS,
  SECRET_CONTENT_PATTERNS,
} from "./pr-secrets-check.ts";

export const MASK = "<伏せた値>";
/** .env の値のうち、これより短いものは伏せない(短い値は、ほかの語と区別できない) */
export const MIN_ENV_VALUE = 4;

const PATTERNS: RegExp[] = [
  ...[...SECRET_CONTENT_PATTERNS, ...ENV_INFO_PATTERNS, ...PII_CONTENT_PATTERNS].map((p) => p.re),
  /\b\d{12}\b/,
];
// ホームの下のパスは、名前の部分(検査の正規表現)だけでなく、続くパスの残りも含めて全体を伏せる。
// 終わりは、空白・引用符・括弧・カンマ・セミコロンか行末(空白を含むパスは、空白の前までを伏せ、残りは検査で見る)。
const HOME_NAME = PII_CONTENT_PATTERNS.find((p) => p.name === "ローカルのユーザーディレクトリのパス")?.re;
if (!HOME_NAME) throw new Error("ローカルのユーザーディレクトリのパスの正規表現が見つかりません");
const HOME_PATH = new RegExp(`${HOME_NAME.source}[^\\s"'\`()<>\\[\\]{},;]*`, "g");
// デプロイの出力の `Outputs:` の節の行。1 行ずつ処理し、節の状態を持たないので、行の形で見分ける。
// 行頭の空白、スタック名(英字で始まり、英数字とハイフン)、ドット、出力名(英数字)、` = `、値の順。
// 値は、空や先頭の空白、行区切りの文字を含め、` = ` のあとの全体を伏せる
const STACK_OUTPUT = /^(\s+[A-Za-z][A-Za-z0-9-]*\.[A-Za-z0-9]+ = )[\s\S]*$/;
// 端末の色などの制御の並び。値の途中に入ると、どの形にも一致しなくなるので、照合の前に除く
// biome-ignore lint/suspicious/noControlCharactersInRegex: 制御の並びそのものを除くため
const ANSI_ESCAPE = /\u001b\[[0-9;?]*[A-Za-z]/g;

/** .env の変数の値から、伏せる値を選ぶ。空・短い値・プレースホルダー(<...>)は除く */
export function envValues(env: Record<string, string>): string[] {
  return Object.values(env)
    .map((v) => v.trim())
    .filter((v) => v.length >= MIN_ENV_VALUE && !/^<[^>]*>$/.test(v));
}

/** 伏せる値をまとめる。重複を除き、長い順に並べる(部分一致で、短い値が先に伏せないよう) */
export function maskValues(...lists: readonly string[][]): string[] {
  const values = lists.flat().filter((v) => v !== "");
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 正規表現か、許可されていないメールアドレスか、伏せる値に、まだ掛かるか */
function leaks(text: string, values: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return (
    PATTERNS.some((re) => re.test(text)) ||
    disallowedEmails(text).length > 0 ||
    values.some((v) => lower.includes(v.toLowerCase()))
  );
}

/** 1 行を伏せる。伏せたあとも検査に掛かれば leaked */
export function maskLine(line: string, values: readonly string[]): { text: string; masked: boolean; leaked: boolean } {
  const plain = line.replace(ANSI_ESCAPE, "");
  // ホームの下のパスは、全体を先に伏せる(検査の正規表現は名前の部分だけに一致し、後半が残るため)
  let text = plain.replace(HOME_PATH, MASK);
  // デプロイの出力の値は、形で選ばず、すべて伏せる
  text = text.replace(STACK_OUTPUT, `$1${MASK}`);
  // 正規表現は、元の行に先に掛ける。値を先に置き換えると、正規表現が要る前後の文脈(ARN の中のリージョンなど)が崩れる
  for (const re of PATTERNS) text = text.replace(new RegExp(re.source, `${re.flags.replace("g", "")}g`), MASK);
  for (const email of disallowedEmails(text)) text = text.split(email).join(MASK);
  for (const value of values) text = text.replace(new RegExp(escapeRegExp(value), "gi"), MASK);
  return { text, masked: text !== plain, leaked: leaks(text, values) };
}
