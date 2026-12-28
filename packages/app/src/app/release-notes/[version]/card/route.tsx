import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { CARD_TEMPLATE, releaseCardElement } from "@/lib/release-card.tsx";
import { isReleaseVersion } from "@/lib/release-path.ts";
import { shareableRelease } from "@/lib/release-share.ts";

export const dynamic = "force-dynamic";

const FONT_FILE = join(process.cwd(), "src/assets/fonts/NotoSansJP-Bold.subset.woff");
const MASCOT_FILE = join(process.cwd(), "src/assets/brand/mascot.png");

/**
 * バージョンごとの共有のカード画像(ログインなしで取れる)。共有できないバージョン・バージョンの形でない名前は 404。
 * 見た目は、すべて雛形(`lib/release-card.tsx`)が決める。ここは、バージョンを引き、素材を読み、画像にするだけ。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  const release = isReleaseVersion(version) ? shareableRelease(version) : null;
  if (!release) return new Response(null, { status: 404 });

  const [font, mascot] = await Promise.all([readFile(FONT_FILE), readFile(MASCOT_FILE)]);
  const mascotSrc = `data:image/png;base64,${mascot.toString("base64")}`;
  return new ImageResponse(releaseCardElement(release, mascotSrc), {
    width: CARD_TEMPLATE.width,
    height: CARD_TEMPLATE.height,
    fonts: [{ name: CARD_TEMPLATE.fontFamily, data: font, weight: CARD_TEMPLATE.fontWeight, style: "normal" }],
  });
}
