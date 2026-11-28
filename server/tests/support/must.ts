/** 値があることを前提にするテストで使う。無ければ、その場でテストを失敗させる */
export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('値がありません');
  return value;
}
