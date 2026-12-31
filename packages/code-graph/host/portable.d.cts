/** For programs that read `src/portable.ts` without looking into plain JavaScript. */
export const PORTABLE_GRAPH_VERSION: number
export function openPortable(database: object): { graph: object; db: object }
export function writePortable(options: { database: string; out: string; hidden: (path: string) => boolean; isCodeEdge?: unknown }): { version: number; files: number; bytes: number }
