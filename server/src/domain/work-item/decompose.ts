/** 「タスク分解」のタスクに付けるタグ(データの置き場所) */
export const DECOMPOSE_TAG = 'app-decompose';

/** 「タスク分解」のタスクか。実タスクは、これに当たらないタスク(データの置き場所の用語) */
export const isDecomposeTask = (task: { tags: readonly string[] }) => task.tags.includes(DECOMPOSE_TAG);
