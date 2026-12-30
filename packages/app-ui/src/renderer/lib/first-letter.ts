const LETTER = /[\p{L}\p{N}]/u

/**
 * The letter that stands for a workspace without a picture: the first letter or digit of its name in any script, so that
 * "🚆 Rail tickets" is "R". A name of signs alone gives its first whole sign (half of an emoji shows as a box), no name "W".
 */
export function firstLetter(name: string | null | undefined): string {
  const words = name?.trim() ?? ''
  return (LETTER.exec(words)?.[0] ?? Array.from(words)[0] ?? 'W').toUpperCase()
}
