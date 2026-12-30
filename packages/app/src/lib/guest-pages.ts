import { CODE_DRILL_ID, EXAM_CODE } from "@mokumoku-exams/data-schema/exam-data/shape";

/**
 * ゲスト(ログインしていない利用者)が開ける画面。入口の `proxy` と、ログインのあとの取り込みの案内が読む。
 * 一覧にない画面は、ログインが要る。検索エンジンに案内する画面(`guard.ts` の `PUBLIC_PAGE_PATHS`)とは別に持つ。
 */
type Segment = string | RegExp;

/** 中分類・見出し・単元・分野の ID(英小文字で始まる、英小文字・数字・ハイフン) */
const SLUG = /^[a-z][a-z0-9-]{0,63}$/;

const inExam = (...rest: Segment[]): Segment[] => ["exams", EXAM_CODE, ...rest];

const GUEST_PAGES: readonly (readonly Segment[])[] = [
  [],
  ["achievements"],
  ["review"],
  ["bookmarks"],
  ["exams"],
  inExam(),
  inExam("info"),
  inExam("play"),
  inExam("result"),
  inExam("sections"),
  inExam("dashboard"),
  inExam("cards"),
  inExam("study"),
  inExam("study", SLUG),
  inExam("study", "domains", SLUG),
  inExam("notebook"),
  inExam("notebook", SLUG),
  inExam("notebook", SLUG, SLUG),
  inExam("code-drill"),
  inExam("code-drill", CODE_DRILL_ID),
];

/** ゲストが開ける画面か。階層ごとに、名前か ID の形と照合する。末尾のスラッシュや、空の階層を含む経路は開かない */
export function isGuestPage(pathname: string): boolean {
  if (!pathname.startsWith("/")) return false;
  const segments = pathname === "/" ? [] : pathname.slice(1).split("/");
  return GUEST_PAGES.some(
    (page) =>
      page.length === segments.length &&
      page.every((expected, i) => {
        const actual = segments[i] ?? "";
        return typeof expected === "string" ? expected === actual : expected.test(actual);
      }),
  );
}
