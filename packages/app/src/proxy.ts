import { type NextRequest, NextResponse } from "next/server";
import { logApiFailure } from "@/lib/api/log.ts";
import { isAdmin, isAdminPath } from "@/lib/auth/admin.ts";
import { guardDeps } from "@/lib/auth/deps.ts";
import { authenticate, isGuestPath, isPublicPath } from "@/lib/auth/guard.ts";
import { isOriginVerified, ORIGIN_VERIFY_HEADER } from "@/lib/origin-verify.ts";
import { siteVerificationBody } from "@/lib/site-verification.ts";

const NO_STORE = { "cache-control": "no-store" };

/**
 * すべてのリクエストの入り口。
 * 1. CloudFront を通らないアクセス(Function URL への直接のアクセス)を、すべての経路で断る。
 * 2. ログインなしで開けるページ以外は、サーバー側で ID トークンを検証し、未ログインなら断る
 *    (画面はログイン画面へ、API は 401)。ゲストも使える経路(`isGuestPath`)だけは、未ログインでも通す。
 * 3. 管理者の経路(`/admin`、`/api/admin` 以下)は、検証した ID トークンの `cognito:groups` に管理者のグループが
 *    なければ断る(画面はホームへ、API は 403)。
 */
export async function proxy(request: NextRequest) {
  if (
    !isOriginVerified(
      process.env.ORIGIN_VERIFY_VALUE,
      request.headers.get(ORIGIN_VERIFY_HEADER),
      process.env.NODE_ENV === "production",
    )
  ) {
    return new NextResponse(null, { status: 403 });
  }

  const { pathname, search } = request.nextUrl;
  const verification = siteVerificationBody(pathname, process.env.GOOGLE_SITE_VERIFICATION);
  if (verification) return new NextResponse(verification, { headers: { "content-type": "text/html; charset=utf-8" } });
  if (isPublicPath(pathname)) return NextResponse.next();

  let auth: Awaited<ReturnType<typeof authenticate>>;
  try {
    auth = await authenticate(request.headers.get("cookie"), guardDeps());
  } catch (error) {
    // 設定の不備など。通す側には倒さない
    logApiFailure(request, 503, error);
    return new NextResponse(null, { status: 503, headers: NO_STORE });
  }

  if (!auth) {
    if (isGuestPath(pathname)) return NextResponse.next();
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
    }
    // 絶対 URL で返すと、Next が同じホストのものを相対の Location に直す(Host は Function URL のものだが、外には出ない)
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login, { status: 307, headers: NO_STORE });
  }

  if (isAdminPath(pathname) && !isAdmin(auth.user)) {
    const denied = pathname.startsWith("/api/")
      ? NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE })
      : NextResponse.redirect(new URL("/", request.url), { status: 307, headers: NO_STORE });
    for (const cookie of auth.setCookies) denied.headers.append("set-cookie", cookie);
    return denied;
  }

  if (auth.setCookies.length === 0) return NextResponse.next();
  // 更新したトークンを、後続の処理にも渡し、ブラウザにも返す
  const headers = new Headers(request.headers);
  headers.set("cookie", auth.cookieHeader);
  const response = NextResponse.next({ request: { headers } });
  for (const cookie of auth.setCookies) response.headers.append("set-cookie", cookie);
  return response;
}
