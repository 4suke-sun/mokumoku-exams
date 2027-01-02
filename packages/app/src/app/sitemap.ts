import type { MetadataRoute } from "next";
import { indexedExams } from "@/lib/indexed-exams.ts";
import { sitemapOf, siteUrl } from "@/lib/site.ts";

// 公開の URL(SITE_URL)を、ビルドのときではなく、実行の環境から読む
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return sitemapOf(siteUrl(), await indexedExams());
}
