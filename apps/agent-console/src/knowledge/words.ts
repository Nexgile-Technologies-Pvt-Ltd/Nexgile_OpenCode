/** Knowledge bases in words: how one stands, what a version has changed, why a file could not be read, and who may do what. */
import type { Answer } from '../api/client.ts'
import { whyText } from '../files/holds.ts'
import { upper } from '../files/words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { visible } from '../ui/outside.ts'
import type { Adding } from './adding.ts'
import { systemCalled } from './systems.ts'

export type Base = Answer<'knowledge_bases.list'>['bases'][number]
export type OneBase = Answer<'knowledge_bases.get'>
export type BaseDocument = Answer<'knowledge_bases.documents'>['documents'][number]
export type OneDocument = Answer<'knowledge_bases.document'>
export type Version = Answer<'knowledge_bases.versions'>['versions'][number]
export type UnreadableDocument = Answer<'knowledge_bases.unreadable'>['documents'][number]
type T = Pick<Texts, 't' | 'language'>

/** The package that stands for all of the area. */
export const EVERY_AGENT = '*'
export const STATES = ['ready', 'reads', 'waits', 'unreadable', 'empty'] as const satisfies ReadonlyArray<Base['state']>
const TONES: Record<Base['state'], PillTone> = { ready: 'good', reads: 'info', waits: 'info', unreadable: 'bad', empty: 'none' }

/** `Ready`, `Reads 6 documents`, `Version 15 waits for its owner`. What this browser is sending comes first: the Runtime does not know of it yet. */
export function stateOf({ t }: T, base: Base, adding: Adding | null = null): { tone: PillTone; text: string } {
  if (adding && !adding.isOver && adding.count.reads < adding.files.length) {
    const { refused, unreadable } = adding.count
    const all = adding.files.length - refused - unreadable
    if (all > 0) return { tone: 'info', text: t('bases.state.sends', { done: all - adding.count.waits - adding.count.sends - adding.count.broken, count: all }) }
  }
  const { state, waiting, unreadable, latest } = base
  return { tone: TONES[state], text: state === 'reads' ? (waiting === 0 ? t('bases.state.readsNow') : t('bases.state.reads', { count: waiting })) : state === 'unreadable' ? t('bases.state.unreadable', { count: unreadable }) : t(`bases.state.${state}`, { version: latest }) }
}

/** `Refunds, Goodwill`: each package once, however many of its agents search. One that only brings documents is none of them. */
export function agentsOf({ language }: T, { users }: Pick<Base, 'users'>): string {
  return new Intl.ListFormat(language, { type: 'unit' }).format(new Set(users.filter(({ brings }) => !brings).map(({ title }) => visible(title))))
}

const FROM: Readonly<Record<string, TextKey>> = { website: 'bases.from.website', uploads: 'bases.from.uploads', workflows: 'bases.from.workflows' }
/** `SharePoint, website, workflows`: where the documents of a base come from. */
export function fromText({ t, language }: T, { from }: Pick<Base, 'from'>): string {
  if (from.length === 0) return t('bases.from.nothing')
  return upper(language, new Intl.ListFormat(language, { type: 'unit' }).format(from.map((one) => (Object.hasOwn(FROM, one) ? t(FROM[one]!) : systemCalled(one).title))))
}

/** Of a file that could not be read: what somebody does about it. */
const HELP: Readonly<Record<string, TextKey>> = {
  password: 'bases.help.password', empty: 'bases.help.empty', damaged: 'bases.help.damaged', scan: 'bases.help.scan', unclear: 'bases.help.scan', old_office: 'bases.help.old', old_word: 'bases.help.old', other_kind: 'bases.help.kindOff', other_file: 'bases.help.kind',
  too_much: 'bases.help.large', archive_depth: 'bases.help.archive', archive_names: 'bases.help.archive', archive_size: 'bases.help.archive',
}
/** What the look at a file has found, in the words that a form has for it. They say what to do too. */
const FOUND: Readonly<Record<string, TextKey>> = { virus: 'sending.problem.virus', two_kinds: 'sending.problem.twoKinds', changed: 'sending.problem.changed', not_looked_at: 'sending.problem.notLookedAt', not_taken: 'sending.problem.notTaken', lost: 'sending.problem.lost' }
export function whyUnreadable(texts: T, why: string): string {
  const { t, language } = texts
  if (Object.hasOwn(FOUND, why)) return t(FOUND[why]!)
  const said = whyText(texts, why)
  return [`${said.charAt(0).toLocaleUpperCase(language)}${said.slice(1)}.`, Object.hasOwn(HELP, why) && t(HELP[why]!)].filter(Boolean).join(' ')
}

/** `“VPN on a new laptop” was changed`, `6 documents were added, 2 taken out`: what a version has other than the one before. */
export function whatChanged(texts: T, { what, backTo, added, changed, removed, named }: Pick<Version, 'what' | 'backTo' | 'added' | 'changed' | 'removed' | 'named'>): string {
  const { t, language } = texts
  if (what === 'settings') return t('bases.version.settings')
  if (what === 'read_again') return changed === null ? t('bases.version.readAgain') : t('bases.version.readAgain.count', { count: changed })
  // whoever only searches in the base hears no number: it would tell of documents that are not for them
  if (added === null || changed === null || removed === null) return what === 'change' ? t('bases.version.documents') : t(what === 'back' ? 'bases.version.back' : 'bases.version.refused', { version: backTo ?? 0 })
  const counts = ([['added', added], ['changed', changed], ['removed', removed]] as const).filter(([, count]) => count > 0)
  const [one] = named
  const documents =
    counts.length === 0 ? '' : added + changed + removed === 1 && one ? t(`bases.version.one.${one.what}`, { title: visible(one.title) }) : new Intl.ListFormat(language, { type: 'unit' }).format(counts.map(([way, count]) => t(`bases.version.${way}`, { count })))
  if (what === 'change') return documents || t('bases.version.same')
  return [t(what === 'back' ? 'bases.version.back' : 'bases.version.refused', { version: backTo ?? 0 }), documents].filter(Boolean).join(': ')
}

export const VERSION_TONES: Record<Version['state'], PillTone> = { answers: 'good', waits: 'info', refused: 'bad', before: 'none' }

/** `“IT Service / Guides” and “Laptops”` */
export const quotedList = ({ t, language }: T, names: readonly string[]): string => new Intl.ListFormat(language === 'en' ? 'en-GB' : 'de-DE', { type: 'conjunction' }).format(names.map((name) => t('bases.quoted', { name: visible(name) })))

/** As a maker, a step of a workflow is `workflow:<package>/<its name>`. */
const WORKFLOW = /^workflow:(?:[^/]*\/)?/
/** Who made something: a person, an access key, a source that is read by itself, or a workflow. */
export const makerName = ({ t }: T, { kind, id, name }: Base['madeBy']): string =>
  kind === 'access_key' ? t('bases.by.key', { name: visible(id) }) : kind === 'system' && WORKFLOW.test(id) ? t('bases.by.workflow', { name: visible(name ?? id.replace(WORKFLOW, '')) }) : (kind === 'system' && !name ? t('bases.by.itself') : visible(name ?? id))

/** `finance-head`, or the name of a person: who may read a document. */
export function readerName({ t }: T, reader: string, people: ReadonlyArray<{ id: string; name: string | null }> = []): string {
  if (!reader.startsWith('person:')) return visible(reader.replace(/^role:/, ''))
  const id = reader.slice('person:'.length)
  return visible(people.find((one) => one.id === id)?.name ?? t('bases.reader.person', { id }))
}

/** One line of the table "who may do what". `roles` is empty for whoever is meant by the words alone. */
export interface Allowed {
  who: 'owner' | 'editors' | 'searchers' | 'administrator' | 'watchers' | 'agents' | 'everyAgent' | 'writers' | 'others'
  roles: readonly string[]
  /** What they may do, as the Runtime answers it under `may` for somebody who has nothing but one of these roles. Null: an agent, a workflow, or somebody for whom the base is not there. */
  may: Base['may'] | null
}

const NOTHING = { search: false, change: false, set: false, give: false, approve: false }
/** They see that a base is there, and its numbers. */
export const WATCHERS = ['builder', 'operator', 'auditor'] as const

/**
 * What each one may do with a base. The Runtime decides it with each request (`packages/agent-runtime/src/knowledge-bases/rights.ts`), and the page only says it:
 * `e2e/knowledge-bases.e2e.ts` asks every route with every role and compares.
 */
export function allowedIn({ owner, editors, searchers, agents, writers }: Pick<Base, 'owner' | 'editors' | 'searchers' | 'agents' | 'writers'>): Allowed[] {
  // a role that stands in two lists may what the first one says, and that is all of the second one. An administrator may more than both
  const isOwn = (role: string): boolean => role !== owner && role !== 'administrator'
  const change = editors.filter(isOwn)
  const search = searchers.filter((role) => isOwn(role) && !change.includes(role))
  const watchers = WATCHERS.filter((role) => ![owner, ...change, ...search].includes(role))
  const isEvery = agents.includes(EVERY_AGENT)
  const all: Array<Allowed | false> = [
    { who: 'owner', roles: [owner], may: { search: true, change: true, set: true, give: owner === 'administrator', approve: true } },
    change.length > 0 && { who: 'editors', roles: change, may: { ...NOTHING, search: true, change: true } },
    search.length > 0 && { who: 'searchers', roles: search, may: { ...NOTHING, search: true } },
    agents.length > 0 && { who: isEvery ? 'everyAgent' : 'agents', roles: isEvery ? [] : agents, may: null },
    writers.length > 0 && { who: 'writers', roles: writers, may: null },
    owner !== 'administrator' && { who: 'administrator', roles: ['administrator'], may: { search: [...editors, ...searchers].includes('administrator'), change: true, set: true, give: true, approve: false } },
    watchers.length > 0 && { who: 'watchers', roles: watchers, may: NOTHING },
    { who: 'others', roles: [], may: null },
  ]
  return all.filter((one) => one !== false)
}

/** Its documents stand in an index of the company: nobody changes them here, and there are no versions. */
export const standsOutside = ({ index }: Pick<Base, 'index'>): boolean => index?.use === 'read'

/** `finance, clerk or legal`, each name once. */
export const listOf = (language: string, names: readonly string[]): string => new Intl.ListFormat(language, { type: 'disjunction' }).format(new Set(names))

/** More pieces than this are not told one by one. */
const MOST_PIECES = 8
/** `1–3, 7` for the pages 1, 2, 3 and 7. Null: they stand too far apart to be told in a line. */
export function rangesOf(numbers: readonly number[]): string | null {
  const pieces: Array<[first: number, last: number]> = []
  for (const number of numbers) {
    const last = pieces.at(-1)
    if (last && last[1] === number - 1) last[1] = number
    else pieces.push([number, number])
  }
  return pieces.length > MOST_PIECES ? null : pieces.map(([first, last]) => (first === last ? String(first) : `${first}–${last}`)).join(', ')
}

/** `Text recognised on pages 1–3, 98% sure · 4 words to check`: what a program has read in the pictures of a document. */
export function recognisedIn({ t, language }: T, { recognised }: Pick<OneDocument, 'recognised'>): string | null {
  if (recognised === null) return null
  const { pages, on, unsure, certainty } = recognised
  const places = rangesOf(on)
  const read = places ? t('bases.document.recognised', { count: on.length, pages: places }) : t('files.read.inside', { count: pages })
  // it never says a hundred while a word has to be looked at
  const share = Math.floor(Math.min(certainty, unsure > 0 ? 99 : 100))
  const sure = t('files.read.sure', { share: new Intl.NumberFormat(language, { style: 'percent' }).format(share / 100) })
  return [`${read}, ${sure}`, unsure > 0 && t('files.read.unsure', { count: unsure })].filter(Boolean).join(' · ')
}
