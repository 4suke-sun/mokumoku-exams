import type { ReactElement } from "react";
import { SHARE_BRAND, SHARE_CARD_FOOTER } from "./release-share.ts";

/**
 * サマリの件数と 1 件の文字数の上限。`data/release-notes.json` の検査(`scripts/lib/release-notes-check.ts` の
 * `MAX_SUMMARY_COUNT` と `MAX_SUMMARY_LENGTH`)と同じ値で、テストが一致を確かめる(検査の処理は、アプリに読み込まない)。
 */
export const CARD_MAX_BULLETS = 3;
export const CARD_MAX_BULLET_LENGTH = 30;

/**
 * 共有のカード画像の雛形。画像の見た目は、すべてここで決まる。ルート(`app/release-notes/[version]/card/route.tsx`)は、
 * バージョンの名前とサマリを渡して、この関数が作る要素を画像にするだけで、配色・大きさ・並びを自分では持たない(テストが確かめる)。
 *
 * 構図は、画面の上部のロゴと同じ: 左にマスコット(雲)、右に「もくもく問題集」を大きな太字で置く。
 * 文字は、同梱のフォント(Noto Sans JP の Bold)の太字だけ。画像の中では CSS の変数が使えないので、配色は固定する。
 *
 * 文字の大きさは、サマリの最大(件数 `CARD_MAX_BULLETS`、1 件 `CARD_MAX_BULLET_LENGTH` 文字)が、1 行に収まる大きさに決めている
 * (全角の文字は、文字の大きさと同じ幅。収まることは `release-card.test.tsx` が計算で確かめる)。縦も、最大の件数で収まる。
 * 万一あふれても、折り返さず、末尾を省略して、構図を崩さない。
 */
export const CARD_TEMPLATE = {
  width: 1200,
  height: 630,
  paddingX: 64,
  paddingY: 40,
  colors: { background: "#eaf1fc", text: "#12151a", primary: "#1d4ed8", muted: "#475066" },
  fontFamily: "Noto Sans JP",
  fontWeight: 700,
  mascotSize: 128,
  headerGap: 24,
  brandFontSize: 64,
  titleFontSize: 72,
  bulletFontSize: 34,
  bulletGap: 12,
  footerFontSize: 30,
} as const;

/** 画像の中の、文字を置ける幅 */
export const CARD_CONTENT_WIDTH = CARD_TEMPLATE.width - CARD_TEMPLATE.paddingX * 2;

/** カードの箇条書きの 1 行の幅の最大(先頭の「・」を含む。全角の文字は、文字の大きさと同じ幅) */
export const CARD_BULLET_MAX_WIDTH = (CARD_MAX_BULLET_LENGTH + 1) * CARD_TEMPLATE.bulletFontSize;

/** 縦の並びの高さの見積もり(行の高さは、文字の大きさの 1.4 倍まで)。最大の件数のとき */
export function cardContentHeight(bulletCount: number = CARD_MAX_BULLETS): number {
  const t = CARD_TEMPLATE;
  const line = (size: number) => Math.ceil(size * 1.4);
  return (
    t.paddingY * 2 +
    Math.max(t.mascotSize, line(t.brandFontSize)) +
    line(t.titleFontSize) +
    bulletCount * (line(t.bulletFontSize) + t.bulletGap) +
    line(t.footerFontSize)
  );
}

const nowrap = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

/** カード画像の要素。`mascotSrc` は、マスコットの画像のデータ URI。 */
export function releaseCardElement(
  release: { version: string; summary?: readonly string[] },
  mascotSrc: string,
): ReactElement {
  const t = CARD_TEMPLATE;
  const lines = (release.summary ?? []).slice(0, CARD_MAX_BULLETS);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: `${t.paddingY}px ${t.paddingX}px`,
        background: t.colors.background,
        color: t.colors.text,
        fontFamily: t.fontFamily,
        fontWeight: t.fontWeight,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: t.headerGap }}>
          {/* biome-ignore lint/performance/noImgElement: 画像の生成(satori)の中の要素で、next/image は使えない */}
          <img src={mascotSrc} width={t.mascotSize} height={t.mascotSize} alt="" />
          <div style={{ fontSize: t.brandFontSize, color: t.colors.primary, ...nowrap }}>{SHARE_BRAND}</div>
        </div>
        <div style={{ fontSize: t.titleFontSize, marginTop: 8, ...nowrap }}>{`${release.version} アップデート!`}</div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 16 }}>
          {lines.map((line) => (
            <div
              key={line}
              style={{ fontSize: t.bulletFontSize, marginTop: t.bulletGap, ...nowrap }}
            >{`・${line}`}</div>
          ))}
        </div>
      </div>
      <div style={{ fontSize: t.footerFontSize, color: t.colors.muted, ...nowrap }}>{SHARE_CARD_FOOTER}</div>
    </div>
  );
}
