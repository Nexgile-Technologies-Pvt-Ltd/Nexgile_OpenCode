/** SWI-2: the words, addresses and looks of the page that leads through the try of a connection (docs/specs/connection-tries.md). Pure, for the tests. */
import { CONNECTION_TRY_WRONGS, isTryPlace, KNOWLEDGE_CONNECTION_PROBLEMS, type ConnectionTry, type ConnectionTryCost, type ConnectionTryStep, type KnowledgeConnectionKind, type TryPlace, type TryWrong } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { problemKey } from '../../settings/pages/connection-model'
import { reasonOf, statusOf } from '../../shell/errors'
import { connectionsPath, specsHomePath } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { whySet } from './why'

export const TRIES_PATH = '/operate/connections'
export const tryPath = (place: TryPlace): string => `${TRIES_PATH}/${place}`
export const placeOf = (word: string | undefined): TryPlace | null => (word !== undefined && isTryPlace(word) ? word : null)

type Family = 'meetings' | 'recordings' | 'mail' | 'threads' | 'folders'
/** Systems that work the same way share the words of their steps. */
export const FAMILIES = {
  teams_meetings: 'meetings',
  zoom_meetings: 'meetings',
  google_meet: 'meetings',
  recordings: 'recordings',
  mail: 'mail',
  slack: 'threads',
  teams: 'threads',
  sharepoint: 'folders',
  google_drive: 'folders',
  notion: 'folders',
  confluence_cloud: 'folders',
  confluence_datacenter: 'folders',
} as const satisfies Record<TryPlace, Family>

export const nameKey = (place: TryPlace): string => `specs.tries.place.${place}`
export const systemKey = (place: TryPlace): string => `specs.tries.system.${place}`
export const costKey = (cost: ConnectionTryCost, isShort = false): string => `specs.tries.${isShort ? 'cost' : 'costs'}.${cost}`
/** Steps that are another thing at one system than at the others of its kind: Notion tells nobody who may open a page there. */
export const OWN_STEPS: Partial<Record<TryPlace, readonly string[]>> = { notion: ['choose', 'copy', 'readers', 'same_people'] }
export function stepKeys(place: TryPlace, step: string): { title: string; here: string; there: string } {
  const words = `specs.tries.step.${OWN_STEPS[place]?.includes(step) ? place : FAMILIES[place]}.${step}`
  // `there` is absent where nothing is pressed over there
  return { title: `${words}.title`, here: `${words}.here`, there: `specs.tries.there.${place}.${step}` }
}

/** Which steps are done on a page of the organisation: under Settings, Connections, or in a project. The others are done over there, or nowhere. */
const AT_CONNECTIONS: ReadonlySet<string> = new Set(['meetings.connect', 'threads.connect', 'folders.connect'])
const IN_A_PROJECT: ReadonlySet<string> = new Set([
  'meetings.sign_in', 'meetings.choose', 'meetings.not_chosen', 'recordings.upload', 'recordings.right_words', 'mail.address', 'mail.quotes',
  'threads.save', 'threads.change', 'threads.leave', 'folders.choose', 'folders.copy', 'folders.change', 'folders.delete',
])
/** The page of the organisation where the step is done, and what its link says. */
export function stepPage(place: TryPlace, step: string, orgSlug: string): { href: string; key: string } | null {
  const at = `${FAMILIES[place]}.${step}`
  if (AT_CONNECTIONS.has(at)) return { href: connectionsPath(orgSlug), key: 'specs.tries.step.openConnections' }
  return IN_A_PROJECT.has(at) ? { href: specsHomePath(orgSlug), key: 'specs.tries.step.openProjects' } : null
}

export type Tone = 'waits' | 'good' | 'quiet'
export const TONES: Readonly<Record<Tone, string>> = {
  waits: 'bg-info-tint text-info',
  good: 'bg-success-tint text-success',
  quiet: 'bg-foreground/[0.06] text-secondary',
}

/** Where a connection stands, in one chip. */
export function stateWords(one: ConnectionTry): { key: string; values?: Record<string, string | number>; tone: Tone } {
  if (one.isOffByHand) return { key: 'specs.tries.state.off_by_hand', tone: 'quiet' }
  switch (one.state) {
    case 'not_tried':
      return { key: 'specs.tries.state.not_tried', values: { steps: formatNumber(one.steps), minutes: formatNumber(one.minutes) }, tone: 'waits' }
    case 'trying':
      return { key: 'specs.tries.state.trying', values: { organization: one.trying?.organization.name ?? '', done: formatNumber(one.done), steps: formatNumber(one.steps) }, tone: 'waits' }
    case 'tried':
      return { key: one.proof?.isOld ? 'specs.tries.state.triedOld' : 'specs.tries.state.tried', tone: 'waits' }
    case 'on_for_some':
      return { key: 'specs.tries.state.on_for_some', values: { count: Math.max(one.organizations, 1), n: formatNumber(Math.max(one.organizations, 1)) }, tone: 'good' }
    case 'on_for_all':
      return { key: 'specs.tries.state.on_for_all', tone: 'good' }
  }
}

/** What the button of its row does. */
export const pressKey = ({ state }: Pick<ConnectionTry, 'state'>): { short: string; whole: string } =>
  state === 'not_tried' ? { short: 'specs.tries.start', whole: 'specs.tries.startAt' } : state === 'trying' ? { short: 'specs.tries.goOn', whole: 'specs.tries.goOnAt' } : { short: 'specs.tries.look', whole: 'specs.tries.lookAt' }

const PROBLEMS: ReadonlySet<string> = new Set(KNOWLEDGE_CONNECTION_PROBLEMS)
const WRONGS: ReadonlySet<string> = new Set(CONNECTION_TRY_WRONGS)
/** In our words: a connection says it as on its card under Settings, Connections. */
export function wrongKey(wrong: string, place: TryPlace): string {
  if (PROBLEMS.has(wrong) && wrong !== 'place_invalid') return problemKey(wrong, FAMILIES[place] === 'mail' || FAMILIES[place] === 'recordings' ? undefined : (place as KnowledgeConnectionKind))
  return `specs.tries.wrong.${WRONGS.has(wrong) ? wrong : 'other'}`
}
export const WHY_PLACES = ['first', 'second', 'third'] as const
export const whyKeys = (wrong: string, place: TryPlace): string[] => WHY_PLACES.map((n) => `specs.tries.why.${whySet(WRONGS.has(wrong) ? (wrong as TryWrong) : 'other', place)}.${n}`)

export const SEEN = [
  'places', 'rights_missing', 'rights_too_many', 'own_account', 'people', 'signed_out', 'choices', 'meetings', 'speakers', 'after_minutes', 'after_seconds', 'took_minutes', 'took_seconds', 'sound_minutes', 'sound_seconds', 'recordings', 'megabytes', 'recordings_deleted', 'recordings_kept', 'files',
  'left_out', 'readers_named', 'readers_everybody', 'readers_unknown', 'addresses', 'mails', 'refused', 'threads',
] as const
const KNOWN_SEEN: ReadonlySet<string> = new Set(SEEN)
export const seenKey = (what: string): string => `specs.tries.seen.${KNOWN_SEEN.has(what) ? what : 'other'}`

/** A question that was answered with yes says so: nobody saw it but the person. */
export const stepStateKey = ({ state, isQuestion }: Pick<ConnectionTryStep, 'state' | 'isQuestion'>): string => `specs.tries.stepState.${state === 'passed' && isQuestion ? 'said' : state}`

const REASONS: ReadonlySet<string> = new Set(['tried_elsewhere', 'not_trying', 'off_by_hand', 'no_proof', 'old_proof', 'switch_refused'])
/** Why a press did nothing. */
export function tryProblem(error: unknown, organization = ''): SpecsProblem {
  const reason = reasonOf(error)
  if (reason === 'no_organization') return { key: 'specs.tries.switch.slugUnknown' }
  if (reason && REASONS.has(reason)) return { key: `specs.tries.problem.${reason}` }
  if (statusOf(error) === 403 && organization) return { key: 'specs.tries.problem.forbidden', values: { organization } }
  return specsProblem(error)
}
