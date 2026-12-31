/**
 * KNW-6: the words and rules of the meetings that arrive by themselves (docs/specs/meetings-arrive.md), with no React so that the tests read
 * them directly: why nothing comes from a place, what a choice brings, what became of a meeting, and what a form may send.
 */
import { ARRIVING_MEETING_LIMITS as L, type ArrivingMeeting, type ArrivingMeetingPlace, type ArrivingMeetingRefusal, type ArrivingMeetings, type ArrivingPlaceProblem, type MeetingChoice, type MeetingChoiceBody, type MeetingChoiceKind, type MeetingConnectionKind } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../../format'
import { codeOf, detailNumber, invalidPaths, reasonOf } from '../../../shell/errors'
import { specsProblem, type SpecsProblem } from '../../specs-errors'

export const ARRIVING_FLAG = 'specs.arriving_meetings'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

/** Names of products, as everywhere. */
const PLACES: Readonly<Record<MeetingConnectionKind, string>> = { teams_meetings: 'Microsoft Teams', zoom_meetings: 'Zoom', google_meet: 'Google Meet' }
export const placeOfKind = (kind: MeetingConnectionKind): string => PLACES[kind]

// ── a place ─────────────────────────────────────────────────────────────────

/** SWI-3: what the reader, or somebody they know, can do about the last look at the place that did not work. */
const PLACE_PROBLEMS: Readonly<Record<ArrivingPlaceProblem, string>> = {
  unreachable: 'specs.knowledge.arrivals.place.failing',
  too_many_requests: 'specs.knowledge.arrivals.place.tooFast',
  rights_missing: 'specs.knowledge.arrivals.place.rightsMissing',
  policy_blocked: 'specs.knowledge.arrivals.place.policyBlocked',
  api_disabled: 'specs.knowledge.arrivals.place.apiDisabled',
  account_lacks: 'specs.knowledge.arrivals.place.accountLacks',
  app_refused: 'specs.knowledge.arrivals.place.appRefused',
}
/** To sign in once more, with all the rights or with another account, is what mends it. */
const SIGN_IN_MENDS: ReadonlySet<string> = new Set<ArrivingPlaceProblem>(['rights_missing', 'account_lacks'])

/** Why nothing comes from there for the reader now; null when something can. */
export function placeTrouble({ state, signIn, problem }: Pick<ArrivingMeetingPlace, 'state' | 'signIn' | 'problem'>): string | null {
  if (state === 'paused') return 'specs.knowledge.arrivals.place.paused'
  if (state === 'expired') return 'specs.knowledge.arrivals.place.expired'
  if (signIn === 'needed') return 'specs.knowledge.arrivals.place.signInNeeded'
  if (signIn === 'ended') return 'specs.knowledge.arrivals.place.signInEnded'
  if (problem) return PLACE_PROBLEMS[problem]
  return state === 'failing' ? 'specs.knowledge.arrivals.place.failing' : null
}

/** What the reader can do at a place. A paused one asks nobody to sign in; to end everything is always possible. */
export const canSignIn = (place: Pick<ArrivingMeetingPlace, 'state' | 'signIn' | 'problem'>, isOn: boolean): boolean => isOn && (place.signIn !== 'done' || SIGN_IN_MENDS.has(place.problem ?? '')) && place.state !== 'paused'
export const canChoose = (place: Pick<ArrivingMeetingPlace, 'state' | 'signIn'>, isOn: boolean): boolean => isOn && place.signIn === 'done' && place.state !== 'paused'
export const canDisconnect = (place: Pick<ArrivingMeetingPlace, 'signIn' | 'choices'>): boolean => place.signIn !== 'needed' || place.choices > 0

// ── a choice ────────────────────────────────────────────────────────────────

/** What it brings, as its row names it. A series is called by its name. */
export function choiceName(choice: Pick<MeetingChoice, 'kind' | 'name'>): Words | string {
  if (choice.kind === 'ask') return { key: 'specs.knowledge.arrivals.choice.ask' }
  return choice.kind === 'words' ? { key: 'specs.knowledge.arrivals.choice.words', values: { words: choice.name ?? '' } } : (choice.name ?? '')
}

/** The line under it: whose word the agreement was, and since when. */
export function choiceSaid(choice: Pick<MeetingChoice, 'kind' | 'everyoneKnowsAt' | 'outsideKnowAt'>): Words {
  if (choice.everyoneKnowsAt === null) return { key: 'specs.knowledge.arrivals.choice.asksEach' }
  return { key: choice.outsideKnowAt === null ? 'specs.knowledge.arrivals.choice.known' : 'specs.knowledge.arrivals.choice.knownOutside', values: { day: formatDate(choice.everyoneKnowsAt) } }
}

export interface ChoiceForm {
  connectionId: string
  kind: MeetingChoiceKind | null
  series: string | null
  words: string
  isPrivate: boolean
  everyoneKnows: boolean
  outsideKnow: boolean
}
export type ChoiceField = 'kind' | 'series' | 'words' | 'everyoneKnows'

export const wordsOf = (typed: string): string => typed.replace(/\s+/g, ' ').trim()

/** What the form sends, or what is still missing in it, in the order of its fields. */
export function choiceBody(form: ChoiceForm): { body: MeetingChoiceBody; missing: null } | { body: null; missing: Partial<Record<ChoiceField, Words>> } {
  const { connectionId, isPrivate, outsideKnow } = form
  if (form.kind === 'ask') return { body: { kind: 'ask', connectionId, isPrivate }, missing: null }
  const missing: Partial<Record<ChoiceField, Words>> = {}
  const words = wordsOf(form.words)
  if (form.kind === null) missing.kind = { key: 'specs.knowledge.arrivals.choose.kindMissing' }
  if (form.kind === 'series' && form.series === null) missing.series = { key: 'specs.knowledge.arrivals.choose.seriesMissing' }
  if (form.kind === 'words' && (words.length < L.wordsMinChars || words.length > L.wordsChars)) missing.words = { key: 'specs.knowledge.arrivals.choose.wordsMissing', values: { min: L.wordsMinChars, max: L.wordsChars } }
  if (!form.everyoneKnows) missing.everyoneKnows = { key: 'specs.knowledge.arrivals.knowsFirst' }
  if (Object.keys(missing).length > 0) return { body: null, missing }
  if (form.kind === 'series') return { body: { kind: 'series', connectionId, series: form.series!, isPrivate, everyoneKnows: true, outsideKnow }, missing: null }
  return { body: { kind: 'words', connectionId, words, isPrivate, everyoneKnows: true, outsideKnow }, missing: null }
}

// ── a meeting ───────────────────────────────────────────────────────────────

/** Whether a yes to it also says that people from outside know; also when nobody can tell who was there. */
export const isOutside = (meeting: Pick<ArrivingMeeting, 'outside'>): boolean => meeting.outside === null || meeting.outside.count > 0

/** Who from outside was in it; null: nobody. `place`: the name of the place that did not say it. */
export function outsideWords({ outside }: Pick<ArrivingMeeting, 'outside'>, place: string, listed: (names: readonly string[]) => string): Words | null {
  if (outside === null) return { key: 'specs.knowledge.arrivals.outside.unknown', values: { place } }
  if (outside.count === 0) return null
  const more = outside.count - outside.names.length
  if (outside.names.length === 0) return { key: 'specs.knowledge.arrivals.outside.count', values: { count: outside.count, number: formatNumber(outside.count) } }
  return more > 0 ? { key: 'specs.knowledge.arrivals.outside.more', values: { names: outside.names.join(', '), count: more, number: formatNumber(more) } } : { key: 'specs.knowledge.arrivals.outside.names', values: { names: listed(outside.names) } }
}

const REFUSED: Readonly<Record<ArrivingMeetingRefusal, string>> = {
  may_not_add: 'specs.knowledge.arrivals.refused.mayNotAdd',
  project_full: 'specs.knowledge.arrivals.refused.projectFull',
  too_many: 'specs.knowledge.arrivals.refused.tooMany',
  deleted_for_good: 'specs.knowledge.arrivals.refused.deletedForGood',
  gone: 'specs.knowledge.arrivals.refused.gone',
  connection_paused: 'specs.knowledge.arrivals.refused.connectionPaused',
  not_allowed_there: 'specs.knowledge.arrivals.refused.notAllowedThere',
  closed_there: 'specs.knowledge.arrivals.refused.closedThere',
  unreadable: 'specs.knowledge.arrivals.refused.unreadable',
}

/** What became of a meeting that no longer waits for the reader. */
export function meetingSaid(meeting: Pick<ArrivingMeeting, 'state' | 'reason' | 'fileId'>): Words {
  if (meeting.state === 'refused') return { key: meeting.reason !== null && Object.hasOwn(REFUSED, meeting.reason) ? REFUSED[meeting.reason as ArrivingMeetingRefusal] : 'specs.knowledge.arrivals.refused.other', values: { max: L.perPersonDay } }
  if (meeting.state === 'taken') return { key: meeting.fileId === null ? 'specs.knowledge.arrivals.state.onItsWay' : 'specs.knowledge.arrivals.state.here' }
  return { key: meeting.state === 'none' ? 'specs.knowledge.arrivals.state.none' : meeting.state === 'left' ? 'specs.knowledge.arrivals.state.left' : 'specs.knowledge.arrivals.state.waiting' }
}

// ── all of it ───────────────────────────────────────────────────────────────

/** The one line about them where the project's Knowledge begins. */
export function entryWords({ places, choices, waiting }: Pick<ArrivingMeetings, 'places' | 'choices' | 'waiting'>): Words {
  if (waiting.length > 0) return { key: 'specs.knowledge.arrivals.entry.waiting', values: { count: waiting.length } }
  if (places.some((p) => p.signIn === 'ended')) return { key: 'specs.knowledge.arrivals.entry.signInEnded' }
  if (choices.length > 0) return { key: 'specs.knowledge.arrivals.entry.chosen', values: { count: choices.length } }
  return { key: places.length > 0 ? 'specs.knowledge.arrivals.entry.choose' : 'specs.knowledge.arrivals.entry.none' }
}

/** Something is on its way, so the page looks again soon. */
export const isMoving = ({ recent }: Pick<ArrivingMeetings, 'recent'>): boolean => recent.some((m) => m.state === 'waiting' || (m.state === 'taken' && m.fileId === null))

const REASONS: Readonly<Record<string, string>> = {
  sign_in_needed: 'specs.knowledge.arrivals.errors.signInNeeded',
  sign_in_ended: 'specs.knowledge.arrivals.errors.signInEnded',
  connection_failed: 'specs.knowledge.arrivals.errors.connectionFailed',
  connection_paused: 'specs.knowledge.arrivals.place.paused',
  outside_must_know: 'specs.knowledge.arrivals.errors.outsideMustKnow',
}

/** A refusal in words. */
export function arrivalsProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  const reason = code === 'conflict' ? reasonOf(error) : undefined
  if (reason && Object.hasOwn(REASONS, reason)) return { key: REASONS[reason]!, ...(reason === 'connection_failed' ? { retryable: true } : {}) }
  // the series is not there any more: the form has just read the others
  if (code === 'validation_failed' && invalidPaths(error).includes('series')) return { key: 'specs.knowledge.arrivals.errors.noSuchSeries' }
  if (code === 'limit_reached') return { key: 'specs.knowledge.arrivals.errors.limit', values: { max: detailNumber(error, 'max') ?? L.choices } }
  return specsProblem(error)
}
