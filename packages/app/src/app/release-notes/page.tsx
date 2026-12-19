import type { Metadata } from "next";
import { ReleaseSection } from "@/components/release-section.tsx";
import { MarkReleasesSeen } from "@/components/release-seen.tsx";
import { isAdminRequest } from "@/lib/auth/admin-request.ts";
import { listReleases } from "@/lib/release-notes.ts";
import { isShareable } from "@/lib/release-share.ts";
import { siteUrl } from "@/lib/site.ts";

export const metadata: Metadata = { title: "リリースノート" };

export default async function ReleaseNotesPage() {
  const releases = listReleases();
  // 「X で共有」は、管理者にだけ出す(サーバー側で検証)。共有の URL を作る起点(SITE_URL)がない環境では出さない
  const shareOrigin = (await isAdminRequest()) ? siteUrl() : null;

  return (
    <article className="space-y-8">
      <MarkReleasesSeen />
      <h1 className="h1">リリースノート</h1>
      <p className="text-muted">
        版ごとの変更の内容です。新しい版から順に並んでいます。開発の仕組みの変更は、ここには載せていません。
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
