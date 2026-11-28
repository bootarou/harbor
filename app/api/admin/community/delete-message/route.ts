import { NextResponse } from "next/server";
import { hasBearer } from "@/lib/bearer";
import { prisma } from "@/lib/prisma";
import { authLog, requestMeta } from "@/lib/audit";

// 運営がコミュニティメッセージを完全削除する管理API（Bearer 認証）。
// 通報で hidden=true にして保持したログを、確認後に物理削除するために使う。
// 認証は ADMIN_SECRET（未設定なら 503）。
export async function POST(request: Request) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "ADMIN_SECRET が未設定です" }, { status: 503 });
  }
  if (!hasBearer(request, secret)) {
    // 認証情報そのものは記録しない（送信元のみ）。
    await authLog("admin_auth_failed", { ...requestMeta(request), detail: "community/delete-message" });
    return NextResponse.json({ error: "認証が必要です" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | { messageId?: string }
    | null;
  const messageId = body?.messageId?.trim();
  if (!messageId) {
    return NextResponse.json({ error: "messageId が必要です" }, { status: 400 });
  }

  const existing = await prisma.communityMessage.findUnique({
    where: { id: messageId },
    select: { id: true },
  });
  if (!existing) {
    return NextResponse.json({ error: "メッセージが見つかりません" }, { status: 404 });
  }

  await prisma.communityMessage.delete({ where: { id: messageId } });
  // 本文は記録しない（対象 ID のみ）。
  await authLog("admin_action", { ...requestMeta(request), detail: `community/delete-message:${messageId}` });
  return NextResponse.json({ ok: true, deleted: messageId });
}
