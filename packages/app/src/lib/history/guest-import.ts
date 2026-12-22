import { requestJson } from "@/lib/api/client.ts";
import {
  clearResults,
  GUEST_OWNER,
  type KeyValueStore,
  loadResults,
  loadSectionProgress,
  loadSession,
  loadStageProgress,
  mergeSectionProgress,
  type RecordKind,
  recordedExamCodes,
  recordKey,
  removeOwnerRecords,
  removeResult,
  saveSectionProgress,
} from "@/lib/storage.ts";
import { fetchGoal } from "./client.ts";
import { guestBookmarks, guestGoal, guestNotebook, removeGuestEntry, setGuestBookmark, setGuestGoal } from "./guest.ts";

// ログインしたあとに、この端末のゲストの記録を、アカウントへ取り込む処理。規則は docs/app/specs/guest.md の「取り込みの規則」。

type Enumerable = Pick<Storage, "length" | "key" | "removeItem">;

/** 端末に残っている、取り込めるゲストの記録の件数 */
export type GuestSummary = {
  results: number;
  bookmarks: number;
  /** 完了した、体系ノートの節 */
  entries: number;
  /** セクションの進捗・段階の到達・出題の途中・目標日(資格ごとに、それぞれ 1 件) */
  others: number;
};

const has = (store: KeyValueStore, kind: RecordKind, examCode: string) => {
  switch (kind) {
    case "sections":
      return Object.keys(loadSectionProgress(store, examCode).best).length > 0;
    case "stages":
      return Object.keys(loadStageProgress(store, examCode).passed).length > 0;
    case "session":
      return loadSession(store, examCode) !== null;
    default:
      return guestGoal(store, examCode) !== null;
  }
};

export function summarizeGuest(storage: Pick<Storage, "length" | "key">, store: KeyValueStore): GuestSummary {
  const summary: GuestSummary = { results: 0, bookmarks: 0, entries: 0, others: 0 };
  for (const code of recordedExamCodes(storage, GUEST_OWNER)) {
    summary.results += loadResults(store, code).length;
    summary.bookmarks += guestBookmarks(store, code).length;
    summary.entries += guestNotebook(store, code).length;
    summary.others += (["sections", "stages", "session", "goal"] as const).filter((k) => has(store, k, code)).length;
  }
  return summary;
}

export const guestTotal = (s: GuestSummary) => s.results + s.bookmarks + s.entries + s.others;

/** 案内に出す件数。例: 「結果 3 件、ブックマーク 5 件」 */
export function describeGuest(s: GuestSummary): string {
  return [
    ["結果", s.results],
    ["ブックマーク", s.bookmarks],
    ["体系ノートの完了", s.entries],
    ["そのほかの進み具合", s.others],
  ]
    .filter(([, n]) => n !== 0)
    .map(([name, n]) => `${name} ${n} 件`)
    .join("、");
}

/** 取り込みを止める合図(通信の失敗、保存の失敗、アカウントの切り替わり) */
class Stopped extends Error {}

const must = (ok: boolean) => {
  if (!ok) throw new Stopped();
};

/**
 * アカウントへ送る(送り先は、ゲストの切り替えを通さずに、必ずサーバーにする)。通信やサーバーの失敗なら、取り込みを止める。
 * サーバーが受け付けない内容(送り直しても通らない)なら false を返し、呼び出し側が先へ進む。
 */
async function send(path: string, method: "POST" | "PUT", body: unknown): Promise<boolean> {
  const response = await requestJson(path, { method, body });
  if (response.ok) return true;
  if (response.status === 400 || response.status === 413) return false;
  throw new Stopped();
}

/**
 * ゲストの記録を、ログイン中のアカウントへ取り込む。すべて取り込めたら true。
 * 送れた記録は 1 件ごとに端末から消すので、途中で止まっても、もう一度呼べば続きから進む。
 * 復習プール・解答回数・日ごとの学習量は送らない(サーバーが、送った結果から作り直す)。
 *
 * - `guest`: ゲストの記録の保存先。`account`: いまのアカウントの、端末の保存先。
 * - `isCurrent`: 取り込みを始めたときのアカウントのままか。変わったら、そこで止める。
 */
export async function importGuest(
  storage: Enumerable,
  guest: KeyValueStore,
  account: KeyValueStore,
  isCurrent: () => boolean,
): Promise<boolean> {
  try {
    for (const code of recordedExamCodes(storage, GUEST_OWNER)) await importExam(code, guest, account, isCurrent);
  } catch (error) {
    if (error instanceof Stopped) return false;
    throw error;
  }
  if (guestTotal(summarizeGuest(storage, guest)) > 0) return false;
  removeOwnerRecords(storage, GUEST_OWNER);
  return true;
}

async function importExam(
  code: string,
  guest: KeyValueStore,
  account: KeyValueStore,
  isCurrent: () => boolean,
): Promise<void> {
  // 古い順に送る(復習プールの連続正解を、解いた順に数えるため)
  for (const result of loadResults(guest, code).reverse()) {
    must(isCurrent());
    // 受け付けられない結果は、端末に残して先へ進む(残りの件数に出る)
    if (await send("/api/history/results", "POST", result)) must(removeResult(guest, result));
  }
  if (loadResults(guest, code).length === 0) clearResults(guest, code);

  // ブックマークと節の完了は、受け付けられなければ、いまのデータにない問題か節なので、端末からも消す
  for (const questionId of guestBookmarks(guest, code)) {
    must(isCurrent());
    await send("/api/history/bookmarks", "PUT", { examCode: code, questionId, bookmarked: true });
    must(setGuestBookmark(guest, code, questionId, false));
  }

  // アカウントにすでにある節は、サーバーが最初の時刻を残す
  for (const { unit, entry } of guestNotebook(guest, code)) {
    must(isCurrent());
    await send("/api/history/notebook", "PUT", { examCode: code, unit, entry });
    must(removeGuestEntry(guest, code, unit, entry));
  }

  if (has(guest, "sections", code)) {
    must(isCurrent());
    const progress = loadSectionProgress(guest, code);
    if (await send("/api/history/sections", "PUT", progress)) {
      must(isCurrent());
      must(saveSectionProgress(account, mergeSectionProgress(loadSectionProgress(account, code), progress)));
      guest.removeItem(recordKey("sections", code));
    }
  }

  for (const kind of ["stages", "session"] as const) {
    must(isCurrent());
    move(kind, code, guest, account);
  }

  const goal = guestGoal(guest, code);
  if (goal !== null) {
    must(isCurrent());
    const current = await fetchGoal(code);
    must(current !== null && isCurrent());
    if (current?.date === null) await send("/api/history/goal", "PUT", { examCode: code, date: goal });
    must(setGuestGoal(guest, code, null));
  }
}

/** この端末にだけある記録を移す。アカウントの側に、同じ資格の記録があるときは、それを残して、ゲストの記録を消す */
function move(kind: "stages" | "session", code: string, guest: KeyValueStore, account: KeyValueStore): void {
  if (!has(guest, kind, code)) return;
  const key = recordKey(kind, code);
  const raw = guest.getItem(key);
  if (raw !== null && !has(account, kind, code)) {
    try {
      account.setItem(key, raw);
    } catch {
      throw new Stopped();
    }
  }
  guest.removeItem(key);
}
