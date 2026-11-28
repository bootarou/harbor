import { NextResponse, type NextRequest } from "next/server";

// 1) HTML ドキュメント（ページ）は常に再検証させ、古いキャッシュで古い JS バンドルを
//    読み込んでしまう問題（例: 旧ヘッダーが残りハンバーガーが出ない）を防ぐ。
// 2) 状態を変える API 呼び出し（GET/HEAD/OPTIONS 以外）は、ブラウザが付ける Origin が
//    このサイトのものかを確かめる（CSRF 対策）。セッション Cookie は SameSite=Lax だが、
//    それだけに頼らない。
//    - Server Actions は Next.js 自身が Origin を検証するので対象外（API ルートのみ）。
//    - Origin が無い要求（サーバー間通信・curl 等）は通す。ブラウザは別オリジンへの
//      POST に必ず Origin を付けるため、Cookie を悪用する CSRF はここで止まる。
//    - /api/auth は Auth.js が CSRF トークンで守る。/api/cron と /api/admin は
//      Bearer 認証のサーバー間 API で Cookie を使わない。

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ORIGIN_CHECK_EXEMPT = ["/api/auth/", "/api/cron/", "/api/admin/"];

function allowedHosts(request: NextRequest): Set<string> {
  const hosts = new Set<string>();
  const host = request.headers.get("host");
  if (host) hosts.add(host.toLowerCase());
  const fwd = request.headers.get("x-forwarded-host");
  if (fwd) hosts.add(fwd.split(",")[0].trim().toLowerCase());
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (site) {
    try {
      hosts.add(new URL(site).host.toLowerCase());
    } catch {
      /* 設定が不正なら無視 */
    }
  }
  return hosts;
}

function isCrossSiteApiWrite(request: NextRequest): boolean {
  const { pathname } = request.nextUrl;
  if (!pathname.startsWith("/api/")) return false;
  if (SAFE_METHODS.has(request.method)) return false;
  if (ORIGIN_CHECK_EXEMPT.some((p) => pathname.startsWith(p))) return false;
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    // "null"（サンドボックス化された iframe 等）や不正な値は拒否。
    return true;
  }
  return !allowedHosts(request).has(originHost);
}

export function proxy(request: NextRequest) {
  if (isCrossSiteApiWrite(request)) {
    return NextResponse.json({ error: "許可されていない送信元です" }, { status: 403 });
  }
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next();
  }
  const res = NextResponse.next();
  res.headers.set("Cache-Control", "no-cache, must-revalidate");
  return res;
}

export const config = {
  // _next/static / _next/image / favicon / 拡張子付きファイル（画像等）を除外。
  // API は CSRF の Origin 検証のために対象に含める。
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.).*)"],
};
