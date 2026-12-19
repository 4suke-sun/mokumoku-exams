/**
 * data/release-notes.json の検証と、リリースノートとタグ(vX.Y.Z)の 1:1 の対応の検査。
 * 純粋な関数にして単体テストする(読み込みと git の呼び出しは scripts/check-release-notes.ts)。
 * 報告には本文を載せず、場所(releases[i] など)と種類だけを返す。
 */

export interface ReleaseItem {
  type: string;
  text: string;
}

export interface Release {
  version: string;
  date: string;
  title: string;
  items: ReleaseItem[];
  /** X で共有するときのサマリ(1〜`MAX_SUMMARY_COUNT` 件、1 件は `MAX_SUMMARY_LENGTH` 文字以内)。任意 */
  summary?: string[];
}

/** 項目の種類: feat(機能)、fix(修正)、docs(文書)、dev(開発者向け)。 */
export const ITEM_TYPES = ["feat", "fix", "docs", "dev"] as const;

/**
 * 利用者向けの種類。アプリのリリースノートの画面は、この種類の項目だけを出す。
 * `dev` は、GitHub の Release の本文にだけ出す(書き方の基準は CONTRIBUTING.md の「リリースノートの書き方」)。
 */
export const USER_ITEM_TYPES = ["feat", "fix", "docs"] as const;

export function isUserFacingItem(item: { type: string }): boolean {
  return (USER_ITEM_TYPES as readonly string[]).includes(item.type);
}

/** 書き方の検査(checkWritingStyle)の対象は、この版より新しいエントリ。これ以前のエントリは書き直さない。 */
export const WRITING_STYLE_SINCE = "v0.85.1";
/** 版のタイトルの文字数の上限 */
export const MAX_TITLE_LENGTH = 80;
/** 項目の文字数の上限(種類によらない) */
export const MAX_ITEM_LENGTH = 200;

/** 共有のサマリの件数の上限(カード画像と投稿の本文に収めるため) */
export const MAX_SUMMARY_COUNT = 3;
/** 共有のサマリ 1 件の文字数の上限(全角 30 文字) */
export const MAX_SUMMARY_LENGTH = 30;
/** この版以降で、利用者向けの項目がある版は、サマリ(`summary`)を書く。これより前の版は、書かなくてよい。 */
export const SUMMARY_REQUIRED_SINCE = "v0.96.0";

/**
 * 共有のカード画像のフォント(`packages/app/src/assets/fonts/NotoSansJP-Bold.subset.woff`)に入る文字の範囲。
 * ASCII の表示文字、CJK の記号、ひらがな・カタカナ、全角・半角の英数字と記号、JIS X 0208 の漢字(第 1・第 2 水準)。
 * フォントを作り直すときは、同じ範囲で作る(`packages/app/src/assets/fonts/README.md`)。
 */
const JIS_KANJI = (() => {
  const decoder = new TextDecoder("euc-jp", { fatal: true });
  const chars = new Set<string>();
  for (let hi = 0xb0; hi <= 0xf4; hi++) {
    for (let lo = 0xa1; lo <= 0xfe; lo++) {
      try {
        chars.add(decoder.decode(Uint8Array.of(hi, lo)));
      } catch {
        // 割り当てのない区点
      }
    }
  }
  return chars;
})();

export function isCardGlyph(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x20 && code <= 0x7e) ||
    (code >= 0x3000 && code <= 0x30ff) ||
    (code >= 0xff01 && code <= 0xff5e) ||
    (code >= 0xff61 && code <= 0xff9f) ||
    JIS_KANJI.has(char)
  );
}

/** 利用者向けの項目に書かない内部の語の形(報告には種類の名前だけを出す)。 */
const INTERNAL_TERMS: { name: string; pattern: RegExp }[] = [
  { name: "コードの書式(`)", pattern: /`/ },
  // 拡張子は、製品名(Next.js、Node.js など)と紛れる js を外す。
  {
    name: "ファイル名・パス",
    pattern:
      /[\w.-]+\.(?:ts|tsx|json|jsonl|md|ya?ml|css|sh)\b|(?:^|[^\w.])(?:scripts|packages|docs|data|\.claude|\.github)\//,
  },
  { name: "コマンド(npm run など)", pattern: /\b(?:npm|npx|node|git|gh)\s+[a-z-]/ },
  { name: "検査・スクリプトの名前(check: など)", pattern: /\b(?:check|validate|test|build):[a-z]/ },
  { name: "Issue・PR の番号", pattern: /(?:^|[^\w&])#\d+/ },
];

// 先頭ゼロは認めない(v01.2.3 と v1.2.3 を別の版として扱ってしまうため)。桁数にも上限を付ける。
const VERSION = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isVersion(value: string): boolean {
  return VERSION.test(value);
}

/** vX.Y.Z を [X, Y, Z] にする。形式が違えば null。 */
export function parseVersion(value: string): [number, number, number] | null {
  const m = VERSION.exec(value);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** a が b より新しければ正、古ければ負、同じなら 0。 */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRealDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** 共有のサマリ(任意の項目)の検査。件数、型、文字数と、利用者向けの項目がある版だけに書けること。報告は場所と種類だけ。 */
function validateSummary(summary: unknown, at: string, items: unknown[], errors: string[]): void {
  if (!Array.isArray(summary) || summary.length < 1 || summary.length > MAX_SUMMARY_COUNT) {
    errors.push(`${at}: 1〜${MAX_SUMMARY_COUNT} 件の配列ではありません`);
    return;
  }
  summary.forEach((line: unknown, k: number) => {
    const lineAt = `${at}[${k}]`;
    if (typeof line !== "string" || line.trim() === "") {
      errors.push(`${lineAt}: 空か、文字列ではありません`);
    } else if ([...line].length > MAX_SUMMARY_LENGTH) {
      errors.push(`${lineAt}: ${MAX_SUMMARY_LENGTH} 文字を超えています`);
    } else if (/\r|\n/.test(line)) {
      errors.push(`${lineAt}: 改行を含んでいます`);
    } else if ([...line].some((char) => !isCardGlyph(char))) {
      errors.push(`${lineAt}: カード画像のフォントにない文字があります`);
    }
  });
  const hasUserItem = items.some(
    (item) => isRecord(item) && typeof item.type === "string" && isUserFacingItem({ type: item.type }),
  );
  if (!hasUserItem) errors.push(`${at}: 利用者向けの項目がない版には書けません`);
}

/**
 * release-notes.json の構造を検証する。返すのは、問題の場所と種類(本文は載せない)。
 * 新しい版が先頭で、版は重複せず、新しい順に並んでいること。
 */
export function validateReleaseNotes(data: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(data) || !Array.isArray(data.releases)) {
    return ["releases の配列がありません"];
  }
  if (data.releases.length === 0) errors.push("releases が空です");

  const seen = new Set<string>();
  let previous: string | null = null;
  data.releases.forEach((release: unknown, i: number) => {
    const at = `releases[${i}]`;
    if (!isRecord(release)) {
      errors.push(`${at}: オブジェクトではありません`);
      return;
    }
    const { version, date, title, items } = release;

    if (typeof version !== "string" || !isVersion(version)) {
      errors.push(`${at}.version: vX.Y.Z の形式ではありません`);
    } else {
      if (seen.has(version)) errors.push(`${at}.version: 版が重複しています`);
      seen.add(version);
      if (previous !== null && compareVersions(previous, version) <= 0) {
        errors.push(`${at}.version: 新しい順に並んでいません`);
      }
      previous = version;
    }
    if (typeof date !== "string" || !isRealDate(date)) {
      errors.push(`${at}.date: YYYY-MM-DD の実在する日付ではありません`);
    }
    if (typeof title !== "string" || title.trim() === "") {
      errors.push(`${at}.title: 空です`);
    }
    if (!Array.isArray(items) || items.length === 0) {
      errors.push(`${at}.items: 1 件以上の配列ではありません`);
      return;
    }
    items.forEach((item: unknown, j: number) => {
      const itemAt = `${at}.items[${j}]`;
      if (!isRecord(item)) {
        errors.push(`${itemAt}: オブジェクトではありません`);
        return;
      }
      if (typeof item.type !== "string" || !(ITEM_TYPES as readonly string[]).includes(item.type)) {
        errors.push(`${itemAt}.type: ${ITEM_TYPES.join(" / ")} のいずれかではありません`);
      }
      if (typeof item.text !== "string" || item.text.trim() === "") {
        errors.push(`${itemAt}.text: 空です`);
      }
    });
    if (release.summary !== undefined) validateSummary(release.summary, `${at}.summary`, items, errors);
  });
  return errors;
}

/**
 * タグとの 1:1 の対応を検査する。
 * - `v` で始まるタグは、vX.Y.Z の形式にする(それ以外の `v` 始まりは、形式の誤りとして止める。`v` 以外で始まるタグは対象外)
 * - すべてのタグに、対応するリリースノートのエントリがある
 * - 最新のエントリ以外は、すべてタグがある(最新のエントリは、タグを切る前でもよい)
 */
export function checkTagCorrespondence(releases: Release[], tags: string[]): string[] {
  const errors: string[] = [];
  const versions = new Set(releases.map((r) => r.version));
  const tagSet = new Set(tags.filter(isVersion));

  for (const tag of tags.filter((t) => t.startsWith("v") && !isVersion(t))) {
    errors.push(`タグ ${tag} は vX.Y.Z の形式ではありません`);
  }
  for (const tag of [...tagSet].sort(compareVersions)) {
    if (!versions.has(tag)) errors.push(`タグ ${tag} に対応するリリースノートのエントリがありません`);
  }
  releases.forEach((release, i) => {
    if (i > 0 && !tagSet.has(release.version)) {
      errors.push(`リリースノートの ${release.version} に対応するタグがありません`);
    }
  });
  return errors;
}

/** タグを切るときの検査: そのタグに対応するエントリがあること。 */
export function checkTagHasEntry(releases: Release[], tag: string): string[] {
  if (!isVersion(tag)) return [`タグ ${tag} は vX.Y.Z の形式ではありません`];
  return releases.some((r) => r.version === tag) ? [] : [`タグ ${tag} に対応するリリースノートのエントリがありません`];
}

/**
 * 書き方の基準のうち、機械で守れるものの検査(WRITING_STYLE_SINCE より新しいエントリが対象)。
 * - 版のタイトルは MAX_TITLE_LENGTH 文字以下、項目は MAX_ITEM_LENGTH 文字以下
 * - 利用者向けの項目(feat・fix・docs)に、内部の語(INTERNAL_TERMS)を書かない
 * 構造の検査(validateReleaseNotes)を通ったあとに呼ぶ。報告は場所と種類だけ。
 */
export function checkWritingStyle(releases: Release[]): string[] {
  const errors: string[] = [];
  releases.forEach((release, i) => {
    if (compareVersions(release.version, WRITING_STYLE_SINCE) <= 0) return;
    const at = `releases[${i}]`;
    if ([...release.title].length > MAX_TITLE_LENGTH) {
      errors.push(`${at}.title: ${MAX_TITLE_LENGTH} 文字を超えています`);
    }
    if (
      compareVersions(release.version, SUMMARY_REQUIRED_SINCE) >= 0 &&
      release.items.some(isUserFacingItem) &&
      !release.summary
    ) {
      errors.push(`${at}.summary: 利用者向けの項目がある版に、サマリがありません`);
    }
    release.summary?.forEach((line, k) => {
      for (const term of INTERNAL_TERMS) {
        if (term.pattern.test(line)) errors.push(`${at}.summary[${k}]: サマリに、内部の語(${term.name})があります`);
      }
    });
    release.items.forEach((item, j) => {
      const itemAt = `${at}.items[${j}]`;
      if ([...item.text].length > MAX_ITEM_LENGTH) {
        errors.push(`${itemAt}.text: ${MAX_ITEM_LENGTH} 文字を超えています`);
      }
      if (!isUserFacingItem(item)) return;
      for (const term of INTERNAL_TERMS) {
        if (term.pattern.test(item.text))
          errors.push(`${itemAt}.text: 利用者向けの項目に、内部の語(${term.name})があります`);
      }
    });
  });
  return errors;
}

/** GitHub のリリース本文(Markdown)を作る。開発(`dev`)を含む、すべての項目を出す(画面と違い、リポジトリを読む人向け)。 */
export function formatRelease(release: Release): string {
  const labels: Record<string, string> = { feat: "機能", fix: "修正", docs: "文書", dev: "開発" };
  const lines = [`${release.title}`, ""];
  for (const item of release.items) {
    lines.push(`- ${labels[item.type] ?? item.type}: ${item.text}`);
  }
  return `${lines.join("\n")}\n`;
}
