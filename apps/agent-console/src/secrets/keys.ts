/** A secret that is a key for steps that encrypt and sign (docs/agents/protect.md): what it is for, and what somebody writes to have a new one. */
import type { Answer, CallInput } from '../api/client.ts'
import { inWords } from '../i18n/in-words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { type AreaOfMe, isHere } from '../pages/index.ts'
import type { OneSecret } from './words.ts'

type Purposes = NonNullable<OneSecret['purposes']>
export type KeyKind = NonNullable<CallInput<'secrets.make'>['body']['newKey']>['kind']
export type KeyToSee = NonNullable<Answer<'secrets.key'>['key']>
export type StepWithKey = Answer<'secrets.key'>['steps'][number]

/** As one choice of a form. Empty: a place signs in with it. `files`: files open with it, and it is no key. */
export type Use = '' | 'lock' | 'sign' | 'both' | 'files'
const OF_KEYS = ['lock', 'sign', 'both'] as const satisfies readonly Use[]
export type KeyUse = (typeof OF_KEYS)[number]
export const isForKey = (use: Use): use is KeyUse => use !== '' && use !== 'files'
/** What a secret of this area can be for: steps have keys where the area has workflows, and files come where it takes some. None: that is no question here. */
export function usesIn(area: AreaOfMe): readonly Use[] | undefined {
  const uses: Use[] = [...(isHere({ feature: 'flows' }, area) ? OF_KEYS : []), ...(isHere({ feature: ['files', 'knowledge'] }, area) ? (['files'] as const) : [])]
  return uses.length > 0 ? ['', ...uses] : undefined
}
/** One that is there already: what signs in somewhere goes on to do so, a key stays a key, and a password one. */
export const usesOf = (uses: readonly Use[] | undefined, { purposes, uses: places }: Pick<OneSecret, 'purposes' | 'uses'>): readonly Use[] | undefined =>
  purposes !== null ? (purposes.includes('files') ? undefined : OF_KEYS) : places.length === 0 ? uses : undefined
export const useOf = (purposes: Purposes | null): Use => (purposes === null || purposes.length === 0 ? '' : purposes.length === 2 ? 'both' : purposes[0]!)
export const purposesOf = (use: Use): Purposes | null => (use === '' ? null : use === 'both' ? ['lock', 'sign'] : [use])

/** What can do it: a key of Ed25519 only signs. */
export const kindsFor = (use: Use): KeyKind[] => (use === 'sign' ? ['secret', 'ed25519', 'rsa', 'openpgp'] : ['secret', 'openpgp', 'rsa'])

export interface KeyDraft {
  /** `make`: the Runtime makes it, and nobody ever sees it. */
  way: 'make' | 'give'
  kind: KeyKind
  user: string
  until: string
}
export const NEW_KEY: KeyDraft = { way: 'make', kind: 'secret', user: '', until: '' }

/** By the field. `today`: of the area. */
export function keyProblems(t: Texts['t'], { way, kind, user, until }: KeyDraft, value: string, { today, isNeeded }: { today: string; isNeeded: boolean }): Map<string, string> {
  const problems = new Map<string, string>()
  if (way === 'give' && isNeeded && value.trim() === '') problems.set('value', t('secrets.key.missing'))
  if (way === 'make' && kind === 'openpgp' && user.trim() === '') problems.set('user', t('secrets.key.user.missing'))
  if (way === 'make' && kind === 'openpgp' && until !== '' && until <= today) problems.set('until', t('secrets.day.past'))
  return problems
}
export const keyToMake = ({ kind, user, until }: KeyDraft) => ({ kind, ...(kind === 'openpgp' && { user: user.trim(), ...(until !== '' && { until }) }) })

/** `RSA, 3072 bits`: the name of a size, so it has no point in it. */
export const kindWords = (t: Texts['t'], { kind, bits }: Pick<KeyToSee, 'kind' | 'bits'>): string => (bits === null ? t(`secrets.key.kind.${kind}`) : t('secrets.key.bits', { kind: t(`secrets.key.kind.${kind}`), bits: String(bits) }))
const STEPS: Readonly<Record<StepWithKey['purpose'], TextKey>> = { lock: 'secrets.key.for.lock', sign: 'secrets.key.for.sign' }
export const stepWords = (t: Texts['t'], { purpose }: Pick<StepWithKey, 'purpose'>): string => inWords(t, STEPS, purpose)
