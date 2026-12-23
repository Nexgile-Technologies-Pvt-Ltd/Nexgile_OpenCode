/**
 * Cuts a text to the length that an answer's schema allows. A module of its own, without imports, so that the schemas that
 * read a runner's answer (`code-uses/answer.ts`) can use it while they load.
 */

/** `s` cut to at most `max` UTF-16 units (the schemas' `.max`), never in the middle of a pair. */
export function fitText(s: string, max: number): string {
  if (s.length <= max) return s
  let out = s.slice(0, max)
  const last = out.charCodeAt(out.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1)
  return out
}
