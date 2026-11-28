import type { JSONContent } from "@tiptap/core";

// 貼り付けられたテキストを Markdown として取り込むかどうかの判定と、
// 取り込み前の整形（エディタが扱えない要素の置き換え）。
// クライアント・テストの双方から使うため、DOM や Tiptap 本体には依存しない。

/** .md の読み込み・貼り付けで受け付ける最大文字数（巨大な貼り付けで固まらないように）。 */
export const MARKDOWN_MAX_CHARS = 200_000;

// 行単位で Markdown らしさを判定するパターン。
const BLOCK_PATTERNS: RegExp[] = [
  /^#{1,6}\s+\S/, // 見出し
  /^\s{0,3}[-*+]\s+\S/, // 箇条書き
  /^\s{0,3}\d{1,9}[.)]\s+\S/, // 番号付きリスト
  /^\s{0,3}>\s?/, // 引用
  /^\s{0,3}(```|~~~)/, // コードブロック
  /^\s{0,3}([-*_])(\s*\1){2,}\s*$/, // 区切り線
  /^\s*\|.*\|\s*$/, // 表の行
];

// インライン要素。1つだけでは普通の文章と区別できないので、ブロック要素の補助に使う。
const INLINE_PATTERNS: RegExp[] = [
  /\*\*[^*\n]+\*\*/, // 太字
  /__[^_\n]+__/,
  /\[[^\]\n]+\]\((https?:\/\/|\/)[^)\s]+\)/, // リンク
  /!\[[^\]\n]*\]\((https?:\/\/|\/)[^)\s]+\)/, // 画像
  /`[^`\n]+`/, // インラインコード
];

const TABLE_SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/**
 * プレーンテキストが Markdown で書かれているらしいかを判定する。
 * 普通の文章を貼っただけで書式が変わると困るため、控えめに判定する。
 * - 表の区切り行（| --- | --- |）かコードフェンスがあれば Markdown とみなす
 * - それ以外は、Markdown のブロック記法の行が2行以上、
 *   またはブロック記法1行＋インライン記法がある場合のみ
 */
export function looksLikeMarkdown(text: string): boolean {
  if (!text || text.length > MARKDOWN_MAX_CHARS) return false;
  const lines = text.split(/\r?\n/);
  if (lines.length < 2 && !INLINE_PATTERNS.some((p) => p.test(text))) {
    return false;
  }

  let blockLines = 0;
  for (const [idx, line] of lines.entries()) {
    // 表は区切り行と、その前の見出し行がそろっている場合だけ。
    if (idx > 0 && TABLE_SEPARATOR.test(line) && /\|/.test(lines[idx - 1])) {
      return true;
    }
    if (/^\s{0,3}(```|~~~)/.test(line)) return true;
    if (BLOCK_PATTERNS.some((p) => p.test(line))) blockLines++;
  }
  if (blockLines >= 2) return true;
  if (blockLines >= 1 && INLINE_PATTERNS.some((p) => p.test(text))) return true;
  // 1行だけでも、リンクや太字が2種類以上あれば Markdown とみなす。
  return INLINE_PATTERNS.filter((p) => p.test(text)).length >= 2;
}

// 書式を持つ HTML タグ。これを含む HTML はブラウザや Word 等からの
// 書式付きコピーなので、Markdown ではなく HTML のまま貼り付ける。
const SEMANTIC_HTML =
  /<(h[1-6]|ul|ol|li|table|strong|b|em|i|a|blockquote|pre|img)[\s>]/i;

/**
 * クリップボードの内容を Markdown として取り込むべきか。
 * VS Code 等のエディタは色付けだけの HTML（div/span）も一緒に入れるため、
 * 書式タグを含まない HTML は無視してプレーンテキスト側で判定する。
 */
export function shouldPasteAsMarkdown(
  plain: string,
  html: string | undefined
): boolean {
  if (html && SEMANTIC_HTML.test(html)) return false;
  return looksLikeMarkdown(plain);
}

/**
 * Markdown から作った文書を、このエディタで扱える形に整える。
 * - 見出しは h1〜h3 のみ対応のため、h4 以降は h3 にそろえる
 *   （そのままだと保存時のサニタイズで見出しが消えて本文になってしまう）
 */
export function normalizeMarkdownDoc(doc: JSONContent): JSONContent {
  const walk = (node: JSONContent): JSONContent | null => {
    // 画像は http(s) と自サイトの相対パスのみ。それ以外（data: 等）は落とす。
    if (node.type === "image" && !isSafeUrl(node.attrs?.src, false)) {
      return null;
    }
    let next = node;
    // リンクは http(s)・mailto・相対パスのみ。javascript: 等はリンクを外して文字だけ残す。
    if (node.marks?.some((m) => m.type === "link")) {
      next = {
        ...next,
        marks: node.marks.filter(
          (m) => m.type !== "link" || isSafeUrl(m.attrs?.href, true)
        ),
      };
    }
    if (node.type === "heading") {
      const level = Number(node.attrs?.level ?? 1);
      if (!(level >= 1 && level <= 3)) {
        next = { ...node, attrs: { ...node.attrs, level: 3 } };
      }
    }
    if (next.content) {
      next = {
        ...next,
        content: next.content
          .map(walk)
          .filter((c): c is JSONContent => c !== null),
      };
    }
    return next;
  };
  return walk(doc) ?? { type: "doc", content: [] };
}

// 取り込みを許す URL か。保存時のサニタイズ（lib/sanitize.ts）と同じ方針。
function isSafeUrl(value: unknown, allowMailto: boolean): boolean {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (/^\/(?![/\\])/.test(v)) return true; // 相対パス（// や /\ は除く）
  if (/^https?:\/\//i.test(v)) return true;
  return allowMailto && /^mailto:/i.test(v);
}
