// P0: DID ログインの通し試験（実サーバー）。HARBOR_TEST_URL が必要。
// サーバーはテスト用 DB スキーマで起動すること（ユーザーが作成されるため）。
// 鍵はその場で生成する（チェーンには接続しない）。
import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.HARBOR_TEST_URL;
const skip = BASE ? false : "HARBOR_TEST_URL 未設定";
const NET = process.env.TEST_SYMBOL_NETWORK ?? "testnet";

class Jar {
  cookies = new Map<string, string>();
  raw = new Map<string, string>();
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      this.cookies.set(kv.slice(0, i), kv.slice(i + 1));
      this.raw.set(kv.slice(0, i), c);
    }
  }
  header() {
    return [...this.cookies].filter(([, v]) => v !== "").map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

async function login(jar: Jar, sign: (msg: string) => { address: string; publicKey: string; signature: string; challengeId?: string }, reuse?: { challengeId: string; body: URLSearchParams }) {
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: jar.header() } });
  jar.take(csrfRes);
  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
  let body: URLSearchParams;
  let challengeId: string;
  if (reuse) {
    body = new URLSearchParams(reuse.body);
    body.set("csrfToken", csrfToken);
    challengeId = reuse.challengeId;
  } else {
    const probe = sign("");
    const ch = await fetch(`${BASE}/api/auth/challenge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE! },
      body: JSON.stringify({ address: probe.address }),
    });
    assert.equal(ch.status, 200, `challenge ${ch.status}`);
    const { challengeId: id, message } = (await ch.json()) as { challengeId: string; message: string };
    challengeId = id;
    const s = sign(message);
    body = new URLSearchParams({ csrfToken, challengeId, address: s.address, publicKey: s.publicKey, signature: s.signature, json: "true" });
  }
  const res = await fetch(`${BASE}/api/auth/callback/did`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", cookie: jar.header(), Origin: BASE! },
    body,
    redirect: "manual",
  });
  jar.take(res);
  const session = await fetch(`${BASE}/api/auth/session`, { headers: { cookie: jar.header() } });
  const data = (await session.json()) as { user?: { id?: string } } | null;
  return { userId: data?.user?.id ?? null, challengeId, body };
}

test("DID ログインの通し: 成立・再送の拒否・ログアウト", { skip }, async () => {
  await import("@/lib/wallet/polyfill");
  const { Account, NetworkType } = await import("symbol-sdk");
  const { isLoginChallengeMessage } = await import("@/lib/did/challenge-message");
  const acc = Account.generateNewAccount(NET === "mainnet" ? NetworkType.MAIN_NET : NetworkType.TEST_NET);
  const address = acc.address.plain();
  const sign = (message: string) => {
    if (message) assert.ok(isLoginChallengeMessage(message, address), "サーバーのメッセージが署名前の確認を通る");
    return { address, publicKey: acc.publicKey, signature: message ? acc.signData(message) : "" };
  };

  // 1) 正常ログイン
  const jar = new Jar();
  const first = await login(jar, sign);
  assert.ok(first.userId, "ログインできる");
  const cookie = [...jar.raw].find(([k]) => k.includes("session-token"))?.[1] ?? "";
  assert.match(cookie, /HttpOnly/i, "セッション Cookie は HttpOnly");
  assert.match(cookie, /SameSite=Lax/i, "セッション Cookie は SameSite=Lax");

  // 2) 同じ署名（同じチャレンジ）を別のブラウザから再送 → ログインできない
  const attacker = new Jar();
  const replay = await login(attacker, sign, { challengeId: first.challengeId, body: first.body });
  assert.equal(replay.userId, null, "使用済みチャレンジの再送ではログインできない");

  // 3) ログアウト（Cookie が消える）
  const stolen = jar.header(); // ログアウト前の Cookie を控える（盗まれた想定）
  const csrf = (await (await fetch(`${BASE}/api/auth/csrf`, { headers: { cookie: jar.header() } })).json()) as { csrfToken: string };
  const out = await fetch(`${BASE}/api/auth/signout`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", cookie: jar.header(), Origin: BASE! },
    body: new URLSearchParams({ csrfToken: csrf.csrfToken, json: "true" }),
    redirect: "manual",
  });
  jar.take(out);
  const after = (await (await fetch(`${BASE}/api/auth/session`, { headers: { cookie: jar.header() } })).json()) as { user?: { id?: string } } | null;
  assert.equal(after?.user?.id ?? null, null, "ログアウト後のブラウザはログアウト状態");

  // 4) 既知の残存リスクの記録: ログアウト前に控えた Cookie はまだ有効か
  const replayed = (await (await fetch(`${BASE}/api/auth/session`, { headers: { cookie: stolen } })).json()) as { user?: { id?: string } } | null;
  console.log(`  ログアウト前に控えた Cookie でのセッション: ${replayed?.user?.id ? "有効（サーバー側で失効していない）" : "無効"}`);
});
