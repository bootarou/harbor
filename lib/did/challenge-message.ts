/**
 * ログイン用の署名メッセージ（サーバーで組み立て、クライアントで形式を確かめる）。
 *
 * ログインの署名には資産を動かすのと同じ秘密鍵を使う。そのため、署名する
 * 前にクライアントで「Harbor のログイン用メッセージであること」を確かめ、
 * それ以外のデータ（取引のバイト列など）には署名しない。サーバーや通信経路が
 * 乗っ取られて任意のデータを送られても、ログイン以外の署名に流用されない。
 *
 * サーバー・クライアント両方から使うため、サーバー専用の依存を持たせない。
 */

/** 先頭行。用途を区別する固定の文字列。 */
export const CHALLENGE_HEADER = "Login to Harbor";
const PURPOSE_LINE = "Purpose: Authentication";

export function buildChallengeMessage(args: {
  domain: string;
  network: string;
  address: string;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
}): string {
  return [
    CHALLENGE_HEADER,
    "",
    PURPOSE_LINE,
    // 署名をこのサービスに結び付ける（他サービスの署名と区別するため）。
    `Domain: ${args.domain}`,
    `Network: ${args.network}`,
    `Address: ${args.address}`,
    `Nonce: ${args.nonce}`,
    `Issued At: ${args.issuedAt.toISOString()}`,
    `Expires At: ${args.expiresAt.toISOString()}`,
  ].join("\n");
}

/**
 * 署名してよいログイン用メッセージか。
 * 先頭行・用途・自分のアドレスが揃っていて、印字可能な文字だけで構成されていること。
 */
export function isLoginChallengeMessage(message: string, ownAddress: string): boolean {
  if (typeof message !== "string" || message.length > 1024) return false;
  // 改行以外の制御文字や、ASCII 以外を含むものには署名しない。
  if (!/^[\x20-\x7e\n]+$/.test(message)) return false;
  const lines = message.split("\n");
  if (lines[0] !== CHALLENGE_HEADER) return false;
  if (!lines.includes(PURPOSE_LINE)) return false;
  if (!lines.includes(`Address: ${ownAddress}`)) return false;
  return true;
}
