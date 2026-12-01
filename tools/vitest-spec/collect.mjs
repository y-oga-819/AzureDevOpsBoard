#!/usr/bin/env node
// Vitest のテストのソースを読み、aidd_spec が読む JSON(pytest のプラグインと同じ形)を書き出す。
// テストは実行しない。書き方の約束は docs/testing-strategy.md の 5 章。
//
//   node collect.mjs <テストのディレクトリ>...   (各コンポーネントの spec-collect から呼ぶ)
//   AIDD_SPEC_OUT       出力先(省略時は標準出力)
//   AIDD_SPEC_COMPONENT コンポーネントの名前(省略時はカレントディレクトリの名前)
//
// 1 件の形: {"nodeid", "path", "function", "doc", "param_id", "params"}
//   function = describe の名前(入れ子は " > " でつなぐ)
//   param_id = テスト名(it.each なら各行の id の値)
//   params   = it.each の各行の id 以外の列
//   doc      = テストの本体の先頭の // why: の中身
//   lines    = テストの行の範囲 [[始め, 終わり], ...](1 始まり、終わりを含む)。PR 本文の照合(pr-body)が使う。
//              it / test は呼び出し全体。it.each の各行は、その行と、名前と本体の 2 つ
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import ts from 'typescript';

const TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|js|jsx|mjs)$/;
const TEST_FUNCS = new Set(['it', 'test']);
const SUITE_FUNCS = new Set(['describe', 'suite']);
const MODIFIERS = new Set(['only', 'skip', 'todo', 'concurrent', 'sequential', 'fails']);

/** `it.skip.each` などの呼び出しの先を、{ name: 'it', each: true } に分解する */
function calleeInfo(expr) {
  const chain = [];
  let e = expr;
  while (ts.isPropertyAccessExpression(e)) {
    chain.unshift(e.name.text);
    e = e.expression;
  }
  if (!ts.isIdentifier(e)) return null;
  const rest = chain.filter((n) => !MODIFIERS.has(n));
  if (rest.length > 1 || (rest.length === 1 && rest[0] !== 'each')) return null;
  return { name: e.text, each: rest.length === 1 };
}

function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

/** it.each の表の 1 行(オブジェクトのリテラル)を、列名 → 文字列にする */
function rowOf(node, source) {
  if (!ts.isObjectLiteralExpression(node)) return null;
  const row = {};
  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const key = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name) ? prop.name.text : prop.name.getText(source);
      row[key] = literalText(prop.initializer) ?? prop.initializer.getText(source);
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      row[prop.name.text] = prop.name.text;
    }
  }
  return row;
}

/** テストの本体(関数)の先頭にある // why: のコメントを集める */
function whyOf(fn, source) {
  if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) || !ts.isBlock(fn.body)) return '';
  const first = fn.body.statements[0];
  const pos = first ? first.getFullStart() : fn.body.end - 1;
  const text = source.text;
  const ranges = (first ? ts.getLeadingCommentRanges(text, pos) : ts.getLeadingCommentRanges(text, fn.body.getStart(source) + 1)) ?? [];
  const lines = [];
  let inWhy = false;
  for (const r of ranges) {
    if (r.kind !== ts.SyntaxKind.SingleLineCommentTrivia) continue;
    const body = text.slice(r.pos + 2, r.end).trim();
    if (body.startsWith('why:')) {
      inWhy = true;
      lines.push(body.slice(4).trim());
    } else if (inWhy && body) {
      lines.push(body);
    } else {
      inWhy = false;
    }
  }
  return lines.filter(Boolean).join(' ');
}

/** `'$id'` のようなテスト名の書式に、行の値を当てはめる */
function formatName(template, row) {
  return template.replace(/\$([A-Za-z_぀-ヿ一-鿿][\w぀-ヿ一-鿿]*)/g, (m, key) => (key in row ? String(row[key]) : m));
}

/** ノードの行の範囲(1 始まり、終わりを含む) */
function lineRange(source, start, end) {
  return [source.getLineAndCharacterOfPosition(start).line + 1, source.getLineAndCharacterOfPosition(end).line + 1];
}

export function collectFile(path, rootDir) {
  const text = readFileSync(path, 'utf8');
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const rel = relative(rootDir, path).split(sep).join('/');
  const items = [];
  const suites = [];

  function visit(node) {
    if (ts.isCallExpression(node)) {
      // it.each([...])('名前', fn) の形
      if (ts.isCallExpression(node.expression)) {
        const inner = node.expression;
        const info = calleeInfo(inner.expression);
        if (info && info.each && TEST_FUNCS.has(info.name)) {
          const table = inner.arguments[0];
          const template = node.arguments[0] ? literalText(node.arguments[0]) : null;
          const doc = whyOf(node.arguments[1], source);
          const fn = suites.join(' > ') || basename(path);
          const bodyRange = lineRange(source, node.arguments[0]?.getStart(source) ?? node.getStart(source), node.end);
          if (table && ts.isArrayLiteralExpression(table) && template !== null) {
            for (const el of table.elements) {
              const row = rowOf(el, source);
              if (!row) continue;
              const name = formatName(template, row);
              const { id: _id, ...params } = row;
              const lines = [lineRange(source, el.getStart(source), el.end), bodyRange];
              items.push({ nodeid: `${rel}::${fn}::${name}`, path: rel, function: fn, doc, param_id: name, params, lines });
            }
          } else {
            // 表をリテラルで書いていないテストは、名前が読めない。ID なしとして出し、test:ids で気づけるようにする
            items.push({ nodeid: `${rel}::${fn}::${node.getStart(source)}`, path: rel, function: fn, doc, param_id: template ?? '(読めないテスト名)', params: {}, lines: [lineRange(source, node.getStart(source), node.end)] });
          }
          return;
        }
      }
      const info = calleeInfo(node.expression);
      if (info && !info.each) {
        const name = node.arguments[0] ? literalText(node.arguments[0]) : null;
        if (SUITE_FUNCS.has(info.name)) {
          suites.push(name ?? '(読めない describe)');
          ts.forEachChild(node, visit);
          suites.pop();
          return;
        }
        if (TEST_FUNCS.has(info.name)) {
          const fn = suites.join(' > ') || basename(path);
          const title = name ?? '(読めないテスト名)';
          const lines = [lineRange(source, node.getStart(source), node.end)];
          items.push({ nodeid: `${rel}::${fn}::${title}`, path: rel, function: fn, doc: whyOf(node.arguments[1], source), param_id: title, params: {}, lines });
          return;
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return items;
}

function walk(dir, out) {
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (TEST_FILE.test(name)) out.push(p);
  }
}

export function collect(dirs, rootDir = process.cwd()) {
  const files = [];
  for (const d of dirs) walk(join(rootDir, d), files);
  return files.flatMap((f) => collectFile(f, rootDir));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('collect.mjs')) {
  const dirs = process.argv.slice(2);
  if (dirs.length === 0) {
    console.error('テストのディレクトリを 1 つ以上渡してください(例: node collect.mjs tests e2e)');
    process.exit(2);
  }
  const payload = {
    component: process.env.AIDD_SPEC_COMPONENT || basename(process.cwd()),
    items: collect(dirs),
  };
  const json = JSON.stringify(payload, null, 2);
  if (process.env.AIDD_SPEC_OUT) writeFileSync(process.env.AIDD_SPEC_OUT, json, 'utf8');
  else process.stdout.write(json + '\n');
}
