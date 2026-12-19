import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { isReleaseVersion } from "@/lib/release-path.ts";
import { SHARE_BRAND, SHARE_CARD_FOOTER, shareableRelease } from "@/lib/release-share.ts";

export const dynamic = "force-dynamic";

const SIZE = { width: 1200, height: 630 } as const;
const FONT_FILE = join(process.cwd(), "src/assets/fonts/NotoSansJP-Bold.subset.woff");

// 画像は固定の配色にする(ライト・ダークのどちらの面でも読める。画像の中では CSS の変数が使えない)
const COLORS = { background: "#eaf1fc", text: "#12151a", primary: "#1d4ed8", muted: "#475066" } as const;

/**
 * 版ごとの共有のカード画像(ログインなしで取れる)。共有できない版・版の形でない名前は 404。
 * 日本語の文字のフォントは、`src/assets/fonts` に同梱した Noto Sans JP の Bold(範囲外の文字は空白になる)。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  const release = isReleaseVersion(version) ? shareableRelease(version) : null;
  if (!release) return new Response(null, { status: 404 });

  const font = await readFile(FONT_FILE);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "56px 72px",
        background: COLORS.background,
        color: COLORS.text,
        fontFamily: "Noto Sans JP",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: 40, color: COLORS.primary }}>{SHARE_BRAND}</div>
        <div style={{ fontSize: 72, marginTop: 8 }}>{`${release.version} アップデート!`}</div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 32 }}>
          {(release.summary ?? []).map((line) => (
            <div key={line} style={{ fontSize: 40, marginTop: 12 }}>{`・${line}`}</div>
          ))}
        </div>
      </div>
      <div style={{ fontSize: 32, color: COLORS.muted }}>{SHARE_CARD_FOOTER}</div>
    </div>,
    { ...SIZE, fonts: [{ name: "Noto Sans JP", data: font, weight: 700, style: "normal" }] },
  );
}
