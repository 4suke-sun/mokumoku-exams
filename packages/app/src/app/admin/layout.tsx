import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { isAdminRequest } from "@/lib/auth/admin-request.ts";

/**
 * 管理者の画面(`/admin` 以下)の共通の枠。入口(proxy)とは別に、ここでも ID トークンをサーバー側で検証し、
 * 管理者でなければ(未ログイン・検証の失敗を含む)ホームへ移す。配下に足した画面も、この確認を通る。
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  if (!(await isAdminRequest())) redirect("/");
  return children;
}
