/**
 * `src/no-eval.ts` turns zod's compiled fast path off, which has to happen before any module makes a schema (WEB-10: a
 * probe for eval is a violation of the page's policy already). That it is the first import of `main.tsx` is enough on the
 * dev server; in a build the chunks a chunk imports run before it, and the schemas are in one of them. So zod and
 * `no-eval.ts` are a chunk of their own: whatever makes a schema imports zod from it, and it runs to its end first.
 *
 * zod's older half (`zod/v3`, which the tools of a chat describe themselves with) stays out of it: it never compiles
 * anything, and every page loads this chunk, so it cost each of them 11 KB for a card that one page shows.
 */
export const NO_EVAL_CHUNK = 'no-eval'

/** For `manualChunks`: the chunk of zod and `no-eval.ts`, undefined for every other module. */
export function noEvalChunk(id: string): string | undefined {
  const path = id.replaceAll('\\', '/').split('?')[0]!
  return /\/node_modules\/zod\/(?!v3\/)/.test(path) || path.endsWith('/apps/web/src/no-eval.ts') ? NO_EVAL_CHUNK : undefined
}
