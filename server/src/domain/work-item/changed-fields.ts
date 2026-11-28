/**
 * 読んだときの値と今の値を比べ、変わった項目だけを返す(ADR-0009)。
 * 値は JSON にできるもの(文字列、数値、null、配列、Person のようなオブジェクト)だけを想定する。
 */
export function changedFields<T extends object>(original: T, current: T): Partial<T> {
  const changed: Partial<T> = {};
  for (const key of Object.keys(current) as (keyof T)[]) {
    if (!sameValue(original[key], current[key])) changed[key] = current[key];
  }
  return changed;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
