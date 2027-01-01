export interface CommandSpec {
  name: string;
  summary: string;
}

/** 段階ごとのコマンド。各段階の版で、実装を足す */
export const COMMANDS: readonly CommandSpec[] = [
  { name: "collect", summary: "一次情報を集め、台帳に記録する" },
  { name: "facts", summary: "出典から事実カードを作る" },
  { name: "plan", summary: "出題の計画を立てる" },
  { name: "draft", summary: "問題の下書きを作る" },
  { name: "verify", summary: "下書きを検証する" },
  { name: "export", summary: "承認した下書きを data/ に書き出す" },
  { name: "eval", summary: "検証役の見落としと誤検出を測る" },
  {
    name: "eval-sweep",
    summary: "検証役の評価の結果に、目標のしきい値の候補を当てて比べ、決めた値を根拠つきで記録する",
  },
  { name: "eval-gate", summary: "プロンプト・モデル・設定を変えたあとの評価の合格の記録を、検査する・記録する" },
  { name: "judge", summary: "公開している問題を、判定の基準に照らして判定する" },
  { name: "solve", summary: "公開している問題を出典なしで解かせ、正答できた割合を測る" },
  { name: "judge-eval", summary: "判定役の見落としと誤検出を測る" },
  { name: "unpublish", summary: "判定の結果で、公開のままにしない問題を、非公開のファイルへ移す" },
  { name: "restore", summary: "書き直して確かめた非公開の問題を、同じ ID のまま公開へ戻す" },
  { name: "reasons", summary: "不採用と差し戻しの理由を集計する(記録は変えない)" },
  { name: "status", summary: "段階ごとの状態を表示する(読むだけ)" },
  { name: "score", summary: "公開している問題の書き方を、点数票で採点する(読むだけ)" },
  { name: "rehash", summary: "出典の本文のハッシュを、新しい定義へ移す(再検証の印は付けない)" },
];
