// 収集のスクリプトの単体テスト(node --test)。fixtures のテストのファイルを入力にする。
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collect } from '../collect.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const items = collect(['fixtures'], root);
const byName = Object.fromEntries(items.map((i) => [i.param_id, i]));

test('it.each の各行が 1 件になり、id がテスト名、残りの列がパラメータになる', () => {
  const item = byName['PBI-STATE-2 タスク分解が未完了なら新規'];
  assert.equal(item.function, 'PBIの状態はタスクから決まる');
  assert.deepEqual(item.params, { タスク: "[分解('未完了')]", 期待する状態: '新規' });
  assert.equal(item.path, 'fixtures/sample.test.ts');
});

test('// why: は続く行もつないで doc になる', () => {
  assert.equal(byName['PBI-STATE-1 実タスクが0件なら新規'].doc, 'タスク分解が終わるまでは、 何をやるか決まっていないため');
  assert.equal(byName['PBI-STATE-9 取り下げたPBIはタスクの状態に関係なく取り下げ'].doc, 'やらないと決めたことは、タスクからは判断できないため');
});

test('入れ子の describe は " > " でつなぎ、skip などの修飾も読む', () => {
  assert.equal(byName['PBI-STATE-10 入れ子の describe の名前はつなぐ'].function, 'PBIの状態はタスクから決まる > 入れ子');
});

test('describe の外のテストは、ファイル名を function にする', () => {
  assert.equal(byName['ID も describe も無いテスト'].function, 'sample.test.ts');
});

test('it と test は、呼び出し全体の行の範囲を lines に持つ', () => {
  // why: PR 本文の照合(pr-body)が、差分の行をテストに重ねるのに使う
  assert.deepEqual(byName['PBI-STATE-9 取り下げたPBIはタスクの状態に関係なく取り下げ'].lines, [[13, 16]]);
  assert.deepEqual(byName['ID も describe も無いテスト'].lines, [[25, 27]]);
});

test('it.each の各行は、その行の範囲と、名前と本体の範囲を持つ', () => {
  // why: 表の 1 行だけを変えたときは、その行のテストだけを挙げるため
  assert.deepEqual(byName['PBI-STATE-1 実タスクが0件なら新規'].lines, [[5, 5], [7, 11]]);
  assert.deepEqual(byName['PBI-STATE-2 タスク分解が未完了なら新規'].lines, [[6, 6], [7, 11]]);
});

test('全部で 5 件を集める', () => {
  assert.equal(items.length, 5);
});
