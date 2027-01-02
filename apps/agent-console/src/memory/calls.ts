/** How the Console says what was done with the memory of an area lately (docs/agents/memory.md, "What was done lately"). */
import type { Answer } from '../api/client.ts'
import type { Language, TextKey, Texts } from '../i18n/index.ts'
import { visible } from '../ui/outside.ts'
import { dateIn, momentIn, wallOf } from '../ui/time.ts'

export type Activity = Answer<'memory.activity'>
export type Call = Answer<'memory.calls'>['calls'][number]
export type Counts = Activity['all']
export type Counted = keyof Counts

export const PERIODS = ['day', 'week', 'month'] as const
export type Period = (typeof PERIODS)[number]
/** In the order in which the page has them. */
export const COUNTED = ['read', 'kept', 'changed', 'deleted', 'refused'] as const satisfies readonly Counted[]
export const DID = [...COUNTED, 'known', 'waits'] as const satisfies ReadonlyArray<Call['did']>
export const CALLERS = ['agent', 'program', 'person', 'runtime'] as const satisfies ReadonlyArray<Call['by']>

/** What the address asks for, or null for what it cannot ask for. */
export const oneOf = <T extends string>(all: readonly T[], asked: string | null): T | null => all.find((one) => one === asked) ?? null

const REFUSED = [
  'hidden', 'harmful', 'marked', 'rules', 'too_long', 'kind', 'owner', 'no_right', 'future', 'over', 'twice', 'other_owner', 'deleted', 'said_no', 'objected', 'full', 'of_a_person', 'classed', 'not_there', 'changed', 'too_many',
] as const
const DELETED = ['over', 'case', 'unused', 'subject', 'own', 'found', 'same', 'against', 'old', 'no_source', 'left', 'service'] as const

/** "Read 3 entries". */
export const doneText = ({ t }: Pick<Texts, 't'>, { did, count }: Pick<Call, 'did' | 'count'>): string => (did === 'read' && count === 0 ? t('memoryCalls.did.read.nothing') : t(`memoryCalls.did.${did}`, { count }))

/** Why, in a sentence. Null: there is nothing to say, or a newer Runtime says it in a word that this Console does not know. */
export function reasonText({ t }: Pick<Texts, 't'>, { did, why }: Pick<Call, 'did' | 'why'>): string | null {
  const refused = did === 'refused' ? oneOf(REFUSED, why) : null
  const deleted = did === 'deleted' ? oneOf(DELETED, why) : null
  const key: TextKey | null = refused ? `memoryCalls.refused.${refused}` : deleted ? `memoryCalls.deleted.${deleted}` : why === 'set' || why === 'said_yes' || why === 'kinds' || why === 'moved' ? `memoryCalls.why.${why}` : null
  return key && t(key)
}

/** Who has done it. An agent stands there with its package. */
export function callerText({ t }: Pick<Texts, 't'>, { by, who, package: name, agent }: Pick<Call, 'by' | 'who' | 'package' | 'agent'>): string {
  if (by === 'agent') return `${name}/${agent}`
  if (by === 'runtime') return t('memoryCalls.by.itself')
  const called = visible(who?.name ?? who?.id ?? '')
  return by === 'program' ? t('memoryCalls.by.key', { name: called }) : called
}

/** When this part of the time began: an hour of a day, or a day. */
export const partText = (language: Language, at: string, period: Period, timeZone: string, isLong = true): string =>
  period !== 'day' ? dateIn(language, Date.parse(at), timeZone) : isLong ? momentIn(language, Date.parse(at), timeZone) : wallOf(Date.parse(at), timeZone).slice(-5)

/** The part with the most of it, the latest one of several. Null: there was none at all. */
export const mostOf = (times: Activity['times'], what: Counted): Activity['times'][number] | null => times.reduce<Activity['times'][number] | null>((most, one) => (one.counts[what] > 0 && one.counts[what] >= (most?.counts[what] ?? 0) ? one : most), null)
