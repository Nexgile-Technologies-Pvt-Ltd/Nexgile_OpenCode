/**
 * "Please do not call me, I am at work", "please only in writing", "not before 5 pm", "it is a surprise for my wife": how somebody who wrote wants to be
 * reached (docs/agents/how-to-reach.md). An agent reads the order of theirs and calls. Without a model, in the eight languages of most letters, and narrow:
 * "do not call before Friday" is about a day, and "do not call it a repair" about a word. And "please let a person answer me" (docs/agents/for-a-person.md). Pure.
 */
import { sentencesOf } from '../claims/sentences.ts'
import { startOf } from '../cut/index.ts'
import { withoutAccents, withoutUmlauts } from '../danger/words.ts'
import { wantsPerson } from '../for-a-person/index.ts'
import { contactsIn } from '../unfinished/contacts.ts'
import { withoutOlder } from '../unfinished/index.ts'
import { type Hours, hoursIn, isNegated, THOUGHTS } from './hours.ts'
import { A_THING, ANSWERS, INSTEAD, LANGUAGES_OF_WISHES, NEAR_WISH, PARCEL, USES, VOICE, type Wishes } from './words.ts'

export { type Hours, isInHours } from './hours.ts'

export const WAYS = ['call', 'text', 'email'] as const
export type Way = (typeof WAYS)[number]
/** `person`: they want to hear from a person, and from no program. */
export const WISH_KINDS = ['ways', 'there', 'hours', 'secret', 'person'] as const
export type WishKind = (typeof WISH_KINDS)[number]

export interface Wish {
  kind: WishKind
  /** The sentence in which it stands, as it was written. */
  sentence: string
  /** With `ways`: in which ways they want to hear nothing. */
  ways: Way[]
  /** With `there` and `secret`: the addresses and numbers that the sentence names. None with `there`: the one that they have written from, or the one of the record. */
  at: string[]
  /** With `there` and without `at`: what "this address" or "this number" is. */
  what: 'address' | 'number' | null
  /** With `hours`: when a telephone of theirs may ring. */
  hours: Hours | null
  /** It is meant for good, and not only for this letter. */
  isForGood: boolean
}

/** What is longer is no letter of a person. */
const MOST_READ = 200_000
const MOST_OF_A_SENTENCE = 600
/** So many of one letter: who says more has written a list. */
const MOST_WISHES = 8

interface Read {
  /** As it is compared: small letters without accents, `addr0` for the first address and `tel0` for the first telephone number. */
  words: string
  at: string[]
}
function readIn(sentence: string): Read {
  const at: string[] = []
  let words = ''
  let from = 0
  for (const { kind, start, end, written } of contactsIn(sentence)) {
    if (kind !== 'mail' && kind !== 'phone') continue
    words += `${sentence.slice(from, start)}${kind === 'mail' ? 'addr' : 'tel'}${Math.min(at.length, 9)}`
    if (at.length < 9) at.push(written)
    from = end
  }
  return { at, words: withoutAccents(words + sentence.slice(from)).toLowerCase().replace(/[’‘`´]/gu, "'").replace(/["“”„«»*_]/gu, '').replace(/\s+/gu, ' ').trim() }
}

const some = (all: readonly RegExp[], words: string): RegExpExecArray | null => {
  for (const one of all) {
    const match = one.exec(words)
    if (match) return match
  }
  return null
}

function waysIn(words: string, { not, wants, neg }: Wishes): Way[] {
  const mayCall = VOICE.test(words) && !neg.test(words) && !INSTEAD.test(words)
  const found = new Set<Way>()
  for (const [pattern, ways, only] of not) {
    // "answer me by email, or call me"
    if (only !== undefined && ((ways.includes('call') && mayCall) || !wants.test(words))) continue
    const match = pattern.exec(words)
    // "please do not answer by email"
    if (match && !(only !== undefined && isNegated(words, match.index, neg))) for (const way of ways.length === WAYS.length && !ANSWERS.test(words) ? (['email'] as const) : ways) found.add(way)
  }
  return WAYS.filter((way) => found.has(way))
}

/** The wishes of a letter, each sentence and kind once, in the order of the letter. What is quoted below it was said earlier, or by somebody else. */
export function wishesIn(text: string): Wish[] {
  const read = withoutOlder(startOf(text, MOST_READ).toWellFormed())
  const wanted = wantsPerson(text)
  const found: Wish[] = wanted === null ? [] : [{ kind: 'person', sentence: wanted, ...NONE, isForGood: false }]
  if (!NEAR_WISH.test(withoutAccents(read).toLowerCase())) return found
  for (const { start, end } of sentencesOf(read)) {
    const sentence = read.slice(start, end).replace(/\s+/gu, ' ').trim()
    const { words: plain, at } = readIn(sentence)
    if (!NEAR_WISH.test(plain)) continue
    const kinds = new Map<WishKind, Pick<Wish, 'ways' | 'at' | 'hours' | 'what'>>()
    let isForGood = false
    for (const [index, language] of LANGUAGES_OF_WISHES.entries()) {
      const words = index === 1 ? withoutUmlauts(plain) : plain
      const before = kinds.size
      const isStory = language.story.test(words)
      const named = some(language.notThere, words)
      // "the parcel did not come to this address"
      const there = named && (/(?:addr|tel)\d/u.test(named[0]) || ((language.notThere.at(-1)!.test(words) || USES.test(words)) && !PARCEL.test(words) && !A_THING.test(words))) ? named : null
      if (there && !isStory) {
        const named = [...there[0].matchAll(/(?:addr|tel)(\d)/gu)].map(([, number]) => at[Number(number)]!)
        kinds.set('there', { ...NONE, at: named, what: named.length > 0 ? null : A_NUMBER.test(there[0]) ? 'number' : 'address' })
      }
      const hours = isStory ? null : hoursIn(words, language)
      if (hours) kinds.set('hours', { ...NONE, hours })
      // "do not call me before 10", and "not to this number": they may be called
      const ways = isStory || hours || there ? [] : waysIn(words, language)
      if (ways.length > 0) kinds.set('ways', { ...NONE, ways: WAYS.filter((way) => ways.includes(way) || kinds.get('ways')?.ways.includes(way)) })
      if (some(language.secret, words) && !/[?？]$/u.test(words)) kinds.set('secret', { ...NONE, at })
      if (kinds.size > before && language.forGood.test(words)) isForGood = true
    }
    for (const [kind, more] of kinds) {
      if (found.length < MOST_WISHES && !found.some((one) => one.kind === kind && one.sentence === cut(sentence))) found.push({ kind, sentence: cut(sentence), ...more, isForGood })
    }
  }
  return found
}

const NONE = { ways: [], at: [], what: null, hours: null }
const A_NUMBER = /numbe?r|nummer|numero|telef|phone|mobile|tel\d/u

/**
 * In which ways whoever writes asks to be reached: "please call me on my mobile". It ends what they have said before, and for the numbers in this letter also
 * what the same letter says: "do not call me at home, call me on 0170 1234567".
 */
export function asksToBe(text: string): Way[] {
  const read = withoutOlder(startOf(text, MOST_READ).toWellFormed())
  if (!NEAR_WISH.test(withoutAccents(read).toLowerCase())) return []
  const found = new Set<Way>()
  for (const { start, end } of sentencesOf(read)) {
    const { words } = readIn(read.slice(start, end))
    for (const [index, language] of LANGUAGES_OF_WISHES.entries()) {
      const plain = index === 1 ? withoutUmlauts(words) : words
      if (language.story.test(plain)) continue
      for (const thought of plain.split(THOUGHTS)) {
        if (language.neg.test(thought)) continue
        if (language.calls.test(thought)) found.add('call')
        if (!language.wants.test(thought)) continue
        if (BY_EMAIL.test(thought)) found.add('email')
        if (BY_TEXT.test(thought)) found.add('text')
      }
    }
  }
  return WAYS.filter((way) => found.has(way))
}
const BY_EMAIL = /(?<!\p{L})(?:e-?mail (?:me|us)|(?:by|via|per|par|por|uber|an|to) (?:e-?mail|mail|courriel|correo|addr\d)|mailowo|mailem|e-?mailem)(?!\p{L})/u
const BY_TEXT = /(?<!\p{L})(?:text (?:me|us)|sms|whatsapp)(?!\p{L})/u

const cut = (sentence: string): string => (sentence.length <= MOST_OF_A_SENTENCE ? sentence : `${sentence.slice(0, MOST_OF_A_SENTENCE - 2).toWellFormed()} …`)
