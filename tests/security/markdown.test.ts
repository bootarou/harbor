// Markdown の取り込み（貼り付け判定・取り込み前の整形）と、表を許可したサニタイズ。DB 不要。
import { test } from "node:test";
import assert from "node:assert/strict";

test("Markdown 判定: Markdown だけを書式付きで取り込み、普通の文章はそのまま", async () => {
  const { looksLikeMarkdown, shouldPasteAsMarkdown } = await import("@/lib/markdown-paste");
  // Markdown とみなすもの
  assert.equal(looksLikeMarkdown("# 見出し\n\n- a\n- b"), true);
  assert.equal(looksLikeMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |"), true);
  assert.equal(looksLikeMarkdown("|a|b|\n|---|---|"), true);
  assert.equal(looksLikeMarkdown("説明\n```\ncode\n```"), true);
  assert.equal(looksLikeMarkdown("- 項目\n詳しくは [こちら](https://example.com)"), true);
  // 普通の文章は変えない
  assert.equal(looksLikeMarkdown("今日はいい天気でした。\n明日も晴れるといいな。"), false);
  assert.equal(looksLikeMarkdown("https://example.com"), false);
  assert.equal(looksLikeMarkdown("- 1行だけの箇条書き"), false);
  assert.equal(looksLikeMarkdown("区切り\n---"), false);
  assert.equal(looksLikeMarkdown(""), false);
  // 書式付き HTML（ブラウザ・Word からのコピー）は HTML のまま貼る
  assert.equal(shouldPasteAsMarkdown("# a\n- b\n- c", "<h1>a</h1><ul><li>b</li></ul>"), false);
  // VS Code などの色付けだけの HTML は無視して Markdown として扱う
  assert.equal(shouldPasteAsMarkdown("# a\n- b\n- c", '<div><span style="color:red"># a</span></div>'), true);
  assert.equal(shouldPasteAsMarkdown("# a\n- b\n- c", undefined), true);
});

test("Markdown 整形: 見出しを h3 までにそろえ、危険な URL を外す", async () => {
  const { normalizeMarkdownDoc } = await import("@/lib/markdown-paste");
  const doc = normalizeMarkdownDoc({
    type: "doc",
    content: [
      { type: "heading", attrs: { level: 5 }, content: [{ type: "text", text: "h5" }] },
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "h2" }] },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "bad", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }, { type: "bold" }] },
          { type: "text", text: "ok", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
          { type: "text", text: "rel", marks: [{ type: "link", attrs: { href: "/posts/1" } }] },
          { type: "text", text: "proto", marks: [{ type: "link", attrs: { href: "//evil.example" } }] },
        ],
      },
      { type: "image", attrs: { src: "data:image/png;base64,AAAA" } },
      { type: "image", attrs: { src: "https://example.com/a.png" } },
    ],
  });
  const c = doc.content ?? [];
  assert.equal(c[0].attrs?.level, 3);
  assert.equal(c[1].attrs?.level, 2);
  const texts = c[2].content ?? [];
  assert.deepEqual(texts[0].marks, [{ type: "bold" }]); // リンクだけ外れ、太字は残る
  assert.equal(texts[1].marks?.[0].type, "link");
  assert.equal(texts[2].marks?.[0].type, "link");
  assert.deepEqual(texts[3].marks, []);
  // data: の画像は落ち、https の画像だけ残る
  assert.deepEqual(c.slice(3).map((n) => n.attrs?.src), ["https://example.com/a.png"]);
});

test("サニタイズ: 表は残し、style・不正なセル結合・イベント属性は捨てる", async () => {
  const { sanitizePostHtml } = await import("@/lib/sanitize");
  const html =
    '<table style="min-width: 75px"><colgroup><col style="min-width:25px"></colgroup><tbody>' +
    '<tr><th colspan="1" rowspan="1"><p>名前</p></th><th colspan="2" onclick="alert(1)"><p>値</p></th></tr>' +
    '<tr><td colspan="abc" rowspan="999"><p>A</p></td><td style="color:red"><p>1</p></td></tr>' +
    "</tbody></table>";
  const out = sanitizePostHtml(html);
  assert.match(out, /<table><tbody><tr><th colspan="1" rowspan="1"><p>名前<\/p><\/th>/);
  assert.match(out, /<th colspan="2"><p>値<\/p><\/th>/);
  assert.match(out, /<td><p>A<\/p><\/td><td><p>1<\/p><\/td>/);
  assert.doesNotMatch(out, /style=|onclick|colgroup|<col/);
});
