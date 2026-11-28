const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GUID の形(8-4-4-4-12 の 16 進数)か。DevOps の URL のパスに入れる値はこの形だけを受け付ける */
export function isGuid(value: string): boolean {
  return GUID.test(value);
}
