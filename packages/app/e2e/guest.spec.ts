import { expect, type Page, test } from "@playwright/test";
import notebook from "../../../data/notebook.dbx-dea-2605.json" with { type: "json" };

// ゲスト(ログインしていない利用者)が使える画面と操作の通し確認。通常出題から結果と、ログイン後の取り込みは smoke.spec.ts で確かめる。
// 見本の資格(EX-SMP-XX)にないコードドリルと体系ノートは、公開中の資格(DBX-DEA-2605)の先頭の問題と節で確かめる。

const SAMPLE = "/exams/EX-SMP-XX";
const REAL = "/exams/DBX-DEA-2605";

/** 画面を開き、ログインの画面へ移らずに、見出しが出ることを確かめる */
async function expectOpen(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main h1").first(), `${path}の見出し`).toBeVisible();
  await expect(page.locator("main h1").first(), path).not.toHaveText(/ページが見つかりません|ログイン/);
  expect(new URL(page.url()).pathname, path).toBe(path);
}

// 画面の準備の前の押下は効かないので、結果が出るまで押し直す
async function clickUntil(click: () => Promise<void>, expectation: () => Promise<void>) {
  await expect(async () => {
    await click();
    await expectation();
  }).toPass({ timeout: 60_000 });
}

// 画面の準備の前のチェックは、状態を変えないことがある。チェックが付くまで押し直す
async function choose(page: Page) {
  const choice = page.locator("main input[type=radio], main input[type=checkbox]").first();
  await clickUntil(
    async () => {
      if (!(await choice.isChecked())) await choice.click({ force: true, timeout: 5_000 });
    },
    () => expect(choice).toBeChecked({ timeout: 2_000 }),
  );
}

test("ゲストで資格の学習の画面を開く_ログインの画面へ移らずに表示される", async ({ page }) => {
  const sample = [
    "",
    "/info",
    "/sections",
    "/dashboard",
    "/cards",
    "/study",
    "/study/basics",
    "/study/domains/domain1",
  ];
  for (const path of sample) await expectOpen(page, `${SAMPLE}${path}`);
  for (const path of ["/review", "/bookmarks", "/achievements"]) await expectOpen(page, path);
});

test("ゲストで体系ノートの節を開く_本文が表示される", async ({ page }) => {
  await expectOpen(page, `${REAL}/notebook`);
  const entry = await page.locator(`main a[href^="${REAL}/notebook/"]`).first().getAttribute("href");
  await page.goto(entry ?? "");
  await expect(page.locator("main h1").first()).toBeVisible();
  expect(new URL(page.url()).pathname.startsWith(`${REAL}/notebook/`)).toBe(true);
});

test("ゲストでコードドリルの問題を開いて全文を入力する_回答すると結果が出る", async ({ page }) => {
  await expectOpen(page, `${REAL}/code-drill`);
  await clickUntil(
    () => page.locator(`main a[href^="${REAL}/code-drill/"]`).first().click(),
    () => expect(page).toHaveURL(/\/code-drill\/[A-Z0-9]+-CD-\d{4}$/, { timeout: 15_000 }),
  );
  const input = page.getByLabel("コード全体を入力してください");
  await clickUntil(
    () => page.getByRole("tab", { name: "全文入力" }).click(),
    () => expect(input).toBeVisible({ timeout: 2_000 }),
  );
  await input.fill("SELECT 1");
  await page.getByRole("button", { name: "回答する" }).click();
  await expect(page.getByRole("region", { name: "結果" })).toBeVisible();
});

test("ゲストで要約カードの答えを開く_答えと決め手が表示される", async ({ page }) => {
  await expectOpen(page, `${SAMPLE}/cards`);
  await clickUntil(
    async () => {
      const answer = page.getByRole("button", { name: "答え", exact: true });
      if (!(await page.getByText("決め手:").isVisible())) await answer.click();
    },
    () => expect(page.getByText("決め手:")).toBeVisible({ timeout: 2_000 }),
  );
});

test("ゲストで本番モードを始める_出題の画面が開く", async ({ page }) => {
  await page.goto(SAMPLE);
  const start = page.getByRole("button", { name: /本番モードを始める/ });
  await clickUntil(
    async () => {
      if (!(await start.isVisible())) await page.getByRole("button", { name: /^本番モード/ }).click();
      await start.click({ timeout: 5_000 });
    },
    () => expect(page).toHaveURL(/\/play/, { timeout: 15_000 }),
  );
  await expect(page.getByRole("progressbar", { name: "進み具合" })).toBeVisible();
});

test("ゲストでセクションを始める_出題の画面が開く", async ({ page }) => {
  await page.goto(`${SAMPLE}/sections`);
  await clickUntil(
    () => page.getByRole("list", { name: "セクションの一覧" }).getByRole("button").first().click(),
    () => expect(page).toHaveURL(/\/play/, { timeout: 15_000 }),
  );
});

test("ゲストで出題中にブックマークする_ブックマークの画面に出て、開き直しても残る", async ({ page }) => {
  await page.goto(`${SAMPLE}/sections`);
  await clickUntil(
    () => page.getByRole("list", { name: "セクションの一覧" }).getByRole("button").first().click(),
    () => expect(page).toHaveURL(/\/play/, { timeout: 15_000 }),
  );
  const bookmark = page.getByRole("button", { name: /ブックマーク/ });
  await clickUntil(
    async () => {
      if ((await bookmark.getAttribute("aria-pressed")) !== "true") await bookmark.click();
    },
    () => expect(bookmark).toHaveAttribute("aria-pressed", "true", { timeout: 2_000 }),
  );
  for (let i = 0; i < 2; i++) {
    await page.goto("/bookmarks");
    await expect(page.locator("main")).not.toContainText("ブックマークした問題はありません");
    await expect(page.locator("main")).toContainText("サンプル資格");
  }
});

test("ゲストで自信なしを付けて採点する_復習と実績の画面に記録が出る", async ({ page }) => {
  await page.goto(`${SAMPLE}/sections`);
  await clickUntil(
    () => page.getByRole("list", { name: "セクションの一覧" }).getByRole("button").first().click(),
    () => expect(page).toHaveURL(/\/play/, { timeout: 15_000 }),
  );
  const unsure = page.getByRole("button", { name: /自信なし/ });
  await clickUntil(
    async () => {
      if ((await unsure.getAttribute("aria-pressed")) !== "true") await unsure.click();
    },
    () => expect(unsure).toHaveAttribute("aria-pressed", "true", { timeout: 2_000 }),
  );
  for (let i = 0; i < 5; i++) {
    await choose(page);
    if (await page.getByRole("button", { name: "採点する" }).count()) break;
    await page.getByRole("button", { name: /次の問題へ|回答せずに次へ/ }).click();
  }
  await page.getByRole("button", { name: "採点する" }).click();
  const confirm = page.getByRole("button", { name: "このまま採点する" });
  await clickUntil(
    async () => {
      if (await confirm.count()) await confirm.click({ timeout: 2_000 });
    },
    () => expect(page).toHaveURL(/\/result/, { timeout: 15_000 }),
  );

  await page.goto("/review");
  await expect(page.locator("main")).toContainText("復習を待っている問題:");
  await page.goto("/achievements");
  await expect(page.locator("main")).toContainText("サンプル資格");
  await expect(page.locator("main")).not.toContainText("まだ問題を解いていません");
});

test("ゲストで学習モードの単元の問題に回答する_正誤が表示される", async ({ page }) => {
  await page.goto(`${SAMPLE}/study/basics`);
  const answer = page.getByRole("button", { name: "回答する" });
  await clickUntil(
    async () => {
      if (!(await answer.isVisible()))
        await page
          .getByRole("button", { name: /問を解く/ })
          .first()
          .click();
    },
    () => expect(answer).toBeVisible({ timeout: 2_000 }),
  );
  await choose(page);
  await answer.click();
  await expect(page.getByRole("button", { name: /次の問題へ|結果を見る/ })).toBeVisible();
});

test("ゲストでログインが要る画面を開く_ログインの画面へ移る", async ({ page }) => {
  for (const path of ["/account", "/admin", "/admin/preview", "/contact/question"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login/);
  }
});

// 節の完了は、節のすべての問いに正解したときに記録される。正解は、体系ノートのデータから読む
test("ゲストで体系ノートの節の確認に全問正解する_完了が記録され_開き直しても残る", async ({ page }) => {
  const section = notebook.entries.find((e) => e.status === "verified" && e.checks.length > 1);
  if (!section) throw new Error("確認の問いのある節がない");
  await expectOpen(page, `${REAL}/notebook/${section.unit}/${section.id}`);
  for (const check of section.checks) {
    const item = page.getByRole("group", { name: check.question.replaceAll("`", "") });
    const text = check.choices.find((c) => c.key === check.correct)?.text.replaceAll("`", "") ?? "";
    await clickUntil(
      async () => {
        const answer = item.getByRole("button", { name: "回答する" });
        if (!(await answer.isVisible())) return;
        await item.locator("label", { hasText: text }).click({ timeout: 5_000 });
        await answer.click({ timeout: 2_000 });
      },
      () => expect(item.getByText("○ 正解です")).toBeVisible({ timeout: 2_000 }),
    );
  }
  await expect(page.getByText("完了として記録しました")).toBeVisible();
  await page.reload();
  await expect(page.getByText("完了として記録しています")).toBeVisible();
});
