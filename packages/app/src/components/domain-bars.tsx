export type BarRow = {
  key: string;
  label: string;
  /** バーの長さ(0〜100) */
  percent: number;
  /** 行の右に添える数値の文字(読み上げにも使う) */
  detail: string;
  /** 文字の色のクラス(分野の色) */
  textClass?: string;
  /** バーの色のクラス */
  barClass: string;
  /** 注意の印(合格ラインより下)。色だけでなく文字でも伝える */
  warn?: boolean;
};

type Props = {
  rows: readonly BarRow[];
  /** 表の見出し・バーの一覧の名前 */
  caption: string;
};

function Bars({ rows, caption }: Pick<Props, "rows" | "caption">) {
  return (
    <ul aria-label={caption} className="space-y-3">
      {rows.map((row) => (
        <li key={row.key} className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
            <span className={`font-bold ${row.textClass ?? ""}`}>
              {row.label}
              {row.warn ? <span className="ml-2 chip tone-orange">合格ラインより下</span> : null}
            </span>
            <span>{row.detail}</span>
          </div>
          <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-line">
            <div className={`motion-bar h-full rounded-full ${row.barClass}`} style={{ width: `${row.percent}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** 分野ごとのバー。数値は文字でも添えるので、バーは飾りとして読み上げない。 */
export function DomainBars({ rows, caption }: Props) {
  return <Bars rows={rows} caption={caption} />;
}
