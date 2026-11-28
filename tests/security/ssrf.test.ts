// P1: 外部URL取得（SSRF）。内部ネットワークへ到達できないこと。
// ネットワークへは出ない（ループバックに立てた罠サーバーのみ使う）。
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";

test("内部アドレスの URL は取得前に拒否される", async () => {
  const { fetchOgp } = await import("@/lib/ogp");
  const targets = ["http://127.0.0.1/", "http://localhost/", "http://[::1]/", "http://2130706433/",
    "http://0x7f000001/", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/",
    "http://192.168.1.1/", "http://[::ffff:127.0.0.1]/", "http://0.0.0.0/", "file:///etc/passwd",
    "ftp://example.com/", "gopher://127.0.0.1/"];
  for (const t of targets) {
    await assert.rejects(fetchOgp(t), `拒否されなかった: ${t}`);
  }
});

test("接続時の名前解決でも内部アドレスを拒否する（DNS リバインディング対策）", async () => {
  // 罠サーバー。1件でも要求が届いたら失敗。
  let hits = 0;
  const server = http.createServer((_req, res) => { hits++; res.end("secret"); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    const { pinnedLookup, pinnedRequest } = await import("@/lib/ogp");
    // 接続直前の解決結果がループバックなら、名前でのブロックを通り抜けても接続しない。
    await new Promise<void>((resolve, reject) => {
      pinnedLookup("localhost", { all: true }, (err) => (err ? resolve() : reject(new Error("拒否されなかった"))));
    });
    await assert.rejects(pinnedRequest(new URL(`http://localhost:${port}/`), {}));
    assert.equal(hits, 0, "罠サーバーに要求が届いた");
  } finally {
    server.close();
  }
});
