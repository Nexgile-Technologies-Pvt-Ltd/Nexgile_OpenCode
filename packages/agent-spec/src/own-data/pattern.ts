/** Words of a sentence with a few others in between, for what people write in their own way: `delete <3> data` is "delete" with up to three words in front of "data". */
const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}'’.-]*`
const gap = (most: string, isInOne: boolean): string => `(?:${WORD}${isInOne ? '\\)?' : '[,;)]?'}\\s+){0,${most}}`
/** A whole word at both ends, and any space between two words. Behind a word that can be missing, such as `(?:de )?`, its space is there already. `isInOne`: no comma stands in between, so all of it belongs together. */
export const re = (words: string, { isInOne = false }: { isInOne?: boolean } = {}): RegExp => {
  const GAP = (most: string): string => gap(most, isInOne)
  const gaps = words.replace(/ ?<\d+>(?=$|[|)])/gu, '').replace(/(\)\?)<(\d+)> ?\??/gu, (_, before: string, most: string) => before + GAP(most)).replace(/ ?<(\d+)> ?\??/gu, (_, most: string) => `${isInOne ? '' : '[,(]?'}\\s+${GAP(most)}`)
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${gaps.replaceAll(' ?', '\\s*').replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}])`, 'iu')
}
