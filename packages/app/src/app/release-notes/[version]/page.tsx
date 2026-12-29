import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReleaseSection } from "@/components/release-section.tsx";
import { BackLink } from "@/components/standard-ui.tsx";
import { isReleaseVersion } from "@/lib/release-path.ts";
import {
  cardDescription,
  cardTitle,
  releaseCardUrl,
  releasePageUrl,
  SHARE_BRAND,
  shareableRelease,
} from "@/lib/release-share.ts";
import { siteUrl } from "@/lib/site.ts";

// 公開の URL(SITE_URL)を、ビルドのときではなく、実行の環境から読む。バージョンごとのページは、アクセスされたときに作る(全バージョンの事前生成はしない)
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ version: string }> };

/** 共有のカードの大きさ(`card/route.tsx` が作る画像と同じ) */
const CARD_SIZE = { width: 1200, height: 630 } as const;

/** 検索エンジンには出さない(共有のリンクの先としてだけ使う)。X のカードの取得には影響しない。 */
const NO_INDEX = { index: false, follow: false } as const;

async function releaseOf(params: Props["params"]) {
  const { version } = await params;
  return isReleaseVersion(version) ? shareableRelease(version) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const release = await releaseOf(params);
  if (!release) return { title: "リリースノート", robots: NO_INDEX };
  const origin = siteUrl();
  const title = cardTitle(release);
  const description = cardDescription(release);
  const image = origin ? { url: releaseCardUrl(origin, release.version), ...CARD_SIZE, alt: title } : null;
  return {
    title: `${release.version} のリリースノート`,
    description,
    robots: NO_INDEX,
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    openGraph: {
      title,
      description,
      siteName: SHARE_BRAND,
      locale: "ja_JP",
      type: "article",
      ...(origin ? { url: releasePageUrl(origin, release.version) } : {}),
      ...(image ? { images: [image] } : {}),
    },
    twitter: {
      // 画像があるときは、横長の大きなカード。画像がない環境(手元の開発など)は、文字だけのカード
      card: image ? "summary_large_image" : "summary",
      title,
      description,
      ...(image ? { images: [image.url] } : {}),
    },
  };
}

export default async function ReleasePage({ params }: Props) {
  const release = await releaseOf(params);
  if (!release) notFound();
  return (
    <article className="space-y-6">
      <h1 className="h1">{release.version} のリリースノート</h1>
      <ReleaseSection release={release} />
      <p>
        <BackLink href="/release-notes" legacyClass="text-primary underline">
          リリースノートの一覧へ
        </BackLink>
      </p>
    </article>
  );
}
