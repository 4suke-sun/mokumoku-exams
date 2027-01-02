import type { MetadataRoute } from "next";
import { indexedExams } from "@/lib/indexed-exams.ts";
import { robotsOf, siteUrl } from "@/lib/site.ts";

// 公開の URL(SITE_URL)を、ビルドのときではなく、実行の環境から読む
export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  return robotsOf(siteUrl(), await indexedExams());
}
