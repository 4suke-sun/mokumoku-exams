"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { loginHref, signupHref } from "@/lib/auth/redirect.ts";
import { GUEST_OWNER } from "@/lib/storage.ts";
import { useStorageOwner } from "@/lib/use-storage-owner.ts";

/** いま開いている画面(問い合わせの文字列を含む)。ログインのあとに戻る場所に使う */
function useHere(): string {
  const pathname = usePathname();
  const [search, setSearch] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: 画面が変わったら、読み直す
  useEffect(() => {
    setSearch(window.location.search);
  }, [pathname]);
  // ログインと登録の画面では、その画面の `next` を引き継がず、ホームに戻す(繰り返しの移動を避ける)
  return ["/login", "/signup", "/forgot-password"].includes(pathname) ? "/" : `${pathname}${search}`;
}

const LINK_CLASS =
  "inline-flex items-center justify-center rounded-md border border-line bg-surface px-3 py-2 text-sm font-bold text-fg hover:border-primary";

function GuestLinks() {
  const here = useHere();
  return (
    <div className="flex flex-wrap gap-2">
      <Link href={loginHref(here)} className={LINK_CLASS}>
        ログイン
      </Link>
      <Link href={signupHref(here)} className={LINK_CLASS}>
        新規登録
      </Link>
    </div>
  );
}

/** メニューに出す、ゲストの印と、ログインと新規登録への入口。ログイン中と、確かめている間は出さない */
export function GuestAccount() {
  if (useStorageOwner() !== GUEST_OWNER) return null;
  return (
    <div className="space-y-2">
      <p>
        <span className="chip tone-primary">ゲスト</span>
      </p>
      <GuestLinks />
    </div>
  );
}

/** ゲストにだけ出す案内(ホームと結果の画面)。文と、ログインと新規登録への入口 */
export function GuestNotice({ children }: { children: ReactNode }) {
  if (useStorageOwner() !== GUEST_OWNER) return null;
  return (
    <section aria-label="ゲストの案内" className="space-y-3 rounded-md border border-primary bg-soft p-4">
      <p>{children}</p>
      <GuestLinks />
    </section>
  );
}
