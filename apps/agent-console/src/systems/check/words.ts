/** What the page of a check says about what it has found (RDY-3, docs/agents/check-a-connection.md): in the words of the reader, and without anything of the account. */
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { sayThing } from '@nexgile/agent-connectors/things'
import type { Answer } from '../../api/client.ts'
import type { TextKey, Texts } from '../../i18n/index.ts'
import { visible } from '../../ui/outside.ts'
import type { PillTone } from '../../ui/Pill.tsx'

export type Look = Answer<'connections.check.look'>
export type CanCheck = NonNullable<Look['can']>
export type LastCheck = NonNullable<Look['last']>
export type Found = NonNullable<LastCheck['now']>
export type Result = Found['results'][number]
export type State = Result['state']

/** Some systems only tell something, such as arXiv: a check has nothing to choose there. */
export const mayChange = ({ actions }: Pick<AppDescription, 'actions'>): boolean => Object.values(actions).some(({ changes }) => changes)
type Difference = Result['differences'][number]

export const isAtWork = (last: Pick<LastCheck, 'state'> | null | undefined): boolean => last?.state === 'open' || last?.state === 'leaving'

export const STATES = ['works', 'refused', 'differs', 'not_tried'] as const satisfies readonly State[]
export const TONES: Readonly<Record<State, PillTone>> = { works: 'good', refused: 'info', differs: 'bad', not_tried: 'none' }

/** The sign-in itself is no action, so it is counted nowhere. */
export function countsOf(results: readonly Result[]): Record<State, number> {
  const counts = { works: 0, refused: 0, differs: 0, not_tried: 0 }
  for (const { kind, state } of results) if (kind !== 'account') counts[state]++
  return counts
}
/** What somebody has to look at first, and the others as the catalogue has them. */
export const inOrder = (results: readonly Result[]): Result[] => results.filter(({ kind }) => kind !== 'account').toSorted((a, b) => Number(b.state === 'differs') - Number(a.state === 'differs'))

/** How much of it has been tried. A list of fields that a company has made is none of the catalogue. */
export function progressOf({ actions, starts = {}, choices = {} }: Pick<AppDescription, 'actions' | 'starts' | 'choices'>, results: readonly Result[]): { done: number; count: number } {
  const count = Object.keys(actions).length + Object.keys(starts).length + Object.keys(choices).length
  return { done: Math.min(count, results.filter(({ kind }) => kind === 'action' || kind === 'start' || kind === 'choice').length), count }
}

/** The title of an action or a start, and what else is tried. */
export function nameOf({ t, language }: Texts, app: Pick<AppDescription, 'actions' | 'starts' | 'choices' | 'fields_of'>, { kind, name }: Pick<Result, 'kind' | 'name'>): string {
  if (kind === 'choice') return app.choices?.[name]?.title[language] ?? name
  if (kind === 'fields') return name === 'kinds' ? t('connections.check.fields.kinds') : name === 'one of its own' ? t('connections.check.fields.own') : t('connections.check.fields', { kind: app.fields_of?.kinds?.[name]?.[language] ?? name })
  return titleOf(app, name, language) ?? name
}
const titleOf = ({ actions, starts }: Pick<AppDescription, 'actions' | 'starts'>, name: string, language: Texts['language']): string | null => (actions[name] ?? starts?.[name])?.title[language] ?? null

/** Why it was refused or not tried, and what it is about: the action before it, something that the account lacks, or what nobody has said. */
export function whyWords(texts: Texts, app: Pick<AppDescription, 'actions' | 'starts'>, asks: CanCheck['asks'], { why, about, isOnlyAsked }: Pick<Result, 'why' | 'about' | 'isOnlyAsked'>): string | null {
  const { t, language } = texts
  if (why === null) return isOnlyAsked ? t('connections.check.onlyAsked') : null
  const said = about === null ? null : (titleOf(app, about, language) ?? asks.find(({ name }) => name === about)?.title[language] ?? sayThing(about, language))
  return said === null ? t(`connections.check.why.${why}`) : t('connections.check.why.about', { why: t(`connections.check.why.${why}`), about: visible(said) })
}

const KINDS = ['empty', 'yes_no', 'number', 'text', 'list', 'object'] as const
function kindWords({ t, language }: Texts, kinds: string): string {
  const all = kinds.split('|').map((one) => ((KINDS as readonly string[]).includes(one) ? t(`connections.check.kind.${one as (typeof KINDS)[number]}`) : visible(one)))
  return new Intl.ListFormat(language, { type: 'disjunction' }).format(all)
}
/** In what a real answer is not as the made-up copy. */
export function differenceWords(texts: Texts, { what, at, ours, theirs }: Difference): string {
  const { t, language } = texts
  const place = at === null || at === '' ? t('connections.check.answer') : t('connections.check.place', { name: visible(at) })
  if (what === 'missing') {
    const said = t('connections.check.difference.missing', { place })
    return theirs === '' ? said : `${said} ${t('connections.check.difference.missing.maybe', { names: new Intl.ListFormat(language, { type: 'disjunction' }).format(theirs.split(', ').map((one) => t('connections.check.place', { name: visible(one) }))) })}`
  }
  if (what === 'kind') return t('connections.check.difference.kind', { place, ours: kindWords(texts, ours), theirs: kindWords(texts, theirs) })
  if (what === 'result' && (at === null || at === '')) return t('connections.check.difference.result.answer')
  if (what === 'refusal' && ours === '') return t('connections.check.difference.refusal.new', { theirs: visible(theirs) })
  return t(`connections.check.difference.${what}`, { place, ours: visible(ours), theirs: visible(theirs) })
}

/** Why a check ended before its time, or that it came to its end. */
export const endWords = ({ t }: Texts, { why }: Pick<LastCheck, 'why'>, system: string): string => t(why === null ? 'connections.check.end.done' : `connections.check.end.${why}`, { system })

/** What of the things that it has made is still there. Null: it has made none. */
export const leftWords = ({ t }: Texts, { now, left }: { now: Pick<Found, 'made'> | null; left: readonly unknown[] }): string | null => (left.length > 0 ? t('connections.check.left', { count: left.length }) : (now?.made ?? 0) > 0 ? t('connections.check.nothingLeft') : null)

const REFUSED = ['at_work', 'is_over', 'not_over', 'nothing_left', 'no_round', 'area_not_for_tests', 'connection_not_for_tests', 'own_account_missing', 'not_its_name', 'given_wrong', 'is_stopped', 'sign_in', 'away'] as const
/** Why the Runtime did not do it. Null: it is no reason of a check. */
export const refusedKey = (reason: string | null): TextKey | null => ((REFUSED as readonly (string | null)[]).includes(reason) ? `connections.check.no.${reason as (typeof REFUSED)[number]}` : null)
