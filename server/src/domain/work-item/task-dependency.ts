/**
 * taskId のタスクが predecessorId のタスクを待つ(依存の先にする)と循環になるか(計画 task-dependency の D3)。
 * predecessorsOf はタスクの番号ごとの依存の先。知らないタスクはたどらない(そこから先で循環していても分からない)
 */
export function createsCycle(taskId: number, predecessorId: number, predecessorsOf: ReadonlyMap<number, readonly number[]>): boolean {
  const seen = new Set<number>();
  const stack = [predecessorId];
  while (stack.length > 0) {
    const id = stack.pop() as number;
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(predecessorsOf.get(id) ?? []));
  }
  return false;
}
