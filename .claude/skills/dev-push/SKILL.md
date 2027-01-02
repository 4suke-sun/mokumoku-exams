---
name: dev-push
description: git push の前に、push する範囲の全コミット・ブランチ名・作者情報に、認証情報・環境固有の値・個人情報・意図しない作者のメールアドレスが混ざっていないかを、機械的な検査と検査役のサブエージェントで確認し、漏えいの指摘がなければ push する。push するときは、必ずこの手順で行う。
---

# /dev-push — 漏えいを確認してから push する

push すると、その範囲の**履歴すべて**がリモートに載る。最後のコミットだけでなく、途中のコミットも見る
(あとで消した値も、途中のコミットには残っている)。フック(`.githooks/pre-push`)は正規表現で拾えるものを
止める。このスキルは、**文脈で判断するもの**と**作者情報**を確認する(フックとの二重防御)。

PR も出すときは、このスキルではなく `/dev-pr` を使う(push も含めて、検査が 1 回になる)。
commit のときに検査した差分は、台帳に記録されていれば読み直さない(`scripts/inspection-ledger.ts`)。

検査は、検査役のサブエージェント(Agent ツール、`subagent_type: inspector`。定義は `.claude/agents/`)が行う。コミットを作った
セッションとは別の、文脈を引き継がない目で見る。**漏えいの疑いがあるときは push せず、止まって人に伝える。**

## Step 0. 範囲と作者情報の確認

1. `git branch --show-current` でブランチを確認する。`main` への直接 push は、リリースタグの運用に従う
   ときだけで、通常はしない
2. push する範囲を決める: `git log --oneline origin/main..HEAD`(新規ブランチ)、
   既存ブランチなら `git log --oneline @{upstream}..HEAD`。**空なら、ここで止める**(push するものがない。
   `/dev-pr` は、このスキルを使わず、push を飛ばす条件を Step 6 で別に判断する。PR の作成が残っているので、push だけを飛ばして先へ進む)
3. 範囲の全コミットの作者とコミッターが、GitHub の noreply アドレスか、Claude の署名の行(`Co-Authored-By:`)で使う noreply アドレスであることを確認する:
   ```sh
   git log --format='%h %ae %ce' origin/main..HEAD
   ```
   `…@users.noreply.github.com` と Claude の署名用の noreply 以外があれば、**止めて報告する**(コミッターだけは、GitHub 上のマージが付ける noreply も認める。機械検査と同じ)
4. `git remote get-url origin` が、意図したリポジトリであることを確認する

## Step 1. 機械的な検査

pre-push フックと同じ検査を、先に実行する。標準入力は `<ローカルref> <ローカルSHA> <リモートref> <リモートSHA>`
の形式。新規ブランチのリモート SHA は 40 桁の 0:

```sh
printf 'refs/heads/%s %s refs/heads/%s %s\n' "$(git branch --show-current)" "$(git rev-parse HEAD)" "$(git branch --show-current)" 0000000000000000000000000000000000000000 | node scripts/check-push-secrets.ts
```

終了コードが 0 でなければ、指摘を直す。

## Step 2. 検査役: 確認する

検査役は Bash を持たない。先に、検査役が読む入力を書き出す(範囲は Step 0 で決めたもの):

```sh
node scripts/prepare-inspection.ts --range <Step 0 で決めた範囲>
```

出力の最後の行が、入力のスタンプ(`スタンプ: …`)。入力を書き出し直す前と、片づける前に、走っている検査役がないことを確かめる。

検査役に依頼する内容:

- 作業ディレクトリ
- 「`.claude/skills/dev-commit/checklist.md` を読み、その項目に沿って、`.drafts/inspect/` のファイル
  (範囲の全コミットの差分。検査済みで `covered.txt` に挙げられたコミットの差分は除く。**コミットメッセージ、ブランチ名**)を確認する。最後のコミットだけで済ませない」
- 「`.drafts/inspect/denylist.txt` に挙がった拒否リストの置き場は、作業ツリーの外のものも含めて、すべて読む。1 つでも読めないときは、判定を `OK` にしない」(`inspector-rules.md` の「拒否リスト」)
- 検査の程度(`/dev-commit` の Step 3 の「検査の程度」のとおり。程度ごとの判定の範囲は `inspector-rules.md` の「判定の範囲」。参照先として渡すファイルは、既存で差分の対象ではないと書く。再検査では、前回の指摘の一覧と、直した箇所を添える。`.claude/skills/dev-commit/reconfirm.md` の「再検査の範囲と回数」)
- 「報告は、チェックリストの『報告のしかた(必ず守る)』に従う(値を引用しない。`.drafts/inspect/stamp.txt` のスタンプを書き写す。最後に `判定: OK/WARN/BLOCK`)」

検査役の報告のスタンプが、いまの入力と一致することを確かめる(`node scripts/prepare-inspection.ts --verify <報告のスタンプ>`。`inspector-deep` も使ったときは、報告ごとに、それぞれのスタンプで実行する)。
一致しなければ、止めて、入力を書き出し直して検査をやり直す。確かめたら、書き出したファイルを消す: `node scripts/prepare-inspection.ts --clean`

範囲の差分に次のパスが含まれるときは、`inspector-deep`(Sonnet)も別に起動し、`inspector` と**両方**の判定を合わせる
(最も重い判定を採用する)。`scripts/`、`.githooks/`、`.github/workflows/`、`.claude/`。検査の仕組みそのものを変える差分は、
取りこぼしの出方が役ごとに違うため、2 つで補い合う。

入力が分担に分かれたとき(`parts.txt` があるとき)は、`/dev-commit` の Step 3 の「分担」のとおり、分担ごとに検査役を起動し、判定を合わせる。

## Step 3. 判定に応じて動く

| 判定 | 動き |
|---|---|
| `BLOCK` | **push しない。** 指摘(場所と種類、どのコミットか)を見せ、直し方を提案する。まだ push していないので、コミットを作り直せる(`git reset --soft` で戻して、直して、コミットし直す)。直したら、`.claude/skills/dev-commit/reconfirm.md` のとおりやり直す |
| 漏えいについての `WARN` | **push しない。** 場所と種類を人に見せて、どうするかを聞く |
| そのほかの `WARN` / `OK` | Step 4 へ |

## Step 4. 印を書く

人の確認は待たない。次を控え、push のあとの報告に含める。

- push する範囲のコミット一覧と、差分の要約(ファイル単位)
- 作者アドレスの確認結果
- 機械検査と検査役の判定(場所と種類のみ。値は引用しない)

検査が通った時点で、範囲の末尾のコミットとコミット数を控え、push の直前にもう一度取って比べる。
検査のあとに範囲が変わったときは、`.claude/skills/dev-commit/reconfirm.md` に従う。

続けて、メインのセッションが印を書く(`.git` の下。有効 60 分)。印がないと、フック(`scripts/approval-hook.ts`)が push を止める:

```sh
node scripts/approval.ts grant push                      # 新しいブランチ(範囲の起点は origin/main)
node scripts/approval.ts grant push --base @{upstream}   # upstream のあるブランチ(Step 0 で決めた範囲と同じ起点)
```

## Step 5. push

印を書くコマンドと push は、**それぞれ単独のコマンドで実行し、`cd` を付けない**(承認のフックは、実行の前にコマンドの全体を見て判定する)。別の作業ツリーで行うときは、先にその作業ツリーに入る(`EnterWorktree`)。

push の直前に、範囲の末尾のコミットとコミット数をもう一度取り、Step 4 で控えた値と一致することを確かめる(`.claude/skills/dev-commit/reconfirm.md`)。

```sh
git push -u origin "$(git branch --show-current)"
```

- `--force` / `--force-with-lease` は、このスキルでは実行しない。必要なら、理由を説明して人の承認を待つ
- フックが止めたときは、承認の印の書き直しで回避せず、理由(印がない・期限切れ・範囲が承認のときと違う)を人に伝えて、Step 0 からやり直す
- push が失敗したら、原因を確認してから、1 回だけ再試行する
- PR も出すなら、push の前に `/dev-pr` を使う(push も含めて、検査が 1 回になる)。このスキルで先に push したあとに PR だけ出すときも、`/dev-pr` を使う

## 引っかかりの記録

`BLOCK`・`WARN`・差し戻しなど、手戻りが出たときは、その場で受け箱へ足す(`node scripts/lessons.ts add …`。書式と種類のキーは `docs/lessons-workflow.md`)。
同じ種類が繰り返されたものは、リリースの締めで Issue の候補として提案される。
