import type { Metadata } from "next";
import { SignupForm } from "@/components/signup-form.tsx";
import { safeNext } from "@/lib/auth/redirect.ts";

export const metadata: Metadata = { title: "新規登録" };

// `next` は、登録して確認コードを入れたあとに移る場所
export default async function SignupPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return (
    <div className="mx-auto max-w-md">
      <SignupForm next={safeNext(typeof next === "string" ? next : undefined)} />
    </div>
  );
}
