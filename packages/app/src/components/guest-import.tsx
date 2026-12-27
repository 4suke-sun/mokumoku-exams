"use client";

import { usePathname } from "next/navigation";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Notice } from "@/components/notice.tsx";
import { isGuestPage } from "@/lib/guest-pages.ts";
import {
  describeGuest,
  type GuestSummary,
  guestTotal,
  importGuest,
  summarizeGuest,
} from "@/lib/history/guest-import.ts";
import { isPlaying } from "@/lib/nav.ts";
import { browserStore, GUEST_OWNER, guestStore, removeOwnerRecords, storageOwner } from "@/lib/storage.ts";
import { useStorageOwner } from "@/lib/use-storage-owner.ts";

type State =
  | { step: "hidden" }
  | { step: "ask" | "busy" | "failed" | "confirm-delete"; summary: GuestSummary }
  | { step: "done" }
  | { step: "deleted" };

const PRIMARY =
  "rounded-md bg-primary px-4 py-2 text-sm font-bold text-on-primary hover:opacity-90 disabled:opacity-50";
const SECONDARY =
  "rounded-md border border-line bg-surface px-4 py-2 text-sm font-bold text-fg hover:border-primary disabled:opacity-50";

function readSummary(): GuestSummary | null {
  try {
    const summary = summarizeGuest(window.localStorage, guestStore());
    return guestTotal(summary) > 0 ? summary : null;
  } catch {
    // 保存が禁止されているときなど。記録がないものとして扱う
    return null;
  }
}

/**
 * ログインしたあと、この端末にゲストの記録が残っていれば、本文の上に、アカウントへ取り込むかを聞く案内を出す。
 * 「あとで」で閉じると、ページを開き直すまで出さない。出題中は出さない。
 * 取り込んだあとは、記録を出す画面を描き直して、取り込んだ記録を読み直させる。
 */
export function GuestImport({ children }: { children: ReactNode }) {
  const owner = useStorageOwner();
  const pathname = usePathname();
  const [state, setState] = useState<State>({ step: "hidden" });
  const [version, setVersion] = useState(0);
  const account = owner && owner !== GUEST_OWNER ? owner : null;

  useEffect(() => {
    const summary = account ? readSummary() : null;
    setState(summary ? { step: "ask", summary } : { step: "hidden" });
  }, [account]);

  async function start() {
    if (!account || !("summary" in state)) return;
    setState({ step: "busy", summary: state.summary });
    const isCurrent = () => storageOwner() === account;
    const finished = await importGuest(window.localStorage, guestStore(), browserStore(), isCurrent).catch(() => false);
    if (!isCurrent()) return;
    const rest = finished ? null : readSummary();
    setState(rest ? { step: "failed", summary: rest } : { step: "done" });
    setVersion((n) => n + 1);
  }

  function discard() {
    try {
      removeOwnerRecords(window.localStorage, GUEST_OWNER);
    } catch {
      return;
    }
    setState({ step: "deleted" });
  }

  return (
    <>
      {state.step === "hidden" || isPlaying(pathname) ? null : (
        <div className="mb-6">
          <ImportNotice
            state={state}
            onImport={() => void start()}
            onLater={() => setState({ step: "hidden" })}
            onDelete={() => "summary" in state && setState({ step: "confirm-delete", summary: state.summary })}
            onCancelDelete={() => "summary" in state && setState({ step: "ask", summary: state.summary })}
            onDiscard={discard}
          />
        </div>
      )}
      {/* 書きかけのフォームを消さないよう、記録を出す画面のときだけ描き直す */}
      <Fragment key={isGuestPage(pathname) ? version : 0}>{children}</Fragment>
    </>
  );
}

function ImportNotice({
  state,
  onImport,
  onLater,
  onDelete,
  onCancelDelete,
  onDiscard,
}: {
  state: Exclude<State, { step: "hidden" }>;
  onImport: () => void;
  onLater: () => void;
  onDelete: () => void;
  onCancelDelete: () => void;
  onDiscard: () => void;
}) {
  if (state.step === "done") return <Notice kind="success">ゲストの記録を、アカウントに取り込みました。</Notice>;
  if (state.step === "deleted") return <Notice kind="success">ゲストの記録を、この端末から消しました。</Notice>;
  const count = describeGuest(state.summary);
  if (state.step === "confirm-delete") {
    return (
      <section aria-label="ゲストの記録の削除の確認" className="card space-y-3 border-warn p-4">
        <p>この端末に残っているゲストの記録({count})を消します。消した記録は、元に戻せません。消してよいですか。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onDiscard} className={PRIMARY}>
            消す
          </button>
          <button type="button" onClick={onCancelDelete} className={SECONDARY}>
            やめる
          </button>
        </div>
      </section>
    );
  }
  const busy = state.step === "busy";
  return (
    <section aria-label="ゲストの記録の取り込み" className="card space-y-3 border-primary p-4">
      {state.step === "failed" ? (
        <Notice kind="error">
          取り込めなかった記録があります(残り: {count})。時間をおいて、もう一度お試しください。
        </Notice>
      ) : (
        <p>この端末に、ゲストで解いた記録があります({count})。このアカウントに取り込みますか。</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={onImport} className={PRIMARY}>
          {busy ? "取り込んでいます…" : state.step === "failed" ? "もう一度試す" : "取り込む"}
        </button>
        <button type="button" disabled={busy} onClick={onLater} className={SECONDARY}>
          あとで
        </button>
        <button type="button" disabled={busy} onClick={onDelete} className={SECONDARY}>
          取り込まずに消す
        </button>
      </div>
    </section>
  );
}
