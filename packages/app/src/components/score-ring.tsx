"use client";

import { useEffect, useState } from "react";
import { countUpValue } from "@/lib/count-up.ts";
import { usePrefersReducedMotion } from "@/lib/use-visual-style.ts";
import { effectsEnabled } from "@/lib/visual-style.ts";

type Props = {
  /** 最終的に表示する割合(0〜100) */
  percent: number;
  /** 合格ラインに達しているか(色を決める) */
  reached: boolean;
};

const DURATION_MS = 1200;
const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * 正答率の表示。読み上げには、最終の値だけを伝える。
 * 円のゲージと、0 から最終の値まで増える数値で示す。
 * 動きを減らす設定の端末では、カウントアップしない。
 */
export function ScoreRing({ percent, reached }: Props) {
  const animate = effectsEnabled(usePrefersReducedMotion());
  // この部品は、結果の読み込みが終わった後にだけ描画される(サーバーでは描画されない)。
  // 最初の描画から 0 にしておき、最終の値が一瞬見えるちらつきを避ける
  const [shown, setShown] = useState(() => (animate ? 0 : percent));

  useEffect(() => {
    if (!animate) {
      setShown(percent);
      return;
    }
    setShown(0);
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const value = countUpValue(percent, now - start, DURATION_MS);
      setShown(value);
      if (value !== percent) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [percent, animate]);

  const offset = CIRCUMFERENCE * (1 - shown / 100);

  return (
    <div className="shrink-0" role="img" aria-label={`正答率 ${percent}%`}>
      <div data-ring="" className="relative size-36">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
          <circle cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="10" className="stroke-line" />
          <circle
            cx="60"
            cy="60"
            r={RADIUS}
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={offset}
            className={reached ? "stroke-correct" : "stroke-warn"}
          />
        </svg>
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center text-3xl font-bold tabular-nums"
        >
          {shown}%
        </span>
      </div>
    </div>
  );
}
