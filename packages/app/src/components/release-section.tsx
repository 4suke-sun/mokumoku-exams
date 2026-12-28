import { RELEASE_ITEM_LABELS, RELEASE_ITEM_TONES, type Release, userItems } from "@/lib/release-notes.ts";
import { tweetIntentUrl } from "@/lib/release-share.ts";
import { releaseUrl } from "@/lib/site.ts";

const SHARE_BUTTON =
  "inline-flex items-center justify-center rounded-md border border-line bg-surface px-3 py-2 text-sm font-bold text-fg hover:border-primary";

/**
 * バージョンごとのリリースノート 1 バージョン分の表示。`shareOrigin` を渡したときだけ(一覧の画面で、共有できるバージョンのとき)、
 * 「X で共有」のボタンを出す。ボタンは、X の投稿画面を新しいタブで開き、参照元の情報を渡さない。
 */
export function ReleaseSection({ release, shareOrigin }: { release: Release; shareOrigin?: string | null }) {
  const items = userItems(release);

  return (
    <section aria-labelledby={`${release.version}-title`} className="card space-y-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 id={`${release.version}-title`} className="text-xl font-bold">
          {release.version}
          <time dateTime={release.date} className="ml-3 text-sm font-normal text-muted">
            {release.date}
          </time>
        </h2>
        {shareOrigin ? (
          <a
            href={tweetIntentUrl(release, shareOrigin)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${release.version} を X で共有(新しいタブで開きます)`}
            className={SHARE_BUTTON}
          >
            X で共有
          </a>
        ) : null}
      </div>
      <p className="font-bold">{release.title}</p>
      {items.length === 0 ? (
        <p className="text-sm text-muted">
          開発者向けのアップデートです。詳細は
          {/* 外部リンクは、新しいタブで開き、参照元の情報を渡さない(使い方の画面と同じ) */}
          <a
            href={releaseUrl(release.version)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline"
          >
            こちら(外部サイト)
          </a>
          をご確認ください。
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.text} className="flex gap-2">
              <span className={`chip h-fit shrink-0 ${RELEASE_ITEM_TONES[item.type] ?? "tone-muted"}`}>
                {RELEASE_ITEM_LABELS[item.type] ?? item.type}
              </span>
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
