# セキュリティテスト

依存パッケージを増やさないよう、Node.js 標準の `node:test` で書いている（Node 22.18 以上）。
`tests/support/` の解決フックで `@/` の別名と `server-only` を扱い、`lib/` の TypeScript を直接読む。

```bash
npm run test:security
```

環境変数で対象が増える（未設定のものはスキップ）。**ローカル／テスト環境専用。本番に向けて実行しないこと。**

| 変数 | 対象 |
|---|---|
| なし | 署名前の確認・リダイレクト・画像URL・アップロード・SSRF・LiveKit 権限 |
| `TEST_DATABASE_URL` | 認証チャレンジ（署名・期限・再利用・同時要求）。**テスト専用スキーマ**を指定する（例: `...?schema=harbor_test`）。先に `DATABASE_URL=$TEST_DATABASE_URL npx prisma db push` |
| `HARBOR_TEST_URL` | 起動中のサーバーへの HTTP 試験（CSRF・認証・管理API・ヘッダ・ログインの通し）。サーバーは**テスト用スキーマで**起動する（ログイン試験でユーザーが作られるため） |
| `TEST_SYMBOL_NETWORK` | ログインの通し試験で生成する鍵のネットワーク（サーバー設定に合わせる。鍵を作るだけでチェーンには接続しない） |
