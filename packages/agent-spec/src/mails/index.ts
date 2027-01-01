/**
 * The words of a package in an email that says something waits (docs/agents/outside-answers.md): which kinds of values stand in them, and how a
 * value is written for the person who reads it. The check, the Runtime and the preview of Studio use the same functions.
 */
import { evaluate, writeReference, type CheckedTemplate, type ExprProblem, type ExprReference, type ExprResult, type ExprValues } from '../expr/index.ts'
import type { Action } from '../schema/actions.ts'
import type { AskMail, MailKind, MailLanguage, MailWords } from '../schema/asks.ts'
import { MAIL_LANGUAGES } from '../schema/asks.ts'
import type { BusinessObject } from '../schema/objects.ts'
import type { AgentPackage } from '../schema/package.ts'
import { walkSteps, type Step, type Workflow } from '../schema/workflows.ts'
import { LOCALE } from './around.ts'

export { type Enough, MAIL_KINDS, MAIL_LANGUAGES, type MailKind, type MailLanguage } from '../schema/asks.ts'
export { AROUND, untilWords, type Around } from './around.ts'
export { fewestYes, howItStands, isStillNeeded, isYes, type HowItStands, type OneAsked } from './enough.ts'
export { inMailWidth, MAIL_FONT, mailButton } from './form.ts'
export { sampleMail, type SampleMail, type WhereWords } from './sample.ts'

/** The languages in which an email is written, the first one first: the others fall back to it. */
export const languagesOf = ({ texts }: AskMail): MailLanguage[] => MAIL_LANGUAGES.filter((language) => texts[language] !== undefined)

/** The words for somebody who reads `language`, or those of the first language. */
export function wordsFor(mail: AskMail, language: string | null): { language: MailLanguage; words: MailWords } {
  const all = languagesOf(mail)
  const chosen = all.find((one) => one === language) ?? all[0]!
  return { language: chosen, words: mail.texts[chosen]! }
}

// --- Which kinds of values stand in an email --------------------------------------------------------------------------------------------

type Entries = Pick<AgentPackage, 'objects' | 'reads' | 'actions'>
/** Where the words stand: in a question of a workflow, or in the approval of an action. */
export type WordsOf = { workflow: Workflow } | { action: Action }

const own = <T>(all: Readonly<Record<string, T>>, id: string | undefined): T | undefined => (id !== undefined && Object.hasOwn(all, id) ? all[id] : undefined)

function stepNamed(workflow: Workflow, id: string): Step | undefined {
  let found: Step | undefined
  walkSteps(workflow, (step) => {
    if (step.id === id) found = step
  })
  return found
}

/** The business object whose field this is, when the package says it: a read and an action name theirs, and call its fields as it does. */
function objectBehind(entries: Entries, of: WordsOf, reference: ExprReference['reference']): BusinessObject | undefined {
  if ('action' in of) return own(entries.objects, of.action.object)
  if (reference.root !== 'steps') return undefined
  const step = stepNamed(of.workflow, reference.step)
  return own(entries.objects, step?.kind === 'read' ? own(entries.reads, step.read)?.object : step?.kind === 'action' ? own(entries.actions, step.action)?.object : undefined)
}

/** The kind of a value that stands in no email without a word of the package and of the area. Null: it may stand in every one, or it is a mistake of its own. */
export function mailKindOf(entries: Entries, of: WordsOf, { reference, type }: Pick<ExprReference, 'reference' | 'type'>): MailKind | null {
  if (type === null || !('path' in reference)) return null
  const name = reference.path.at(-1)
  const object = objectBehind(entries, of, reference)
  if (own(object?.fields ?? {}, name)?.personal) return 'person'
  if (type.kind === 'money' || type.kind === 'decimal') return 'amount'
  if (type.kind !== 'text' || type.oneOf !== undefined) return null
  // the number of a thing says nothing to whoever does not know the thing
  const keys = 'action' in of ? of.action.key : [of.workflow.case.key]
  return (name !== undefined && object?.key.includes(name)) || keys.includes(writeReference(reference)) ? null : 'text'
}

// --- The words with their values --------------------------------------------------------------------------------------------------------

export interface Reader {
  language: MailLanguage
  /** Of the area: `Europe/Berlin`. */
  timeZone: string
}

const YES_NO: Record<MailLanguage, readonly [yes: string, no: string]> = { en: ['yes', 'no'], de: ['ja', 'nein'] }

/** Digits after the point, as they were written: nothing is rounded in the words to a customer. */
const digitsOf = (text: string): number => text.split('.')[1]?.length ?? 0

/** A value as people of this language read it: `5 January 2027`, `€8,400.00`, `yes`. */
export function sayValue({ value, type, currency }: Extract<ExprResult, { ok: true }>, { language, timeZone }: Reader): string {
  const locale = LOCALE[language]
  if (type.kind === 'boolean') return YES_NO[language][value ? 0 : 1]
  if (type.kind === 'date') return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${String(value)}T00:00:00Z`))
  if (type.kind === 'time') return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone }).format(new Date(String(value)))
  const text = String(value)
  if (type.kind !== 'whole' && type.kind !== 'decimal' && type.kind !== 'money') return text
  const usual = currency === undefined ? null : new Intl.NumberFormat(locale, { style: 'currency', currency })
  const digits = Math.max(digitsOf(text), usual?.resolvedOptions().maximumFractionDigits ?? 0)
  // four digits can be a year, so they stand without a sign between them
  const style: Intl.NumberFormatOptions = { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: currency === undefined ? 'min2' : 'auto', ...(currency !== undefined && { style: 'currency', currency }) }
  // as a text, because a number would lose digits
  return new Intl.NumberFormat(locale, style).format(text as unknown as number)
}

/** `${deadline.day}` and `${deadline.time}`. */
export function deadlineFor(at: Date, { language, timeZone }: Reader): { day: string; time: string } {
  const say = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE[language], { timeZone, ...options }).format(at)
  return { day: say({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), time: say({ dateStyle: 'long', timeStyle: 'short' }) }
}

/** The words with every value as its reader says it. `onValue` gets each of these values, because they come from a case and not from the package. */
export function fillWords({ parts }: CheckedTemplate, values: ExprValues, reader: Reader, onValue?: (text: string) => void): { ok: true; text: string } | { ok: false; problem: ExprProblem } {
  let text = ''
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part
      continue
    }
    const result = evaluate(part, values)
    if (!result.ok) return result
    const said = sayValue(result, reader)
    onValue?.(said)
    text += said
  }
  return { ok: true, text }
}

// --- Addresses in the values ------------------------------------------------------------------------------------------------------------

/** It has no width and no picture, and no address may have it: where a program makes a link all the same, the link opens nothing. */
const APART = '\u200c'
/** `shop.example`, with its last part. One letter is none: `z.B.` and `B.V.` are no addresses. */
const HOST = /(?<![\p{L}\p{N}_-]\.?)(?:[\p{L}\p{N}_-]+\.)+(\p{L}[\p{L}\p{N}-]+)/gu
/** No mail program makes a link of `offer.pdf`. It does so of `readme.md` and `data.zip`, because those are addresses of countries and companies too. */
const FILES: ReadonlySet<string> = new Set('bpmn csv dmn doc docx eml gif gz heic htm html jpeg jpg js json log odt pdf png ppt pptx rtf sql svg tif tiff ts tsx txt webp xls xlsx xml yaml yml'.split(' '))
/** `jonas@weber.test`, and no address with an `@` behind its first stroke. */
const MAIL = /^[^/?#@]*@[^/?#@]+$/

/**
 * The same words, in which no mail program finds an address of the web. It makes a link of `https://…`, of `www.…` and of `shop.example` too, whoever
 * wrote it, and below the name of our sender a stranger would trust it. An address for emails stays one.
 */
export const withoutLinks = (text: string): string =>
  text.replace(/\S+/g, (word) => {
    if (MAIL.test(word)) return word
    return word.replaceAll('://', `:${APART}//`).replace(HOST, (host: string, last: string) => (FILES.has(last.toLowerCase()) && !/^www\./i.test(host) ? host : host.replaceAll('.', `${APART}.`)))
  })

/** The words of a value that look like such an address. A value that is a whole one and nothing else is a link that the package wants, such as the page of a parcel. */
export const addressesIn = (value: string): string[] =>
  /^\s*https?:\/\/\S+\s*$/i.test(value) ? [] : (value.match(/\S+/g) ?? []).filter((word) => withoutLinks(word) !== word)
