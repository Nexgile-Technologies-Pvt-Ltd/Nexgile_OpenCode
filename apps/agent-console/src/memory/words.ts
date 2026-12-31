/** How the Console calls what an agent remembers. */
import type { Answer } from '../api/client.ts'
import type { Language, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { dateIn } from '../ui/time.ts'
import { isUsual as isUsualOwner } from './owners.ts'

/** Whom an entry of a program is about, one of them (`owners.ts` has them all). */
const ownerText = ({ t }: Pick<Texts, 't'>, name: string): string => (isUsualOwner(name) ? t(`memories.owner.${name}`) : visible(name))

/** Whom or what a memory is about, such as "customer_id C-1", or "Customer C-1" where programs say it. */
export function aboutText({ t }: Pick<Texts, 't'>, about: Answer<'memory.list'>['memories'][number]['about'], isOfPrograms = false): string {
  if (about === null) return t('memory.about.all')
  const { is, value } = about
  const field = isOfPrograms ? ownerText({ t }, about.field) : about.field
  return is === 'plain' ? t('memory.about.plain', { field, value: visible(value ?? '') }) : t(`memory.about.${is}`, { field })
}

/** Whose memory it is: of one agent, or what programs know about somebody, which every agent of the area reads. */
export const whoseText = ({ t }: Pick<Texts, 't'>, { package: name, agent }: { package: string; agent: string }): string => (agent === '' ? t('memories.programs') : t('memory.of', { agent, package: name }))

/** After several entries were deleted together. */
export function begunText({ t }: Pick<Texts, 't'>, { entries, held }: Pick<Answer<'memory.delete_unused'>, 'entries' | 'held'>): string {
  return [entries === 0 ? t('memories.begun.none') : t('memories.begun', { count: entries }), ...(held > 0 ? [t('memories.begun.held', { count: held })] : [])].join(' ')
}

/** By what the entries about whoever is signed in were found. */
export const foundByText = ({ t }: Pick<Texts, 't'>, { field, value, by }: Answer<'my_memory.list'>['foundBy'][number]): string => t(`memories.mine.by.${by}`, { field, value: visible(value) })

/** `December 2026`, or `Dec`, of a month that began then. */
export const monthIn = (language: Language, at: string, timeZone: string, month: 'long' | 'short' = 'long'): string =>
  new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : 'de-DE', { month, ...(month === 'long' && { year: 'numeric' }), timeZone }).format(Date.parse(at))

/** What a program sent: the system that knows it, and the day from which it knows it, such as "CRM, 4 Jan 2027". */
export const fromProgram = ({ t, language }: Pick<Texts, 't' | 'language'>, { source, at }: { source: string; at: string }, timeZone?: string): string =>
  t('memories.programs.from', { source: visible(source), at: dateIn(language, Date.parse(at), timeZone) })

/** What each area knows (`ENTRY_KINDS` of packages/agent-runtime). */
export const KINDS = ['person', 'preference', 'decision', 'date', 'product', 'process', 'agreement', 'contact', 'problem'] as const
const isUsual = (kind: string): kind is (typeof KINDS)[number] => (KINDS as readonly string[]).includes(kind)
/** An area names its own kinds, and a package says in its own words what is worth keeping. */
export const kindText = ({ t }: Pick<Texts, 't'>, kind: string): string => (isUsual(kind) ? t(`memories.kind.${kind}`) : visible(kind))
