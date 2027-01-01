/** For programs that read `src/portable.ts` without looking into plain JavaScript. */
export function usesOf(reader: { graph: object; db: object; textOf?: (path: string) => string | null }, root: string, question: object): unknown
export function isTest(path: string): boolean
