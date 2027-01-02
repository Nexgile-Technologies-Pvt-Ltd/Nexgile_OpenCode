/**
 * One letter that somebody has sent to two of our addresses (#2215, docs/agents/the-same-letter.md): who wrote it, its words, and all that stands beside them. No model is asked, and it is
 * strict. Whatever the second one says and the first one does not makes it another letter, and then it begins a run as it always did.
 */
import { OF_A_MAIL } from '@nexgile/agent-spec/apps'
import { addressesInText, addressIn } from '@nexgile/agent-spec/mail-addresses'
import type { Json, JsonObject } from '../contracts/index.ts'
import { ANSWERS, hasFiles, isFields, isHarmless, isNothing, nameIn, OLDER, SUBJECT, valuesIn, WORDS } from './only-thanks.ts'

/** "Please call me" is written by many, and by one of them twice on one day. */
const FEWEST_LETTERS = 40
const FEWEST_WORDS = 8
/** More fields than this has no letter, and each costs a digest. */
const MOST_BESIDE = 60
const MOST_IN_HEAD = 320

/** To whom it went. */
export const TO = /^(?:to|an|cc|mailbox|inbox|postfach|recipients?|empfänger|sent_?to|delivered_?to)$/iu
/** The way on which it came, and the language of the page with the form. */
const WAY = /^(?:channel|source|origin|via|form|page|url|kanal|quelle|herkunft|language|lang|locale|sprache)$/iu
/** By which its system finds it, and the letters around it. */
const FINDS = /^(?:talk|conversation|chat|thread|ticket_?thread|history|label|folder)$/iu
/** Whoever has the same address is the same person, with or without their name. */
const PERSON = /^(?:(?:first|last|full|sur|given|family|customer|contact|person|sender|from|vor|nach|kunden?)_?)?names?$/iu

export interface LetterIn {
  /** An address, or what the package says who it was (`from`). */
  who: string
  /** Its words, without a sign between them. */
  words: string
  /** Each thing that stands beside them, with the name of its field. Sorted. */
  beside: string[]
  /** Null: it has none. `isSaid`: its words stand in the letter too. */
  subject: { text: string; isSaid: boolean } | null
  /** Over which start it came, and to which address. */
  way: string
}

/** As people read it: how a mail program breaks the lines, or which quotes it takes, makes no other letter. What turns a number or a sentence round stays. */
const plain = (text: string): string => (text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+|\?|[+-](?=\d)|(?<=\d)[.,:/](?=\d)/gu) ?? []).join(' ')
const isLong = (words: string): boolean => words.replaceAll(' ', '').length >= FEWEST_LETTERS && words.split(' ').length >= FEWEST_WORDS

/** What stands in the mails before this one: whoever says "Yes, please do it" below two offers means two things. */
const olderIn = (value: Json | undefined): string[] =>
  Array.isArray(value) ? value.flatMap(olderIn) : isFields(value) ? Object.entries(value).flatMap(([name, one]) => (OLDER.test(name) ? textsIn(one) : olderIn(one))) : []
const textsIn = (value: Json | undefined): string[] => (typeof value === 'string' ? [plain(value)] : Array.isArray(value) ? value.flatMap(textsIn) : isFields(value) ? Object.values(value).flatMap(textsIn) : []).filter((one) => one !== '')

/**
 * Null: it is no letter, or nobody knows who has written it, or what stands in it. `input`: with the digests of its files in place of them. `entry`: what its system said, when it came over a
 * ready connection. `from`: what the package says who has written it. `start`: over which one it came. `ignore`: the fields that say nothing new alone, as the package has it, such as the
 * number that a helpdesk gives to each mail. `isOurs`: it is written to us. Where our mailbox stands only in its copy, the agents leave what is another one's to do, so a letter that is written
 * to us says more than that one.
 */
export function letterIn({ input, entry, from, start, ignore = [], isOurs = true }: { input: JsonObject; entry: JsonObject | undefined; from: string | null; start: string; ignore?: readonly string[]; isOurs?: boolean }): LetterIn | null {
  // of a letter that was cut off, nobody knows how it goes on
  if (entry && (entry.isAutomatic === true || entry.isCut === true)) return null
  const values = [...valuesIn(input)].filter(({ value }) => !isNothing(value)).map(({ way, value }) => ({ name: nameIn(way), way: way.join('.'), field: String(way[0]), value }))
  const texts = values.flatMap(({ value }) => (typeof value === 'string' ? [value] : []))
  // what the workflow begins with, or what its agent reads over there
  const longest = [...texts, ...(entry ? WORDS.flatMap((name) => (typeof entry[name] === 'string' ? [entry[name]] : [])) : [])].map(plain).filter(isLong)
  const words = longest.toSorted((a, b) => b.length - a.length)[0]
  if (words === undefined) return null

  const sent = new Set<string>()
  const addTo = (value: unknown): void => {
    for (const one of Array.isArray(value) ? value : [value]) if (typeof one === 'string') for (const address of addressesInText(one)) sent.add(address)
  }
  if (entry) for (const name of Object.keys(entry)) if (TO.test(name)) addTo(entry[name])
  for (const { name, value } of values) if (TO.test(name)) addTo(value)

  const written = new Set(values.flatMap(({ name, value }) => (typeof value === 'string' && !TO.test(name) ? [addressIn(value)] : [])).filter((one) => one !== null))
  // two addresses, and nobody has said which of them is the one of the writer
  const who = from ?? (written.size === 1 ? [...written][0]! : null)
  if (who === null) return null

  const said = new Set(words.split(' '))
  const beside = new Set<string>(isOurs ? [JSON.stringify(['ours'])] : [])
  const subjects = new Set<string>()
  // under whatever name the workflow takes it: a number that the other mailbox has given to the same letter
  const ofMail = new Set(Object.entries(entry ?? {}).flatMap(([name, value]) => (typeof value === 'string' && !SUBJECT.test(name) && (isHarmless(name, value) || ((FINDS.test(name) || name === OF_A_MAIL[0]) && !/[\s@]/u.test(value))) ? [value] : [])))
  let isAnswer = false
  const addSubject = (value: unknown): void => {
    if (typeof value !== 'string' || plain(value) === '') return
    subjects.add(plain(value))
    isAnswer ||= ANSWERS.test(value)
  }
  for (const { name, way, field, value } of values) {
    if (ignore.includes(field)) continue
    if (SUBJECT.test(name) && typeof value === 'string' && value.length <= MOST_IN_HEAD) addSubject(value)
    else if (isHarmless(name, value) || (typeof value === 'string' && ofMail.has(value)) || (typeof value === 'string' && says(value, name, { who, words }))) continue
    else beside.add(JSON.stringify([way, typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/gu, ' ').trim() : value]))
  }
  if (entry) {
    addSubject(entry.subject ?? entry.title)
    const files = filesOf(entry)
    if (files === null) return null
    for (const file of files) beside.add(file)
  }
  const older = olderIn(input).length > 0 ? olderIn(input) : olderIn(entry)
  for (const one of older) beside.add(JSON.stringify(['older', one]))
  if (subjects.size > 1 || beside.size > MOST_BESIDE) return null
  const [subject] = subjects
  // an answer, and nobody knows to what
  if (subject !== undefined && older.length === 0 && isAnswer) return null
  return {
    who, words, beside: [...beside].toSorted(),
    subject: subject === undefined ? null : { text: subject, isSaid: !/[\d?]/u.test(subject) && subject.split(' ').every((word) => said.has(word)) },
    way: JSON.stringify([start, [...sent].toSorted()]),
  }
}

/** It says nothing that is not known: who wrote it, to whom, on which way, or the letter itself. */
const says = (value: string, name: string, { who, words }: Pick<LetterIn, 'who' | 'words'>): boolean =>
  TO.test(name) || (WAY.test(name) && value.length <= MOST_IN_HEAD) || (PERSON.test(name) && !/[\d?\n]/u.test(value)) || plain(value) === words || addressIn(value) === who || value.trim().toLowerCase() === who

/** The same file, sent a second time, has another number. Null: there are some, and nobody says which. */
function filesOf(entry: JsonObject): string[] | null {
  const lists = [entry.files, entry.attachments].filter((one) => !isNothing(one) && one !== 0)
  if (lists.length === 0) return hasFiles(entry) ? null : []
  const found: string[] = []
  for (const list of lists) {
    if (!Array.isArray(list)) return null
    for (const file of list) {
      const name = typeof file === 'string' ? file : isFields(file) ? (file.name ?? file.filename ?? file.fileName) : null
      if (typeof name !== 'string') return null
      found.push(JSON.stringify(['file', name, isFields(file) && typeof file.size === 'number' ? file.size : null]))
    }
  }
  return found
}

/** What is written down of one, each as a digest: `print` finds it again, and `beside` says whether anything else stood there. */
export const printOf = ({ who, words }: LetterIn): string => JSON.stringify(['letter', who, words])
const HAS_SUBJECT = JSON.stringify(['subject'])
const subjectOf = (text: string): string => JSON.stringify(['subject', text])
export const besideOf = ({ beside, subject }: LetterIn): string[] => [...(subject ? [HAS_SUBJECT, subjectOf(subject.text)] : []), ...beside]

/** Whether this letter says nothing that the one before does not say. `had`: whether that one had this beside it. A second letter can say less than the first one. */
export const saysNothingMore = ({ beside, subject }: LetterIn, had: (one: string) => boolean): boolean =>
  beside.every(had) && (subject === null || had(subjectOf(subject.text)) || (subject.isSaid && !had(HAS_SUBJECT)))
