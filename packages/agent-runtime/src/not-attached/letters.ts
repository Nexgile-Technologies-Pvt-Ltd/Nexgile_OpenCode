/**
 * The letters in what came in that say that something is attached, and with which no file came (docs/agents/not-attached.md). What the company has written
 * itself is none of them, and neither is a letter that it has answered since. Pure.
 */
import { type AttachedKind, linksToFile, saysAttached } from '@nexgile/agent-spec/not-attached'
import type { Json, JsonObject } from '../contracts/index.ts'
import { fieldsOfLetters } from '../person-requests/letters.ts'

/**
 * `none`: whoever brought the letter says that there is no file. `unknown`: it says nothing of files, so the letter can have one in the system that it comes
 * from. `link`: only the address of a file stands in it.
 */
export const WHY_NOT_ATTACHED = ['none', 'unknown', 'link'] as const
export type WhyNotAttached = (typeof WHY_NOT_ATTACHED)[number]

export interface NotAttachedLetter {
  /** As it stands there. */
  sentence: string
  /** What it says that is attached. Empty: it can be anything. */
  kinds: AttachedKind[]
  why: WhyNotAttached
  /** When the letter came. Null: nobody says. */
  at: Date | null
}

/** What a system or a package calls the files of a letter. */
const FILES = /^(?:has_?|is_?|num_?|number_?of_?|all_?|the_?)?(?:files?|attachments?|attached|pictures?|images?|photos?|documents?|media|uploads?|enclosures?|screenshots?|anh(?:ae|ä)nge?|anlagen?|dateien?|bilder|belege?|fotos?|fichiers?|pi[eè]ces?_?jointes?|archivos?|adjuntos?|allegat[io]|bijlagen?|anexos?|za[lł][aą]cznik\p{L}?)(?:_?(?:count|ids?|numbers?|urls?|names?|list|info))?$/iu
/** A file of this Runtime, whatever the field is called. */
const FILE_ID = /^file-[0-9a-f-]{36}$/u
const DEEPEST = 4

const isEmpty = (one: Json): boolean =>
  one === null || one === false || one === 0 || one === '' || (typeof one === 'object' && (Array.isArray(one) ? one.every(isEmpty) : Object.keys(one).length === 0))
const holdsFile = (one: Json, depth = DEEPEST): boolean =>
  typeof one === 'string' ? FILE_ID.test(one) : typeof one === 'object' && one !== null && depth > 0 && Object.values(one).some((inside) => holdsFile(inside, depth - 1))

/** What a group of fields says of files. A letter beside another one has its own group, so only what stands directly here counts. */
function filesOf(fields: JsonObject): 'some' | 'none' | 'unknown' {
  let says: 'none' | 'unknown' = 'unknown'
  for (const [name, one] of Object.entries(fields)) {
    if (FILES.test(name)) {
      if (!isEmpty(one)) return 'some'
      says = 'none'
    } else if (typeof one === 'string' && FILE_ID.test(one)) return 'some'
  }
  return says
}

/** Whether a letter in it has a file, or names one. */
export const bringsFile = (value: Json, isInput: boolean): boolean => (isInput && holdsFile(value)) || fieldsOfLetters(value, isInput).some(({ fields, around }) => [fields, ...around].some((one) => filesOf(one) === 'some'))

/** What an agent gets to work on can be one text. */
const asFields = (value: Json): Json => (typeof value === 'string' ? { text: value } : value)

/** `isInput`: a run began with it, or an agent works on it. `came`: when, for a letter that does not say it itself. */
export function notAttachedIn(value: Json, { isInput = false, came = null }: { isInput?: boolean; came?: Date | null } = {}): NotAttachedLetter[] {
  const all = fieldsOfLetters(asFields(value), isInput).map((letter) => ({ ...letter, at: letter.at ?? came, files: [letter.fields, ...letter.around].map(filesOf) }))
  const withFiles = all.filter(({ files }) => files.includes('some'))
  return all.flatMap(({ text, at, files, isAnswered }): NotAttachedLetter[] => {
    if (isAnswered || files.includes('some')) return []
    const said = saysAttached(text)
    // they have sent it since, or it stands beside the letter under a name that nobody knows
    if (said.length === 0 || withFiles.some((one) => at === null || one.at === null || one.at >= at) || (isInput && holdsFile(value))) return []
    const why: WhyNotAttached = linksToFile(text) ? 'link' : files.includes('none') ? 'none' : 'unknown'
    return said.map(({ start, end, kinds }) => ({ sentence: text.slice(start, end).trim(), kinds, why, at }))
  })
}

/** The same of words that somebody has written in a conversation. Whoever asks knows that no file came with them. */
export const notAttachedInWords = (text: string, at: Date | null): NotAttachedLetter[] =>
  saysAttached(text).map(({ start, end, kinds }) => ({ sentence: text.slice(start, end).trim(), kinds, why: linksToFile(text) ? 'link' : 'none', at }))

/** Empty: one of the letters does not say what it is, so it can be anything. */
export const kindsOf = (all: readonly Pick<NotAttachedLetter, 'kinds'>[]): AttachedKind[] => (all.some(({ kinds }) => kinds.length === 0) ? [] : [...new Set(all.flatMap(({ kinds }) => kinds))])
