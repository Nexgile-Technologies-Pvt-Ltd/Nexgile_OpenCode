/** Whether two names mean the same word: "Active customers" and "active customer", "Kunde" and "Kunden". Good enough to propose something, never to decide. */
const SMALL = new Set('the a an of in on for to and or our we is are der die das des dem den ein eine von im in und oder für unser unsere'.split(' '))
const LEAST = 5

/** The words of a name without their endings, each once. */
export function stemsOf(name: string): string[] {
  const words = name.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const large = words.filter((word) => !SMALL.has(word))
  return [...new Set((large.length > 0 ? large : words).map(stem))]
}
function stem(word: string): string {
  if (word.length < LEAST) return word.length === 4 && /[^s]s$/.test(word) ? word.slice(0, -1) : word
  const one = word.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '')
  return one.length < LEAST ? one : one.replace(/(?:en|e|n)$/, '')
}
/** The same for every name of one thing. */
export const nameKey = (name: string): string => stemsOf(name).sort().join(' ')

const WORD = /[\p{L}\p{M}\p{N}]/u
const flat = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
/** Whether these words stand in a text as whole words. */
export function standsIn(text: string, words: string): boolean {
  const [all, wanted] = [flat(text), flat(words)]
  if (wanted === '') return false
  for (let at = all.indexOf(wanted); at !== -1; at = all.indexOf(wanted, at + 1)) {
    const [before, after] = [all[at - 1] ?? ' ', all[at + wanted.length] ?? ' ']
    if (!(WORD.test(wanted[0]!) && WORD.test(before)) && !(WORD.test(wanted.at(-1)!) && WORD.test(after))) return true
  }
  return false
}
/** Whether a name is made of words of this text, in whatever form: "Orders on time" of "An order is on time". */
export const isMadeOf = (name: string, text: string): boolean => {
  const own = new Set(stemsOf(text))
  return stemsOf(name).every((one) => own.has(one) || (one.length >= LEAST && [...own].some((other) => other.length >= LEAST && (other.startsWith(one) || one.startsWith(other)))))
}
