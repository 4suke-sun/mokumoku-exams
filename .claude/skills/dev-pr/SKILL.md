---
name: dev-pr
description: PR・Issue の起票や編集の前に、タイトルと本文を .drafts/ に下書きし、書いた側とは別の検査役のサブエージェントと機械検査で確認し、漏えいの指摘がなければ、検査した内容と同一のファイルから投稿する。PR は push も含めて、検査を 1 回にまとめる。PR や Issue を作る・編集するときは、必ずこの手順で行う。
---

# /dev-pr — 漏えいを確認してから PR・Issue を出す

PR・Issue のタイトルと本文は、リモートに残る。編集履歴も、あとから消せない。「出してから直す」は前提にしない。
PR ができると、ブランチの全コミットが参照として保持される。機械検査(`scripts/check-pr-secrets.ts`。Step 2 で手で実行する)は正規表現で
拾えるものを止める。このスキルは、**文脈で判断するもの**を確認する(機械検査との二重防御)。

PR を出すときは、push も含めて、検査を 1 回にまとめる(範囲の全コミット・作者・ブランチ名と、PR の下書きを、
まとめて検査する)。push は、検査が通ったあとに行う。人に聞くのは、main へのマージのときだけ(`/dev-cycle`)。commit のときに検査した差分は、台帳に記録されていれば、読み直さない
(`scripts/inspection-ledger.ts`)。

## 役割の分け方

| 役 | やること | してはいけないこと |
|---|---|---|
| メイン | 差分・Issue をもとに、タイトルと本文を `.drafts/` に書く(`writer-rules.md` に従う)。検査役を起動し、検査が通った下書きから投稿する | 検査が通る前の投稿、検査のあとの下書きの編集 |
| 検査役(別のサブエージェント。`inspector`、必要なら `inspector-deep`) | 下書きと差分を、`checklist.md` に沿って確認し、判定を返す | **一切の書き込み**(読み取り専用) |

書く側(メイン)と検査役は、別にする。検査役は `subagent_type: inspector`(Agent ツール。定義は `.claude/agents/`)。

## Step 0. 前提の確認

1. PR の場合: PR の範囲(`git log --oneline origin/main..HEAD`)が空でないか。検査は、この範囲の全体に対して行う。
   push は、Step 6 で行う(先に `/dev-push` はしない。push を飛ばす条件も Step 6 に書く)
2. PR の場合: ブランチが `main` でないこと(`git branch --show-current`)。
   `git remote get-url origin` が、意図したリポジトリであること
3. PR の場合: 対応する Issue があるか(ブランチ名が `<prefix>/#<番号>-…` か)
4. リリースする PR の場合: `data/release-notes.json` に、そのバージョンのエントリがあるか。バージョン番号の理由(`CLAUDE.md` の「進め方」のバージョンの決まりに照らしたもの)と、項目の種類の理由が、検査役への依頼にあるか(`writer-rules.md` の「書き方」)
5. タイトルが Conventional Commits か(`feat:` / `fix:` / `chore:` など)

Issue の場合は、さらに次を確かめる(決まりは `CONTRIBUTING.md` の「Issue」):

6. **重複の検索**: 起票の前に、メインのセッションが似た題の Issue を検索し、候補(番号・題・状態・マイルストーン)を人に見せる。
   「重複」と決めるのは人。検査役は、重複を探さず、決めない:

   ```sh
   gh issue list --state all --search "<題の語>" --limit 20 --json number,title,state,milestone
   ```

7. **バージョンとマイルストーン**: バージョン番号は、本文に書かず、マイルストーン(`vX.Y.Z`)だけで持つ。「対象バージョン」の行を書かない。
   バージョンが決まっている Issue にはそのバージョンのマイルストーンを、未定の Issue にはマイルストーンなしでラベル `later` を付ける。
   新しいマイルストーンが要るときは、説明に、そのバージョンの主題と、前のバージョンから何を前提にするかを書く。

PR と Issue のどちらも、次を確かめる:

8. **同じ記述の洗い出し**: 下書きに仕様・名前・数・振る舞いを書くときは、`/dev-commit` の Step 0 の 5 と同じ語(言い換えや列挙まで広げた検索語を含む)で検索し、
   リポジトリの文書や関係する Issue の記述と食い違わないことを、検査に出す前に確かめる
9. **手順の確かめ**: 下書き(Issue の「作業」など)に、人やメインのセッションが順に実行する手順を書くときは、`/dev-commit` の Step 0 の 8 と同じく、
   各段の入出力を実装で追い、通して実行して確かめてから書く。通して確かめていない手順は書かず、確かめられたことだけを書いて、手順は別の Issue に分ける
10. **範囲の照合**: `Closes` の Issue(複数なら全部)の本文を開き、完了の条件を読んで、下書きの確認の項目と作業の範囲が、同じ範囲かを確かめる。下書きが既存の方針の文言を引きながら、その文言に入らない種類のものを足すときは、方針の文言を直す作業を下書きに含める。読んだ Issue の番号と、完了の条件の項目数を、検査役への依頼に添える(`writer-rules.md` の「書き方」)

## Step 1. 下書きを書く

下書きの置き場所(gitignore 済み):

- PR: `.drafts/pr-<ブランチ名>.md`(1 行目がタイトル、空行を挟んで本文)。ブランチ名の `/` は `-` に置き換え、`#` は除く(例: `fix/#12-v0.9.0` → `.drafts/pr-fix-12-v0.9.0.md`)
- Issue: 新規は `.drafts/issues/<slug>.md`(番号は投稿まで決まらない)、既存の Issue の編集は `.drafts/issues/<番号>-<slug>.md`。1 行目が `# タイトル`、2 行目が空行、3 行目以降が本文
- 複数の Issue をまとめて起票・編集するときは、一覧(マニフェスト)も書く(メインのセッションが書いてよい)。一覧は、用途ごとの別名 `.drafts/issues/manifest-<用途>.json`
  (用途は英小文字・数字・ハイフンで、先頭は英小文字か数字、40 文字まで。例: `manifest-v0-99-0.json`、受け箱からの起票は `manifest-lessons.json`)にし、既定の名前(`manifest.json`)は使わない。
  `.drafts/` は同じ作業ツリーで並行するセッションが共有するので、名前を分けて、別のセッションの一覧と重ならないようにする(`scripts/post-issues.ts` は、決まりの形でない名前の一覧を拒否する)。
  1 行が 1 件で、`action`(`create` / `edit`)、`file`(下書きのファイル名)、編集なら `number`、`milestone`、`labels` を持つ:

  ```json
  [
    { "action": "create", "file": "example.md", "milestone": "v0.99.0", "labels": ["chore"] },
    { "action": "create", "file": "later-example.md", "labels": ["feat", "later"] },
    { "action": "create", "file": "lessons-example-key.md", "milestone": "v0.99.0", "labels": ["lessons"] },
    { "action": "edit", "file": "123-existing.md", "number": 123, "milestone": "v0.99.0" }
  ]
  ```

  受け箱から起票する Issue(`lessons-<キー>.md`)には、ラベル `lessons` を付ける。`node scripts/lessons.ts draft` が、下書きとともに、この項目(マイルストーンなし)を一覧へ足す
  (既定は `manifest-lessons.json`。`--manifest manifest-<用途>.json` で別の名前の一覧に足せる)。
  マイルストーンは、ここで決めて足す(`docs/lessons-workflow.md` の「繰り返しと Issue の候補」)。

メインのセッションが、対象(PR のブランチ範囲 `origin/main..HEAD`、または Issue の趣旨)をもとに、上の形式で下書きを書く。`Closes #<番号>` は番号ごとに 1 行ずつ書く。
書き方は、`/dev-commit` の Step 2 と `writer-rules.md` のとおり(現在の問題と決まりの形で書く。回数・バージョン・過去の作業の経緯は入れない。設定の値は、値だけを書き、値を選んだ理由のうち差分にない計算や根拠は書かない)。

## Step 2. 機械的な検査

```sh
node scripts/check-pr-secrets.ts <下書きファイル>
```

終了コードが 0 でなければ、指摘を直す(下書きを直し、再度検査する)。

PR の場合は、手元のテストが途中で止まった、または落ちたときは、`npm run test:all` で全件の結果を確かめてから進む(`CONTRIBUTING.md` の「手元の検査(PR の前)」)。

PR の場合は、push 前のフックと同じ検査(範囲内の全コミットの差分・メッセージ・作者)も先に行う:

```sh
printf 'refs/heads/%s %s refs/heads/%s %s\n' "$(git branch --show-current)" "$(git rev-parse HEAD)" "$(git branch --show-current)" 0000000000000000000000000000000000000000 | node scripts/check-push-secrets.ts
```

範囲の作者とコミッターが、GitHub の noreply アドレスか、Claude の署名の行(`Co-Authored-By:`)で使う noreply アドレスであることも確かめる(`git log --format='%h %ae %ce' origin/main..HEAD`。コミッターだけは、GitHub 上のマージが付ける noreply も認める。機械検査と同じ)。

PR の下書きに `Closes` がある場合は、`Closes` の Issue と、マイルストーン・リリースノートの最新のバージョンの対応も確かめる(`gh` で読むだけ。CI の PR でも同じ検査が動く):

```sh
node scripts/check-pr-closes.ts --body-file <下書きファイル>
```

`Closes` の Issue がどれもマイルストーンを持たない PR(Issue 単位の PR・hotfix)は、検査されない。止められたら、`Closes` の Issue、マイルストーン、`data/release-notes.json` の最新のバージョンをそろえる。

## Step 3. 検査役: 確認する

検査役は Bash を持たない。先に、検査役が読む入力を書き出す。PR の場合:

```sh
node scripts/prepare-inspection.ts --pr
```

Issue だけの場合も、拒否リストの置き場を検査役に渡すために実行する(何もステージしていなければ、差分は空で、置き場だけが出る):

```sh
node scripts/prepare-inspection.ts --cached
```

出力の最後の行が、入力のスタンプ(`スタンプ: …`)。入力を書き出し直す前と、片づける前に、走っている検査役がないことを確かめる。
書き出す前と、投稿の前(Step 6)に、同じ作業ディレクトリで別のセッションが動いていないかを確かめる(`/dev-commit` の Step 3 のとおり)。動いているときは、作業ツリーを分けてから進める(一覧の Issue が想定より早く投稿されるのを防ぐ)。

検査役に依頼する内容:

- 作業ディレクトリと、下書きファイルのパス
- 「`.claude/skills/dev-commit/checklist.md` を読み、その項目に沿って、下書きと、PR の場合は `.drafts/inspect/` のファイル
  (基準との差分。検査済みで `covered.txt` に挙げられたコミットの差分は除く。全コミットのメッセージ、ブランチ名)を確認する」
- 「`.drafts/inspect/denylist.txt` に挙がった拒否リストの置き場は、作業ツリーの外のものも含めて、すべて読む。1 つでも読めないときは、判定を `OK` にしない」(`inspector-rules.md` の「拒否リスト」)
- Step 0 の 8 で検索した語と、食い違いを直さないと決めた箇所(場所と理由)。検査役は、渡された語でリポジトリを検索して確かめてよい
- 下書きに手順を書いたときは、Step 0 の 9 の確かめの記録(確かめた段と、通して実行したかどうか。記録がなければ、依頼を出さない)
- Step 0 の 10 の照合の記録(読んだ `Closes` の Issue の番号と、完了の条件の項目数)。リリースする PR は、バージョン番号と項目の種類の理由
- 書いた側の「置いた前提」にある照合の記録(開いた関数・定数、文書と節の名前、確かめた境界の場合。`.claude/skills/dev-commit/writer-rules.md` の「照合の記録」)。検査役は、記録を読んで、照合の抜けを探す
- 検査の程度(`/dev-commit` の Step 3 の「検査の程度」のとおり。程度ごとの判定の範囲は `inspector-rules.md` の「判定の範囲」。参照先として渡すファイルは、既存で差分の対象ではないと書く。再検査では、前回の指摘の一覧と、直した箇所を添える。`.claude/skills/dev-commit/reconfirm.md` の「再検査の範囲と回数」)
- 「報告は、チェックリストの『報告のしかた(必ず守る)』に従う(値を引用しない。`.drafts/inspect/stamp.txt` のスタンプを書き写す。最後に `判定: OK/WARN/BLOCK`)」

検査役の報告のスタンプが、いまの入力と一致することを確かめる(`node scripts/prepare-inspection.ts --verify <報告のスタンプ>`。`inspector-deep` も使ったときは、報告ごとに、それぞれのスタンプで実行する)。
一致しなければ、止めて、入力を書き出し直して検査をやり直す。確かめたら、書き出したファイルを消す: `node scripts/prepare-inspection.ts --clean`

PR の差分に次のパスが含まれるときは、`inspector-deep`(Sonnet)も別に起動し、`inspector` と**両方**の判定を合わせる
(最も重い判定を採用する)。`scripts/`、`.githooks/`、`.github/workflows/`、`.claude/`。検査の仕組みそのものを変える差分は、
取りこぼしの出方が役ごとに違うため、2 つで補い合う。

入力が分担に分かれたとき(`parts.txt` があるとき)は、`/dev-commit` の Step 3 の「分担」のとおり、分担ごとに検査役を起動し、判定を合わせる。

## Step 4. 判定に応じて動く

| 判定 | 動き |
|---|---|
| `BLOCK` | **出さない。** 指摘(場所と種類)を見せ、直し方を提案する。下書きを直したら、`.claude/skills/dev-commit/reconfirm.md` のとおりやり直す。仕様・名前・数・振る舞いの記述を直したときは、先に Step 0 の 8 の検索をやり直す。ブランチに問題があれば、PR を作る前にコミットを直す |
| 漏えいについての `WARN` | **出さない。** 場所と種類を人に見せて、どうするかを聞く |
| そのほかの `WARN` / `OK` | Step 5 へ(直せる指摘は直して検査をやり直し、残したものは報告に含める) |

## Step 5. 印を書く

人の確認は待たない。次を控え、投稿のあとの報告に含める。

- 下書きの全文(タイトルと本文)
- 差分の要約と、push する範囲のコミット一覧、作者アドレスの確認結果(PR の場合)
- 一覧(マニフェスト)から Issue を投稿するときは、`--dry-run` の出力が、検査した下書きと一致すること(封印は、下書きと、各行の `action`・`number`・`milestone`・`labels` を覆う)
- 機械検査と検査役の判定(場所と種類のみ。値は引用しない)

検査が通った時点で、下書きのハッシュと、PR の場合は範囲の末尾のコミットとコミット数を控える
(再確認の条件は `.claude/skills/dev-commit/reconfirm.md`):

```sh
shasum -a 256 <下書きファイル>
git rev-parse HEAD && git rev-list --count origin/main..HEAD
```

続けて、メインのセッションが印を書く(検査が通った内容と、投稿する内容が同じことを、フックが確かめるためのもの。`.git` の下。有効 60 分。サブエージェントには書かせない。フックが止めるのは、サブエージェントからの `scripts/approval.ts grant` という直接の形だけ)。印がないと、フック(`scripts/approval-hook.ts`)が
push と、`gh pr create`・`gh issue create`、題・本文を変える `gh pr edit`・`gh issue edit` を止める(ラベルやマイルストーンだけの編集は止めない。`post-issues.ts` の中の投稿は、スクリプトの封印が止める)。印は、PR は範囲(ブランチ、末尾のコミット、コミット数)と下書きのハッシュを、
Issue は下書きのハッシュを覆う。`grant pr`・`grant issue` は、下書きの 3 行目以降を `<下書き>.body.md` に書き出し、題と本文のハッシュも印に入れて、置換を使わない投稿のコマンドを表示する:

```sh
node scripts/approval.ts grant pr <下書きファイル>      # PR(push も覆う)
node scripts/approval.ts grant issue <下書きファイル>   # Issue
```

一覧から Issue を投稿するときは、検査が通った直後に、一覧へ封印(下書きのハッシュと、一覧の項目 action・number・milestone・labels のハッシュ)を記録する。投稿は、封印と一致する下書きだけを行う。
封印の前に、一覧を読み直し、各項目の `file` が、検査の対象にした下書きと一致する(足された行も、欠けた行もない)ことを確かめる。一致しなければ封印せず、検査と承認をやり直す:

```sh
node scripts/post-issues.ts .drafts/issues/manifest-<用途>.json --seal
```

`--seal` は、封印のある項目の内容が変わっているときと、封印のある未投稿の行と封印のない未投稿の行が同じ一覧に混ざっているとき(承認のあとに足された項目)に、終了コード 1 で止まる(投稿済みの行は数えない)。
止まったら、足された項目も含めて検査と承認をやり直し、`--reseal` で封印し直す。一覧が丸ごと入れ替わり、どの行にも封印がないときは、最初の封印と見分けられないので、上の `file` の確かめで受ける。

## Step 6. 投稿

印を書くコマンド、push、投稿、デプロイは、**それぞれ単独のコマンドで実行し、`cd` を付けない。** 承認のフックは、実行の前にコマンドの全体を見て判定するので、1 つにまとめると、印がまだない、または照合できないとして止まる。別の作業ツリーで行うときは、先にその作業ツリーに入る(`EnterWorktree`)。

1. 投稿の直前に、もう一度ハッシュ(PR の場合は、範囲の末尾のコミットとコミット数も)を取り、Step 5 の値と**一致する**ことを確認する。
   一致しなければ、push も投稿もせず、`.claude/skills/dev-commit/reconfirm.md` のとおりやり直す
2. PR の場合: まず push する(承認済みの範囲)。リモートに同名のブランチがあり、upstream が設定されていて、`git log --oneline @{upstream}..HEAD` が空なら、push は飛ばす(すでに push 済み)。upstream がない、または `@{upstream}` を解決できないときは、push する。`--force` 系は使わない:

   ```sh
   git push -u origin "$(git branch --show-current)"
   ```

3. 下書きのファイルから投稿する(本文を手で打ち直さない。コマンドを組み替えるときは、zsh と BSD の道具で動く形にする。`docs/app/lessons/0015-zsh-and-bsd-command-pitfalls.md`):

   ```sh
   # PR(1 行目をタイトル、3 行目以降を本文として扱う)
   gh pr create --base main --title "$(head -n 1 <下書き>)" --body-file <(tail -n +3 <下書き>)
   # Issue(1 行目の「# 」を除いてタイトル、3 行目以降を本文として扱う)
   gh issue create --title "$(head -n 1 <下書き> | sed 's/^# //')" --body-file <(tail -n +3 <下書き>)
   ```

   作業ツリーに入ったセッションは、コマンド置換(`$(…)`)とプロセス置換(`<(…)`)を含む git・gh のコマンドを、実行の前に断る。そのときは、置換を使わない形にする。
   push は、送り先のブランチ名を直書きする(`git push -u origin <ブランチ名>`)。投稿は、`grant` が表示したコマンド(題の直書きと、書き出した本文のファイル)をそのまま使う。
   `gh pr edit`・`gh issue edit` で題・本文を変えるときも、同じ `--title '<題>' --body-file <下書き>.body.md` の形を使う:

   ```sh
   gh pr create --base main --title '<題>' --body-file <下書き>.body.md
   gh issue create --title '<題>' --body-file <下書き>.body.md
   ```

   Issue を一覧(マニフェスト)から投稿するときは、スクリプトを使う。投稿(フラグなし)では、封印(承認の時点のハッシュ)と一致しない下書き、
   題が Conventional Commits の形でない下書き、本文にバージョン番号の行がある下書き、マイルストーンもラベル `later` もない新規の Issue は、
   投稿せずに止まる:

   ```sh
   node scripts/post-issues.ts .drafts/issues/manifest-<用途>.json --dry-run   # 検査して、投稿する内容の概要(新規か編集か、ファイル、マイルストーン、ラベル)を表示する(何も投稿しない。封印は求めない)
   node scripts/post-issues.ts .drafts/issues/manifest-<用途>.json      # 投稿し、結果(番号・題・URL)を一覧に書き戻して表示する
   ```

   投稿の結果の一覧(番号・題・URL)は、人に報告する。一覧は `.drafts/`(gitignore 済み)に残る。

   - 投稿の前に、ラベル(`later` を含む)とマイルストーンが GitHub にあることを確かめる(なければ、`gh label create <名前>`、
     マイルストーンは `gh api repos/{owner}/{repo}/milestones -f title=vX.Y.Z -f description=<主題と前提>` で作る。バージョンを決めた Issue のためのものは、聞かずに作ってよい)
   - 途中で失敗したときは、投稿済みの行に結果が書き戻されている。原因を直して、同じコマンドを再実行する(投稿済みの行は飛ばす)。
     下書きや一覧の項目を直したときは、検査と承認をやり直し、`--reseal` で封印し直す
   - 既存の Issue の編集では、ラベルは追加だけ。マイルストーンを付けるときは、ラベル `later` を外す

4. `gh pr create` などの前に、承認の印を確かめるフックが動く(`.claude/settings.json`)。印がない、期限が切れた、範囲や下書きが承認のときと違うときは止まる。
   止まったときは、印の書き直しで回避せず、理由を人に伝えて、機械的な検査からやり直す。
   下書きの機械検査(`scripts/check-pr-secrets.ts`)は、Step 2 で承認の前に済ませてある
5. 作ったら、CI の結果を確認する。**最新のコミットの CI が通るまで、マージしない**
6. マージは、このスキルの範囲外(`/dev-cycle` で、検証環境での確認のあとに、人の許可を得て行う)

コメントやラベルなど、本文の残らない軽い操作は、機械検査のみで足りる(人の確認は省いてよい)。

## 引っかかりの記録

`BLOCK`・`WARN`・差し戻しなど、手戻りが出たときは、その場で受け箱へ足す(`node scripts/lessons.ts add …`。書式と種類のキーは `docs/lessons-workflow.md`)。
同じ種類が繰り返されたものは、リリースの締めで Issue の候補として提案される。
