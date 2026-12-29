// @vitest-environment jsdom

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toOutline } from "@/lib/dashboard.ts";
import {
  browserStore,
  loadSession,
  type Result,
  type Session,
  saveResult,
  saveSectionCheck,
  saveSession,
  saveSettings,
} from "@/lib/storage.ts";
import type { PublishedExam, Question } from "@/lib/types.ts";
import { AchievementsView } from "./achievements-view.tsx";
import { BookmarkCheck } from "./bookmark-check.tsx";
import { ModeSelect } from "./mode-select.tsx";
import { Player } from "./player.tsx";
import { ResultView } from "./result-view.tsx";
import { SectionPicker } from "./section-picker.tsx";

// 標準の表示(`<html>` に data-style の属性がない状態)の画面。レガシーの表示は、部品ごとのテストで確かめる

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const exam = {
  examCode: "TEST",
  name: "テスト資格",
  shortName: "TEST",
  passingScore: 700,
  totalScore: 1000,
  officialQuestionCount: 3,
  officialTimeMinutes: 10,
  domains: [
    { code: "domain1", name: "分野 1", weight: 0.5 },
    { code: "domain2", name: "分野 2", weight: 0.5 },
  ],
} as PublishedExam;

const question = (id: number): Question =>
  ({
    questionId: `TEST-000${id}`,
    examCode: "TEST",
    domain: id % 2 === 0 ? "domain2" : "domain1",
    questionType: "single",
    questionText: `問題文 ${id}`,
    choices: [
      { key: "A", text: "選択肢 1" },
      { key: "B", text: "選択肢 2" },
    ],
    correctAnswers: ["A"],
    explanation: `解説 ${id}`,
  }) as Question;
const questions = [question(1), question(2), question(3)];
const ids = questions.map((q) => q.questionId);
const pool = questions.map((q) => ({
  questionId: q.questionId,
  domain: q.domain,
  questionType: "single" as const,
  choiceKeys: ["A", "B"],
}));

const FINISHED_AT = "2026-10-10T00:00:00.000Z";
const result = (extra: Partial<Result> = {}): Result => ({
  examCode: "TEST",
  questionIds: ids,
  answers: { "TEST-0001": ["A"], "TEST-0002": ["B"], "TEST-0003": ["A"] },
  finishedAt: FINISHED_AT,
  ...extra,
});

/** 問題とブックマークだけを返すサーバー。ほかの読み込みは失敗にして、端末の記録で動かす */
function stubServer(bookmarks: string[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/questions") {
        const wanted: string[] = JSON.parse(String(init?.body)).questionIds;
        return Response.json({ questions: questions.filter((q) => wanted.includes(q.questionId)) });
      }
      if (url.startsWith("/api/history/bookmarks?")) return Response.json({ questionIds: bookmarks });
      return new Response("{}", { status: 503 });
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  push.mockClear();
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query }));
  stubServer();
});
afterEach(() => vi.unstubAllGlobals());

describe("標準のモード選択", () => {
  it("通常出題の行を押す_その場で設定が開き_もう一度で閉じる", async () => {
    render(<ModeSelect exam={exam} pool={pool} />);
    const user = userEvent.setup();
    const row = await screen.findByRole("button", { name: /^通常出題/ });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    await user.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("group", { name: "問題数" })).toBeTruthy();
    await user.click(row);
    expect(screen.queryByRole("group", { name: "問題数" })).toBeNull();
  });

  it("分野を選ぶ_ボタンの問題数が変わり_その分野だけで出題を始める", async () => {
    render(<ModeSelect exam={exam} pool={pool} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^通常出題/ }));
    await user.click(screen.getByRole("checkbox", { name: /分野 1/ }));
    await user.click(screen.getByRole("button", { name: "2 問で出題を始める" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/exams/TEST/play"));
    expect([...(loadSession(browserStore(), "TEST")?.questionIds ?? [])].sort()).toEqual(["TEST-0001", "TEST-0003"]);
  });

  it("1 問ごとを選ぶ_出題の状態に含める", async () => {
    render(<ModeSelect exam={exam} pool={pool} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^通常出題/ }));
    await user.click(screen.getAllByRole("button", { name: "1 問ごと" })[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "3 問で出題を始める" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(loadSession(browserStore(), "TEST")?.reveal).toBe("each");
  });

  it("本番モードの行を押す_締め切りつきの出題を始める", async () => {
    render(<ModeSelect exam={exam} pool={pool} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /^本番モードを始める/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/exams/TEST/play"));
    expect(loadSession(browserStore(), "TEST")?.deadline).toBeTruthy();
  });

  it("学習の状況と試験の情報_一覧の行から行ける", async () => {
    render(<ModeSelect exam={exam} pool={pool} />);
    expect((await screen.findByRole("link", { name: /^学習の状況/ })).getAttribute("href")).toBe(
      "/exams/TEST/dashboard",
    );
    expect(screen.getByRole("link", { name: /^試験の情報/ }).getAttribute("href")).toBe("/exams/TEST/info");
  });
});

describe("標準の出題", () => {
  const session = (extra: Partial<Session> = {}) =>
    saveSession(browserStore(), {
      examCode: "TEST",
      questionIds: ids,
      answers: {},
      index: 0,
      startedAt: FINISHED_AT,
      ...extra,
    });

  it("まとめて最後に_回答の前は飛ばすボタン_選ぶと次の問題へ_になる", async () => {
    session();
    render(<Player exam={exam} questions={questions} />);
    const user = userEvent.setup();
    expect(await screen.findByRole("button", { name: "回答せずに次へ" })).toBeTruthy();
    await user.click(screen.getAllByRole("radio")[0] as HTMLElement);
    await user.click(screen.getByRole("button", { name: "次の問題へ" }));
    expect(await screen.findByText("問題文 2")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "前の問題へ" }));
    expect(await screen.findByText("問題文 1")).toBeTruthy();
  });

  it("1 問ごと_選ぶと回答する_回答すると正誤と解説を開いて次の問題へ_になる", async () => {
    session({ reveal: "each" });
    render(<Player exam={exam} questions={questions} />);
    const user = userEvent.setup();
    await screen.findByText("問題文 1");
    await user.click(screen.getAllByRole("radio")[0] as HTMLElement);
    expect(screen.queryByRole("button", { name: "次の問題へ" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "回答する" }));
    expect(screen.getByRole("button", { name: "次の問題へ" })).toBeTruthy();
    expect(screen.getByText("解説を見る").closest("details")?.open).toBe(true);
  });

  it("中断する_出題の途中を残して資格の画面へ戻る", async () => {
    session();
    render(<Player exam={exam} questions={questions} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "中断する" }));
    expect(push).toHaveBeenCalledWith("/exams/TEST");
    expect(loadSession(browserStore(), "TEST")).not.toBeNull();
  });

  it("問題一覧_何問目かのボタンで開閉し_選んだ問題へ移る", async () => {
    session();
    render(<Player exam={exam} questions={questions} />);
    const user = userEvent.setup();
    const toggle = await screen.findByRole("button", { name: /1 \/ 3 問目/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await user.click(screen.getByRole("button", { name: /^問題 3/ }));
    expect(await screen.findByText("問題文 3")).toBeTruthy();
  });
});

describe("標準の結果", () => {
  const show = () => render(<ResultView exam={exam} outline={questions.map(toOutline)} />);

  it("間違いがある_間違いだけを並べ_すべてに切り替えられる", async () => {
    saveResult(browserStore(), result());
    show();
    expect(await screen.findAllByText(/問題文 2/)).not.toHaveLength(0);
    expect(screen.queryByText(/問題文 1/)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "すべて 3" }));
    expect(screen.getAllByText(/問題文 1/)).not.toHaveLength(0);
  });

  it("解き直す_間違えた問題と自信なしの問題だけで始める", async () => {
    saveResult(browserStore(), result({ unsure: [true, false, false] }));
    show();
    await userEvent.setup().click(await screen.findByRole("button", { name: "2 問を解き直す" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect([...(loadSession(browserStore(), "TEST")?.questionIds ?? [])].sort()).toEqual(["TEST-0001", "TEST-0002"]);
  });

  it("これまでの結果_%は本番モードの回だけに添える", async () => {
    saveResult(browserStore(), result({ finishedAt: "2026-10-08T00:00:00.000Z", official: true }));
    saveResult(browserStore(), result({ finishedAt: "2026-10-09T00:00:00.000Z" }));
    saveResult(browserStore(), result());
    show();
    const past = (await screen.findByText("これまでの結果")).closest("details") as HTMLElement;
    const rows = within(past)
      .getAllByRole("link", { hidden: true })
      .map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("2 / 3 問");
    expect(rows[0]).not.toContain("%");
    expect(rows[1]).toContain("本番モード 2 / 3 問(66.7%)");
  });
});

describe("標準の実績", () => {
  const entries = [
    {
      exam,
      questions: questions.map((q) => ({
        questionId: q.questionId,
        questionType: "single" as const,
        correctAnswers: ["A"],
        domain: q.domain,
      })),
    },
  ];

  it("本番モードの結果がない_最高点を出さない_あれば出す", async () => {
    saveResult(browserStore(), result());
    const { unmount } = render(<AchievementsView entries={entries} />);
    expect(await screen.findByText(/受験 .*1 回/)).toBeTruthy();
    expect(screen.queryByText(/本番モードの最高/)).toBeNull();
    unmount();
    saveResult(browserStore(), result({ finishedAt: "2026-10-11T00:00:00.000Z", official: true }));
    render(<AchievementsView entries={entries} />);
    expect(await screen.findByText(/本番モードの最高 66.7%/)).toBeTruthy();
  });
});

describe("標準のブックマーク", () => {
  it("カード_問題だけを出し_答えを押すと解説が出て_次へ進むと隠れる", async () => {
    stubServer(["TEST-0001", "TEST-0003"]);
    render(<BookmarkCheck exam={exam} order={ids} />);
    const user = userEvent.setup();
    expect(await screen.findByText("問題文 1")).toBeTruthy();
    expect(screen.queryByText("解説 1")).toBeNull();
    await user.click(screen.getByRole("button", { name: "答え" }));
    expect(screen.getByText("解説 1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "次へ" }));
    expect(screen.getByText("問題文 3")).toBeTruthy();
    expect(screen.queryByText("解説 3")).toBeNull();
    expect((screen.getByRole("button", { name: "次へ" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("ブックマークがない_案内を出し_操作の列は出さない", async () => {
    render(<BookmarkCheck exam={exam} order={ids} />);
    expect(await screen.findByText(/ブックマークした問題はありません/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "次へ" })).toBeNull();
  });
});

describe("標準のセクション", () => {
  const items = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ questionId: `TEST-000${n}`, choiceKeys: ["A", "B"] }));

  it("最初のセクションに合格している_主ボタンは次のセクションで始める", async () => {
    saveSectionCheck(browserStore(), "TEST", 0, { correct: 5, total: 5, finishedAt: FINISHED_AT });
    render(<SectionPicker exam={exam} items={items} />);
    expect(await screen.findByText("1 / 2 セクション合格")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("button", { name: "セクション 2 を解く" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/exams/TEST/play"));
    expect(loadSession(browserStore(), "TEST")?.section).toBe(1);
  });

  it("すべて合格している_主ボタンは出さず_行から解き直せる", async () => {
    for (const [index, total] of [5, 2].entries()) {
      saveSectionCheck(browserStore(), "TEST", index, { correct: total, total, finishedAt: FINISHED_AT });
    }
    saveSettings(browserStore(), { shuffleChoices: false, reveal: "end" });
    render(<SectionPicker exam={exam} items={items} />);
    expect(await screen.findByText("2 / 2 セクション合格")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /を解く$/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: /^セクション \d/ })).toHaveLength(2);
  });
});
