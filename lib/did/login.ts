import "server-only";
import { prisma } from "@/lib/prisma";
import { deriveAddressFromPublicKey, verifySignature } from "@/lib/did/verify";
import { authLog } from "@/lib/audit";

/**
 * DID ログインの検証（チャレンジ署名）。成功すればチャレンジを消費して true。
 *
 * 同じチャレンジで認証が成立するのは最大1回。
 * 以前は「読んで未使用か確かめる → 署名を検証 → 使用済みに更新」を別々の
 * クエリで行っていたため、同じ署名を同時に送ると全員が「未使用」を読み、
 * 複数のセッションが発行されえた（TOCTOU）。
 * ここでは、未使用・期限内・アドレス／ネットワーク一致を条件にした
 * 条件付き UPDATE で消費し、更新件数が 1 件だったときだけ成功にする。
 * 判定と更新が DB の1文で行われるため、複数プロセス・複数コンテナでも
 * 成立は1回に限られる（アプリ側のロックに依存しない）。
 */
export async function verifyAndConsumeChallenge(args: {
  challengeId: string;
  address: string;
  publicKey: string;
  signature: string;
  network: string;
}): Promise<boolean> {
  const { challengeId, address, publicKey, signature, network } = args;

  const challenge = await prisma.challenge.findUnique({
    where: { id: challengeId },
  });
  // ここでの判定は早期の振り分け（ログの理由付け）用。成立の可否は下の条件付き UPDATE で決める。
  if (
    !challenge ||
    challenge.used ||
    challenge.expiresAt.getTime() < Date.now() ||
    challenge.address !== address ||
    challenge.network !== network
  ) {
    await authLog("did_login_failed", {
      address,
      detail: challenge?.used ? "challenge_reused" : "challenge",
    });
    return false;
  }

  // 公開鍵→アドレス導出が要求アドレスと一致すること。
  if (deriveAddressFromPublicKey(publicKey) !== address) {
    await authLog("did_login_failed", { address, detail: "pubkey" });
    return false;
  }

  // 署名検証（サーバー保存の message を使用。クライアント申告は信用しない）。
  if (!verifySignature(publicKey, challenge.message, signature)) {
    await authLog("did_login_failed", { address, detail: "signature" });
    return false;
  }

  // 消費。署名が正しくても、ここで 1 件更新できた要求だけが成立する。
  const consumed = await prisma.challenge.updateMany({
    where: {
      id: challengeId,
      used: false,
      expiresAt: { gt: new Date() },
      address,
      network,
    },
    data: { used: true },
  });
  if (consumed.count !== 1) {
    // 正しい署名なのに消費できない＝同じ署名による同時要求（再送・リプレイ）。
    await authLog("did_login_failed", { address, detail: "challenge_replay" });
    return false;
  }
  return true;
}
