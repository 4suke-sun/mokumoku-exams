"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useVisualStyle } from "@/lib/use-visual-style.ts";

// 標準の表示の、配置の部品(docs/app/design-tone.md の「標準の表示の配置」)。押す対象は 44px 以上にする。

/** 主ボタン。画面に 1 つだけ、次に進む操作に使う */
export const PRIMARY_BUTTON =
  "inline-flex min-h-13 items-center justify-center rounded-md bg-primary px-5 py-2 text-center font-bold text-on-primary hover:opacity-90 disabled:opacity-50";
/** 主ボタンの横に置くボタン */
export const SECONDARY_BUTTON =
  "inline-flex min-h-13 items-center justify-center rounded-md border border-line bg-surface px-4 py-2 text-center font-bold hover:border-primary disabled:opacity-50";
/** 本文の中に置く小さめのボタン */
export const SMALL_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-1 rounded-md border border-line bg-surface px-3 py-1 text-sm font-bold hover:border-primary disabled:opacity-50";

/** 上の階層へ戻るリンク。標準では押しやすい大きさのボタンの形、レガシーでは文字のリンクにする */
export function BackLink({
  href,
  children,
  legacyClass = "text-sm text-primary hover:underline",
}: {
  href: string;
  children: ReactNode;
  /** レガシーの表示での文字のリンクのクラス */
  legacyClass?: string;
}) {
  const legacy = useVisualStyle() === "legacy";
  return (
    <Link href={href} className={legacy ? legacyClass : `${SMALL_BUTTON} mb-2`}>
      {legacy ? null : <span aria-hidden="true">‹</span>}
      {children}
    </Link>
  );
}

/** 画面の下に固定する操作の列。次に進む主ボタンは、右端に置く。この列がある画面では、下のドックを出さない(globals.css) */
export function ActionBar({ children }: { children: ReactNode }) {
  return <div className="action-bar">{children}</div>;
}

/** 一覧の行の右端の印 */
export function RowMark({ open }: { open?: boolean }) {
  return (
    <span aria-hidden="true" className="shrink-0 text-lg text-muted">
      {open ? "▾" : "›"}
    </span>
  );
}

/** 1 行の一覧の枠。行は `RowLink` か、`row-item` を付けた要素 */
export function RowList({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul aria-label={label} className="row-list">
      {children}
    </ul>
  );
}

/** 行の全体を押して進むリンク。`sub` は 2 行目の補足、`end` は右端の数など */
export function RowLink({
  href,
  title,
  sub,
  end,
  titleClass = "",
}: {
  href: string;
  title: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  titleClass?: string;
}) {
  return (
    <li>
      <Link href={href} className="row-item">
        <span className="min-w-0 flex-1">
          <span className={`block font-bold ${titleClass}`}>{title}</span>
          {sub ? <span className="block text-sm text-muted">{sub}</span> : null}
        </span>
        {end}
        <RowMark />
      </Link>
    </li>
  );
}

/** 1 つを選ぶ切り替え。選んだものは `aria-pressed` と枠で示す */
export function Segmented<T extends string | number>({
  legend,
  options,
  value,
  onChange,
  showLegend = true,
}: {
  legend: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  showLegend?: boolean;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className={showLegend ? "text-sm font-bold" : "sr-only"}>{legend}</legend>
      <div className="flex">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
            className={`-ml-px min-h-11 flex-1 border px-2 py-1 text-sm font-bold first:ml-0 first:rounded-l-md last:rounded-r-md ${
              value === option.id ? "z-10 border-primary bg-soft text-primary" : "border-line bg-surface"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
