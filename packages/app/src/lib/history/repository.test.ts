import { describe, expect, it } from "vitest";
import type { Result } from "@/lib/storage.ts";
import {
  createDynamoRepository,
  createMemoryRepository,
  getHistoryRepository,
  type HistoryRepository,
  RESULTS_PAGE_SIZE,
  resultKey,
  userKey,
} from "./repository.ts";
import { fakeTable } from "./table-double.ts";

const result = (examCode: string, minute: number, extra: Partial<Result> = {}): Result => ({
  examCode,
  questionIds: ["Q-0001", "Q-0002"],
  answers: { "Q-0001": ["A"] },
  finishedAt: new Date(Date.UTC(2026, 9, 11, 12, minute)).toISOString(),
  ...extra,
});

describe("DynamoDB の履歴", () => {
  it("利用者のデータをすべて消す_自分の区画の項目だけが種類によらずページをたどって消え_ほかの利用者は残る", async () => {
    const { items, client } = fakeTable({ queryPageSize: 2 });
    const repository = createDynamoRepository({ tableName: "table-example", client });
    for (const minute of [1, 2, 3]) await repository.putResult("user-a", result("EX-SMP-XX", minute));
    await repository.setBookmark("user-a", "EX-SMP-XX", "Q-0001", true);
    items.set("USER#user-a|PUSH#example", { PK: "USER#user-a", SK: "PUSH#example" });
    await repository.putResult("user-b", result("EX-SMP-XX", 1));
    await repository.deleteUserData("user-a");
    expect([...items.values()].filter((item) => item.PK === "USER#user-a")).toEqual([]);
    expect([...items.values()].filter((item) => item.PK === "USER#user-b")).toHaveLength(1);
    // 消し済みでも、もう一度呼べる
    await expect(repository.deleteUserData("user-a")).resolves.toBeUndefined();
  });

  it("結果を保存する_PK は利用者の sub で SK は資格コードと完了時刻になる", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const saved = result("EX-SMP-XX", 1);
    await repository.putResult("user-a", saved);
    const [item] = [...items.values()];
    expect(item?.PK).toBe("USER#user-a");
    expect(item?.SK).toBe(`RESULT#EX-SMP-XX#${saved.finishedAt}`);
    expect(userKey("user-a")).toBe("USER#user-a");
    expect(resultKey(saved)).toBe(`RESULT#EX-SMP-XX#${saved.finishedAt}`);
  });

  it("本番モードの印のある結果_保存して読むと印が残り_印のない結果には付かない", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    await repository.putResult("user-a", result("EX-SMP-XX", 2, { official: true }));
    const { results: found } = await repository.listResults("user-a", "EX-SMP-XX");
    expect(found.map((r) => r.official)).toEqual([true, undefined]);
  });

  it("結果を取得する_自分の分だけを新しい順に返す", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    await repository.putResult("user-a", result("EX-SMP-XX", 3));
    await repository.putResult("user-b", result("EX-SMP-XX", 2));
    const { results: found } = await repository.listResults("user-a", "EX-SMP-XX");
    expect(found.map((r) => r.finishedAt)).toEqual([
      result("EX-SMP-XX", 3).finishedAt,
      result("EX-SMP-XX", 1).finishedAt,
    ]);
    expect(await repository.listResults("user-c", "EX-SMP-XX")).toEqual({ results: [], next: null });
  });

  it("資格コードが前方一致する別の資格_混ざらない", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EXAM1", 1));
    await repository.putResult("user-a", result("EXAM10", 2));
    expect((await repository.listResults("user-a", "EXAM1")).results.map((r) => r.examCode)).toEqual(["EXAM1"]);
  });

  it("同じ完了時刻の結果を繰り返し保存する_重複しない", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    expect((await repository.listResults("user-a", "EX-SMP-XX")).results).toHaveLength(1);
  });

  it("結果は件数の上限なしで残し_一覧は新しい順にページで返す", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const total = RESULTS_PAGE_SIZE + 5;
    for (let minute = 0; minute < total; minute++) await repository.putResult("user-a", result("EX-SMP-XX", minute));
    expect(items.size).toBe(total);
    const first = await repository.listResults("user-a", "EX-SMP-XX");
    expect(first.results).toHaveLength(RESULTS_PAGE_SIZE);
    expect(first.results[0]?.finishedAt).toBe(result("EX-SMP-XX", total - 1).finishedAt);
    expect(first.next).toBe(first.results.at(-1)?.finishedAt);
    const rest = await repository.listResults("user-a", "EX-SMP-XX", { before: first.next ?? undefined });
    expect(rest.results.map((r) => r.finishedAt)).toEqual(
      [4, 3, 2, 1, 0].map((m) => result("EX-SMP-XX", m).finishedAt),
    );
    expect(rest.next).toBeNull();
  });

  it("ページに壊れた項目がある_続きの位置は読んだ最後の項目から決める", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    for (let minute = 0; minute < RESULTS_PAGE_SIZE + 2; minute++)
      await repository.putResult("user-a", result("EX-SMP-XX", minute));
    // 最も古い側のページの境目の項目を壊す(検査で落ちる)
    const broken = [...items.values()].find((item) => String(item.SK).endsWith(result("EX-SMP-XX", 2).finishedAt));
    if (broken) broken.questionIds = "broken";
    const first = await repository.listResults("user-a", "EX-SMP-XX");
    expect(first.results).toHaveLength(RESULTS_PAGE_SIZE - 1);
    expect(first.next).toBe(result("EX-SMP-XX", 2).finishedAt);
  });

  it("結果の一覧と 1 回分の結果_強い整合性で読む", async () => {
    const { sent, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.listResults("user-a", "EX-SMP-XX");
    await repository.getResult("user-a", "EX-SMP-XX", result("EX-SMP-XX", 1).finishedAt);
    const inputs = sent.map((command) => (command as { input: Record<string, unknown> }).input);
    expect(inputs.filter((input) => input.ConsistentRead === true)).toHaveLength(2);
  });

  it("新しく作ったときだけ true を返す", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    expect(await repository.putResult("user-a", result("EX-SMP-XX", 1))).toBe(true);
    expect(await repository.putResult("user-a", result("EX-SMP-XX", 1))).toBe(false);
  });

  it("1 回分の結果_自分の分だけを返し_なければ null", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const saved = result("EX-SMP-XX", 1);
    await repository.putResult("user-a", saved);
    expect(await repository.getResult("user-a", "EX-SMP-XX", saved.finishedAt)).toEqual(saved);
    expect(await repository.getResult("user-b", "EX-SMP-XX", saved.finishedAt)).toBeNull();
    expect(await repository.getResult("user-a", "EX-OTH-XX", saved.finishedAt)).toBeNull();
  });

  it("保存した項目が壊れている_その項目は返さない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("USER#user-a|RESULT#EX-SMP-XX#2026-10-11T12:00:00.000Z", {
      PK: "USER#user-a",
      SK: "RESULT#EX-SMP-XX#2026-10-11T12:00:00.000Z",
      examCode: "EX-SMP-XX",
    });
    await repository.putResult("user-a", result("EX-SMP-XX", 5));
    expect((await repository.listResults("user-a", "EX-SMP-XX")).results).toHaveLength(1);
  });

  it("結果の保存と取得に使う操作は_保存・取得・問い合わせだけで_スキャンも削除も使わない", async () => {
    const { sent, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    for (let minute = 0; minute <= 12; minute++) await repository.putResult("user-a", result("EX-SMP-XX", minute));
    await repository.listResults("user-a", "EX-SMP-XX");
    await repository.getResult("user-a", "EX-SMP-XX", result("EX-SMP-XX", 1).finishedAt);
    const names = new Set(sent.map((c) => (c as { constructor: { name: string } }).constructor.name));
    expect([...names].sort()).toEqual(["GetCommand", "PutCommand", "QueryCommand"]);
  });
});

describe("DynamoDB のブックマークと復習プール", () => {
  it("ブックマーク_SK は資格と問題 ID で_自分の資格の分だけを返す", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.setBookmark("user-a", "EX-SMP-XX", "SAMPLE-0002", true);
    await repository.setBookmark("user-a", "EX-SMP-XX", "SAMPLE-0001", true);
    await repository.setBookmark("user-a", "EX-SM2-XX", "SAMPLE2-0001", true);
    await repository.setBookmark("user-b", "EX-SMP-XX", "SAMPLE-0003", true);
    expect([...items.values()].map((i) => `${i.PK} ${i.SK}`)).toContain("USER#user-a BOOKMARK#EX-SMP-XX#SAMPLE-0002");
    expect(await repository.listBookmarks("user-a", "EX-SMP-XX")).toEqual(["SAMPLE-0001", "SAMPLE-0002"]);
    await repository.setBookmark("user-a", "EX-SMP-XX", "SAMPLE-0001", false);
    expect(await repository.listBookmarks("user-a", "EX-SMP-XX")).toEqual(["SAMPLE-0002"]);
  });

  it("復習プール_間違えた問題を入れ_2 回続けて正解でマスターにし_結果の項目とは混ざらない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    const at = "2026-10-11T12:00:00.000Z";
    await repository.updateReview("user-a", "EX-SMP-XX", { wrong: ["SAMPLE-0001", "SAMPLE-0002"], correct: [], at });
    await repository.updateReview("user-a", "EX-SMP-XX", { wrong: [], correct: ["SAMPLE-0001", "SAMPLE-0003"], at });
    // 1 回の正解では、まだ残る。入っていない問題(0003)は、入れない
    expect(await repository.listReview("user-a", "EX-SMP-XX")).toEqual(["SAMPLE-0001", "SAMPLE-0002"]);
    await repository.updateReview("user-a", "EX-SMP-XX", { wrong: [], correct: ["SAMPLE-0001"], at });
    expect(await repository.listReview("user-a", "EX-SMP-XX")).toEqual(["SAMPLE-0002"]);
    expect(await repository.listReview("user-b", "EX-SMP-XX")).toEqual([]);
    expect(items.get("USER#user-a|REVIEW#EX-SMP-XX#SAMPLE-0002")?.wrongAt).toBe(at);
    expect(await repository.listReviewItems("user-a")).toEqual([
      { examCode: "EX-SMP-XX", questionId: "SAMPLE-0001", streak: 2, mastered: true },
      { examCode: "EX-SMP-XX", questionId: "SAMPLE-0002", streak: 0, mastered: false },
    ]);
    expect((await repository.listResults("user-a", "EX-SMP-XX")).results).toHaveLength(1);
  });

  it("壊れた SK_問題 ID の形でないものは返さない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("x", { PK: "USER#user-a", SK: "BOOKMARK#EX-SMP-XX#broken" });
    expect(await repository.listBookmarks("user-a", "EX-SMP-XX")).toEqual([]);
  });

  it("問題の多い結果_同時に送る書き込みは 10 件まで", async () => {
    let inFlight = 0;
    let peak = 0;
    const { client } = fakeTable();
    const slow = {
      async send(command: unknown) {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight--;
        return client.send(command);
      },
    };
    const repository = createDynamoRepository({ tableName: "table-example", client: slow });
    const ids = Array.from({ length: 35 }, (_, i) => `SAMPLE-${String(i + 1).padStart(4, "0")}`);
    await repository.updateReview("user-a", "EX-SMP-XX", { wrong: ids, correct: [], at: "2026-10-11T12:00:00.000Z" });
    expect(peak).toBe(10);
    expect(await repository.listReview("user-a", "EX-SMP-XX")).toHaveLength(35);
  });
});

describe("DynamoDB の日ごとの学習量と目標日", () => {
  it("新しい結果_完了した日(日本時間)の項目に足し_同じ結果の送り直しでは足さない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const late = result("EX-SMP-XX", 0, { finishedAt: "2026-10-11T15:00:00.000Z" });
    await repository.putResult("user-a", late, { answered: 2, correct: 1 });
    await repository.putResult("user-a", late, { answered: 2, correct: 1 });
    await repository.putResult("user-a", result("EX-SMP-XX", 5, { finishedAt: "2026-10-12T01:00:00.000Z" }), {
      answered: 3,
      correct: 3,
    });
    expect(items.get("USER#user-a|DAY#EX-SMP-XX#2026-10-12")).toMatchObject({
      type: "day",
      examCode: "EX-SMP-XX",
      date: "2026-10-12",
      answered: 5,
      correct: 4,
    });
    expect(await repository.listDays("user-a", "EX-SMP-XX")).toEqual([{ date: "2026-10-12", answered: 5, correct: 4 }]);
    expect(await repository.listDays("user-b", "EX-SMP-XX")).toEqual([]);
  });

  it("学習量を渡さない・解いた問題が 0_日ごとの項目を作らない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    await repository.putResult("user-a", result("EX-SMP-XX", 2), { answered: 0, correct: 0 });
    expect([...items.keys()].some((key) => key.includes("DAY#"))).toBe(false);
  });

  it("日ごとの学習量_日付の順に返し_資格が前方一致する別の資格や壊れた項目は混ざらない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const at = (iso: string) => result("EX-SMP-XX", 0, { finishedAt: iso });
    await repository.putResult("user-a", at("2026-10-12T01:00:00.000Z"), { answered: 1, correct: 0 });
    await repository.putResult("user-a", at("2026-10-01T01:00:00.000Z"), { answered: 2, correct: 2 });
    await repository.putResult("user-a", result("SAMPLE1", 0), { answered: 4, correct: 4 });
    items.set("broken-1", { PK: "USER#user-a", SK: "DAY#EX-SMP-XX#2026-02-30", answered: 1, correct: 0 });
    items.set("broken-2", { PK: "USER#user-a", SK: "DAY#EX-SMP-XX#2026-10-05", answered: 1, correct: 2 });
    items.set("broken-3", { PK: "USER#user-a", SK: "DAY#EX-SMP-XX#2026-10-06", answered: "1", correct: 0 });
    expect(await repository.listDays("user-a", "EX-SMP-XX")).toEqual([
      { date: "2026-10-01", answered: 2, correct: 2 },
      { date: "2026-10-12", answered: 1, correct: 0 },
    ]);
  });

  it("目標日_SK は資格ごとに 1 つで_上書きでき_消せる", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    expect(await repository.getGoal("user-a", "EX-SMP-XX")).toBeNull();
    await repository.setGoal("user-a", "EX-SMP-XX", "2026-12-01");
    await repository.setGoal("user-a", "EX-SMP-XX", "2026-12-20");
    expect(items.get("USER#user-a|GOAL#EX-SMP-XX")).toMatchObject({
      type: "goal",
      examCode: "EX-SMP-XX",
      date: "2026-12-20",
    });
    expect(await repository.getGoal("user-a", "EX-SMP-XX")).toBe("2026-12-20");
    expect(await repository.getGoal("user-b", "EX-SMP-XX")).toBeNull();
    await repository.setGoal("user-a", "EX-SMP-XX", null);
    expect(await repository.getGoal("user-a", "EX-SMP-XX")).toBeNull();
  });

  it("セクションの進捗_SK は資格ごとに 1 つで_取り込むたびに統合され_別の利用者と混ざらない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const record = (correct: number, finishedAt: string) => ({ correct, total: 5, finishedAt });
    expect(await repository.getSections("user-a", "EX-SMP-XX")).toBeNull();
    await repository.mergeSections("user-a", "EX-SMP-XX", {
      examCode: "EX-SMP-XX",
      best: { "0": record(3, "2026-10-01T00:00:00.000Z") },
      last: { ...record(3, "2026-10-01T00:00:00.000Z"), section: 0 },
    });
    const merged = await repository.mergeSections("user-a", "EX-SMP-XX", {
      examCode: "EX-SMP-XX",
      best: { "0": record(2, "2026-10-02T00:00:00.000Z"), "1": record(5, "2026-10-02T00:00:00.000Z") },
    });
    expect(merged.best["0"]?.correct).toBe(3);
    expect(merged.best["1"]?.correct).toBe(5);
    expect(merged.last?.section).toBe(0);
    expect(items.get("USER#user-a|SECTIONS#EX-SMP-XX")).toMatchObject({ type: "sections", examCode: "EX-SMP-XX" });
    expect(await repository.getSections("user-a", "EX-SMP-XX")).toEqual(merged);
    expect(await repository.getSections("user-b", "EX-SMP-XX")).toBeNull();
    expect(await repository.getSections("user-a", "EX-OTH-XX")).toBeNull();
  });

  it("セクションの進捗_保存した値が壊れていても_保存していないものとして扱う", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("USER#user-a|SECTIONS#EX-SMP-XX", {
      PK: "USER#user-a",
      SK: "SECTIONS#EX-SMP-XX",
      examCode: "EX-SMP-XX",
      best: { x: 1 },
    });
    expect(await repository.getSections("user-a", "EX-SMP-XX")).toBeNull();
  });

  it("表示の設定_PK は利用者の sub で SK は PREFS の 1 件_上書きでき_別の利用者と混ざらない", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    expect(await repository.getPrefs("user-a")).toBeNull();
    await repository.setPrefs("user-a", { theme: "dark", style: "legacy", shuffleChoices: true });
    await repository.setPrefs("user-a", { theme: "light", style: "standard", shuffleChoices: false });
    await repository.setPrefs("user-b", { theme: "dark", style: "standard", shuffleChoices: false });
    expect(items.get("USER#user-a|PREFS")).toMatchObject({
      PK: "USER#user-a",
      SK: "PREFS",
      type: "prefs",
      theme: "light",
      style: "standard",
      shuffleChoices: false,
    });
    expect(await repository.getPrefs("user-a")).toEqual({ theme: "light", style: "standard", shuffleChoices: false });
    expect(await repository.getPrefs("user-b")).toEqual({ theme: "dark", style: "standard", shuffleChoices: false });
    expect(await repository.getPrefs("user-c")).toBeNull();
    // 設定の項目は、結果などの問い合わせ(SK の前方一致)に入らない
    expect((await repository.listResults("user-a", "EX-SMP-XX")).results).toEqual([]);
  });

  it("壊れた表示の設定_保存していないものとして扱う", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("USER#user-a|PREFS", {
      PK: "USER#user-a",
      SK: "PREFS",
      theme: "blue",
      style: "standard",
      shuffleChoices: false,
    });
    expect(await repository.getPrefs("user-a")).toBeNull();
    items.set("USER#user-a|PREFS", { PK: "USER#user-a", SK: "PREFS", theme: "dark" });
    expect(await repository.getPrefs("user-a")).toBeNull();
  });

  it("壊れた目標日_ないものとして扱う", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("USER#user-a|GOAL#EX-SMP-XX", { PK: "USER#user-a", SK: "GOAL#EX-SMP-XX", date: "someday" });
    expect(await repository.getGoal("user-a", "EX-SMP-XX")).toBeNull();
  });

  it("使う操作は_保存・取得・更新・問い合わせ・削除だけで_スキャンは使わない", async () => {
    const { sent, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.putResult("user-a", result("EX-SMP-XX", 1), { answered: 1, correct: 1 });
    await repository.listDays("user-a", "EX-SMP-XX");
    await repository.setGoal("user-a", "EX-SMP-XX", "2026-12-20");
    await repository.getGoal("user-a", "EX-SMP-XX");
    await repository.setGoal("user-a", "EX-SMP-XX", null);
    const names = new Set(sent.map((c) => (c as { constructor: { name: string } }).constructor.name));
    expect([...names].sort()).toEqual(["DeleteCommand", "GetCommand", "PutCommand", "QueryCommand", "UpdateCommand"]);
  });
});

describe("メモリ上の履歴", () => {
  it("利用者のデータをすべて消す_自分の分だけが消え_ほかの利用者は残る", async () => {
    const repository = createMemoryRepository();
    for (const sub of ["user-a", "user-b"]) {
      await repository.putResult(sub, result("EX-SMP-XX", 1), { answered: 2, correct: 1 });
      await repository.setBookmark(sub, "EX-SMP-XX", "Q-0001", true);
      await repository.updateReview(sub, "EX-SMP-XX", { wrong: ["Q-0002"], correct: [], at: "t" });
      await repository.updateStats(sub, "EX-SMP-XX", [{ questionId: "Q-0001", correct: true }], "t");
      await repository.setGoal(sub, "EX-SMP-XX", "2026-12-20");
      await repository.setPrefs(sub, { theme: "dark", style: "legacy", shuffleChoices: true });
      await repository.completeNotebookEntry(sub, "EX-SMP-XX", "unit-1", "term-1", "2026-10-11T00:00:00.000Z");
    }
    await repository.deleteUserData("user-a");
    const remaining = async (sub: string) => [
      (await repository.listResults(sub, "EX-SMP-XX")).results.length,
      (await repository.listBookmarks(sub, "EX-SMP-XX")).length,
      (await repository.listReviewItems(sub)).length,
      (await repository.listStats(sub, "EX-SMP-XX")).length,
      (await repository.listDays(sub, "EX-SMP-XX")).length,
      await repository.getGoal(sub, "EX-SMP-XX"),
      await repository.getPrefs(sub),
      (await repository.listNotebook(sub, "EX-SMP-XX")).entries.length,
    ];
    expect(await remaining("user-a")).toEqual([0, 0, 0, 0, 0, null, null, 0]);
    expect((await remaining("user-b")).every((value) => value !== 0 && value !== null)).toBe(true);
  });

  it("利用者ごとに分かれ_結果は残し_一覧はページで返す", async () => {
    const repository = createMemoryRepository();
    for (let minute = 0; minute <= RESULTS_PAGE_SIZE; minute++)
      await repository.putResult("user-a", result("EX-SMP-XX", minute));
    await repository.putResult("user-b", result("EX-SMP-XX", 0));
    const first = await repository.listResults("user-a", "EX-SMP-XX");
    expect(first.results).toHaveLength(RESULTS_PAGE_SIZE);
    expect(first.next).toBe(first.results.at(-1)?.finishedAt);
    const rest = await repository.listResults("user-a", "EX-SMP-XX", { before: first.next ?? undefined });
    expect(rest).toMatchObject({ results: [{ finishedAt: result("EX-SMP-XX", 0).finishedAt }], next: null });
    expect((await repository.listResults("user-b", "EX-SMP-XX")).results).toHaveLength(1);
  });

  it("表示の設定_利用者ごとに分かれ_上書きできる", async () => {
    const repository = createMemoryRepository();
    expect(await repository.getPrefs("user-a")).toBeNull();
    await repository.setPrefs("user-a", { theme: "dark", style: "legacy", shuffleChoices: true });
    await repository.setPrefs("user-b", { theme: "light", style: "standard", shuffleChoices: false });
    expect(await repository.getPrefs("user-a")).toEqual({ theme: "dark", style: "legacy", shuffleChoices: true });
    expect(await repository.getPrefs("user-b")).toEqual({ theme: "light", style: "standard", shuffleChoices: false });
  });

  it("日ごとの学習量と目標日_DynamoDB の実装と同じに振る舞う", async () => {
    const repository = createMemoryRepository();
    const late = result("EX-SMP-XX", 0, { finishedAt: "2026-10-11T15:00:00.000Z" });
    await repository.putResult("user-a", late, { answered: 2, correct: 1 });
    await repository.putResult("user-a", late, { answered: 2, correct: 1 });
    await repository.putResult("user-a", result("EX-SMP-XX", 1), { answered: 1, correct: 1 });
    expect(await repository.listDays("user-a", "EX-SMP-XX")).toEqual([
      { date: "2026-10-11", answered: 1, correct: 1 },
      { date: "2026-10-12", answered: 2, correct: 1 },
    ]);
    expect(await repository.listDays("user-b", "EX-SMP-XX")).toEqual([]);
    await repository.setGoal("user-a", "EX-SMP-XX", "2026-12-20");
    expect(await repository.getGoal("user-a", "EX-SMP-XX")).toBe("2026-12-20");
    expect(await repository.getGoal("user-b", "EX-SMP-XX")).toBeNull();
    await repository.setGoal("user-a", "EX-SMP-XX", null);
    expect(await repository.getGoal("user-a", "EX-SMP-XX")).toBeNull();
    const record = { correct: 4, total: 5, finishedAt: "2026-10-01T00:00:00.000Z" };
    await repository.mergeSections("user-a", "EX-SMP-XX", { examCode: "EX-SMP-XX", best: { "0": record } });
    expect((await repository.getSections("user-a", "EX-SMP-XX"))?.best["0"]).toEqual(record);
    expect(await repository.getSections("user-b", "EX-SMP-XX")).toBeNull();
  });
});

describe("getHistoryRepository", () => {
  it("本番の設定では_AUTH_FAKE があってもメモリを使わず_設定が足りなければ失敗する", () => {
    expect(() => getHistoryRepository({ NODE_ENV: "production", AUTH_FAKE: "1" })).toThrow();
  });

  it("手元の開発で AUTH_FAKE=1 のとき_メモリ上の保存先を返す", async () => {
    const repository = getHistoryRepository({ NODE_ENV: "development", AUTH_FAKE: "1" });
    await repository.putResult("user-a", result("EX-SMP-XX", 1));
    expect((await repository.listResults("user-a", "EX-SMP-XX")).results).toHaveLength(1);
  });

  it("設定が揃っていれば_DynamoDB の実装を返す", () => {
    expect(
      getHistoryRepository({ NODE_ENV: "production", HISTORY_TABLE_NAME: "t", AWS_REGION: "us-east-1" }),
    ).toBeDefined();
  });
});

/** DynamoDB とメモリの、両方の実装で同じに振る舞うこと */
describe.each([
  [
    "DynamoDB",
    () => createDynamoRepository({ tableName: "table-example", client: fakeTable({ queryPageSize: 2 }).client }),
  ],
  ["メモリ", () => createMemoryRepository()],
] as [string, () => HistoryRepository][])("%s の、問題ごとの集計と復習", (_name, create) => {
  const at = (minute: number) => new Date(Date.UTC(2026, 9, 11, 12, minute)).toISOString();

  it("解答回数を数え_直近の正誤を完了時刻の順に 5 回分残し_同じ時刻は二重に数えない", async () => {
    const repository = create();
    for (let minute = 0; minute < 7; minute++) {
      await repository.updateStats(
        "user-a",
        "EX-SMP-XX",
        [{ questionId: "SAMPLE-0001", correct: minute % 2 === 0 }],
        at(minute),
      );
    }
    // 古い結果をあとから送っても、時刻の順に並べる。同じ時刻は数えない
    await repository.updateStats("user-a", "EX-SMP-XX", [{ questionId: "SAMPLE-0001", correct: false }], at(6));
    await repository.updateStats("user-a", "EX-SMP-XX", [{ questionId: "SAMPLE-0002", correct: true }], at(1));
    expect(await repository.listStats("user-a", "EX-SMP-XX")).toEqual([
      { questionId: "SAMPLE-0001", count: 7, recent: [true, false, true, false, true] },
      { questionId: "SAMPLE-0002", count: 1, recent: [true] },
    ]);
    expect(await repository.listStats("user-b", "EX-SMP-XX")).toEqual([]);
    expect(await repository.listStats("user-a", "EX-OTH-XX")).toEqual([]);
  });

  it("復習_不正解で連続を 0 に戻し_マスター済みは数えたまま_手で外せる", async () => {
    const repository = create();
    const change = (wrong: string[], correct: string[]) => ({ wrong, correct, at: at(0) });
    await repository.updateReview("user-a", "EX-SMP-XX", change(["SAMPLE-0001", "SAMPLE-0002"], []));
    await repository.updateReview("user-a", "EX-SMP-XX", change([], ["SAMPLE-0001"]));
    await repository.updateReview("user-a", "EX-SMP-XX", change(["SAMPLE-0001"], []));
    await repository.updateReview("user-a", "EX-SMP-XX", change([], ["SAMPLE-0001"]));
    expect((await repository.listReviewItems("user-a")).find((i) => i.questionId === "SAMPLE-0001")?.streak).toBe(1);
    await repository.updateReview("user-a", "EX-OTH-XX", change(["OTHER-0001"], []));
    await repository.removeReview("user-a", "EX-SMP-XX", "SAMPLE-0002");
    await repository.removeReview("user-b", "EX-SMP-XX", "SAMPLE-0001");
    expect(await repository.listReviewItems("user-a")).toEqual([
      { examCode: "EX-OTH-XX", questionId: "OTHER-0001", streak: 0, mastered: false },
      { examCode: "EX-SMP-XX", questionId: "SAMPLE-0001", streak: 1, mastered: false },
    ]);
    expect(await repository.listReviewItems("user-b")).toEqual([]);
  });
});

describe("DynamoDB の古い形の保存", () => {
  it("連続正解の数がない復習の項目_連続 0・未マスターとして読み_正解で 1 になる", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("USER#user-a|REVIEW#EX-SMP-XX#SAMPLE-0001", {
      PK: "USER#user-a",
      SK: "REVIEW#EX-SMP-XX#SAMPLE-0001",
      type: "review",
      examCode: "EX-SMP-XX",
      questionId: "SAMPLE-0001",
      wrongAt: "2026-10-01T00:00:00.000Z",
    });
    expect(await repository.listReview("user-a", "EX-SMP-XX")).toEqual(["SAMPLE-0001"]);
    expect(await repository.listReviewItems("user-a")).toEqual([
      { examCode: "EX-SMP-XX", questionId: "SAMPLE-0001", streak: 0, mastered: false },
    ]);
    await repository.updateReview("user-a", "EX-SMP-XX", {
      wrong: [],
      correct: ["SAMPLE-0001"],
      at: "2026-10-02T00:00:00.000Z",
    });
    expect(items.get("USER#user-a|REVIEW#EX-SMP-XX#SAMPLE-0001")?.streak).toBe(1);
  });
});

describe("体系ノートの節の完了", () => {
  const at = "2026-10-11T12:00:00.000Z";
  const later = "2026-10-12T12:00:00.000Z";
  const list = (repository: HistoryRepository, sub = "user-a", code = "EX-SMP-XX") =>
    repository.listNotebook(sub, code);

  it("DynamoDB_SK は資格・中分類・見出しごとに 1 つで_ID と時刻だけを置き_最初の時刻を残す", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    expect(await list(repository)).toEqual({ units: [], entries: [] });
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain2-1", "term-b", at);
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain1-3", "term-a", at);
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain2-1", "term-a", at);
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain2-1", "term-b", later);
    expect(items.get("USER#user-a|NOTEBOOK#EX-SMP-XX#domain2-1#term-b")).toEqual({
      PK: "USER#user-a",
      SK: "NOTEBOOK#EX-SMP-XX#domain2-1#term-b",
      type: "notebook-entry",
      examCode: "EX-SMP-XX",
      unit: "domain2-1",
      entry: "term-b",
      completedAt: at,
    });
    expect(await list(repository)).toEqual({
      units: [],
      entries: [
        { unit: "domain1-3", entry: "term-a", completedAt: at },
        { unit: "domain2-1", entry: "term-a", completedAt: at },
        { unit: "domain2-1", entry: "term-b", completedAt: at },
      ],
    });
    expect(await list(repository, "user-b")).toEqual({ units: [], entries: [] });
    expect(await list(repository, "user-a", "EX-OTH-XX")).toEqual({ units: [], entries: [] });
  });

  it("DynamoDB_節の完了と旧い中分類の記録がある_項目の type で分けて返し_節の記録も普通に書く", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    items.set("USER#user-a|NOTEBOOK#EX-SMP-XX#domain1-1", {
      PK: "USER#user-a",
      SK: "NOTEBOOK#EX-SMP-XX#domain1-1",
      type: "notebook",
      examCode: "EX-SMP-XX",
      unit: "domain1-1",
      completedAt: at,
    });
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain1-1", "term-a", later);
    expect(await list(repository)).toEqual({
      units: [{ unit: "domain1-1", completedAt: at }],
      entries: [{ unit: "domain1-1", entry: "term-a", completedAt: later }],
    });
    expect(items.get("USER#user-a|NOTEBOOK#EX-SMP-XX#domain1-1")?.type).toBe("notebook");
  });

  it("DynamoDB_取得_資格の接頭辞を持つ Query を 1 回送る", async () => {
    const { client, sent } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await list(repository);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain("NOTEBOOK#EX-SMP-XX#");
  });

  it("DynamoDB_保存した値が壊れている項目_保存していないものとして除く", async () => {
    const { items, client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    const put = (sk: string, fields: Record<string, unknown>) =>
      items.set(`USER#user-a|${sk}`, { PK: "USER#user-a", SK: sk, examCode: "EX-SMP-XX", ...fields });
    // 旧い中分類の記録
    put("NOTEBOOK#EX-SMP-XX#domain1-1", { type: "notebook", unit: "domain1-1", completedAt: "昨日" });
    put("NOTEBOOK#EX-SMP-XX#domain1-2", { type: "notebook", unit: "domain9-9", completedAt: at });
    put("NOTEBOOK#EX-SMP-XX#bad", { type: "notebook", unit: "bad", completedAt: at });
    put("NOTEBOOK#EX-SMP-XX#domain1-4", { type: "notebook", unit: "domain1-4", completedAt: at });
    // 節の完了
    put("NOTEBOOK#EX-SMP-XX#domain1-1#term-a", {
      type: "notebook-entry",
      unit: "domain1-1",
      entry: "term-a",
      completedAt: "昨日",
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-1#term-b", {
      type: "notebook-entry",
      unit: "domain1-1",
      entry: "term-x",
      completedAt: at,
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-1#Bad", {
      type: "notebook-entry",
      unit: "domain1-1",
      entry: "Bad",
      completedAt: at,
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-1#term-c#extra", {
      type: "notebook-entry",
      unit: "domain1-1",
      entry: "term-c",
      completedAt: at,
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-1#term-d", { type: "notebook-entry", unit: "domain1-1", completedAt: at });
    put("NOTEBOOK#EX-SMP-XX#domain1-1#term-e", {
      type: "unknown",
      unit: "domain1-1",
      entry: "term-e",
      completedAt: at,
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-1#term-f", {
      type: "notebook",
      unit: "domain1-1",
      entry: "term-f",
      completedAt: at,
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-5", {
      type: "notebook-entry",
      unit: "domain1-5",
      entry: "term-g",
      completedAt: at,
    });
    put("NOTEBOOK#EX-SMP-XX#domain1-4#term-g", {
      type: "notebook-entry",
      unit: "domain1-4",
      entry: "term-g",
      completedAt: at,
    });
    expect(await list(repository)).toEqual({
      units: [{ unit: "domain1-4", completedAt: at }],
      entries: [{ unit: "domain1-4", entry: "term-g", completedAt: at }],
    });
  });

  it("DynamoDB_ノートにない ID の項目_そのまま返す(絞り込みは呼び出し側)", async () => {
    const { client } = fakeTable();
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain9-9", "no-such-term", at);
    expect((await list(repository)).entries).toEqual([{ unit: "domain9-9", entry: "no-such-term", completedAt: at }]);
  });

  it("DynamoDB_条件に合わない以外の失敗_そのまま投げる", async () => {
    const client = {
      async send() {
        throw new Error("unavailable");
      },
    };
    const repository = createDynamoRepository({ tableName: "table-example", client });
    await expect(repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain1-1", "term-a", at)).rejects.toThrow(
      "unavailable",
    );
  });

  it("メモリ上_最初の時刻を残し_利用者ごとに分かれる", async () => {
    const repository = createMemoryRepository();
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain1-1", "term-a", at);
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain1-1", "term-a", later);
    await repository.completeNotebookEntry("user-a", "EX-SMP-XX", "domain1-1", "term-b", later);
    expect(await list(repository)).toEqual({
      units: [],
      entries: [
        { unit: "domain1-1", entry: "term-a", completedAt: at },
        { unit: "domain1-1", entry: "term-b", completedAt: later },
      ],
    });
    expect(await list(repository, "user-b")).toEqual({ units: [], entries: [] });
  });
});
