export type FieldMerge = 'apply' | 'unchanged' | 'conflict';

/**
 * 項目ごとの 3 者比較(ADR-0009)。base は画面が書き始めたときに元にした値、mine は自分の値、latest は今の DevOps の値。
 * - 自分が変えていないか、最新がもう自分の値なら unchanged(保存しない)
 * - 最新が元にした値のままなら apply(他の人は別の項目だけを変えた。自分の値を最新の rev で当てる)
 * - それ以外は conflict(同じ項目を他の人も変えた)
 */
export function mergeField<T>({ base, mine, latest }: { base: T; mine: T; latest: T }): FieldMerge {
  if (mine === base || mine === latest) return 'unchanged';
  return latest === base ? 'apply' : 'conflict';
}
