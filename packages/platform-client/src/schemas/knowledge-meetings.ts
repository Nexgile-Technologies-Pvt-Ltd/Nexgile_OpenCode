/**
 * KNW-6 (#1945): meetings that arrive by themselves (docs/specs/meetings-arrive.md). An Admin makes Nexgile known at Microsoft Teams, Zoom or
 * Google Meet (`MEETING_CONNECTION_KINDS`). Each person then signs in there with their own account and says
 * which of their meetings come to a project: a series, those with certain words in their name, or the ones they are asked about. Never all.
 *
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings                          specs.arrivals.get
 * GET    /api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings/series/:connectionId     specs.arrivals.series
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings/choices                  specs.arrivals.choose (201)
 * PATCH  /api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings/choices/:choiceId        specs.arrivals.change
 * DELETE /api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings/choices/:choiceId        specs.arrivals.stop
 * POST   /api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings/meetings/:meetingId      specs.arrivals.answer
 * POST   /api/v1/orgs/:orgId/meeting-accounts/:connectionId/sign-in                              specs.arrivals.signIn
 * DELETE /api/v1/orgs/:orgId/meeting-accounts/:connectionId?files=…                              specs.arrivals.disconnect
 *
 * All of it is the reader's own: nobody sees which meetings somebody else has, chose or left out, and an Owner or Admin sees only how many
 * people are signed in. What arrives is the transcript, as a file of the project in a folder of its series, or a file that only its person
 * sees. Nothing arrives before the person said that everybody in the meeting knows it (`everyoneKnows`), and a meeting with somebody from
 * outside the organisation waits until they said so of them too (`outsideKnow`). Whose word it was, and when, stands at each file.
 *
 * The way back of the sign-in is the one of the other systems (`specs.systems.callback`).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { KNOWLEDGE_CONNECTION_LIMITS } from './knowledge-connections.ts'
import { MEETING_CONNECTION_KINDS } from './knowledge-file-meeting.ts'
import { KNOWLEDGE_CONNECTION_STATES, SYSTEM_SIGN_IN_STATES } from './limits-and-names.ts'
import { SystemSignInResult } from './specs-systems.ts'

export const ARRIVING_MEETING_LIMITS = {
  /** Of one person in one project. */
  choices: 30,
  /** A meeting's name, a series' name, and the words that are looked for. */
  nameChars: 300,
  wordsMinChars: 2,
  wordsChars: 100,
  seriesKeyChars: 600,
  seriesShown: 200,
  /** Meetings that are shown: those that wait for the person, and the last ones that came. */
  waitingShown: 50,
  recentShown: 20,
  /** People from outside who are named to the person who decides. */
  outsideNamed: 10,
  /** A place where somebody is signed in is asked so often for meetings that ended. */
  everyMinutes: 5,
  /** So far back it is looked when a sign-in had ended, or the place did not answer. */
  lookBackDays: 14,
  /** A transcript that is not there by then is not waited for any more. */
  transcriptHours: 24,
  /** So long a file follows its meeting: later parts come, and it is noticed when the transcript was deleted there. Google keeps the lines 30 days. */
  followDays: 25,
  /** Meetings of one project from one place. */
  perSource: 1000,
  /** Meetings that one person's choices bring within 24 hours. */
  perPersonDay: 50,
} as const

/** `series`: every meeting of one series; `words`: those with these words in their name, in any case; `ask`: every other one, after a yes to each. */
export const MEETING_CHOICE_KINDS = ['series', 'words', 'ask'] as const
export type MeetingChoiceKind = (typeof MEETING_CHOICE_KINDS)[number]

/**
 * What became of a meeting that a choice was for:
 * - `asked`: it waits for the person's yes; `outside`: somebody from outside was in it, and the person has not said that they know;
 * - `waiting`: its transcript is not ready there yet; `none`: nobody made one;
 * - `taken`: it is in the project, or on its way; `left`: the person does not want it here;
 * - `refused`: it could not be taken (`reason`).
 */
export const ARRIVING_MEETING_STATES = ['asked', 'outside', 'waiting', 'none', 'taken', 'left', 'refused'] as const
export type ArrivingMeetingState = (typeof ARRIVING_MEETING_STATES)[number]
/**
 * Why one could not be taken. Open list. `not_allowed_there`: the company there gives programs no transcripts; `closed_there`: the place does
 * not give this one to this person; `unreadable`: it answers with errors, or with what cannot be read.
 */
export const ARRIVING_MEETING_REFUSALS = ['may_not_add', 'project_full', 'too_many', 'deleted_for_good', 'gone', 'connection_paused', 'not_allowed_there', 'closed_there', 'unreadable'] as const
export type ArrivingMeetingRefusal = (typeof ARRIVING_MEETING_REFUSALS)[number]
/** What somebody there can mend: it is asked for again, less and less often, for as long as a meeting is looked for. */
export const ARRIVING_MEETING_MENDED: readonly ArrivingMeetingRefusal[] = ['not_allowed_there', 'closed_there', 'unreadable']

/** Why the last look at a place with the reader's own account did not work. Open list; anything else is `unreachable`. */
export const ARRIVING_PLACE_PROBLEMS = ['unreachable', 'too_many_requests', 'rights_missing', 'policy_blocked', 'api_disabled', 'account_lacks', 'app_refused'] as const
export type ArrivingPlaceProblem = (typeof ARRIVING_PLACE_PROBLEMS)[number]

const noControls = (s: string) => !/\p{Cc}/u.test(s)
const L = ARRIVING_MEETING_LIMITS
const Name = z.string().max(L.nameChars)
const Words = z
  .string()
  .trim()
  .min(L.wordsMinChars)
  .max(L.wordsChars)
  .refine(noControls, { message: 'must not contain control characters' })
  .refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE })
  .refine((s) => /[\p{L}\p{N}]/u.test(s), { message: 'must have a letter or a digit' })
const SeriesKey = z.string().min(1).max(L.seriesKeyChars).refine(noControls, { message: 'must not contain control characters' })

/** A place where the organisation's people have their meetings, as its reader sees it. */
export const ArrivingMeetingPlace = z.strictObject({
  id: Id,
  name: z.string().max(KNOWLEDGE_CONNECTION_LIMITS.nameChars),
  kind: z.enum(MEETING_CONNECTION_KINDS),
  state: z.enum(KNOWLEDGE_CONNECTION_STATES),
  /** The reader's own sign-in; `ended`: they were signed in, and the place lets them in no more. */
  signIn: z.enum(SYSTEM_SIGN_IN_STATES),
  /** When it was last asked for the reader's meetings; null: not yet, or they chose none. */
  lookedAt: Timestamp.nullable(),
  /** The reader's choices there in all projects, and the files that came of them and are here: what a disconnection is about. */
  choices: z.number().int().min(0),
  files: z.number().int().min(0),
  /** Meetings from there are switched off, while others may arrive (SWI-2): it can only be left. Absent: on. */
  isOff: z.literal(true).optional(),
  /** Why nothing comes from there for the reader now, though they are signed in (SWI-3). Absent: the last look worked. */
  problem: z.enum(ARRIVING_PLACE_PROBLEMS).optional(),
})
export type ArrivingMeetingPlace = z.infer<typeof ArrivingMeetingPlace>

export const MeetingChoice = z.strictObject({
  id: Id,
  connectionId: Id,
  kind: z.enum(MEETING_CHOICE_KINDS),
  /** The series' name as it is there now, or the words; null for `ask`. */
  name: Name.nullable(),
  /** What it brings is for the reader alone, in their area **Only you**. */
  isPrivate: z.boolean(),
  /** When the reader said that everybody in these meetings knows that they are kept here; null for `ask`, where they say it each time. */
  everyoneKnowsAt: Timestamp.nullable(),
  /** The same of people from outside the organisation; null: a meeting with one of them waits for the reader. */
  outsideKnowAt: Timestamp.nullable(),
  /** Meetings that it brought and that are here, or on their way. */
  meetings: z.number().int().min(0),
  createdAt: Timestamp,
})
export type MeetingChoice = z.infer<typeof MeetingChoice>

export const ArrivingMeeting = z.strictObject({
  id: Id,
  connectionId: Id,
  name: Name,
  /** The series' name; null for a meeting of its own. */
  series: Name.nullable(),
  startedAt: Timestamp,
  endedAt: Timestamp,
  state: z.enum(ARRIVING_MEETING_STATES),
  reason: z.string().regex(/^[a-z][a-z0-9_]{0,59}$/).nullable(),
  isPrivate: z.boolean(),
  /**
   * How many people from outside the organisation were in it or invited, and the first of them by name until the reader decided; null: the place
   * does not say who was there, which counts as somebody from outside.
   */
  outside: z.strictObject({ count: z.number().int().min(0), names: z.array(z.string().max(200)).max(L.outsideNamed) }).nullable(),
  /** The file, once it is here. */
  fileId: Id.nullable(),
})
export type ArrivingMeeting = z.infer<typeof ArrivingMeeting>

export const ArrivingMeetings = z.strictObject({
  /** The flag `specs.arriving_meetings`: while off nothing is asked and nothing arrives, and everything can still be stopped. */
  enabled: z.boolean(),
  places: z.array(ArrivingMeetingPlace).max(KNOWLEDGE_CONNECTION_LIMITS.perOrg),
  choices: z.array(MeetingChoice).max(L.choices),
  /** Those that wait for a word of the reader, the oldest first. */
  waiting: z.array(ArrivingMeeting).max(L.waitingShown),
  /** The last ones that are on their way, here, left out or not taken, the newest first. */
  recent: z.array(ArrivingMeeting).max(L.recentShown),
  /** Whether the reader may add files to the project; without it, what arrives can only be for themselves. */
  mayAdd: z.boolean(),
  /** Whether the reader may keep files in the project for themselves; with neither, nothing of theirs can come here. */
  mayKeep: z.boolean(),
  /** Whether the reader may connect a place (`knowledge.connect`). */
  mayConnect: z.boolean(),
})
export type ArrivingMeetings = z.infer<typeof ArrivingMeetings>

/** A series there: of the last 30 days and, where the place knows them, of the next ones. */
export const MeetingSeries = z.strictObject({ key: SeriesKey, name: Name, lastAt: Timestamp.nullable(), nextAt: Timestamp.nullable() })
export type MeetingSeries = z.infer<typeof MeetingSeries>
export const MeetingSeriesList = z.strictObject({ series: z.array(MeetingSeries).max(L.seriesShown), /** There are more than are shown. */ more: z.boolean() })
export type MeetingSeriesList = z.infer<typeof MeetingSeriesList>

const EveryoneKnows = z.literal(true, { error: 'everybody in the meeting has to know that it is kept here' })
export const MeetingChoiceBody = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('series'), connectionId: Id, series: SeriesKey, isPrivate: z.boolean(), everyoneKnows: EveryoneKnows, outsideKnow: z.boolean() }),
  z.strictObject({ kind: z.literal('words'), connectionId: Id, words: Words, isPrivate: z.boolean(), everyoneKnows: EveryoneKnows, outsideKnow: z.boolean() }),
  /** The word that everybody knows is given with each yes. */
  z.strictObject({ kind: z.literal('ask'), connectionId: Id, isPrivate: z.boolean() }),
])
export type MeetingChoiceBody = z.infer<typeof MeetingChoiceBody>
/** From the next meeting on. */
export const MeetingChoiceChangeBody = z.strictObject({ isPrivate: z.boolean().optional(), outsideKnow: z.boolean().optional() }).refine((b) => b.isPrivate !== undefined || b.outsideKnow !== undefined, { message: 'must change something' })
export type MeetingChoiceChangeBody = z.infer<typeof MeetingChoiceChangeBody>

/** `take` needs `everyoneKnows`, and `outsideKnow` for a meeting with somebody from outside. */
export const ArrivingMeetingAnswer = z.discriminatedUnion('answer', [
  z.strictObject({ answer: z.literal('take'), everyoneKnows: EveryoneKnows, outsideKnow: z.boolean().optional(), isPrivate: z.boolean().optional() }),
  z.strictObject({ answer: z.literal('leave') }),
])
export type ArrivingMeetingAnswer = z.infer<typeof ArrivingMeetingAnswer>

/** `keep`: the files that came stay, and follow their meeting no more; `delete`: those go that no one else in the project brought too. */
export const MeetingsDisconnectQuery = z.strictObject({ files: z.enum(['keep', 'delete']) })
export type MeetingsDisconnectQuery = z.infer<typeof MeetingsDisconnectQuery>
/** How many files went, and how many stayed: with `delete`, those that somebody else brought too or that the person may not delete. */
export const MeetingsDisconnected = z.strictObject({ deleted: z.number().int().min(0), kept: z.number().int().min(0) })
export type MeetingsDisconnected = z.infer<typeof MeetingsDisconnected>

const base = '/api/v1/orgs/:orgId/spec-projects/:projectId/arriving-meetings'
const account = '/api/v1/orgs/:orgId/meeting-accounts/:connectionId'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const PlaceParams = z.strictObject({ orgId: Id, connectionId: Id })
const ChoiceParams = ProjectParams.extend({ choiceId: Id })
const own = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_MEETING_ROUTES = {
  'specs.arrivals.get': defineRoute({ ...own, id: 'specs.arrivals.get', method: 'GET', path: base, params: ProjectParams, response: ArrivingMeetings }),
  /** Asks the place with the reader's own account; 409 `conflict` with `reason: 'sign_in_needed'` or `'sign_in_ended'`. */
  'specs.arrivals.series': defineRoute({ ...own, id: 'specs.arrivals.series', method: 'GET', path: `${base}/series/:connectionId`, params: ProjectParams.extend({ connectionId: Id }), response: MeetingSeriesList }),
  /** The same choice twice is one. */
  'specs.arrivals.choose': defineRoute({
    ...own,
    id: 'specs.arrivals.choose',
    method: 'POST',
    path: `${base}/choices`,
    params: ProjectParams,
    body: MeetingChoiceBody,
    response: MeetingChoice,
    status: 201,
    idempotency: 'supported',
  }),
  'specs.arrivals.change': defineRoute({ ...own, id: 'specs.arrivals.change', method: 'PATCH', path: `${base}/choices/:choiceId`, params: ChoiceParams, body: MeetingChoiceChangeBody, response: MeetingChoice }),
  /** No further meeting comes of it. What is here stays. */
  'specs.arrivals.stop': defineRoute({ ...own, id: 'specs.arrivals.stop', method: 'DELETE', path: `${base}/choices/:choiceId`, params: ChoiceParams, response: z.undefined(), status: 204 }),
  /** One that was taken or left already is answered as it is. */
  'specs.arrivals.answer': defineRoute({
    ...own,
    id: 'specs.arrivals.answer',
    method: 'POST',
    path: `${base}/meetings/:meetingId`,
    params: ProjectParams.extend({ meetingId: Id }),
    body: ArrivingMeetingAnswer,
    response: ArrivingMeeting,
  }),
  /** The address where the reader signs in, for a window of their browser. 404 for a connection that is none to meetings. */
  'specs.arrivals.signIn': defineRoute({ ...own, id: 'specs.arrivals.signIn', method: 'POST', path: `${account}/sign-in`, params: PlaceParams, response: SystemSignInResult }),
  /** The reader's sign-in goes, here and there, with their choices in every project. */
  'specs.arrivals.disconnect': defineRoute({ ...own, id: 'specs.arrivals.disconnect', method: 'DELETE', path: account, params: PlaceParams, query: MeetingsDisconnectQuery, response: MeetingsDisconnected }),
} as const
