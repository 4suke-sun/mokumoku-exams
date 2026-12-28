import type { Metadata } from "next";
import { ReleaseSection } from "@/components/release-section.tsx";
import { MarkReleasesSeen } from "@/components/release-seen.tsx";
import { listReleases } from "@/lib/release-notes.ts";
import { isShareable, shareOriginOf } from "@/lib/release-share.ts";
import { siteUrl } from "@/lib/site.ts";

export const metadata: Metadata = { title: "リリースノート" };

// 共有の URL の起点(SITE_URL)を、ビルドのときではなく、実行の環境から読む
export const dynamic = "force-dynamic";

export default function ReleaseNotesPage() {
  const releases = listReleases();
  // 「X で共有」は、ログインなしを含む全員に出す。独自ドメインの公開の URL(SITE_URL)がない環境では出さない
  const shareOrigin = shareOriginOf(siteUrl());

  return (
    <article className="space-y-8">
      <MarkReleasesSeen />
      <h1 className="h1">リリースノート</h1>
      <p className="text-muted">
        バージョンごとの変更の内容です。新しいバージョンから順に並んでいます。開発の仕組みの変更は、ここには載せていません。
      </p>

      {releases.map((release) => (
        <ReleaseSection
          key={release.version}
          release={release}
          shareOrigin={shareOrigin && isShareable(release) ? shareOrigin : null}
        />
      ))}
    </article>
  );
}
