// P1: 動いているサーバーに対する HTTP の検証（CSRF・認証・管理API）。
// HARBOR_TEST_URL（例: http://localhost:3999）が必要。未設定ならスキップ。
// ローカル／テスト環境専用。本番に向けて実行しないこと。
import { test } from "node:test";
import assert from "node:assert/strict";

const BASE = process.env.HARBOR_TEST_URL;
const skip = BASE ? false : "HARBOR_TEST_URL 未設定";
const host = BASE ? new URL(BASE).host : "";

async function post(path: string, headers: Record<string, string>, body = "{}") {
  return fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
    redirect: "manual",
  });
}

test("CSRF: 別サイトからの状態変更 API は 403", { skip }, async () => {
  for (const path of ["/api/community/upload", "/api/tips", "/api/purchases", "/api/reports", "/api/wallet/address"]) {
    const res = await post(path, { Origin: "https://evil.example" });
    assert.equal(res.status, 403, `${path} が ${res.status}`);
  }
});

test("CSRF: Origin が null（サンドボックス iframe 等）も 403", { skip }, async () => {
  const res = await post("/api/tips", { Origin: "null" });
  assert.equal(res.status, 403);
});

test("CSRF: 同じサイトからなら通常処理（未ログインなので 401）", { skip }, async () => {
  const res = await post("/api/community/upload", { Origin: `http://${host}` });
  assert.equal(res.status, 401);
});

test("CSRF: Origin なし（サーバー間通信）は検証の対象外（未ログインなので 401）", { skip }, async () => {
  const res = await post("/api/community/upload", {});
  assert.equal(res.status, 401);
});

test("CSRF: GET は Origin に関係なく通る（状態を変えない）", { skip }, async () => {
  const res = await fetch(`${BASE}/api/posts/list?page=1`, { headers: { Origin: "https://evil.example" } });
  assert.notEqual(res.status, 403);
});

test("管理 API: 認証なし・誤った秘密では操作できない", { skip }, async () => {
  const none = await post("/api/admin/community/delete-message", {}, JSON.stringify({ messageId: "x" }));
  assert.ok(none.status === 401 || none.status === 503, `認証なしで ${none.status}`);
  const wrong = await post("/api/admin/community/delete-message", { Authorization: "Bearer wrong" }, JSON.stringify({ messageId: "x" }));
  assert.ok(wrong.status === 401 || wrong.status === 503, `誤った秘密で ${wrong.status}`);
});

test("cron API: 認証なしでは実行できない", { skip }, async () => {
  const res = await fetch(`${BASE}/api/cron/poll-tips`);
  assert.ok(res.status === 401 || res.status === 503, `${res.status}`);
});

test("認証が要る API は未ログインで 401", { skip }, async () => {
  for (const path of ["/api/tips", "/api/purchases", "/api/stamps/purchase", "/api/community/tip", "/api/thanks"]) {
    const res = await post(path, { Origin: `http://${host}` });
    assert.equal(res.status, 401, `${path} が ${res.status}`);
  }
  const vt = await fetch(`${BASE}/api/community/x/voice-token`);
  assert.equal(vt.status, 401, "voice-token");
});

test("ログイン後の戻り先: 外部 URL を渡してもログイン画面は表示される（遷移はクライアントで丸める）", { skip }, async () => {
  const res = await fetch(`${BASE}/login?callbackUrl=${encodeURIComponent("/\t/evil.example")}`);
  assert.equal(res.status, 200);
});

test("セキュリティヘッダ", { skip }, async () => {
  const res = await fetch(`${BASE}/`);
  const csp = res.headers.get("content-security-policy") ?? "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
});
