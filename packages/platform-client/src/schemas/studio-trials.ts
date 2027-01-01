/**
 * A Runtime for trials that Nexgile runs (HST-1, docs/agents/trial-runtime.md): made in a minute, for made-up data only, with an end and a limit of
 * money. An organisation has one at a time, on a machine of its own.
 *
 * Under /api/v1/orgs/:orgId/studio/trial, all of it behind the switch `studio.gaps.hst`, and refused in the same way where this installation runs no trials:
 *
 * GET    /          studio.trial.get     studio.project.view   the trial, or what one would be
 * POST   /          studio.trial.create  studio.project.create   asks for one
 * POST   /wake      studio.trial.wake    studio.project.create   it slept
 * POST   /end       studio.trial.end     studio.runtime.manage, or whoever asked for it   deletes everything of it now
 * GET    /enter     studio.trial.enter   studio.project.create   into its Console: a redirect with a code that works once
 *
 * A release in it (HST-2), under /api/v1/orgs/:orgId/studio/projects/:projectId/releases/:releaseId/trial. Only a release that was signed goes there, by the same rules as into every Runtime:
 *
 * GET    /   studio.trial.release   studio.project.view                          what it needs, what of that the trial has, and how far it is there
 * POST   /   studio.trial.send      studio.package.edit and studio.project.create   makes or wakes the trial, installs the release there and activates it
 *
 * For operators of Nexgile, whom the settings of the installation name (`STUDIO_TRIALS_OPERATORS`). For everybody else these are 404:
 *
 * GET    /api/v1/me/trials                   me.trials.list
 * POST   /api/v1/me/trials/:trialId/longer   me.trials.longer
 * POST   /api/v1/me/trials/:trialId/stop     me.trials.stop
 *
 * The trial itself has an address of its own, which `studio/hosted/door.ts` of the platform answers.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_PACKAGE_WORK, StudioPerson } from './studio-projects.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_TRIAL_LIMITS = {
  /** Trials of an organisation that were ready once. After them comes a Runtime in its own network. */
  perOrganization: 3,
  /** So many days before the end a mail says so. */
  tellDays: 3,
  /** Days that an operator can add at once. */
  longerDays: 90,
  /** Lines in one part of the list for operators. */
  list: 50,
  /** Characters with which an operator says why. */
  reason: 200,
} as const
const L = STUDIO_TRIAL_LIMITS

const Count = z.number().int().min(0)
const Usd = z.string().max(40).regex(/^\d{1,12}(?:\.\d{1,20})?$/)

/** `making`: the four steps are under way. `ending`: everything of it is being deleted. `ended`: nothing of it is left, and `deleted` says since when. */
export const STUDIO_TRIAL_STATES = ['making', 'ready', 'sleeping', 'waking', 'ending', 'ended'] as const
export type StudioTrialState = (typeof STUDIO_TRIAL_STATES)[number]
export const STUDIO_TRIAL_STEPS = ['space', 'database', 'answers', 'connected'] as const
export type StudioTrialStep = (typeof STUDIO_TRIAL_STEPS)[number]
/** Why it ended: its last day was over, somebody of the organisation or an operator ended it, it could not be made, or its organisation is deleted. */
export const STUDIO_TRIAL_ENDS = ['over', 'asked', 'operator', 'failed', 'organization'] as const
export type StudioTrialEnd = (typeof STUDIO_TRIAL_ENDS)[number]
/** What is wrong now: `no_room`: the place where it runs is full. `away`: the place does not answer. `broken`: its machine ended by itself. `slow`: it takes much longer than it should. */
export const STUDIO_TRIAL_PROBLEMS = ['no_room', 'away', 'broken', 'slow'] as const
export type StudioTrialProblem = (typeof STUDIO_TRIAL_PROBLEMS)[number]
/** What is deleted at the end. */
export const STUDIO_TRIAL_PARTS = ['machine', 'space', 'copies', 'keys', 'connection'] as const
export type StudioTrialPart = (typeof STUDIO_TRIAL_PARTS)[number]

export const StudioTrial = z.strictObject({
  id: Id,
  state: z.enum(STUDIO_TRIAL_STATES),
  /** The four steps in their order, each with the moment when it was done. */
  steps: z.array(z.strictObject({ step: z.enum(STUDIO_TRIAL_STEPS), doneAt: Timestamp.nullable() })).length(STUDIO_TRIAL_STEPS.length),
  askedBy: StudioPerson.nullable(),
  createdAt: Timestamp,
  readyAt: Timestamp.nullable(),
  /** Where it runs, as people say it: "Europe (Frankfurt)". */
  place: z.string().max(100),
  endsAt: Timestamp,
  limitUsd: Usd,
  /** What its models cost until now, with the calls that are under way. */
  spentUsd: Usd,
  /** The version of the Runtime in it, once it answered. */
  version: z.string().max(60).nullable(),
  /** Null: nothing is wrong. */
  problem: z.enum(STUDIO_TRIAL_PROBLEMS).nullable(),
  ended: z.strictObject({ why: z.enum(STUDIO_TRIAL_ENDS), by: StudioPerson.nullable() }).nullable(),
  /** The proof of the end: each part with the moment when the place where it ran said that it is not there any more. */
  deleted: z.strictObject({ at: Timestamp, parts: z.array(z.strictObject({ part: z.enum(STUDIO_TRIAL_PARTS), goneAt: Timestamp })).max(20) }).nullable(),
})
export type StudioTrial = z.infer<typeof StudioTrial>

// ── a release in it (HST-2) ──────────────────────────────────────────────────

/** Why no trial can have a release: `TRIAL_OBSTACLES` of `@nexgile/agent-spec/trial`. */
export const STUDIO_TRIAL_OBSTACLES = ['code', 'knowledge_base', 'by_meaning', 'model_label', 'other_packages'] as const
export type StudioTrialObstacle = (typeof STUDIO_TRIAL_OBSTACLES)[number]
/** The made-up systems of a trial: `TRIAL_SYSTEMS` of the same. */
export const STUDIO_TRIAL_SYSTEMS = ['ledgerly', 'servicenow', 'algolia', 'apollo', 'arxiv', 'asana', 'box', 'contentful', 'docusign', 'dynamics', 'freshdesk', 'google-maps', 'hacker-news', 'hubspot', 'instagram', 'instantly', 'intercom', 'jira', 'linkedin', 'n8n', 'salesforce', 'sap-s4hana', 'shopify', 'stripe', 'successfactors', 'trello', 'workday', 'x', 'youtube', 'zendesk', 'knowledge'] as const

const Text = z.string().max(1_000)
/** What a release finds in a trial, and what it needs in a Runtime of the company: `TrialOf` of the same. */
export const StudioTrialPlan = z.strictObject({
  /** `madeUp`: the made-up system behind this connection, or `knowledge`: a knowledge base that the trial makes from documents of the project. Null: there is none, so the connection is left out. */
  systems: z.array(z.strictObject({ name: Text, title: Text, kind: Text, madeUp: z.enum(STUDIO_TRIAL_SYSTEMS).nullable() })),
  /** Not empty: no trial can have it. */
  obstacles: z.array(z.enum(STUDIO_TRIAL_OBSTACLES)),
  /** The roles of models and of people. */
  models: z.array(Text),
  roles: z.array(Text),
  chats: z.array(z.strictObject({ agent: Text, title: Text })),
  /** What people start by hand. `example`: one of its tests, with which the form can be filled in. */
  starts: z.array(z.strictObject({ workflow: Text, trigger: Text, title: Text, example: z.strictObject({ id: Text, title: Text }).nullable() })),
})
export type StudioTrialPlan = z.infer<typeof StudioTrialPlan>

/** `waiting`: it is on its way, or the trial is made or wakes up first. `failed`: `problem` says why, and it can be sent again. */
export const STUDIO_TRIAL_RELEASE_STATES = ['waiting', 'active', 'failed'] as const
/**
 * `not_there`: the trial did not hear of it from Studio. `away`: the trial did not answer. `failed`: something in the trial did not work. `refused`: its Runtime refused it, and `said` says why.
 * `cannot`: it needs what no trial has. `taken_back`: the release was taken back. `systems`: it is active, and a made-up system does not answer.
 */
export const STUDIO_TRIAL_RELEASE_PROBLEMS = ['not_there', 'away', 'failed', 'refused', 'cannot', 'taken_back', 'systems'] as const
export type StudioTrialReleaseProblem = (typeof STUDIO_TRIAL_RELEASE_PROBLEMS)[number]

export const StudioTrialRelease = z.strictObject({
  projectId: Id,
  projectTitle: z.string(),
  releaseId: Id,
  package: z.string(),
  version: z.string(),
  forTests: z.boolean(),
  /** The second person. Null: it was released for tests, which needs none, or their account is gone. */
  approvedBy: StudioPerson.nullable(),
  isTakenBack: z.boolean(),
  askedBy: StudioPerson.nullable(),
  askedAt: Timestamp,
  state: z.enum(STUDIO_TRIAL_RELEASE_STATES),
  problem: z.enum(STUDIO_TRIAL_RELEASE_PROBLEMS).nullable(),
  said: z.string().max(1_000).nullable(),
  /** Since when it is active in the trial. */
  activeAt: Timestamp.nullable(),
  /** Another version of the same package was activated there after it. */
  isReplaced: z.boolean(),
  /** The connections whose made-up system answered. */
  answered: z.array(Text),
  /** Those of them that could not hold the data of the project's test cases, and have begun with their own: an example may not find what it names. */
  ownData: z.array(Text),
  plan: StudioTrialPlan,
})
export type StudioTrialRelease = z.infer<typeof StudioTrialRelease>

/** Why this release cannot be sent now: `not_signed`, `cannot` (its obstacles), `at_limit` (the models of the trial cost what they may), `ending` (the trial is being deleted), `none_left` (the organisation had all its trials). */
export const STUDIO_TRIAL_SEND_REFUSALS = ['not_signed', 'cannot', 'at_limit', 'ending', 'none_left'] as const
export type StudioTrialSendRefusal = (typeof STUDIO_TRIAL_SEND_REFUSALS)[number]

export const StudioTrialOffer = z.strictObject({
  plan: StudioTrialPlan,
  /** The trial of now. Null: there is none, and sending makes one. */
  trial: z.strictObject({ state: z.enum(STUDIO_TRIAL_STATES), endsAt: Timestamp }).nullable(),
  /** This release there. Null: nobody has sent it to the trial of now. */
  sent: StudioTrialRelease.nullable(),
  /** The version of the same package that is active there and that this one would replace. */
  replaces: z.string().nullable(),
  /** Null: it can be sent. */
  refusal: z.enum(STUDIO_TRIAL_SEND_REFUSALS).nullable(),
  /** Whether this person may send it. */
  maySend: z.boolean(),
})
export type StudioTrialOffer = z.infer<typeof StudioTrialOffer>

export const StudioTrialLook = z.strictObject({
  /** The one of now, else the last one that ended. Null: there was none. */
  trial: StudioTrial.nullable(),
  /** The release that was sent there last, of those whose project this person sees. Null: none. */
  release: StudioTrialRelease.nullable(),
  /** What a new one would be. */
  offer: z.strictObject({
    place: z.string().max(100),
    days: Count,
    limitUsd: Usd,
    /** After so many minutes in which nobody used it, it sleeps. */
    idleMinutes: Count,
    /** How many this organisation can still have. */
    left: Count,
  }),
  /** Whether this person may ask for one, wake it and open it; whether they may end the one of now; and whether they look after the trials of all organisations (`me.trials.*`). */
  may: z.strictObject({ use: z.boolean(), end: z.boolean(), operate: z.boolean() }),
})
export type StudioTrialLook = z.infer<typeof StudioTrialLook>

export const TrialForOperators = z.strictObject({
  id: Id,
  organization: z.string(),
  state: z.enum(STUDIO_TRIAL_STATES),
  /** Since when it is in this state. */
  since: Timestamp,
  createdAt: Timestamp,
  endsAt: Timestamp,
  endedAt: Timestamp.nullable(),
  /** What it cost until now: its models, and the hours that its machine ran. */
  costUsd: Usd,
  limitUsd: Usd,
  problem: z.enum(STUDIO_TRIAL_PROBLEMS).nullable(),
})
export type TrialForOperators = z.infer<typeof TrialForOperators>

export const TrialsForOperators = z.strictObject({
  /** Those that did not end first, then the newest. */
  trials: z.array(TrialForOperators).max(L.list),
  /** For the next part. Null: this is the last one. */
  next: z.string().max(200).nullable(),
  /** How many did not end, and how many can be there at once. */
  open: Count,
  most: Count,
  /** Whether an organisation can have one without a switch of its own. */
  forEverybody: z.boolean(),
})
export type TrialsForOperators = z.infer<typeof TrialsForOperators>

/** Why an operator does something, for the record. */
const Reason = z
  .string()
  .trim()
  .min(3)
  .max(L.reason)
  .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
  .refine((text) => !/\p{Cc}/u.test(text), 'must not contain control characters')
/** A page of the trial's Console, such as `/areas/trial/runs`. It begins there. */
export const StudioTrialPath = z.string().max(1_000).regex(/^\/(?![/\\])[^\\\s\p{Cc}]*$/u, 'is a path in the trial, such as /areas')

const OrgParams = z.strictObject({ orgId: Id })
const ReleaseParams = z.strictObject({ orgId: Id, projectId: Id, releaseId: Id })
const TrialParams = z.strictObject({ trialId: Id })
const PATH = '/api/v1/orgs/:orgId/studio/trial'
const RELEASE = '/api/v1/orgs/:orgId/studio/projects/:projectId/releases/:releaseId/trial'
const nothing = z.strictObject({})

export const STUDIO_TRIAL_ROUTES = {
  'studio.trial.get': defineRoute({ id: 'studio.trial.get', method: 'GET', path: PATH, params: OrgParams, response: StudioTrialLook, ...studioRead }),
  'studio.trial.create': defineRoute({ id: 'studio.trial.create', method: 'POST', path: PATH, params: OrgParams, body: nothing, response: StudioTrialLook, status: 201, idempotency: 'supported', ...studioPeople('runtimes') }),
  'studio.trial.wake': defineRoute({ id: 'studio.trial.wake', method: 'POST', repeatable: true, path: `${PATH}/wake`, params: OrgParams, body: nothing, response: StudioTrialLook, ...studioPeople('runtimes') }),
  /** `trialId`: which one is meant, so that a page of yesterday does not end the one of today. */
  'studio.trial.end': defineRoute({ id: 'studio.trial.end', method: 'POST', repeatable: true, path: `${PATH}/end`, params: OrgParams, body: z.strictObject({ trialId: Id }), response: StudioTrialLook, ...studioPeople('runtimes') }),
  'studio.trial.enter': defineRoute({ id: 'studio.trial.enter', method: 'GET', path: `${PATH}/enter`, params: OrgParams, query: z.strictObject({ to: StudioTrialPath.default('/') }), response: { kind: 'redirect' }, status: 303, ...studioPeople('runtimes') }),
  'studio.trial.release': defineRoute({ id: 'studio.trial.release', ...STUDIO_PACKAGE_WORK, method: 'GET', path: RELEASE, params: ReleaseParams, response: StudioTrialOffer, ...studioRead }),
  /** Pressed twice it is sent once. After a problem it goes on from there. */
  'studio.trial.send': defineRoute({ id: 'studio.trial.send', ...STUDIO_PACKAGE_WORK, method: 'POST', path: RELEASE, params: ReleaseParams, body: nothing, response: StudioTrialOffer, status: 201, idempotency: 'supported', ...studioPeople('runtimes') }),
} as const

export const TRIAL_OPERATOR_ROUTES = {
  'me.trials.list': defineRoute({
    id: 'me.trials.list', method: 'GET', path: '/api/v1/me/trials', auth: 'session', scope: 'user', response: TrialsForOperators,
    /** `find`: a part of the name of an organisation. */
    query: z.strictObject({ find: z.string().trim().max(100).default(''), after: z.string().max(200).optional() }),
  }),
  'me.trials.longer': defineRoute({
    id: 'me.trials.longer', method: 'POST', path: '/api/v1/me/trials/:trialId/longer', auth: 'session', scope: 'user', params: TrialParams, response: TrialForOperators,
    /** `endsAt`: the end that the page showed, so that two operators do not add their days twice. */
    body: z.strictObject({ days: z.number().int().min(1).max(L.longerDays), endsAt: Timestamp, reason: Reason }),
  }),
  'me.trials.stop': defineRoute({ id: 'me.trials.stop', method: 'POST', path: '/api/v1/me/trials/:trialId/stop', auth: 'session', scope: 'user', params: TrialParams, body: z.strictObject({ reason: Reason }), response: TrialForOperators }),
} as const
