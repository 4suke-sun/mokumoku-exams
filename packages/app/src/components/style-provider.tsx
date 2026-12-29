"use client";

import type { ReactNode } from "react";
import { ServerStyleContext, useVisualStyle } from "@/lib/use-visual-style.ts";
import type { VisualStyle } from "@/lib/visual-style.ts";

export function StyleProvider({ initial, children }: { initial: VisualStyle; children: ReactNode }) {
  return <ServerStyleContext value={initial}>{children}</ServerStyleContext>;
}

/** 表示ごとに、部品を出し分ける。サーバーの部品からも使える(渡す要素は、選ばれた側だけが描画される)。 */
export function ByStyle({ standard, legacy }: { standard: ReactNode; legacy: ReactNode }) {
  return useVisualStyle() === "legacy" ? legacy : standard;
}
