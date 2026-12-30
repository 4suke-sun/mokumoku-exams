// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as client from "@/lib/history/client.ts";
import type { GradableQuestion } from "@/lib/quiz.ts";
import {
  browserStore,
  GUEST_OWNER,
  loadSession,
  loadStageProgress,
  type Result,
  saveSectionCheck,
  saveSession,
  saveStageCheck,
  setStorageOwner,
} from "@/lib/storage.ts";
import { TEST_OWNER } from "@/test/setup.ts";
import { GuestImport } from "./guest-import.tsx";
import { GuestNotice } from "./guest-notice.tsx";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const EXAM = "EX-SMP-XX";
const ID = "SAMPLE-0001";
const questions: GradableQuestion[] = [{ questionId: ID, questionType: "single", correctAnswers: ["A"] }];
const result = (finishedAt: string): Result => ({ examCode: EXAM, questionIds: [ID], answers: {}, finishedAt });
const session = (index: number) => ({
  examCode: EXAM,
  questionIds: [ID],
  answers: {},
  index,
  startedAt: "2026-12-01T00:00:00.000Z",
});
const OLD = "2026-12-01T00:00:00.000Z";
const NEW = "2026-12-02T00:00:00.000Z";

type Call = { path: string; method: string; body: unknown };
let calls: Call[];
/** 経路ごとの応答の状態。書かなければ 200 */
let statuses: Record<string, number>;
let onCall: (call: Call) => void;

/** ゲストとして記録を残してから、ログインした状態にする */
async function leaveGuestRecords() {
  setStorageOwner(GUEST_OWNER);
  await client.postServerResult(result(OLD), questions);
  await client.postServerResult(result(NEW), questions);
  await client.putBookmark(EXAM, ID, true);
  await client.putNotebookEntry(EXAM, "domain1-1", "first");
  await client.putGoal(EXAM, "2027-01-31");
  saveSectionCheck(browserStore(), EXAM, 0, { correct: 5, total: 5, finishedAt: OLD });
  saveStageCheck(browserStore(), EXAM, { unitId: "unit-a", order: 1, percent: 100, passed: true, finishedAt: OLD });
  saveSession(browserStore(), session(0));
  setStorageOwner(TEST_OWNER);
}

const guestKeys = () => Object.keys(localStorage).filter((key) => key.startsWith("mokumoku:v1:guest:"));
const sent = (path: string) => calls.filter((c) => c.path === path && c.method !== "GET").map((c) => c.body);
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  localStorage.clear();
  pathname = "/";
  calls = [];
  statuses = {};
  onCall = () => {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const path = url.split("?")[0] ?? "";
      const call = { path, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      onCall(call);
      const status = statuses[path] ?? 200;
      const body = path === "/api/history/goal" ? { date: null } : {};
      return { ok: status < 400, status, json: async () => body };
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const mounted = vi.fn();
function Child() {
  useEffect(() => {
    mounted();
  }, []);
  return null;
}

const show = () => render(<GuestImport>本文</GuestImport>);

describe("ゲストの記録の取り込みの案内", () => {
  it("ゲストの記録がある状態でログインする_件数を示して聞き_押すまでは何も送らない", async () => {
    await leaveGuestRecords();
    show();
    expect(
      await screen.findByText(/結果 2 件、ブックマーク 1 件、体系ノートの完了 1 件、そのほかの進み具合 4 件/),
    ).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("取り込む_結果は古い順に送り_ほかの記録も送って_端末のゲストの記録を消す", async () => {
    await leaveGuestRecords();
    show();
    await press("取り込む");
    expect(await screen.findByText(/アカウントに取り込みました/)).toBeTruthy();
    expect(sent("/api/history/results").map((b) => (b as Result).finishedAt)).toEqual([OLD, NEW]);
    expect(sent("/api/history/bookmarks")).toEqual([{ examCode: EXAM, questionId: ID, bookmarked: true }]);
    expect(sent("/api/history/notebook")).toEqual([{ examCode: EXAM, unit: "domain1-1", entry: "first" }]);
    expect(sent("/api/history/goal")).toEqual([{ examCode: EXAM, date: "2027-01-31" }]);
    expect(sent("/api/history/sections")).toHaveLength(1);
    expect(loadSession(browserStore(), EXAM)?.index).toBe(0);
    expect(loadStageProgress(browserStore(), EXAM).passed).toEqual({ "unit-a": [1] });
    expect(guestKeys()).toEqual([]);
  });

  it("アカウントの側に出題の途中と段階の到達がある_アカウントの側を残す", async () => {
    await leaveGuestRecords();
    saveSession(browserStore(), session(7));
    saveStageCheck(browserStore(), EXAM, { unitId: "unit-b", order: 2, percent: 100, passed: true, finishedAt: NEW });
    show();
    await press("取り込む");
    await screen.findByText(/アカウントに取り込みました/);
    expect(loadSession(browserStore(), EXAM)?.index).toBe(7);
    expect(loadStageProgress(browserStore(), EXAM).passed).toEqual({ "unit-b": [2] });
  });

  it("途中で送れなくなる_残りの件数を示し_もう一度試すと送れていない分だけを送る", async () => {
    await leaveGuestRecords();
    statuses["/api/history/bookmarks"] = 503;
    show();
    await press("取り込む");
    expect(await screen.findByText(/残り: ブックマーク 1 件、体系ノートの完了 1 件/)).toBeTruthy();
    expect(sent("/api/history/results")).toHaveLength(2);

    statuses = {};
    await press("もう一度試す");
    await screen.findByText(/アカウントに取り込みました/);
    expect(sent("/api/history/results")).toHaveLength(2);
    expect(guestKeys()).toEqual([]);
  });

  it("いまのデータにない問題のブックマーク_止まらずに_残りを取り込む", async () => {
    await leaveGuestRecords();
    statuses["/api/history/bookmarks"] = 400;
    show();
    await press("取り込む");
    await screen.findByText(/アカウントに取り込みました/);
    expect(guestKeys()).toEqual([]);
  });

  it("受け付けられない結果_端末に残し_ほかの記録は取り込む", async () => {
    await leaveGuestRecords();
    statuses["/api/history/results"] = 400;
    show();
    await press("取り込む");
    expect(await screen.findByText(/残り: 結果 2 件\)/)).toBeTruthy();
    expect(sent("/api/history/bookmarks")).toHaveLength(1);
  });

  it("取り込みの途中でアカウントが変わる_そこで止め_残りを送らない", async () => {
    await leaveGuestRecords();
    onCall = (call) => {
      if (call.path === "/api/history/results") setStorageOwner("ffffffffffffffff");
    };
    show();
    await press("取り込む");
    await waitFor(() => expect(sent("/api/history/results")).toHaveLength(1));
    // 別のアカウントには、改めて聞く
    expect(await screen.findByRole("button", { name: "取り込む" })).toBeTruthy();
    expect(sent("/api/history/results")).toHaveLength(1);
    expect(sent("/api/history/bookmarks")).toEqual([]);
  });

  it("あとで_案内を閉じて記録は残し_開き直すとまた聞く", async () => {
    await leaveGuestRecords();
    const before = guestKeys();
    const { unmount } = show();
    await press("あとで");
    expect(screen.queryByRole("button", { name: "取り込む" })).toBeNull();
    expect(guestKeys()).toEqual(before);
    unmount();
    show();
    expect(await screen.findByRole("button", { name: "取り込む" })).toBeTruthy();
  });

  it("取り込まずに消す_確かめてから消し_送らない", async () => {
    await leaveGuestRecords();
    show();
    await press("取り込まずに消す");
    expect(screen.getByText(/元には戻せません/)).toBeTruthy();
    await press("やめる");
    expect(guestKeys().length).toBeGreaterThan(0);
    await press("取り込まずに消す");
    await press("消す");
    expect(guestKeys()).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("ゲストの記録がない・ゲストのまま・出題中_案内を出さない", async () => {
    const { unmount } = show();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    await leaveGuestRecords();
    setStorageOwner(GUEST_OWNER);
    const guest = show();
    expect(screen.queryByRole("button")).toBeNull();
    guest.unmount();
    setStorageOwner(TEST_OWNER);
    pathname = `/exams/${EXAM}/play`;
    show();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["記録を出す画面", "/review", 2],
    ["フォームの画面", "/contact", 1],
  ])("取り込んだあと_%s", async (_name, path, mounts) => {
    await leaveGuestRecords();
    pathname = path;
    mounted.mockClear();
    render(
      <GuestImport>
        <Child />
      </GuestImport>,
    );
    await press("取り込む");
    await screen.findByText(/アカウントに取り込みました/);
    expect(mounted).toHaveBeenCalledTimes(mounts);
  });
});

describe("ゲストの案内", () => {
  it("ゲスト_文と_いまの画面に戻るログインと新規登録を出す", () => {
    pathname = `/exams/${EXAM}/result`;
    window.history.replaceState(null, "", "?at=x");
    setStorageOwner(GUEST_OWNER);
    render(<GuestNotice>案内の文</GuestNotice>);
    window.history.replaceState(null, "", "/");
    expect(screen.getByText("案内の文")).toBeTruthy();
    expect(screen.getByRole("link", { name: "ログイン" }).getAttribute("href")).toBe(
      `/login?next=${encodeURIComponent(`/exams/${EXAM}/result?at=x`)}`,
    );
  });

  it.each([
    ["ログイン中", TEST_OWNER],
    ["確かめている間", undefined],
    ["印が取れない", null],
  ])("%s_出さない", (_name, owner) => {
    setStorageOwner(owner);
    render(<GuestNotice>案内の文</GuestNotice>);
    expect(screen.queryByText("案内の文")).toBeNull();
  });
});
