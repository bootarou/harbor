import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Authorization: Bearer <secret> を一定時間で照合する。
 * 文字列の !== は先頭から比べて最初の不一致で止まるため、応答時間の差から
 * 秘密の値を1文字ずつ推測される余地がある。ハッシュにして長さを揃えてから比べる。
 */
export function hasBearer(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  const a = createHash("sha256").update(header).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}
