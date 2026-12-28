/** Names of files. */

export const FILE_NAME_MAX_CHARS = 255

/** `text` cut to `max` UTF-16 units without half a surrogate pair at the end, and without spaces there. */
export const cutTo = (text: string, max: number) => text.slice(0, Math.max(0, max)).replace(/[\uD800-\uDBFF]$/, '').trimEnd()

/** `name` with ` (n)` before its extension, at most 255 characters. */
export function numberedName(name: string, n: number): string {
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 && name.length - dot <= 20 ? name.slice(dot) : ''
  const suffix = ` (${n})${extension}`
  return `${cutTo(name.slice(0, name.length - extension.length), FILE_NAME_MAX_CHARS - suffix.length)}${suffix}`
}
