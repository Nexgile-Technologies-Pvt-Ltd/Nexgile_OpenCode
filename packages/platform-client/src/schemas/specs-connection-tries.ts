/**
 * SWI-2 (#2272): the try of a connection with a real account, step by step, for the people who run the product (docs/specs/connection-tries.md).
 *
 * What arrives by itself from another system (meetings, recordings, email, threads, folders) is off until somebody tried it with a real account
 * of that system. One page leads through the try: what to press there, what to enter here, and **Check**. Most steps check themselves; what
 * cannot be checked is a question. What each step saw is the proof, and only with one a connection is switched on for everybody.
 *
 * GET    /api/v1/me/connection-tries                        me.connectionTries.list
 * GET    /api/v1/me/connection-tries/:place                 me.connectionTries.get
 * POST   /api/v1/me/connection-tries/:place/start           me.connectionTries.start    in an organisation where the person is an Owner or Admin
 * POST   /api/v1/me/connection-tries/:place/steps/:step     me.connectionTries.check    a check, or the answer to a question
 * POST   /api/v1/me/connection-tries/:place/end             me.connectionTries.end      gives the try up; what the steps saw stays
 * POST   /api/v1/me/connection-tries/:place/switch          me.connectionTries.switch   on or off, for one organisation or for all
 *
 * The settings of the installation name who runs the product (`PLATFORM_OPERATORS`). For everybody else all of it is 404.
 *
 * **The proof** holds words of fixed lists, numbers and times, and the version of the code: no secret, no name of a person, no content. Nothing
 * on this page is typed, so nothing can be entered in the wrong field either.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Slug, Timestamp } from './common.ts'
import { TRY_PLACES } from './connection-try-places.ts'
import { KNOWLEDGE_CONNECTION_PROBLEMS } from './knowledge-connections.ts'

export const CONNECTION_TRY_LIMITS = {
  /** Days whose numbers stand beside a connection that was switched on. */
  numbersDays: 7,
  /** Steps of one connection. */
  steps: 12,
  /** Organisations named on the page of one connection. */
  shown: 50,
} as const
const L = CONNECTION_TRY_LIMITS

/** A word of a fixed list that the code of the connection keeps. A client shows one that it does not know in general words. */
const Word = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/)
const Count = z.number().int().min(0)

/**
 * - `not_tried`: only with the made-up services; `trying`: somebody is at it; `tried`: every step was seen, and it is on nowhere yet;
 * - `on_for_some`: on for the organisations that are named; `on_for_all`.
 */
export const CONNECTION_TRY_STATES = ['not_tried', 'trying', 'tried', 'on_for_some', 'on_for_all'] as const
export type ConnectionTryState = (typeof CONNECTION_TRY_STATES)[number]

/** What the account over there costs: nothing, a paid plan of the other system, or a machine of ours that has to run. */
export const CONNECTION_TRY_COSTS = ['nothing', 'paid_plan', 'our_machine'] as const
export type ConnectionTryCost = (typeof CONNECTION_TRY_COSTS)[number]

/** `open`: nobody pressed it yet; `waiting`: nothing is wrong, and what it looks for is not there yet; `failed`: `wrong` says why. */
export const TRY_STEP_STATES = ['open', 'waiting', 'failed', 'passed'] as const
export type TryStepState = (typeof TRY_STEP_STATES)[number]

/** Why a step did not pass, or what it waits for: a word of ours, for which the page has a sentence, the usual reasons and what to do. */
export const CONNECTION_TRY_WRONGS = [
  // the connection: the words that it says about itself (`KNOWLEDGE_CONNECTION_PROBLEMS`)
  ...KNOWLEDGE_CONNECTION_PROBLEMS,
  'no_connection', 'connection_paused', 'switched_off',
  // whoever signs in
  'nobody_signed_in', 'sign_in_ended', 'still_signed_in',
  // meetings
  'nothing_chosen', 'not_looked_yet', 'no_meeting_yet', 'waits_for_you', 'transcript_not_there', 'no_transcript', 'transcript_gone', 'transcripts_not_allowed', 'transcript_closed', 'transcript_unreadable', 'nobody_named',
  // recordings
  'no_speech_model', 'nothing_uploaded', 'being_written', 'no_speech', 'recording_too_long', 'recording_waited_too_long', 'recording_not_deleted',
  // emails
  'no_mail_service', 'no_address', 'no_mail_yet', 'nothing_attached', 'nobody_refused_yet', 'mail_unreadable', 'mail_not_checked', 'mail_not_proven', 'mail_redirected', 'mail_automatic', 'mail_not_a_member', 'mail_too_large', 'mail_type_off', 'mail_no_words',
  // threads of a chat
  'no_thread_yet', 'chat_not_signed', 'chat_no_answer', 'chat_not_a_member', 'chat_no_address', 'chat_is_private', 'chat_app_not_in_channel', 'chat_thread_gone',
  // folders
  'no_folder_chosen', 'being_counted', 'not_copied_yet', 'being_copied', 'too_many_files', 'nobody_may_read', 'nothing_changed_yet', 'nothing_gone_yet',
  // files, wherever they come from
  'may_not_add', 'project_full', 'too_many_today', 'deleted_for_good', 'being_read', 'file_failed',
  // a question that was answered with no
  'answered_no',
  'other',
] as const
export type TryWrong = (typeof CONNECTION_TRY_WRONGS)[number]

/** One number that a step saw, such as `files` 12. */
export const TrySeen = z.strictObject({ what: Word, n: z.number().min(0) })
export type TrySeen = z.infer<typeof TrySeen>

export const ConnectionTryStep = z.strictObject({
  id: Word,
  /** It cannot check itself: the person says yes or no. */
  isQuestion: z.boolean(),
  state: z.enum(TRY_STEP_STATES),
  /** What the last look saw, whatever came of it. */
  seen: z.array(TrySeen).max(8),
  /** Why it failed, or what it waits for. */
  wrong: Word.nullable(),
  /** How often it was checked or answered. */
  times: Count,
  at: Timestamp.nullable(),
  /** The version of the product that looked. */
  version: z.string().max(100).nullable(),
})
export type ConnectionTryStep = z.infer<typeof ConnectionTryStep>

/** The last try in which every step was seen. */
export const ConnectionProof = z.strictObject({
  at: Timestamp,
  /** Who tried it, as their account is called today; null when it is gone. */
  by: z.string().max(200).nullable(),
  version: z.string().max(100),
  /** The code of the connection changed since in a way that matters: it has to be tried again before it is switched on for more. */
  isOld: z.boolean(),
})
export type ConnectionProof = z.infer<typeof ConnectionProof>

export const TryOrganization = z.strictObject({ id: Id, slug: Slug, name: z.string().max(80) })
export type TryOrganization = z.infer<typeof TryOrganization>

export const ConnectionTry = z.strictObject({
  place: z.enum(TRY_PLACES),
  switch: z.string().max(100),
  state: z.enum(CONNECTION_TRY_STATES),
  /** What its steps are, and how many of them are done in the try that goes on. */
  steps: Count,
  done: Count,
  minutes: Count,
  cost: z.enum(CONNECTION_TRY_COSTS),
  /** What is needed before one begins. */
  needs: z.array(Word).max(8),
  proof: ConnectionProof.nullable(),
  /** The try that goes on. */
  trying: z.strictObject({ organization: TryOrganization, since: Timestamp, by: z.string().max(200).nullable() }).nullable(),
  /** For how many organisations it is on by itself, those that only try it left out; and since when for all. */
  organizations: Count,
  /** Null too when the whole switch was opened for all with the command line. */
  everybodySince: Timestamp.nullable(),
  /** The whole switch was turned off with the command line (docs/runbooks/kill-switches.md): nothing is on, and nothing can be tried. */
  isOffByHand: z.boolean(),
})
export type ConnectionTry = z.infer<typeof ConnectionTry>
export const ConnectionTries = z.strictObject({ items: z.array(ConnectionTry).max(TRY_PLACES.length) })
export type ConnectionTries = z.infer<typeof ConnectionTries>

/** What came since it was switched on, of the last `numbersDays` at the most. */
export const ConnectionNumbers = z.strictObject({
  since: Timestamp,
  arrived: Count,
  failed: Count,
  /** Arrived, and later than such a thing should. */
  slow: Count,
})
export type ConnectionNumbers = z.infer<typeof ConnectionNumbers>

export const ConnectionTryDetail = ConnectionTry.extend({
  list: z.array(ConnectionTryStep).max(L.steps),
  /** Where the person may try it: they are an Owner or Admin there. */
  mine: z.array(TryOrganization).max(L.shown),
  /**
   * The organisations for which it is on. `isTry`: only as long as it is tried there. `isByHand`: with the command line, for every system behind
   * the switch at once, so it is turned off there; `since` is null then.
   */
  on: z.array(z.strictObject({ organization: TryOrganization, since: Timestamp.nullable(), isTry: z.boolean(), isByHand: z.boolean(), numbers: ConnectionNumbers })).max(L.shown),
  /** All organisations together, once it is on for all. */
  everybody: ConnectionNumbers.nullable(),
})
export type ConnectionTryDetail = z.infer<typeof ConnectionTryDetail>

export const TryStartBody = z.strictObject({ orgId: Id })
export type TryStartBody = z.input<typeof TryStartBody>
/** `answer` for a question only: whether it was as the step says. */
export const TryCheckBody = z.strictObject({ answer: z.enum(['yes', 'no']).optional() })
export type TryCheckBody = z.input<typeof TryCheckBody>
/** Without `orgSlug`: for all. */
export const TrySwitchBody = z.strictObject({ on: z.boolean(), orgSlug: Slug.optional() })
export type TrySwitchBody = z.input<typeof TrySwitchBody>

const BASE = '/api/v1/me/connection-tries'
const Params = z.strictObject({ place: z.enum(TRY_PLACES) })
const own = { auth: 'session', scope: 'user' } as const

export const CONNECTION_TRY_ROUTES = {
  'me.connectionTries.list': defineRoute({ ...own, id: 'me.connectionTries.list', method: 'GET', path: BASE, response: ConnectionTries }),
  'me.connectionTries.get': defineRoute({ ...own, id: 'me.connectionTries.get', method: 'GET', path: `${BASE}/:place`, params: Params, response: ConnectionTryDetail }),
  /**
   * 409 `conflict` with `reason: 'tried_elsewhere'` while somebody tries it in another organisation, and `'off_by_hand'`. The same organisation
   * again goes on with the try that is there. 403 where the person is no Owner or Admin.
   */
  'me.connectionTries.start': defineRoute({ ...own, id: 'me.connectionTries.start', method: 'POST', path: `${BASE}/:place/start`, params: Params, body: TryStartBody, response: ConnectionTryDetail }),
  /** 409 `conflict` with `reason: 'not_trying'` when no try goes on. What a step saw once in a try stays seen. */
  'me.connectionTries.check': defineRoute({ ...own, id: 'me.connectionTries.check', method: 'POST', path: `${BASE}/:place/steps/:step`, params: Params.extend({ step: Word }), body: TryCheckBody, response: ConnectionTryDetail }),
  'me.connectionTries.end': defineRoute({ ...own, id: 'me.connectionTries.end', method: 'POST', path: `${BASE}/:place/end`, params: Params, response: ConnectionTryDetail }),
  /** On needs a proof of the code that runs: 409 `conflict` with `reason: 'no_proof'` or `'old_proof'`, and `'off_by_hand'`. 404 for an organisation that is not there. */
  'me.connectionTries.switch': defineRoute({ ...own, id: 'me.connectionTries.switch', method: 'POST', path: `${BASE}/:place/switch`, params: Params, body: TrySwitchBody, response: ConnectionTryDetail }),
} as const
