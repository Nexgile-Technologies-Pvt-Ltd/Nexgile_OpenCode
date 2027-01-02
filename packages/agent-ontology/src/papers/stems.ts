/** Whether two names mean the same word: "Active customers" and "active customer", "Kunde" and "Kunden". Good enough to propose something, never to decide. */
import { placeOfWords, plainForm, writtenWords } from '@nexgile/agent-spec/writing'

const SMALL = new Set([
  'the a an of in on for to and or our we is are der die das des dem den ein eine von im in und oder für unser unsere',
  'le la les du et pour dans une el los las del para il gli della delle dei di da dos das em uma',
  'の は が を に で と も や か へ です ます た だ る 的 了 是 在 和 与 之',
].join(' ').split(' '))
const LEAST = 5

/** The words of a name without their endings, each once. */
export function stemsOf(name: string): string[] {
  const words = writtenWords(plainForm(name))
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

const flat = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
/** Whether these words stand in a text as whole words. */
export const standsIn = (text: string, words: string): boolean => placeOfWords(flat(text), flat(words)) !== -1
/** Whether a name is made of words of this text, in whatever form: "Orders on time" of "An order is on time". */
export const isMadeOf = (name: string, text: string): boolean => {
  const own = new Set(stemsOf(text))
  return stemsOf(name).every((one) => own.has(one) || (one.length >= LEAST && [...own].some((other) => other.length >= LEAST && (other.startsWith(one) || one.startsWith(other)))))
}
