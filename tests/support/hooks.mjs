// テスト用の解決フック。Next.js のビルドを通さずに lib/ の TypeScript を直接読むため、
// - "@/..." の別名をリポジトリ直下へ
// - 拡張子なしの import を .ts / .tsx / index.ts へ
// - "server-only" を空のモジュールへ
// 置き換える。型は Node の --experimental-strip-types で取り除く。
import { existsSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const STUB = pathToFileURL(path.join(ROOT, "tests/support/server-only.mjs")).href;

function withTsExtension(absPath) {
  for (const cand of [absPath, `${absPath}.ts`, `${absPath}.tsx`, path.join(absPath, "index.ts")]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

export async function resolve(specifier, context, next) {
  if (specifier === "server-only") return { url: STUB, shortCircuit: true };
  if (specifier.startsWith("@/")) {
    const file = withTsExtension(path.join(ROOT, specifier.slice(2)));
    if (file) return { url: pathToFileURL(file).href, shortCircuit: true };
  }
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
    const base = path.dirname(fileURLToPath(context.parentURL));
    const file = withTsExtension(path.resolve(base, specifier));
    if (file && !/\.(m?js|json)$/.test(file)) return { url: pathToFileURL(file).href, shortCircuit: true };
  }
  return next(specifier, context);
}
