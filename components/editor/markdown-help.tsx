// 本文エディタの下に出す Markdown 対応の案内。
// 1行の説明だけを常に見せ、書き方の一覧は開いたときだけ表示する。
const ROWS: { md: string; result: string }[] = [
  { md: "# 見出し / ## 見出し / ### 見出し", result: "見出し（大・中・小）" },
  { md: "**太字**　*斜体*", result: "太字・斜体" },
  { md: "- 項目", result: "箇条書き" },
  { md: "1. 項目", result: "番号付きリスト" },
  { md: "> 文章", result: "引用" },
  { md: "`コード`", result: "インラインコード" },
  { md: "```（行頭）", result: "コードブロック" },
  { md: "---（行頭）", result: "区切り線" },
  { md: "[文字](https://…)", result: "リンク（貼り付け・読み込み時）" },
  { md: "| 列1 | 列2 |\n| --- | --- |", result: "表（貼り付け・読み込み時）" },
];

export function MarkdownHelp() {
  return (
    <details className="text-xs text-gray-500 dark:text-gray-400">
      <summary className="cursor-pointer select-none py-1">
        Markdown に対応しています。入力中の記法がその場で書式になり、Markdown
        の文章の貼り付けや「MD読込」での .md ファイルの取り込みもできます。
        <span className="ml-1 text-teal-700 underline dark:text-teal-400">
          書き方を見る
        </span>
      </summary>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-gray-200 dark:border-gray-800">
              <th className="py-1 pr-4 font-medium">書き方</th>
              <th className="py-1 font-medium">表示</th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr
                key={r.md}
                className="border-b border-gray-100 dark:border-gray-900"
              >
                <td className="whitespace-pre py-1 pr-4 font-mono">{r.md}</td>
                <td className="py-1">{r.result}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2">
          見出しは3段階までです（#### 以降は小見出しになります）。表はツールバーの「表」からも作れます。
        </p>
      </div>
    </details>
  );
}
