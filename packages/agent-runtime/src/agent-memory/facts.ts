/**
 * What a model has found in a case that is worth keeping (#2081), looked at by a program: a fact counts only with a sentence of the case that says
 * it, with the same numbers. Whether two facts say the same is the word of a model, and the program believes it only when nothing speaks against
 * it: another number, or a "not" in one of them. Then a person decides, and the newer one is not simply right.
 */
import { startOf, tellingWords, wordsOf } from '@nexgile/agent-spec/documents'
import { signAt } from '@nexgile/agent-spec/values'
import { withoutStruck } from '../documents/index.ts'
import { whyNoQuote } from '../knowledge/statements.ts'

/** A text of the case. `place`: the field of the input or the file. Empty: the message of a person. */
export interface CaseText {
  place: string
  text: string
}

/** The longest sentence that a person reads beside a fact. Of a longer one, the passage alone. */
const LONGEST_SENTENCE = 600
/** A line that is so long, and ends without a sign, goes on in the next one: whoever wrote it had no room. */
const FULL_LINE = 50
/** A passage goes over so many sentences at most. */
const MOST_SENTENCES = 4

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })
const ENDS = /[.!?。！？…:;]["'”’»)\]]*\s*$/u
const GOES_ON = /^\s*\p{Ll}/u
const OF_ANOTHER_MAIL = /^\s*>/

/** The sentences of a text, without what is struck out and what is quoted from another mail. */
export function sentencesOf(text: string): string[] {
  const lines: string[] = []
  let isNew = true
  for (const line of withoutStruck(text).split('\n')) {
    if (OF_ANOTHER_MAIL.test(line) || line.trim() === '') {
      isNew = true
      continue
    }
    const last = lines.at(-1)
    if (!isNew && last !== undefined && !ENDS.test(last) && (GOES_ON.test(line) || last.length >= FULL_LINE)) lines[lines.length - 1] = `${last.trimEnd()} ${line.trimStart()}`
    else lines.push(line)
    isNew = false
  }
  return lines.flatMap((line) => [...segmenter.segment(line)].map(({ segment }) => segment.trim())).filter((sentence) => sentence !== '')
}

/** The sentence of the case in which this passage stands, whole: a "not" at its beginning belongs to it. Null: no text of the case says it. */
export function sentenceWith(passage: string, texts: readonly CaseText[]): { place: string; sentence: string } | null {
  for (const { place, text } of texts) {
    if (whyNoQuote(passage, [text]) !== null) continue
    const sentences = sentencesOf(text)
    for (let many = 1; many <= MOST_SENTENCES; many++)
      for (let from = 0; from + many <= sentences.length; from++) {
        const some = sentences.slice(from, from + many).join(' ')
        if (whyNoQuote(passage, [some]) === null) return { place, sentence: some.length <= LONGEST_SENTENCE ? some : passage.replace(/\s+/gu, ' ').trim() }
      }
    return { place, sentence: passage.replace(/\s+/gu, ' ').trim() }
  }
  return null
}

/** The numbers in a text, however they are written: "5,000", "5 000" and "5000" are one. A debt of 500 (`-500`, `500.00-`) is another one than 500. */
export function numbersIn(text: string): Set<string> {
  const plain = text.normalize('NFKC').replace(/(?<=\p{Nd})[.,'’ ](?=\p{Nd}{3}(?!\p{Nd}))/gu, '')
  return new Set([...plain.matchAll(/\p{Nd}+(?:[.,]\p{Nd}+)*/gu)].flatMap(({ 0: number, index }) => {
    const [first, ...more] = number.split(/[.,]/)
    return [`${signAt(plain, index, index + number.length) === 'minus' ? '-' : ''}${first}`, ...more]
  }))
}

/** Whether every number of the fact stands in the sentence. "Owes 500" is what a balance of -500 says, and nothing makes a debt of 500. */
export function hasItsNumbers(text: string, sentence: string): boolean {
  const there = numbersIn(sentence)
  return [...numbersIn(text)].every((number) => there.has(number) || there.has(`-${number}`))
}

/** Words that say no, in the languages of most letters. Another language has none here: then the word of the model counts, and a person sees the sentence. */
const NO = new Set(
  (
    'not no never none without nobody nothing neither nor cannot dont doesnt didnt isnt arent wont cant shouldnt mustnt stop nicht nie niemals kein keine keinen keinem keiner keines ohne nichts niemand weder ' +
    'pas jamais aucun aucune sans ni rien plus nunca sin ningún ningun ninguna ninguno nada jamás jamas tampoco non mai senza nessun nessuno nessuna niente niet nooit geen zonder niets não nao sem nenhum nenhuma nem nie nigdy bez żadnych zadnych'
  ).split(' '),
)
/** They say that somebody wants something, and not what: "wants no calls" and "calls are wanted" are about calls. */
const WISHES = new Set(['want', 'wants', 'wanted', 'like', 'likes', 'would', 'please', 'only', 'always', 'möchte', 'moechte', 'möchten', 'will', 'wünscht', 'wuenscht', 'bitte', 'nur', 'immer', 'gern', 'gerne', 'veut', 'souhaite', 'quiere', 'desea', 'vuole', 'wil', 'graag', 'customer', 'kunde', 'kundin', 'client', 'cliente', 'klant'])
const CLAUSES = /[,.;:!?()\n–—]|(?<![\p{L}\p{M}])(?:but|and|because|instead|sondern|aber|und|weil|mais|et|pero|sino|y|ma|e|maar|en|mas)(?![\p{L}\p{M}])/iu

const isNumber = (word: string): boolean => /\p{Nd}/u.test(word)
const plainWord = (word: string): string => word.toLowerCase().replace(/['’]/g, '')
const isNo = (word: string): boolean => NO.has(plainWord(word))

/** What a text says, and what it says is not so: the beginnings of its telling words, of each clause without and with a "no" in it. */
function claimsOf(text: string): { says: Set<string>; denies: Set<string> } {
  const [says, denies] = [new Set<string>(), new Set<string>()]
  for (const clause of text.normalize('NFKC').replace(/n['’]t(?![\p{L}])/giu, ' not').split(CLAUSES)) {
    const to = wordsOf(clause).some(isNo) ? denies : says
    for (const word of tellingWords(wordsOf(clause))) if (!isNo(word) && !WISHES.has(plainWord(word)) && !isNumber(word)) to.add(startOf(word))
  }
  return { says, denies }
}

const shares = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => [...one].some((word) => other.has(word))
const isWithin = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => one.size > 0 && [...one].every((word) => other.has(word))
const isEqual = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean => one.size === other.size && [...one].every((word) => other.has(word))

/** Whether one of the two says no and the other one does not. */
export const saysNo = (text: string): boolean => wordsOf(text.normalize('NFKC').replace(/n['’]t(?![\p{L}])/giu, ' not')).some(isNo)

/** A model says that both say the same. Null when a program sees nothing against it. */
export function whyNotTheSame(one: string, other: string): 'number' | 'no' | null {
  if (!isEqual(numbersIn(one), numbersIn(other))) return 'number'
  const [a, b] = [claimsOf(one), claimsOf(other)]
  return shares(a.denies, b.says) || shares(b.denies, a.says) ? 'no' : null
}

/**
 * Whether two facts cannot both hold, as far as a program sees it without a model: one denies all that the other one says, or both say the same with
 * another number. It is narrow on purpose: "no invoices on paper" is no contradiction to "invoices go to Kiel".
 */
export function speakAgainst(one: string, other: string): boolean {
  const [a, b] = [claimsOf(one), claimsOf(other)]
  if (isWithin(a.denies, b.says) || isWithin(b.denies, a.says)) return true
  const [m, n] = [numbersIn(one), numbersIn(other)]
  return m.size > 0 && n.size > 0 && !isEqual(m, n) && a.says.size + a.denies.size > 0 && isEqual(a.says, b.says) && isEqual(a.denies, b.denies)
}

/** Whether one of the two denies exactly what the other one says: the same words, numbers and names, and a "no" that only one of them has. */
export function deniesTheSame(one: string, other: string): boolean {
  const [a, b] = [claimsOf(one), claimsOf(other)]
  const isTurned = a.denies.size > 0 !== b.denies.size > 0 && (shares(a.denies, b.says) || shares(b.denies, a.says))
  return isTurned && isEqual(new Set([...a.says, ...a.denies]), new Set([...b.says, ...b.denies])) && isEqual(numbersIn(one), numbersIn(other)) && isEqual(namesIn(one), namesIn(other))
}
/** Words with a capital letter, without the first one: "Building A" is another one than "Building B". */
const namesIn = (text: string): Set<string> => new Set((text.normalize('NFKC').replace(/^\P{L}*[\p{L}\p{M}]+/u, '').match(/(?<![\p{L}\p{M}\p{N}])\p{Lu}[\p{L}\p{M}\p{N}]*/gu) ?? []).filter((word) => !isNo(word)))
