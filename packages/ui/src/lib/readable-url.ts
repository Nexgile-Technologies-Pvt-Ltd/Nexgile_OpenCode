/** The bytes of a character outside ASCII as an address carries them. */
const ENCODED = /(?:%[89a-f][0-9a-f])+/gi
/** Letters, digits and signs of any script. Spaces, invisible characters and those that turn the direction stay encoded. */
const READABLE = /^[\p{L}\p{M}\p{N}\p{S}\p{P}]$/u

/**
 * An address as a person reads it: `…/%E6%89%8B%E6%9C%BA` is `…/手机`. Only characters outside ASCII are decoded, so
 * the shown address leads to the same page when it is copied or sent again.
 */
export function readableUrl(url: string): string {
  return url.replace(ENCODED, bytes => {
    try {
      return Array.from(decodeURIComponent(bytes), char => (READABLE.test(char) ? char : encodeURIComponent(char))).join('')
    } catch {
      return bytes // not UTF-8
    }
  })
}
