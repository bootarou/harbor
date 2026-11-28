"use client";

import { useCallback, useRef, useState } from "react";
import {
  useEditor,
  useEditorState,
  EditorContent,
  type Editor,
} from "@tiptap/react";
import { Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { LinkCard } from "@/components/editor/link-card-node";
import {
  MARKDOWN_MAX_CHARS,
  normalizeMarkdownDoc,
  shouldPasteAsMarkdown,
} from "@/lib/markdown-paste";

type Props = {
  initialHTML?: string;
  onChange: (html: string) => void;
};

// 画像ファイルを /api/upload へ送り、保存先 URL を返す（アップロードUI/ペースト共通）。
async function uploadImageFile(file: File): Promise<string> {
  const body = new FormData();
  // 画面キャプチャ等は名前が空のことがあるためフォールバック名を付ける。
  body.append("file", file, file.name || "pasted-image.png");
  body.append("prefix", "posts");
  const res = await fetch("/api/upload", { method: "POST", body });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as
      | { error?: string }
      | null;
    throw new Error(data?.error ?? "画像のアップロードに失敗しました");
  }
  const { url } = (await res.json()) as { url: string };
  return url;
}

// クリップボード/ドロップの DataTransfer から画像ファイルだけを取り出す。
function imageFilesFromDataTransfer(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  const files: File[] = [];
  for (const item of dt.items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  // items が使えない環境では files リストにフォールバック。
  if (files.length === 0 && dt.files) {
    for (const f of Array.from(dt.files)) {
      if (f.type.startsWith("image/")) files.push(f);
    }
  }
  return files;
}

// 画像をアップロードし、指定位置（未指定なら現在のカーソル位置）に順次挿入する。
async function insertUploadedImages(
  view: EditorView,
  files: File[],
  at?: number
) {
  for (const file of files) {
    try {
      const url = await uploadImageFile(file);
      const { schema } = view.state;
      const node = schema.nodes.image.create({ src: url });
      // 非同期後の最新 state を基準に挿入位置を決める。
      const pos = at ?? view.state.selection.from;
      const tr = view.state.tr.insert(pos, node);
      view.dispatch(tr);
    } catch (e) {
      window.alert(
        e instanceof Error ? e.message : "画像のアップロードに失敗しました"
      );
    }
  }
}

// Markdown を解析してカーソル位置に挿入する（貼り付け・.md 読み込み共通）。
// 保存されるのはこれまでどおりエディタの HTML で、保存時にサニタイズされる。
function insertMarkdown(editor: Editor, markdown: string): boolean {
  const manager = editor.markdown;
  if (!manager) return false;
  const doc = normalizeMarkdownDoc(manager.parse(markdown));
  const content = doc.content ?? [];
  if (content.length === 0) return false;
  return editor.chain().focus().insertContent(content).run();
}

// Markdown で書かれたテキストの貼り付けを、記号のままではなく書式付きで取り込む。
// 書式付きの HTML（ブラウザや Word からのコピー）はこれまでどおり HTML として貼る。
// コードブロック内では Markdown として解釈しない（コードをそのまま貼りたいため）。
const MarkdownPaste = Extension.create({
  name: "markdownPaste",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey("markdownPaste"),
        props: {
          handlePaste: (view, event) => {
            const dt = event.clipboardData;
            if (!dt) return false;
            if (view.state.selection.$from.parent.type.spec.code) return false;
            const plain = dt.getData("text/plain");
            const html = dt.getData("text/html") || undefined;
            if (!shouldPasteAsMarkdown(plain, html)) return false;
            event.preventDefault();
            return insertMarkdown(editor, plain);
          },
        },
      }),
    ];
  },
});

function ToolbarButton({
  active,
  onClick,
  children,
  title,
}: {
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`rounded px-2 py-1 text-sm transition ${
        active
          ? "bg-black text-white dark:bg-white dark:text-black"
          : "hover:bg-gray-100 dark:hover:bg-gray-800"
      }`}
    >
      {children}
    </button>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const mdRef = useRef<HTMLInputElement>(null);
  // カーソルが表の中にあるかどうか（表の操作ボタンの表示切り替え用）。
  // ツールバーは入力のたびには再描画されないため、選択の変化を購読する。
  const inTable = useEditorState({
    editor,
    selector: ({ editor: e }) => e.isActive("table"),
  });
  const [cardOpen, setCardOpen] = useState(false);
  const [cardUrl, setCardUrl] = useState("");
  const [cardLoading, setCardLoading] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);

  // URL を読み込んでリンクカードを挿入（note 風: 入力→Enterで確定）。
  const insertCard = useCallback(async () => {
    const url = cardUrl.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      setCardError("有効なURL（http/https）を入力してください。");
      return;
    }
    setCardError(null);
    setCardLoading(true);
    try {
      const res = await fetch("/api/ogp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = (await res.json().catch(() => null)) as {
        ogp?: {
          title: string;
          description: string;
          imageUrl: string;
          siteName: string;
        };
        error?: string;
      } | null;
      if (!res.ok || !data?.ogp) {
        setCardError(data?.error ?? "リンク情報を取得できませんでした。");
        return;
      }
      editor
        .chain()
        .focus()
        .insertLinkCard({
          href: url,
          title: data.ogp.title,
          description: data.ogp.description,
          image: data.ogp.imageUrl,
          siteName: data.ogp.siteName,
        })
        .run();
      setCardUrl("");
      setCardOpen(false);
    } catch {
      setCardError("リンク情報を取得できませんでした。");
    } finally {
      setCardLoading(false);
    }
  }, [cardUrl, editor]);

  const setLink = useCallback(() => {
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("リンクURL", previous ?? "https://");
    if (url === null) return;
    if (url === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: url })
      .run();
  }, [editor]);

  const onPickImage = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;

      try {
        const url = await uploadImageFile(file);
        editor.chain().focus().setImage({ src: url }).run();
      } catch (err) {
        window.alert(
          err instanceof Error ? err.message : "画像のアップロードに失敗しました"
        );
      }
    },
    [editor]
  );

  // .md ファイルを読み込み、カーソル位置に挿入する。
  const onPickMarkdown = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (!file) return;
      if (file.size > MARKDOWN_MAX_CHARS * 4) {
        window.alert("ファイルが大きすぎます。");
        return;
      }
      const text = await file.text().catch(() => null);
      if (text === null) {
        window.alert("ファイルを読み込めませんでした。");
        return;
      }
      if (text.length > MARKDOWN_MAX_CHARS) {
        window.alert("ファイルが大きすぎます。");
        return;
      }
      if (!text.trim() || !insertMarkdown(editor, text)) {
        window.alert("読み込める内容がありませんでした。");
      }
    },
    [editor]
  );

  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-gray-200 p-2 dark:border-gray-700">
      <ToolbarButton
        title="見出し1"
        active={editor.isActive("heading", { level: 1 })}
        onClick={() =>
          editor.chain().focus().toggleHeading({ level: 1 }).run()
        }
      >
        H1
      </ToolbarButton>
      <ToolbarButton
        title="見出し2"
        active={editor.isActive("heading", { level: 2 })}
        onClick={() =>
          editor.chain().focus().toggleHeading({ level: 2 }).run()
        }
      >
        H2
      </ToolbarButton>
      <ToolbarButton
        title="見出し3"
        active={editor.isActive("heading", { level: 3 })}
        onClick={() =>
          editor.chain().focus().toggleHeading({ level: 3 }).run()
        }
      >
        H3
      </ToolbarButton>
      <ToolbarButton
        title="太字"
        active={editor.isActive("bold")}
        onClick={() => editor.chain().focus().toggleBold().run()}
      >
        <strong>B</strong>
      </ToolbarButton>
      <ToolbarButton
        title="斜体"
        active={editor.isActive("italic")}
        onClick={() => editor.chain().focus().toggleItalic().run()}
      >
        <em>I</em>
      </ToolbarButton>
      <ToolbarButton
        title="箇条書き"
        active={editor.isActive("bulletList")}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        • リスト
      </ToolbarButton>
      <ToolbarButton
        title="番号付きリスト"
        active={editor.isActive("orderedList")}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        1. リスト
      </ToolbarButton>
      <ToolbarButton
        title="引用"
        active={editor.isActive("blockquote")}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      >
        引用
      </ToolbarButton>
      <ToolbarButton
        title="コードブロック"
        active={editor.isActive("codeBlock")}
        onClick={() => editor.chain().focus().toggleCodeBlock().run()}
      >
        {"</>"}
      </ToolbarButton>
      <ToolbarButton
        title="リンク"
        active={editor.isActive("link")}
        onClick={setLink}
      >
        🔗
      </ToolbarButton>
      <ToolbarButton
        title="リンクカード"
        active={cardOpen}
        onClick={() => {
          setCardError(null);
          setCardOpen((v) => !v);
        }}
      >
        🔗＋
      </ToolbarButton>
      <ToolbarButton title="画像" onClick={() => fileRef.current?.click()}>
        🖼️
      </ToolbarButton>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={onPickImage}
        className="hidden"
      />
      <ToolbarButton
        title="表を挿入"
        active={inTable}
        onClick={() =>
          editor
            .chain()
            .focus()
            .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
            .run()
        }
      >
        表
      </ToolbarButton>
      <ToolbarButton
        title="Markdownファイル（.md）を読み込んでカーソル位置に挿入"
        onClick={() => mdRef.current?.click()}
      >
        MD読込
      </ToolbarButton>
      <input
        ref={mdRef}
        type="file"
        accept=".md,.markdown,text/markdown,text/plain"
        onChange={onPickMarkdown}
        className="hidden"
      />

      {inTable && (
        <div className="flex w-full flex-wrap items-center gap-1 border-t border-gray-100 pt-1 text-xs dark:border-gray-800">
          <span className="px-1 text-gray-500 dark:text-gray-400">表:</span>
          <ToolbarButton
            title="下に行を追加"
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            ＋行
          </ToolbarButton>
          <ToolbarButton
            title="右に列を追加"
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            ＋列
          </ToolbarButton>
          <ToolbarButton
            title="この行を削除"
            onClick={() => editor.chain().focus().deleteRow().run()}
          >
            −行
          </ToolbarButton>
          <ToolbarButton
            title="この列を削除"
            onClick={() => editor.chain().focus().deleteColumn().run()}
          >
            −列
          </ToolbarButton>
          <ToolbarButton
            title="見出し行の切り替え"
            onClick={() => editor.chain().focus().toggleHeaderRow().run()}
          >
            見出し行
          </ToolbarButton>
          <ToolbarButton
            title="表を削除"
            onClick={() => {
              if (window.confirm("この表を削除しますか？")) {
                editor.chain().focus().deleteTable().run();
              }
            }}
          >
            表を削除
          </ToolbarButton>
        </div>
      )}

      {cardOpen && (
        <div className="mt-1 flex w-full flex-col gap-1">
          <div className="flex items-center gap-2">
            <input
              type="url"
              autoFocus
              value={cardUrl}
              onChange={(e) => setCardUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (!cardLoading) insertCard();
                } else if (e.key === "Escape") {
                  setCardOpen(false);
                }
              }}
              placeholder="https://… を貼り付けて Enter でカード挿入"
              className="flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm dark:border-gray-700 dark:bg-gray-900"
            />
            <button
              type="button"
              onClick={insertCard}
              disabled={cardLoading || !cardUrl.trim()}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm transition hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:hover:bg-gray-900"
            >
              {cardLoading ? "取得中…" : "挿入"}
            </button>
          </div>
          {cardError && (
            <p className="text-xs text-red-600 dark:text-red-400">{cardError}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function TiptapEditor({ initialHTML, onChange }: Props) {
  const editor = useEditor({
    immediatelyRender: false, // Next.js SSR でのハイドレーション不整合を防ぐ
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true },
      }),
      Image,
      LinkCard,
      // 表。列幅のドラッグ変更は保存時に style が捨てられるため無効にする。
      TableKit.configure({ table: { resizable: false } }),
      // Markdown の解析（貼り付け・.md 読み込みに使う。保存形式は HTML のまま）。
      Markdown,
      MarkdownPaste,
    ],
    content: initialHTML ?? "",
    editorProps: {
      attributes: {
        class:
          "prose prose-sm dark:prose-invert max-w-none min-h-[280px] px-4 py-3 focus:outline-none",
      },
      // 画像のコピペ（スクリーンショット等）を検知したらアップロードして挿入。
      // 画像以外のペーストは既定処理に任せる（false を返す）。
      handlePaste: (view, event) => {
        const files = imageFilesFromDataTransfer(event.clipboardData);
        if (files.length === 0) return false;
        event.preventDefault();
        void insertUploadedImages(view, files);
        return true;
      },
      // 画像ファイルのドラッグ&ドロップにも対応（ドロップ位置に挿入）。
      handleDrop: (view, event) => {
        const files = imageFilesFromDataTransfer(event.dataTransfer);
        if (files.length === 0) return false;
        event.preventDefault();
        const pos = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        })?.pos;
        void insertUploadedImages(view, files, pos);
        return true;
      },
    },
    onUpdate: ({ editor }) => {
      onChange(editor.getHTML());
    },
  });

  if (!editor) {
    return (
      <div className="rounded-md border border-gray-200 p-4 text-sm text-gray-500 dark:border-gray-700">
        エディタを読み込み中...
      </div>
    );
  }

  return (
    <div className="rounded-md border border-gray-200 dark:border-gray-700">
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}
