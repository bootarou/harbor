// P1: harborトーク（LiveKit）の参加トークン。聴講者に不要な権限を与えないこと。
import { test } from "node:test";
import assert from "node:assert/strict";

test("参加トークン: ID は本人、ルームは指定トピック、聴講者は送信不可", async () => {
  process.env.LIVEKIT_API_KEY = "testkey";
  process.env.LIVEKIT_API_SECRET = "testsecret-testsecret-testsecret-0123";
  process.env.LIVEKIT_WS_URL = "wss://livekit.harbor.test";
  const { createVoiceToken, getLivekitConfig } = await import("@/lib/livekit");
  const cfg = getLivekitConfig();
  assert.ok(cfg);
  const jwt = await createVoiceToken(cfg, "topic123", {
    userId: "user-abc", displayName: "テスト", avatarUrl: null, xymAddress: null,
  });
  const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
  assert.equal(payload.sub, "user-abc", "identity は認証済みユーザーID");
  assert.equal(payload.video.room, "topic123");
  assert.equal(payload.video.roomJoin, true);
  assert.equal(payload.video.canPublish, false, "聴講者は音声・映像を送れない");
  assert.equal(payload.video.canPublishData, false, "聴講者はデータを送れない");
  assert.equal(payload.video.canUpdateOwnMetadata, false, "自分の表示情報を書き換えられない");
  assert.ok(payload.exp - payload.nbf <= 2 * 60 * 60 + 5, "有効期限は2時間以内");
});

test("発言者・画面共有の権限にもデータ送信を含めない", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync("lib/livekit.ts", "utf8");
  assert.doesNotMatch(src, /canPublishData:\s*true/);
});
