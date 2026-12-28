---
name: dev-deploy
disable-model-invocation: true
description: Release まで済んだバージョンだけを、あとから本番へデプロイする。ふだんのデプロイは /dev-cycle の中で行う。前のバージョンへ戻すときや、途中で止まったデプロイをやり直すときに、人が `/dev-deploy <バージョン>` と打って使う。
---

# /dev-deploy — バージョンのデプロイだけを行う

ふだんは `/dev-cycle` が、マージの許可のあとに本番へのデプロイまで続ける。このスキルは、デプロイだけをやり直すときと、前のバージョンへ戻すときに使う。
手順の本体は `scripts/deploy.ts` にある。

## 守ること

- 差分とデプロイの出力は、`npm run -s mask` を通した形で読む。伏せていない出力を、会話、記録、コミットに出さない。
- 素の `cdk` と混在させない。`v1.0.0` までのデプロイは `cdkd` だけ(`CLAUDE.md`)。
- 失敗したら止めて、原因を直し、同じコマンドを再実行する。自動では戻さない。

## 手順

1. `node scripts/deploy.ts <バージョン>` で、前提、要否、静的な確認、差分までを行う(何も変えない)。
2. 差分の要約と「注意」の行を人に見せ、`AskUserQuestion` で承認を得る。承認は、人自身の発言に限る。
3. 承認のあと、印を書いて、メインのセッションが実行する。印は、バージョンのタグのコミットと、伏せた差分の全文を覆う(有効 60 分)。

   ```sh
   node scripts/approval.ts grant deploy <バージョン>
   set -o pipefail; npm run deploy -w @mokumoku-exams/infra -- --all < /dev/null 2>&1 | npm run -s mask > .drafts/deploy/deploy.masked.txt
   ```

   入力を閉じるのは、確認の問いが出たときに待ち続けないため。会話には、成否と件数だけを出す。
   印が切れて差分を取り直すと、ビルドのたびに変わるハッシュで止まる。違いがアセットのハッシュだけなら、そのことを添えて承認を求め直す。
4. `node scripts/deploy.ts <バージョン> --after` でスモークを行い、[画面の確認](../../../docs/browser-check.md)を通す。結果は、項目ごとに、成功、失敗、未確認で報告する。
