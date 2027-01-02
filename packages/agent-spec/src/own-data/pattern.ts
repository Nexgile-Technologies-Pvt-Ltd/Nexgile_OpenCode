/** Words of a sentence with a few others in between, for what people write in their own way: `delete <3> data` is "delete" with up to three words in front of "data". */
const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}'’.-]*`
const gap = (most: string, isInOne: boolean): string => `(?:${WORD}${isInOne ? '\\)?' : '[,;)]?'}\\s+){0,${most}}`
/** Bun 1.4 gives `für` of `String.raw` as `f\u00FCr`. */
const spelledOut = (pattern: string): string => pattern.replace(/\\u(?:([\da-f]{4})|\{([\da-f]+)\})/giu, (_, four?: string, more?: string) => String.fromCodePoint(Number.parseInt(four ?? more!, 16)))
/** Each letter as a small and as a large one. What means something else in a pattern, such as `\s` and `\p{L}`, stays as it is. */
const inBothWays = (pattern: string): string => {
  let isInSet = false
  return spelledOut(pattern).replace(/\\(?:p\{[^}]*\}|[^])|[[\]]|\p{L}/giu, (part) => {
    if (part === '[' || part === ']') isInSet = part === '['
    const both = `${part.toLowerCase()}${part.toUpperCase()}`
    return !/^\p{L}{2}$/u.test(both) || part.toLowerCase() === part.toUpperCase() ? part : isInSet ? both : `[${both}]`
  })
}
/** A whole word at both ends, and any space between two words. Behind a word that can be missing, such as `(?:de )?`, its space is there already. `isInOne`: no comma stands in between, so all of it belongs together. Small and large letters are the same. `<A>` is one large letter, for a name. */
export const re = (words: string, { isInOne = false }: { isInOne?: boolean } = {}): RegExp => {
  const GAP = (most: string): string => gap(most, isInOne)
  const gaps = words.replace(/ ?<\d+>(?=$|[|)])/gu, '').replace(/(\)\?)<(\d+)> ?\??/gu, (_, before: string, most: string) => before + GAP(most)).replace(/ ?<(\d+)> ?\??/gu, (_, most: string) => `${isInOne ? '' : '[,(]?'}\\s+${GAP(most)}`)
  const whole = `(?<![\\p{L}\\p{N}])(?:${gaps.replaceAll(' ?', '\\s*').replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}])`
  // `(?-i:\\p{Lu})` would say it, but Node 22 and the older browsers of our guide do not know it, and read nothing of the file then
  return whole.includes('<A>') ? new RegExp(whole.split('<A>').map(inBothWays).join('\\p{Lu}'), 'u') : new RegExp(whole, 'iu')
}
