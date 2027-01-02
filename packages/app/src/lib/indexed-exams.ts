import { listPublishedExams } from "@/lib/exam-data.ts";
import { loadNotebook, visibleEntries } from "@/lib/notebook-data.ts";
import type { IndexedExam } from "@/lib/site.ts";

/** 公開中の資格ごとの、検索エンジンに案内する画面の材料。体系ノートは、利用者に出している見出しだけを数える */
export async function indexedExams(): Promise<IndexedExam[]> {
  return Promise.all(
    listPublishedExams().map(async (exam) => {
      const notebook = await loadNotebook(exam);
      return {
        examCode: exam.examCode,
        notebook: notebook && {
          units: notebook.units.map((unit) => unit.id),
          entries: visibleEntries(notebook.entries, false).map(({ unit, id }) => ({ unit, id })),
        },
      };
    }),
  );
}
