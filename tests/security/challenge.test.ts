// P0: 認証チャレンジ（署名検証・期限・再利用・同時要求）。
// 本物の Symbol 鍵で署名し、本物の PostgreSQL（テスト用スキーマ）に対して検証する。
// 実行には TEST_DATABASE_URL（テスト専用スキーマ）が必要。未設定ならスキップする。
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const DB = process.env.TEST_DATABASE_URL;
process.env.NEXT_PUBLIC_SYMBOL_NETWORK = "testnet";
if (DB) process.env.DATABASE_URL = DB;

const skip = DB ? false : "TEST_DATABASE_URL 未設定";

// 動的 import（DATABASE_URL を設定してから Prisma を読み込むため）。
let prisma: typeof import("@/lib/prisma").prisma;
let verifyAndConsumeChallenge: typeof import("@/lib/did/login").verifyAndConsumeChallenge;
let buildChallengeMessage: typeof import("@/lib/did/challenge-message").buildChallengeMessage;
let Account: typeof import("symbol-sdk").Account;
let NetworkType: typeof import("symbol-sdk").NetworkType;

before(async () => {
  if (!DB) return;
  await import("@/lib/wallet/polyfill");
  ({ prisma } = await import("@/lib/prisma"));
  ({ verifyAndConsumeChallenge } = await import("@/lib/did/login"));
  ({ buildChallengeMessage } = await import("@/lib/did/challenge-message"));
  ({ Account, NetworkType } = await import("symbol-sdk"));
});

after(async () => {
  if (!DB) return;
  await prisma.challenge.deleteMany({ where: { nonce: { startsWith: "test-" } } });
  await prisma.$disconnect();
});

async function issue(opts: { address: string; expiresInMs?: number; used?: boolean }) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (opts.expiresInMs ?? 5 * 60_000));
  const nonce = `test-${randomBytes(12).toString("hex")}`;
  const message = buildChallengeMessage({
    domain: "harbor.test",
    network: "testnet",
    address: opts.address,
    nonce,
    issuedAt: now,
    expiresAt,
  });
  return prisma.challenge.create({
    data: { address: opts.address, network: "testnet", nonce, message, expiresAt, used: opts.used ?? false },
  });
}

function newAccount() {
  return Account.generateNewAccount(NetworkType.TEST_NET);
}

test("正しい署名なら成立する", { skip }, async () => {
  const acc = newAccount();
  const ch = await issue({ address: acc.address.plain() });
  const ok = await verifyAndConsumeChallenge({
    challengeId: ch.id,
    address: acc.address.plain(),
    publicKey: acc.publicKey,
    signature: acc.signData(ch.message),
    network: "testnet",
  });
  assert.equal(ok, true);
  const after = await prisma.challenge.findUnique({ where: { id: ch.id } });
  assert.equal(after?.used, true, "成立後は使用済みになる");
});

test("不正な署名は拒否される（別の鍵で署名）", { skip }, async () => {
  const acc = newAccount();
  const attacker = newAccount();
  const ch = await issue({ address: acc.address.plain() });
  const ok = await verifyAndConsumeChallenge({
    challengeId: ch.id,
    address: acc.address.plain(),
    publicKey: acc.publicKey,
    signature: attacker.signData(ch.message),
    network: "testnet",
  });
  assert.equal(ok, false);
  const after = await prisma.challenge.findUnique({ where: { id: ch.id } });
  assert.equal(after?.used, false, "失敗した要求ではチャレンジを消費しない");
});

test("他人の公開鍵を名乗っても拒否される", { skip }, async () => {
  const victim = newAccount();
  const attacker = newAccount();
  const ch = await issue({ address: victim.address.plain() });
  const ok = await verifyAndConsumeChallenge({
    challengeId: ch.id,
    address: victim.address.plain(),
    publicKey: attacker.publicKey,
    signature: attacker.signData(ch.message),
    network: "testnet",
  });
  assert.equal(ok, false);
});

test("期限切れのチャレンジは拒否される", { skip }, async () => {
  const acc = newAccount();
  const ch = await issue({ address: acc.address.plain(), expiresInMs: -1000 });
  const ok = await verifyAndConsumeChallenge({
    challengeId: ch.id,
    address: acc.address.plain(),
    publicKey: acc.publicKey,
    signature: acc.signData(ch.message),
    network: "testnet",
  });
  assert.equal(ok, false);
});

test("使用済みのチャレンジは拒否される（2回目の送信）", { skip }, async () => {
  const acc = newAccount();
  const ch = await issue({ address: acc.address.plain() });
  const args = {
    challengeId: ch.id,
    address: acc.address.plain(),
    publicKey: acc.publicKey,
    signature: acc.signData(ch.message),
    network: "testnet",
  };
  assert.equal(await verifyAndConsumeChallenge(args), true);
  assert.equal(await verifyAndConsumeChallenge(args), false);
});

test("ネットワーク違いのチャレンジは拒否される", { skip }, async () => {
  const acc = newAccount();
  const ch = await issue({ address: acc.address.plain() });
  const ok = await verifyAndConsumeChallenge({
    challengeId: ch.id,
    address: acc.address.plain(),
    publicKey: acc.publicKey,
    signature: acc.signData(ch.message),
    network: "mainnet",
  });
  assert.equal(ok, false);
});

test("同じ署名を同時に20件送っても成立は1件だけ", { skip }, async () => {
  const acc = newAccount();
  const ch = await issue({ address: acc.address.plain() });
  const args = {
    challengeId: ch.id,
    address: acc.address.plain(),
    publicKey: acc.publicKey,
    signature: acc.signData(ch.message),
    network: "testnet",
  };
  const results = await Promise.all(Array.from({ length: 20 }, () => verifyAndConsumeChallenge(args)));
  assert.equal(results.filter(Boolean).length, 1, `成立数: ${results.filter(Boolean).length}`);
});
