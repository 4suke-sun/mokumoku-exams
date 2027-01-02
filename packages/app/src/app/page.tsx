import Link from "next/link";
import { GuestNotice } from "@/components/guest-notice.tsx";
import { HomePredictions } from "@/components/home-predictions.tsx";
import { ResumeCards } from "@/components/resume-cards.tsx";
import { PRIMARY_BUTTON } from "@/components/standard-ui.tsx";
import { ByStyle } from "@/components/style-provider.tsx";
import { toScored } from "@/lib/dashboard.ts";
import { listPublishedExams, loadQuestions } from "@/lib/exam-data.ts";

export default async function HomePage() {
  // 続きから解けるかの判定に必要な情報だけを渡す(問題の本文や正解は、出題画面で読み込む)
  const exams = await Promise.all(
    listPublishedExams().map(async (exam) => ({
      examCode: exam.examCode,
      name: exam.name,
      questionIds: (await loadQuestions(exam)).map((q) => q.questionId),
    })),
  );

  // 合格予測の集計に要る情報(正解と分野)だけを渡す
  const entries = await Promise.all(
    listPublishedExams().map(async (exam) => ({ exam, questions: (await loadQuestions(exam)).map(toScored) })),
  );

  return (
    <section className="space-y-6">
      <GuestNotice>
        ゲストで利用中です。記録はこの端末にだけ残ります。登録すると、ほかの端末でも続きを解けます。
      </GuestNotice>
      {/* 表示の切り替え(ByStyle)は両方の要素をサーバーから送るので、画像は lazy にする。lazy でないと、出さないほうの画像まで
          先読みされる */}
      <ByStyle
        standard={
          <div className="flex items-center justify-between gap-4 rounded-md border border-line bg-soft p-5">
            <div className="space-y-3">
              <h1 className="h1">ホーム</h1>
              <p>今日はどの資格を勉強しますか?</p>
              <Link href="/exams" className={PRIMARY_BUTTON}>
                資格を選ぶ
              </Link>
            </div>
            {/* biome-ignore lint/performance/noImgElement: 小さな固定の画像なので、最適化の経路を通さずに出す */}
            <img
              src="/brand/mascot.png"
              alt=""
              width={256}
              height={256}
              loading="lazy"
              className="size-24 shrink-0 sm:size-32"
            />
          </div>
        }
        legacy={
          <>
            <h1>
              {/* ロゴの画像は、背景が透明で、文字が濃い色なので、テーマにかかわらず明るい面に載せる */}
              <span className="brand-plate">
                {/* biome-ignore lint/performance/noImgElement: 小さな固定の画像なので、最適化の経路を通さずに出す */}
                <img
                  src="/brand/logo-full.png"
                  alt="もくもく問題集"
                  width={640}
                  height={203}
                  loading="lazy"
                  className="h-20 w-auto sm:h-24"
                />
              </span>
            </h1>
            <p className="leading-relaxed text-muted">
              クラウド資格の問題集です。解いた問題の解説を読み、間違えた問題を解き直せます。
            </p>
            {/* 資格を選ぶ導線を、続きのカードと合格予測より先に出す(資格が増えても、最初に目に入るように) */}
            <Link
              href="/exams"
              className="inline-block rounded-md bg-primary px-5 py-3 font-bold text-on-primary hover:opacity-90"
            >
              資格を選ぶ
            </Link>
          </>
        }
      />
      <ResumeCards exams={exams} />
      <HomePredictions entries={entries} />
    </section>
  );
}
