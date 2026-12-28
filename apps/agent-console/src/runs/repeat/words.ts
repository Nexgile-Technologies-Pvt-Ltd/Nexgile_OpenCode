/** What a person reads before a run is repeated (docs/agents/repeat.md). Pure, so that every state has a test. */
import type { Answer } from '../../api/client.ts'
import { keyNamed, type Texts } from '../../i18n/index.ts'
import { visible } from '../../ui/outside.ts'
import type { Tone } from '../sentence.ts'

export type RepeatLook = Answer<'runs.repeat_look'>
export type Again = RepeatLook['again'][number]
export type ActionBefore = Again['actions'][number]
export type LookedAt = Answer<'actions.look'>
type T = Texts['t']

export const quoted = (t: T, text: string): string => t('runs.quoted', { text: visible(text) })

/** Why nobody can repeat this, in the words of the page. Null: the page has none for it. */
export function whyWords(t: T, { reason, step }: { reason: string | null; step?: string | undefined }): string | null {
  const key = reason === null ? null : keyNamed(`repeat.why.${reason}`)
  return key && t(key, { step: quoted(t, step ?? '') })
}

/**
 * Whether people are asked for something in this step. Nobody is asked about an action that is not done a second time; an agent can come up
 * with another one.
 */
export const asksPeople = ({ asks, kind, places, actions, hasMore }: Pick<Again, 'asks' | 'kind' | 'places' | 'actions' | 'hasMore'>): boolean =>
  asks && !(kind === 'action' && !hasMore && actions.length >= places && actions.every(({ state }) => state === 'done' || state === 'taken_back'))

const TONES: Readonly<Record<ActionBefore['state'], Tone>> = { done: 'good', taken_back: 'waiting', failed: 'bad', unknown: 'waiting', sent: 'waiting', claimed: 'plain' }

export interface Said {
  tone: Tone
  text: string
}

/** How an action of the run before stands, and what the new run does about it. */
export const actionWords = (t: T, { state, at }: Pick<ActionBefore, 'state' | 'at'>, moment: (at: string) => string): Said => ({ tone: TONES[state], text: t(`repeat.action.${state}`, { at: moment(at) }) })

/** What the business system says about it now. `wasDone`: the record says that it was done, so there is something wrong when the system does not show it. */
export function lookWords(t: T, { saw, times, system, at }: LookedAt, wasDone: boolean, clock: (at: string) => string): Said {
  const values = { system: visible(system), at: clock(at) }
  if (saw === 'happened') return { tone: 'good', text: t('repeat.look.happened', { ...values, count: times ?? 1 }) }
  return saw === 'not_happened' ? { tone: wasDone ? 'waiting' : 'good', text: t('repeat.look.notHappened', values) } : { tone: 'waiting', text: t('repeat.look.unclear', values) }
}
