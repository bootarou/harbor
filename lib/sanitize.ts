import "server-only";
import sanitizeHtmlLib from "sanitize-html";

// Tiptap が出力する HTML を許可リスト方式でサニタイズする（XSS 対策）。
// 保存時に必ず通し、DB には常にサニタイズ済みの HTML のみを格納する。
// 表のセル結合数は 1〜100 の整数だけを残す（それ以外の値は属性ごと捨てる）。
function cellSpan(
  tagName: string,
  attribs: sanitizeHtmlLib.Attributes
): sanitizeHtmlLib.Tag {
  const next: sanitizeHtmlLib.Attributes = {};
  for (const key of ["colspan", "rowspan"]) {
    const v = attribs[key];
    if (v !== undefined && /^\d{1,3}$/.test(v)) {
      const n = Number(v);
      if (n >= 1 && n <= 100) next[key] = String(n);
    }
  }
  return { tagName, attribs: next };
}

const options: sanitizeHtmlLib.IOptions = {
  allowedTags: [
    "p",
    "br",
    "hr",
    "h1",
    "h2",
    "h3",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "strike",
    "code",
    "pre",
    "blockquote",
    "ul",
    "ol",
    "li",
    "a",
    "img",
    // 表（エディタの表機能・Markdown の表）。style 等の属性は許可しない。
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
  ],
  allowedAttributes: {
    // data-card はリンクカード化の目印（ハイブリッド方式）。値は固定で表示時に
    // サーバー側がカード描画に使うのみ。第三者由来のHTMLは保存しない。
    a: ["href", "target", "rel", "data-card"],
    img: ["src", "alt", "title"],
    th: ["colspan", "rowspan"],
    td: ["colspan", "rowspan"],
  },
  // http/https/mailto と相対パス（/uploads/...）のみ許可。javascript: 等は除去される。
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: {
    img: ["http", "https"],
  },
  allowProtocolRelative: false,
  // リンクには安全な rel を強制付与。
  transformTags: {
    th: cellSpan,
    td: cellSpan,
    a: (tagName, attribs) => {
      return {
        tagName,
        attribs: {
          ...attribs,
          target: "_blank",
          rel: "noopener noreferrer nofollow",
        },
      };
    },
  },
};

export function sanitizePostHtml(dirty: string): string {
  return sanitizeHtmlLib(dirty, options);
}

// チャット等のプレーンテキスト用サニタイズ。全 HTML タグを除去し、
// 改行は保持する（表示側は whitespace-pre-wrap ＋ React エスケープで安全に描画）。
export function sanitizePlainText(dirty: string): string {
  return sanitizeHtmlLib(dirty, {
    allowedTags: [],
    allowedAttributes: {},
    // 改行を <br> に変換せずテキストのまま残す。
    disallowedTagsMode: "discard",
  }).trim();
}

// 一覧の抜粋用に、HTML からプレーンテキストを抽出して切り詰める。
export function htmlToText(html: string, maxLength = 140): string {
  const text = sanitizeHtmlLib(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}…`;
}
