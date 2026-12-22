import { jstDate } from "@/lib/study-days.ts";

/** 受験できる最終日(`YYYY-MM-DD`)を過ぎたか。最終日の当日は、まだ受験できる。日付は日本時間で比べる。 */
export function isExamEnded(lastExamDate: string, now: string | number = Date.now()): boolean {
  return jstDate(now) > lastExamDate;
}
