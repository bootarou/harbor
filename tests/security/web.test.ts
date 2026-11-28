// P1: Web の入力検証（署名前の確認・リダイレクト・画像URL・アップロード）。DB 不要。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("署名前の確認: ログイン用メッセージだけに署名する", async () => {
  const { isLoginChallengeMessage, buildChallengeMessage } = await import("@/lib/did/challenge-message");
  const addr = "TAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
  const ok = buildChallengeMessage({
    domain: "harbor.test", network: "testnet", address: addr, nonce: "n",
    issuedAt: new Date(), expiresAt: new Date(),
  });
  assert.equal(isLoginChallengeMessage(ok, addr), true);
  // 他人のアドレス宛て
  assert.equal(isLoginChallengeMessage(ok, "TBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"), false);
  // 先頭行が違う
  assert.equal(isLoginChallengeMessage(ok.replace("Login to Harbor", "Transfer"), addr), false);
  // 取引のバイト列のような非 ASCII
  assert.equal(isLoginChallengeMessage("Login to Harbor\n\x00\x01\xff", addr), false);
  // 用途の行がない
  assert.equal(isLoginChallengeMessage(ok.replace("Purpose: Authentication", ""), addr), false);
  // 署名対象にドメインが入っている
  assert.match(ok, /^Domain: harbor\.test$/m);
});

test("ログイン後の戻り先: 外部サイトへ飛ばさない", async () => {
  const { safeCallbackUrl } = await import("@/lib/safe-callback");
  const origin = "https://harbor.test";
  const bad = ["https://evil.com", "//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com",
    "/\r/evil.com", "\t//evil.com", "javascript:alert(1)", "data:text/html,x", ""];
  for (const c of bad) {
    const dest = new URL(safeCallbackUrl(c), origin);
    assert.equal(dest.origin, origin, `外部へ出た: ${JSON.stringify(c)} → ${dest.href}`);
  }
  assert.equal(safeCallbackUrl("/community/abc?x=1#y"), "/community/abc?x=1#y");
});

test("画像URL: 自サイトで保存したものだけ通す", async () => {
  process.env.NEXT_PUBLIC_S3_PUBLIC_URL = "https://cdn.harbor.test";
  const { isOwnImageUrl } = await import("@/lib/own-image");
  const ok = ["https://cdn.harbor.test/community/a.png", "/uploads/community/a.png"];
  const bad = ["https://cdn.harbor.test.evil.com/t.gif", "https://cdn.harbor.testevil.com/t.gif",
    "https://cdn.harbor.test@evil.com/t.gif", "https://u:p@cdn.harbor.test/a.png",
    "http://cdn.harbor.test/a.png", "//evil.com/uploads/a.png", "https://evil.com/uploads/a.png",
    "javascript:alert(1)"];
  for (const u of ok) assert.equal(isOwnImageUrl(u), true, u);
  for (const u of bad) assert.equal(isOwnImageUrl(u), false, u);
});

test("アップロード: 中身が申告形式と違うファイルを弾く", async () => {
  const { hasImageMagic } = await import("@/lib/storage");
  const sharp = (await import("sharp")).default;
  const base = () => sharp({ create: { width: 8, height: 8, channels: 3, background: "#38bdf8" } });
  const png = await base().png().toBuffer();
  const jpg = await base().jpeg().toBuffer();
  const webp = await base().webp().toBuffer();
  const gif = await base().gif().toBuffer();
  assert.equal(hasImageMagic(png, "png"), true);
  assert.equal(hasImageMagic(jpg, "jpg"), true);
  assert.equal(hasImageMagic(webp, "webp"), true);
  assert.equal(hasImageMagic(gif, "gif"), true);
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic"), Buffer.alloc(16)]);
  const html = Buffer.from("<html><script>alert(1)</script></html>");
  assert.equal(hasImageMagic(svg, "png"), false, "PNG と偽った SVG");
  assert.equal(hasImageMagic(heic, "jpg"), false, "JPEG と偽った HEIF");
  assert.equal(hasImageMagic(html, "gif"), false, "GIF と偽った HTML");
  assert.equal(hasImageMagic(jpg, "png"), false, "JPEG を PNG と申告");
  // SVG は許可形式に入っていない
  const src = readFileSync("lib/storage.ts", "utf8");
  assert.doesNotMatch(src.slice(src.indexOf("const ALLOWED_MIME"), src.indexOf("]);", src.indexOf("const ALLOWED_MIME"))), /svg/);
});
