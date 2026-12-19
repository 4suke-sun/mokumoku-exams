import { headers } from "next/headers";
import { authenticateAdmin } from "./admin.ts";
import { guardDeps } from "./deps.ts";

/** いまのリクエストの利用者が管理者か。サーバー側で ID トークンを検証する。設定の不備などで確かめられないときも、管理者ではないとする。 */
export async function isAdminRequest(): Promise<boolean> {
  try {
    return (await authenticateAdmin((await headers()).get("cookie"), guardDeps())) !== null;
  } catch {
    return false;
  }
}
