/**
 * Words that only the style sheet of a page sets apart: `<span>Getting Started</span><span>4 min read</span>` would read "Getting Started4 min read",
 * and nobody who looks for "started" would find it. Both readers of pages ask here: the one with a tree (`html-of-sites.ts`), and the one that hears a
 * page element by element (`packages/agent-runtime/src/documents/html.ts`).
 */

const wordsIn = (text: string): number => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0

/**
 * Whether `before` and `after`, two elements of one line with nothing between them, are words of their own. A word whose letters are in two elements stays
 * one: there no capital letter and no number begins the second part. "40C3" and "Three talks" are two, and "4" and "GB" may be one.
 */
export function areSetApart(before: string, after: string): boolean {
  const isBetween = /(?:\p{Ll}|[\p{L}\p{N}][.!?)”“"»’])$/u.test(before) ? /^[\p{Lu}\p{N}„“"«‘]/u.test(after) : /\p{N}$/u.test(before) && /^\p{Lu}\p{Ll}/u.test(after)
  return isBetween && (wordsIn(before) > 1 || wordsIn(after) > 1)
}
