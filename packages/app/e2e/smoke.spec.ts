import AxeBuilder from "@axe-core/playwright";
import { type Browser, type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import {
  FAKE_ADMIN_EMAIL,
  FAKE_ADMIN_PHRASE,
  FAKE_SEND_LIMIT_EMAIL,
  FAKE_SIGNUP_CODE,
  FAKE_USER_EMAIL,
  FAKE_USER_PHRASE,
  fakeSub,
} from "../src/lib/auth/fake.ts";
import { ownerTag } from "../src/lib/owner-tag.ts";

// 画面をまたぐ退行を見つけるための、主要な流れの通し確認(ログイン → 資格の一覧 → 出題 → 結果)。
// 履歴の保存先(DynamoDB)には接続しないので、履歴の API は、ブラウザの側で受けて応じる。保存の処理は単体・統合テストで確かめる。

async function stubHistory(page: Page) {
  const saved: unknown[] = [];
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await page.route("**/api/history/**", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/api/history/results" && request.method() === "POST") {
      saved.push(request.postDataJSON());
      return route.fulfill(json({}));
    }
    // 保存した結果だけ返す。ほかの読み込みは失敗にして、画面は初期の状態で開く
    if (pathname === "/api/history/results") return route.fulfill(json({ results: saved }));
    if (pathname === "/api/history/result") return route.fulfill(json({ result: saved.at(-1) }));
    return route.fulfill(json({}, 503));
  });
}

// 画面の移動を待つ確認は、押し直しと長めの待ちの形にそろえる。開発サーバーが画面を初めて組み立てるときや、読み込みの直後は、
// 押しても移らないことがある。1 回の待ちを長めにとり(移動が遅いだけのときに、押し直しを重ねない)、全体の上限の中で押し直す
async function clickUntilUrl(page: Page, target: Locator, url: RegExp) {
  await expect(async () => {
    await target.click();
    await expect(page).toHaveURL(url, { timeout: 15_000 });
  }).toPass({ timeout: 60_000 });
}

// 画面の準備(ハイドレーション)の前のチェックは、状態を変えないことがある。チェックが付くまで押し直す。
// 選択肢やチェックボックスは、この補助だけでチェックする(直接の check は、scripts/e2e-check-helper.test.ts が止める)
async function checkUntilChecked(target: Locator) {
  await expect(async () => {
    await target.check({ force: true, timeout: 5_000 });
    await expect(target).toBeChecked({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

// 読み込みが終わる前に押すと、フォームがページごと送信されてしまう。React が受け持つまで待つ
async function openLogin(page: Page) {
  await page.goto("/login");
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps"));
  });
}

// openLogin と同じく、フォームを React が受け持つまで待つ(ログイン以外の画面と、移ってきたあとの画面)
async function waitForForm(page: Page) {
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return form !== null && Object.keys(form).some((key) => key.startsWith("__reactProps"));
  });
}

async function openPage(page: Page, path: string) {
  await page.goto(path);
  await waitForForm(page);
}

async function login(page: Page, email = FAKE_USER_EMAIL, phrase = FAKE_USER_PHRASE) {
  await openLogin(page);
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(phrase);
  await page.getByRole("button", { name: "ログインする" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
}

// セクションの一覧の、先頭の行。下の主ボタンは、次に解くセクションへ変わるので使わない
const firstSection = (page: Page) => page.getByRole("list", { name: "セクションの一覧" }).getByRole("button").first();

// 資格の画面で、通常出題の行を開いて始める。読み込みが終わる前の押下は効かないので、開くまで押し直す。
// 開いている行をもう一度押すと閉じるので、開いているときは押さない
async function openNormal(page: Page) {
  const normal = page.getByRole("button", { name: /^通常出題/ });
  await expect(async () => {
    if ((await normal.getAttribute("aria-expanded")) !== "true") await normal.click();
    await expect(normal).toHaveAttribute("aria-expanded", "true", { timeout: 2_000 });
  }).toPass();
}

async function startNormal(page: Page) {
  await openNormal(page);
  await clickUntilUrl(page, page.getByRole("button", { name: /出題を始める$/ }), /\/exams\/EX-SMP-XX\/play/);
}

// 先頭の選択肢を選びながら、最後の問題まで進んで採点する(正誤は問わない)
async function answerAndFinish(page: Page) {
  await expect(page.getByRole("progressbar", { name: "進み具合" })).toBeVisible();
  for (let i = 0; i < 20; i++) {
    const choice = page.locator("input[type=radio], input[type=checkbox]").first();
    if (await choice.count()) await checkUntilChecked(choice);
    if (await page.getByRole("button", { name: "採点する" }).count()) break;
    await page.getByRole("button", { name: /次の問題へ|回答せずに次へ/ }).click();
  }
  await page.getByRole("button", { name: "採点する" }).click();
  // 未回答の確認が出たときだけ、確定する(採点のボタンは押し直さない。結果の画面へ移る途中で、消えることがある)
  const confirm = page.getByRole("button", { name: "このまま採点する" });
  await expect(async () => {
    if (await confirm.count()) await confirm.click({ timeout: 2_000 });
    await expect(page).toHaveURL(/\/result/, { timeout: 15_000 });
  }).toPass({ timeout: 60_000 });
}

/** アクセシビリティの自動検査の基準(WCAG 2.1 の A と AA) */
const A11Y_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** 開いている画面に、自動検査で見つかる違反がないことを確かめる。違反は、規則の ID と件数だけで示す */
async function expectAccessible(page: Page, name: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(A11Y_TAGS).analyze();
  expect(
    violations.map((v) => `${v.id}(${v.nodes.length} 箇所)`),
    `${name}のアクセシビリティの違反`,
  ).toEqual([]);
}

test("ログインが要る画面を未ログインで開く_ログインの画面へ送られる", async ({ page }) => {
  await page.goto("/account");
  await expect(page).toHaveURL(/\/login\?next=%2Faccount/);
  await expect(page.getByRole("heading", { name: "ログイン" })).toBeVisible();
});

test("以前の試験コードの URL_新しいコードの URL へ永続的に転送され、問い合わせも引き継がれる", async ({ request }) => {
  const response = await request.get("/exams/SAMPLE/result?at=2026-10-01", { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(new URL(response.headers().location ?? "", "http://localhost").pathname).toBe("/exams/EX-SMP-XX/result");
  expect(response.headers().location).toContain("at=2026-10-01");
});

test("誤ったパスワード_ログインできず、理由を示す", async ({ page }) => {
  await openLogin(page);
  await page.getByLabel("メールアドレス").fill(FAKE_USER_EMAIL);
  await page.getByLabel("パスワード").fill("wrong-Password-000");
  await page.getByRole("button", { name: "ログインする" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("資格の一覧から出題と結果まで_通して進める", async ({ page }) => {
  await stubHistory(page);
  await login(page);

  await page.goto("/exams");
  await clickUntilUrl(
    page,
    page.getByRole("link", { name: /サンプル資格\(動作確認用\)/ }).first(),
    /\/exams\/EX-SMP-XX$/,
  );

  await startNormal(page);

  await answerAndFinish(page);

  await expect(page).toHaveURL(/\/exams\/EX-SMP-XX\/result/);
  await expect(page.locator("main")).toContainText("正答");
});

/** 端末に残っている、ゲストの記録のキー */
const guestKeys = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("mokumoku:v1:guest:")));

test("ログインせずに解く_結果が端末にだけ残り_ログインすると同じ結果の画面に戻って取り込める", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const history: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/history/")) history.push(pathname);
  });

  // ゲスト: ログインの画面を通らずに、ホームから結果まで進める
  await page.goto("/");
  await expect(page.getByText(/ゲストで利用中です/)).toBeVisible();
  await expectAccessible(page, "ホーム(ゲスト)");
  await page.goto("/exams/EX-SMP-XX");
  await startNormal(page);
  await answerAndFinish(page);
  await expect(page).toHaveURL(/\/exams\/EX-SMP-XX\/result\?at=/);
  const resultUrl = page.url();
  await expect(page.getByText(/この結果は、この端末にだけ残っています/)).toBeVisible();
  await expectAccessible(page, "結果(ゲスト)");

  // 開き直しても残り、学習の状況にも出る。アカウントの API は呼ばない
  await page.reload();
  await expect(page.locator("main")).toContainText("正答");
  await page.goto("/exams/EX-SMP-XX/dashboard");
  await expect(page.getByText("連続 1 日")).toBeVisible();
  expect(history).toEqual([]);

  // 結果の画面からログインすると、同じ画面に戻り、取り込むかを聞かれる
  await page.goto(resultUrl);
  await page.getByRole("region", { name: "ゲストの案内" }).getByRole("link", { name: "ログイン" }).click();
  await page.waitForURL((url) => url.pathname === "/login");
  await waitForForm(page);
  await page.getByLabel("メールアドレス").fill(FAKE_USER_EMAIL);
  await page.getByLabel("パスワード").fill(FAKE_USER_PHRASE);
  await page.getByRole("button", { name: "ログインする" }).click();
  await expect(page).toHaveURL(resultUrl);
  const notice = page.getByRole("region", { name: "ゲストの記録の取り込み" });
  await expect(notice).toContainText("結果 1 件");
  await expectAccessible(page, "取り込みの案内");
  await notice.getByRole("button", { name: "取り込む" }).click();
  await expect(page.getByText("ゲストの記録をアカウントに取り込みました。")).toBeVisible();
  await expect(page.locator("main")).toContainText("正答");
  expect(await guestKeys(page)).toEqual([]);

  // アカウントに入ったので、端末の記録がなくても見える
  await page.evaluate(() => localStorage.clear());
  await page.goto(resultUrl);
  await expect(page.locator("main")).toContainText("正答");
});

test("スマートフォンの幅で横に長いコードを含む設問_画面の幅に収まり_解説と同じ幅になる", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await stubHistory(page);
  await page.route("**/api/questions", async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { questions: { questionText: string }[] };
    for (const question of body.questions) {
      question.questionText = `次のコードを読んでください。\n\n\`\`\`sql\n${"x".repeat(60)}\n\`\`\``;
    }
    await route.fulfill({ response, json: body });
  });
  await login(page);
  await page.goto("/exams/EX-SMP-XX");
  await openNormal(page);
  const each = page.getByRole("button", { name: "1 問ごと" }).filter({ visible: true });
  await each.click();
  await expect(each).toHaveAttribute("aria-pressed", "true");
  await startNormal(page);

  // 自由記述の問題は、選択肢を持たないので飛ばす
  const choice = page.locator("fieldset input").first();
  await expect(page.locator("#question-text pre")).toBeVisible();
  while ((await choice.count()) === 0) await page.getByRole("button", { name: "回答せずに次へ" }).click();
  await checkUntilChecked(choice);
  await page.getByRole("button", { name: "回答する" }).click();
  const explanation = page.locator("details", { hasText: "解説を見る" }).first();
  await expect(explanation).toBeVisible();

  const width = async (target: Locator) => Math.round((await target.boundingBox())?.width ?? 0);
  expect(await width(page.locator("fieldset", { has: page.locator("#question-text") }))).toBe(await width(explanation));
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

/** 押す操作のうち、高さが 44px に満たないもの。文章の中のリンク(同じ段落にほかの文字があるもの)は数えない */
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("main a, main button, main summary")].flatMap((el) => {
      const { width, height } = el.getBoundingClientRect();
      const inText = [...(el.parentElement?.childNodes ?? [])].some(
        (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
      );
      return width > 1 && height > 0 && height < 43.5 && !inText ? [`${el.textContent?.trim()}: ${height}`] : [];
    }),
  );

test("標準の表示のスマートフォンの幅_単独で置く操作の高さは、どの画面でも 44px 以上ある", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const expectTargets = async (name: string) =>
    expect(await smallTargets(page), `${name}の 44px 未満の操作`).toEqual([]);
  const paths = ["/", "/login", "/signup", "/forgot-password", "/exams", "/contact", "/bookmarks", "/review"];
  for (const path of [...paths, "/achievements", "/exams/EX-SMP-XX/info", "/release-notes/v0.96.0", "/help"]) {
    await page.goto(path);
    await expect(page.locator("main h1").first()).toBeVisible();
    // 使い方などの、折りたたんだ中の操作も測る
    await page.evaluate(() => {
      for (const details of document.querySelectorAll("details")) details.open = true;
    });
    await expectTargets(path);
  }
  await page.goto("/exams/EX-SMP-XX");
  await startNormal(page);
  await expect(page.getByRole("button", { name: "中断する" })).toBeVisible();
  await expectTargets("出題");
  await answerAndFinish(page);
  await expect(page.getByRole("heading", { name: "問題ごとの結果" })).toBeVisible();
  await page.getByRole("button", { name: /^すべて/ }).click();
  await page.evaluate(() => {
    for (const details of document.querySelectorAll("details")) details.open = true;
  });
  await expectTargets("結果");
  await page.goto("/exams/EX-SMP-XX/dashboard");
  await expect(page.getByText("連続 1 日")).toBeVisible();
  await page.evaluate(() => {
    for (const details of document.querySelectorAll("details")) details.open = true;
  });
  await expectTargets("学習の状況");
});

test("標準の表示で画面の移動に時間がかかる_読み込み中の表示は、見出しに重ならない", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/exams");
  await expect(page.getByRole("link", { name: /サンプル資格\(動作確認用\)/ }).first()).toBeVisible();
  // 画面の中身の取得を遅らせて、読み込み中の表示が出るまで待たせる
  await page.route(/_rsc=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.continue().catch(() => {});
  });
  const badge = page.locator(".loading-badge");
  await expect(async () => {
    await page.getByRole("link", { name: "使い方" }).or(page.locator("main a.row-item").first()).first().click();
    await expect(badge).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  const box = await badge.boundingBox();
  const heading = await page.locator("main h1").first().boundingBox();
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(heading?.y ?? 0);
});

test("版ごとの公開ページとカード画像_ログインなしで開け_共有のボタンは出ない", async ({ page, request }) => {
  await page.goto("/release-notes/v0.96.0");
  await expect(page.getByRole("heading", { level: 1, name: "v0.96.0 のリリースノート" })).toBeVisible();
  await expect(page.getByRole("link", { name: /X で共有/ })).toHaveCount(0);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
    "content",
    "https://example.com/release-notes/v0.96.0/card",
  );
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  await expectAccessible(page, "版ごとのリリースノート(ログインなし)");

  const card = await request.get("/release-notes/v0.96.0/card");
  expect(card.status()).toBe(200);
  expect(card.headers()["content-type"]).toBe("image/png");
  expect((await request.get("/release-notes/v9.9.9/card")).status()).toBe(404);
});

test("X で共有のボタン_ログインなしでも一般の利用者でも管理者でも出て_X の投稿画面を開く", async ({ page }) => {
  const share = page.getByRole("link", { name: "v0.96.0 を X で共有(新しいタブで開きます)" });
  const openNotes = async () => {
    await page.goto("/release-notes");
    await expect(page.getByRole("heading", { level: 1, name: "リリースノート" })).toBeVisible();
  };

  await openNotes();
  await expect(share).toBeVisible();

  await login(page);
  await openNotes();
  await expect(share).toBeVisible();

  // 同じブラウザで、管理者に切り替える(Cookie を消して、ログインし直す)
  await page.context().clearCookies();
  await login(page, FAKE_ADMIN_EMAIL, FAKE_ADMIN_PHRASE);
  await openNotes();
  await expect(share).toBeVisible();
  const href = new URL((await share.getAttribute("href")) ?? "");
  expect(href.origin + href.pathname).toBe("https://x.com/intent/tweet");
  expect(href.searchParams.get("text")).toContain("【もくもく問題集 v0.96.0】");
  expect(href.searchParams.get("text")).toMatch(
    /\nhttps:\/\/example\.com\/release-notes\/v0\.96\.0\n\n#もくもく問題集$/,
  );
  await expect(share).toHaveAttribute("target", "_blank");
  await expect(share).toHaveAttribute("rel", "noopener noreferrer");
});

test("主要な画面_WCAG 2.1 AA の自動検査で違反がない", async ({ page }) => {
  // 表示の動き(フェードイン)の途中の半透明の文字を、コントラストの違反として数えないよう、動きを減らす設定で開く
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubHistory(page);
  await openLogin(page);
  await expectAccessible(page, "ログイン");
  await openPage(page, "/signup");
  await expectAccessible(page, "新規登録");
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 1, name: "利用規約とプライバシーポリシー" })).toBeVisible();
  await expectAccessible(page, "利用規約とプライバシーポリシー");
  // 利用者のデータを使わない画面は、ログインなしで開ける
  await page.goto("/help");
  await expect(page.getByRole("heading", { level: 1, name: "使い方" })).toBeVisible();
  await expectAccessible(page, "使い方");
  await page.goto("/release-notes");
  await expect(page.getByRole("heading", { level: 1, name: "リリースノート" })).toBeVisible();
  // お問い合わせは、開けるが、送るにはログインが要る
  await page.goto("/contact");
  await expect(page.getByText("送信するにはログインが必要です。")).toBeVisible();
  await expect(page.getByRole("link", { name: "アカウントを作成する" })).toHaveAttribute("href", "/signup");
  await expect(page.getByRole("button", { name: "送る" })).toHaveCount(0);
  await expectAccessible(page, "お問い合わせ(ログインなし)");
  await login(page);

  await page.goto("/exams");
  await expect(page.getByRole("link", { name: /サンプル資格\(動作確認用\)/ }).first()).toBeVisible();
  await expectAccessible(page, "資格の一覧");

  await page.goto("/exams/EX-SMP-XX/sections");
  const start = firstSection(page);
  await expect(start).toBeVisible();
  await expectAccessible(page, "セクションの一覧");
  await clickUntilUrl(page, start, /\/exams\/EX-SMP-XX\/play/);
  await expect(page.getByRole("progressbar", { name: "進み具合" })).toBeVisible();
  await expectAccessible(page, "出題");

  await answerAndFinish(page);
  await expect(page).toHaveURL(/\/exams\/EX-SMP-XX\/result/);
  await expect(page.locator("main")).toContainText("正答");
  await expectAccessible(page, "結果");
});

test("セクションの進捗_別の端末(保存のない新しいブラウザ)でログインしても、同じ進捗が見える", async ({ browser }) => {
  const first = await browser.newContext();
  const page = await first.newPage();
  await login(page);
  await page.goto("/exams/EX-SMP-XX/sections");
  const start = firstSection(page);
  await clickUntilUrl(page, start, /\/exams\/EX-SMP-XX\/play/);
  // 進捗の保存は、結果の画面へ移るときに、待たずに送られる。保存が終わる前に最初のブラウザを閉じると、送信が切れる
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PUT" && new URL(response.url()).pathname === "/api/history/sections",
  );
  await answerAndFinish(page);
  await expect(page).toHaveURL(/\/exams\/EX-SMP-XX\/result/);
  await saved;
  await first.close();

  // 端末の保存(localStorage)を持たない、別のブラウザの状態
  const second = await browser.newContext();
  const other = await second.newPage();
  await login(other);
  await other.goto("/exams/EX-SMP-XX/sections");
  const firstCard = other.getByRole("listitem").filter({ hasText: "セクション 1" }).first();
  await expect(firstCard).toBeVisible();
  await expect(firstCard).not.toContainText("未挑戦");
  await second.close();
});

test("以前の試験コードで保存した端末の記録_転送後の画面に引き継がれ、旧いキーは消える", async ({ page }) => {
  await login(page);
  const owner = ownerTag(fakeSub(FAKE_USER_EMAIL));
  const record = { correct: 5, total: 5, finishedAt: "2026-10-01T00:00:00.000Z" };
  await page.evaluate(
    ({ key, best }) => {
      localStorage.setItem(key, JSON.stringify({ examCode: "SAMPLE", best: { "0": best } }));
    },
    { key: `mokumoku:v1:${owner}:sections:SAMPLE`, best: record },
  );
  await page.goto("/exams/SAMPLE/sections");
  await expect(page).toHaveURL(/\/exams\/EX-SMP-XX\/sections/);
  await expect(page.getByRole("listitem").filter({ hasText: "セクション 1" }).first()).toContainText("満点");
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":sections:")));
  expect(keys).toEqual([`mokumoku:v1:${owner}:sections:EX-SMP-XX`]);
});

test("持ち主の印のない端末の記録_読まずに消え、アカウントへ取り込まれない", async ({ page, context }) => {
  await login(page);
  // ほかの試験が解かないセクションの番号で置く(読まれて取り込まれたら、アカウントの進捗に現れる)
  await page.evaluate(() => {
    const best = { "99": { correct: 5, total: 5, finishedAt: "2026-10-01T00:00:00.000Z" } };
    localStorage.setItem("mokumoku:v1:sections:EX-SMP-XX", JSON.stringify({ examCode: "EX-SMP-XX", best }));
  });
  await page.goto("/exams/EX-SMP-XX/sections");
  await page.waitForLoadState("networkidle");
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes(":sections:")));
  expect(keys).not.toContain("mokumoku:v1:sections:EX-SMP-XX");
  expect(await serverSectionBest(context)).not.toHaveProperty("99");
});

/** アカウントのセクションの進捗(サーバーに保存したもの)。セクションの番号ごとの記録 */
async function serverSectionBest(context: BrowserContext): Promise<Record<string, unknown>> {
  const response = await context.request.get("/api/history/sections?examCode=EX-SMP-XX");
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { progress: { best: Record<string, unknown> } };
  return body.progress.best;
}

/**
 * アカウント A(利用者)でセクション 1 を解き、通常出題を途中まで進めて、同じブラウザの状態のまま、
 * `switchAccount` で A のログインを終えてから、アカウント B(管理者)でログインする。
 * A の進捗と出題の途中が、B の画面に出ず、B のアカウントにも保存されないことを確かめる。
 */
async function switchAccountsInSameBrowser(browser: Browser, switchAccount: (page: Page) => Promise<void>) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const ownerA = ownerTag(fakeSub(FAKE_USER_EMAIL));
  const ownerB = ownerTag(fakeSub(FAKE_ADMIN_EMAIL));

  // A: セクション 1 を解き、通常出題を途中まで進める
  await login(page);
  await page.goto("/exams/EX-SMP-XX/sections");
  const start = firstSection(page);
  await clickUntilUrl(page, start, /\/exams\/EX-SMP-XX\/play/);
  await answerAndFinish(page);
  await expect(page).toHaveURL(/\/exams\/EX-SMP-XX\/result/);
  await page.goto("/exams/EX-SMP-XX");
  await startNormal(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "前回の続き" })).toBeVisible();
  const keysOfA = await page.evaluate(() => Object.keys(localStorage));
  expect(keysOfA).toContain(`mokumoku:v1:${ownerA}:session:EX-SMP-XX`);
  expect(keysOfA).toContain(`mokumoku:v1:${ownerA}:sections:EX-SMP-XX`);

  // 同じブラウザの状態(端末の記録はそのまま)で、B に切り替える
  await switchAccount(page);
  await login(page, FAKE_ADMIN_EMAIL, FAKE_ADMIN_PHRASE);

  // B: 「前回の続き」に、A の出題の途中が出ない
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "前回の続き" })).toHaveCount(0);

  // B: セクションの一覧に、A の進捗が出ず、B のアカウントにも取り込まれない
  await page.goto("/exams/EX-SMP-XX/sections");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("listitem").filter({ hasText: "セクション 1" }).first()).toContainText("未挑戦");
  // B: モード選択に、A の出題の途中(続きから解く)が出ない
  await page.goto("/exams/EX-SMP-XX");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "前回の続きから" })).toHaveCount(0);
  expect(await serverSectionBest(context)).toEqual({});

  // 端末の記録: A の分は A のキーに残り、B のキーには A の記録が入らない
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys).toContain(`mokumoku:v1:${ownerA}:session:EX-SMP-XX`);
  expect(keys).not.toContain(`mokumoku:v1:${ownerB}:session:EX-SMP-XX`);
  const sectionsOfB = await page.evaluate(
    (key) => localStorage.getItem(key),
    `mokumoku:v1:${ownerB}:sections:EX-SMP-XX`,
  );
  expect(sectionsOfB === null ? {} : JSON.parse(sectionsOfB).best).toEqual({});
  await context.close();
}

test("同じブラウザでログアウトして別のアカウントでログイン_前のアカウントの進捗と出題の途中は出ず、保存されない", async ({
  browser,
}) => {
  await switchAccountsInSameBrowser(browser, async (page) => {
    await page.getByRole("button", { name: "ログアウト" }).filter({ visible: true }).first().click();
    await page.waitForURL((url) => url.pathname.startsWith("/login"));
  });
});

test("ログアウトを経ずに別のアカウントでログイン_前のアカウントの進捗と出題の途中は出ず、保存されない", async ({
  browser,
}) => {
  // セッションの期限が切れたときと同じく、ログインの Cookie だけがなくなり、端末の記録は残る
  await switchAccountsInSameBrowser(browser, async (page) => {
    await page.context().clearCookies();
  });
});

// 登録に使う、規則に合うパスワード。実行時に組み立てる
const SIGNUP_PHRASE = ["Signup", "Example", "123"].join("-");

async function fillSignup(page: Page, email: string) {
  await openPage(page, "/signup");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(SIGNUP_PHRASE);
  await page.getByLabel("パスワード(確認)").fill(SIGNUP_PHRASE);
  await page.getByRole("button", { name: "登録する" }).click();
}

test("ログインの画面から新規登録して確認コードを入れる_ログインした状態でホームへ移り_退会するとログインできなくなる", async ({
  page,
}) => {
  // 開発サーバーの代替の認証はメモリ上なので、実行ごとに別のメールアドレスにする
  const email = `signup-${Date.now()}@example.com`;
  await openLogin(page);
  await clickUntilUrl(page, page.locator("main").getByRole("link", { name: "新規登録" }), /\/signup$/);
  await fillSignup(page, email);
  await expect(page.getByRole("heading", { level: 1, name: "確認コードの入力" })).toBeVisible();
  await page.getByLabel("確認コード").fill(FAKE_SIGNUP_CODE);
  await page.getByRole("button", { name: "確認する" }).click();
  await page.waitForURL((url) => url.pathname === "/");

  await page.goto("/account");
  await page.getByRole("button", { name: "退会する…" }).click();
  await page.getByLabel("パスワード", { exact: true }).fill(SIGNUP_PHRASE);
  await page.getByRole("button", { name: "退会する", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(page.getByRole("status").filter({ hasText: "退会しました" })).toBeVisible();
  await waitForForm(page);

  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(SIGNUP_PHRASE);
  await page.getByRole("button", { name: "ログインする" }).click();
  // 画面の移動を読み上げる Next の領域も alert なので、通知の部品(data-kind)に絞る
  await expect(page.locator('[role="alert"][data-kind="error"]')).toContainText("正しくありません");
});

test("確認コードの送信の上限に当たる_登録の画面に上限の文言を出す", async ({ page }) => {
  await fillSignup(page, FAKE_SEND_LIMIT_EMAIL);
  await expect(page.locator('[role="alert"][data-kind="error"]')).toContainText("1 日 50 通まで");
  await expect(page.getByRole("button", { name: "登録する" })).toBeVisible();
});
