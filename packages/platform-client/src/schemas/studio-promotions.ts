/**
 * Bring one branch of a project into another one (BLD-9, docs/agents/bring-into.md): what somebody did in a branch comes into the one from which
 * the work is released, as a decision that a person makes with open eyes. Nothing is decided in silence: a place that both branches changed waits
 * for somebody who says whose words stand there.
 *
 * It goes directly, or as a pull request at the host of the repository. A protected branch waits for somebody who may release the project. What
 * was brought in can be brought back, as a new version: what others changed since then stays.
 *
 * Behind the switch `studio.gaps.lib`. `:projectId` is the branch that is brought somewhere, or any branch of the project for the list. Under
 * /api/v1/orgs/:orgId/studio/projects/:projectId/promotions:
 *
 * GET    /                      studio.promotions.list       studio.project.view
 * POST   /look                  studio.promotions.look       studio.project.view     writes nothing
 * POST   /compare               studio.promotions.compare    studio.project.view     writes nothing
 * POST   /files                 studio.promotions.files      studio.project.view     writes nothing
 * POST   /                      studio.promotions.bring      studio.package.edit
 * GET    /:promotionId          studio.promotions.get        studio.project.view
 * POST   /:promotionId/answer   studio.promotions.answer     studio.release.approve
 * POST   /:promotionId/renew    studio.promotions.renew      studio.package.edit
 * POST   /:promotionId/withdraw studio.promotions.withdraw   studio.package.edit
 * POST   /:promotionId/undo     studio.promotions.undo       studio.package.edit
 * GET    /:promotionId/request  studio.promotions.request    studio.project.view     asks the Git host
 * POST   /:promotionId/merge    studio.promotions.merge      studio.package.edit     with the person's own account there
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { STUDIO_CONFLICT_KINDS, STUDIO_PACKAGE_WORK, STUDIO_PROJECT_LIMITS, StudioComparison, StudioConflict, StudioFile, StudioPerson } from './studio-projects.ts'
import { PULL_REQUEST_ACCOUNTS, PULL_REQUEST_MERGE_WAYS } from './pull-request-review.ts'
import { studioPeople, studioRead } from './studio-rights.ts'

export const STUDIO_PROMOTION_LIMITS = {
  /** Characters of what somebody writes about it, and beside a yes or a no. */
  message: STUDIO_PROJECT_LIMITS.message,
  note: 500,
  /** Places about which one person decided. */
  decisions: 5_000,
  /** Files that are named, and files whose words are read at once. */
  files: 200,
  read: 50,
  /** Places that are named with what a person decided about them. */
  chosen: 20,
  /** Of one page of the history. */
  page: 100,
  /** People that are named because they may say yes, and values of a step that stay. */
  people: 20,
  kept: 100,
  /** Of a pull request: its checks and reviewers, its conversations, the comments of one, and the characters of one. */
  checks: 100,
  conversations: 50,
  comments: 20,
  commentChars: 4_000,
} as const
const L = STUDIO_PROMOTION_LIMITS

const Count = z.number().int().min(0)
const Version = z.number().int().min(1).max(STUDIO_PROJECT_LIMITS.versionNumber)
const text = (max: number) =>
  z.string().trim().max(max).refine(noBidiControls, BIDI_CONTROLS_MESSAGE).refine((typed) => !/[^\P{Cc}\n\t]/u.test(typed), 'must not contain control characters')

/** How it gets there. `pull_request`: at the host of the repository, where somebody merges it. */
export const STUDIO_PROMOTION_WAYS = ['pull_request', 'direct'] as const
export type StudioPromotionWay = (typeof STUDIO_PROMOTION_WAYS)[number]

/** `asked`: it waits for a yes in Studio; `open`: a pull request that nobody has merged yet; `closed`: the host closed it without merging; `withdrawn`: a person took it back before it came in. */
export const STUDIO_PROMOTION_STATES = ['asked', 'open', 'done', 'closed', 'withdrawn'] as const
export type StudioPromotionState = (typeof STUDIO_PROMOTION_STATES)[number]

/** Whose words stand in a place that both branches changed: those of the branch into which it goes, or of the one that comes. */
export const STUDIO_PROMOTION_SIDES = ['theirs', 'mine'] as const
export type StudioPromotionSide = (typeof STUDIO_PROMOTION_SIDES)[number]

/** Changes when one of the two branches says something else there: nobody decides about words that they have not seen. */
const Seen = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const nth = z.number().int().min(1).max(100_000).optional()

/** A place that both branches changed. `theirs`: what the branch says into which it goes; `mine`: what the one says that comes. */
export const StudioPromotionConflict = StudioConflict.extend({ /** The second place of the file that has the same name is 1. */ nth, seen: Seen })
export type StudioPromotionConflict = z.infer<typeof StudioPromotionConflict>

export const StudioPromotionDecision = z.strictObject({
  file: z.string().min(1).max(STUDIO_PROJECT_LIMITS.path),
  path: z.array(z.string().max(4_000)).max(100),
  what: z.enum(STUDIO_CONFLICT_KINDS),
  nth,
  seen: Seen,
  take: z.enum(STUDIO_PROMOTION_SIDES),
})
export type StudioPromotionDecision = z.infer<typeof StudioPromotionDecision>
const Decisions = z.array(StudioPromotionDecision).max(L.decisions).default([])

const Branch = z.strictObject({ id: Id, name: z.string(), version: Version })

/**
 * Why somebody has to say yes before it is there. `protected`: only who may release the project changes this branch; `changed_there`: somebody pushed to the
 * pull request, so what Studio has seen and what would be merged are not the same, and a yes from before does not hold; `second`: the step wants somebody who has
 * written nothing of it; `people`: the step wants one of the people that it names.
 */
export const STUDIO_PROMOTION_YES = ['protected', 'changed_there', 'second', 'people'] as const
export type StudioPromotionYes = (typeof STUDIO_PROMOTION_YES)[number]

const StepName = z.strictObject({ id: Id, name: z.string() })
const Holds = z.strictObject({ ok: z.boolean() })
/** From which step of the way it goes into which one (docs/agents/ways.md). `next`: into the one after it; `skips`: a step lies between, so it does not go; `back`: from a later one, which asks for nothing. */
export const STUDIO_PASSAGES = ['next', 'skips', 'back'] as const
export const StudioPromotionStep = z.strictObject({
  way: StepName,
  from: StepName,
  to: StepName,
  kind: z.enum(STUDIO_PASSAGES),
  /** From which step something comes into `to`. */
  before: StepName.nullable(),
  /** What the step asks for, and whether it holds now. Null: it does not ask for that. */
  tests: Holds.nullable(),
  /** The judge that gave the least of what the step wants. `average` null: no judge said anything. */
  judge: Holds.extend({ least: z.number(), average: z.number().nullable(), title: z.string().nullable() }).nullable(),
  second: Holds.nullable(),
  /** `title`: what the people of whom one says yes are called together. */
  people: Holds.extend({ title: z.string().nullable() }).nullable(),
})
export type StudioPromotionStep = z.infer<typeof StudioPromotionStep>

export const StudioPromotionNeeds = z.strictObject({
  /** Null: nobody has to say yes, whoever asks may say it, or somebody has said it. */
  yes: z.strictObject({
    because: z.array(z.enum(STUDIO_PROMOTION_YES)),
    /** What the people are called together of whom one has to say it, such as "Head of finance". */
    title: z.string().nullable(),
    /** Who may, by name. `more`: how many beside these. Nobody: somebody has to get the right first. */
    who: z.array(StudioPerson).max(L.people),
    more: Count,
  }).nullable(),
  /** What the way of the organisation says about it. Null: the project goes no way, or both branches are the same step. */
  step: StudioPromotionStep.nullable(),
})
export type StudioPromotionNeeds = z.infer<typeof StudioPromotionNeeds>

/** The tests of the version that comes. `none`: nobody has run them; `old`: they passed, and prove nothing any more. */
export const StudioPromotionTests = z.strictObject({ state: z.enum(['none', 'passed', 'failed', 'old']), cases: Count, notPassed: Count, at: Timestamp.nullable() })
export type StudioPromotionTests = z.infer<typeof StudioPromotionTests>

export const STUDIO_PROMOTION_FILE_CHANGES = ['added', 'changed', 'deleted'] as const

export const StudioPromotionLookAt = z.strictObject({
  /** The branch into which it goes. */
  into: Id,
  /** The version that comes: the newest one when it is left out. */
  version: Version.optional(),
  /** One that waits between these two branches: what was decided in it counts too, unless `decisions` says something else about the place. */
  waiting: Id.optional(),
  decisions: Decisions,
})
export type StudioPromotionLookAt = z.input<typeof StudioPromotionLookAt>

export const StudioPromotionLook = z.strictObject({
  source: Branch,
  target: Branch.extend({ protected: z.boolean() }),
  /** What becomes different in the target. All 0: it has everything already. */
  files: z.strictObject({ total: Count, first: z.array(z.strictObject({ path: z.string(), change: z.enum(STUDIO_PROMOTION_FILE_CHANGES) })).max(L.files) }),
  /** Versions of the target that the source does not have, and those of the source that the target does not have. */
  more: Count,
  comes: Count,
  /** What both changed and nobody has decided yet: the first ones, and how many there are. `decided`: about how many the decisions hold. */
  conflicts: z.array(StudioPromotionConflict).max(STUDIO_PROJECT_LIMITS.conflicts),
  open: Count,
  decided: Count,
  /** The first places that are decided, and whose words stand there. */
  chosen: z.array(StudioPromotionDecision).max(L.chosen),
  /** Values of the step into which it goes that stay as they are there, although the branch that comes says something else: the first ones, and how many. */
  kept: z.strictObject({ total: Count, first: z.array(z.strictObject({ file: z.string(), /** Empty: the whole file. */ path: z.array(z.string()) })).max(L.kept) }),
  tests: StudioPromotionTests,
  needs: StudioPromotionNeeds,
  /** What waits between these two branches already. */
  waits: Id.nullable(),
  ways: z.strictObject({
    /** Null: it can go this way. `rights`: this person may not change the project; `no_repository`: the project has none, or the branch has no place there. */
    direct: z.enum(['rights']).nullable(),
    pull_request: z.enum(['rights', 'no_repository']).nullable(),
  }),
})
export type StudioPromotionLook = z.infer<typeof StudioPromotionLook>

/** The words of files as they are in the target now and as they will be. A file that is missing on a side is not there. */
export const StudioPromotionFilesOf = StudioPromotionLookAt.extend({ paths: z.array(z.string().min(1).max(STUDIO_PROJECT_LIMITS.path)).min(1).max(L.read) })
export type StudioPromotionFilesOf = z.input<typeof StudioPromotionFilesOf>
export const StudioPromotionFiles = z.strictObject({ before: z.array(StudioFile), after: z.array(StudioFile) })
export type StudioPromotionFiles = z.infer<typeof StudioPromotionFiles>

export const StudioPromotionBring = z.strictObject({
  into: Id,
  way: z.enum(STUDIO_PROMOTION_WAYS),
  /** The versions of both branches that the person saw. 409 `newer_version` when one of them has a newer one. */
  version: Version,
  target: Version,
  message: text(L.message).default(''),
  decisions: Decisions,
})
export type StudioPromotionBring = z.input<typeof StudioPromotionBring>

/**
 * Why there is no pull request yet, or why it does not go on. `target_behind`: the branch into which it goes has versions that are not in the repository yet;
 * `both_changed`: somebody has to decide again; `nothing_new`: the target has everything by now; `secret`: a file holds what looks like a password. The others are
 * what the host said. Studio tries the first one again by itself, and `not_answering` and `rate_limited`.
 */
export const STUDIO_PROMOTION_PROBLEMS = ['target_behind', 'both_changed', 'nothing_new', 'secret', 'repository_gone', 'repository_too_large', 'no_access', 'no_right', 'branch_protected', 'refused', 'not_answering', 'rate_limited'] as const
export type StudioPromotionProblem = (typeof STUDIO_PROMOTION_PROBLEMS)[number]

/** The pull request, as Studio saw it last. */
export const StudioPromotionRequest = z.strictObject({
  /** Null until the host has it. */
  number: z.number().int().min(1).nullable(),
  url: z.string().nullable(),
  /** `making`: Studio makes it now, or puts something newer into it; `merged`: somebody merged it, and Studio takes it in now. */
  at: z.enum(['making', 'open', 'merged']),
  /** Somebody else pushed to its branch. */
  changedThere: z.boolean(),
  problem: z.strictObject({
    code: z.enum(STUDIO_PROMOTION_PROBLEMS), since: Timestamp,
    /** What the host said, in its own words. */
    said: z.string().max(400).nullable(),
    files: z.array(z.strictObject({ path: z.string().max(1000), line: z.number().int().min(1) })).max(20),
  }).nullable(),
})
export type StudioPromotionRequest = z.infer<typeof StudioPromotionRequest>

const Moment = z.strictObject({ by: StudioPerson.nullable(), at: Timestamp })

export const StudioPromotion = z.strictObject({
  id: Id,
  /** `id` is null when the branch is gone. The names are those of that time. */
  source: z.strictObject({ id: Id.nullable(), name: z.string(), version: Version }),
  /** `before` and `version`: the versions of the target before and after it. Null until it is there. */
  target: z.strictObject({ id: Id.nullable(), name: z.string(), before: Version.nullable(), version: Version.nullable() }),
  way: z.enum(STUDIO_PROMOTION_WAYS),
  state: z.enum(STUDIO_PROMOTION_STATES),
  message: z.string(),
  asked: Moment,
  /** Null while it waits. */
  ended: Moment.nullable(),
  changedFiles: Count.nullable(),
  /** Places that both had changed, and about which a person decided. */
  decided: Count,
  /** The version that brought it back. */
  undone: Moment.extend({ version: Version }).nullable(),
  answers: z.array(z.strictObject({ by: StudioPerson, said: z.enum(['yes', 'no']), note: z.string(), at: Timestamp })),
  /** Null for `direct`. */
  request: StudioPromotionRequest.nullable(),
})
export type StudioPromotion = z.infer<typeof StudioPromotion>

export const StudioPromotionsQuery = z.strictObject({
  /** Words of a name of a branch, or of what somebody wrote about it. */
  search: z.string().trim().max(200).optional(),
  /** Only those of this state. `waits`: `asked` and `open`. */
  state: z.enum(['waits', 'done', 'undone']).optional(),
  limit: z.coerce.number().int().min(1).max(L.page).default(50),
  /** `next` of the page before. */
  before: z.string().max(200).optional(),
})
export type StudioPromotionsQuery = z.input<typeof StudioPromotionsQuery>
export const StudioPromotionList = z.strictObject({ promotions: z.array(StudioPromotion).max(L.page), /** All that fit the search. */ total: Count, next: z.string().nullable() })
export type StudioPromotionList = z.infer<typeof StudioPromotionList>

export const StudioPromotionDetails = z.strictObject({
  promotion: StudioPromotion,
  /** What it needs while it waits; null after that. */
  needs: StudioPromotionNeeds.nullable(),
  /** The source or the target says something else since then, so somebody has to look at it again: `renew`. */
  stale: z.enum(['source', 'conflicts']).nullable(),
  /** `answer`: say yes or no; `yes`: a yes of this person helps, because the rest holds and it is not their own work that waits for a second person. */
  may: z.strictObject({ answer: z.boolean(), yes: z.boolean(), renew: z.boolean(), withdraw: z.boolean(), undo: z.boolean(), merge: z.boolean() }),
  /** Why it cannot be brought back now: these stand on it, and go first. */
  first: z.array(Id),
})
export type StudioPromotionDetails = z.infer<typeof StudioPromotionDetails>

const Sha = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/)

/** The pull request as its host has it now: what is checked, who looked at it and what they said. */
export const StudioPromotionAtHost = z.strictObject({
  number: z.number().int().min(1),
  url: z.string(),
  state: z.enum(['open', 'draft', 'closed', 'merged']),
  /** Its newest commit. Whoever merges it names it, so that nobody merges what they have not seen. */
  head: Sha.nullable(),
  checks: z.array(z.strictObject({ name: z.string(), state: z.enum(['passed', 'failed', 'pending', 'skipped']), url: z.string().nullable() })).max(L.checks),
  reviewers: z.array(z.strictObject({ name: z.string(), state: z.enum(['asked', 'approved', 'changes_requested', 'commented']), isTeam: z.boolean() })).max(L.checks),
  /** How many approvals the host still wants; null: it does not say. */
  approvalsMissing: Count.nullable(),
  /** The newest last. Null: the host does not show them now. */
  conversations: z.array(z.strictObject({
    path: z.string().nullable(), isSolved: z.boolean(),
    comments: z.array(z.strictObject({ by: z.string().nullable(), isProgram: z.boolean(), text: z.string().max(L.commentChars), isCut: z.boolean(), at: Timestamp.nullable(), url: z.string().nullable() })).max(L.comments),
    /** Comments between the first one and these. */
    left: Count,
  })).max(L.conversations).nullable(),
  /** There are more conversations at the host. */
  more: z.boolean(),
  /** How the repository lets it be merged, the usual way first. */
  ways: z.array(z.enum(PULL_REQUEST_MERGE_WAYS)).max(5),
  /** The person's own account there, with which they would merge it. */
  me: z.strictObject({ account: z.enum(PULL_REQUEST_ACCOUNTS), login: z.string().nullable() }).nullable(),
  at: Timestamp,
})
export type StudioPromotionAtHost = z.infer<typeof StudioPromotionAtHost>

export const StudioPromotionMerge = z.strictObject({ head: Sha, way: z.enum(PULL_REQUEST_MERGE_WAYS) })
export type StudioPromotionMerge = z.infer<typeof StudioPromotionMerge>
/** `asked`: the host works on it. Studio takes it in as soon as it is merged. */
export const StudioPromotionMerged = z.strictObject({ state: z.enum(['merged', 'asked']) })

/** `target`: the version of the target that the person saw when they said yes. */
export const StudioPromotionAnswer = z.discriminatedUnion('said', [
  z.strictObject({ said: z.literal('yes'), note: text(L.note).default(''), target: Version }),
  z.strictObject({ said: z.literal('no'), note: text(L.note) }),
])
export type StudioPromotionAnswer = z.input<typeof StudioPromotionAnswer>

/** What waits is about these versions now, and about the decisions that it had with these ones. Every yes that it had is gone. */
export const StudioPromotionRenew = z.strictObject({ version: Version, target: Version, decisions: Decisions })
export type StudioPromotionRenew = z.input<typeof StudioPromotionRenew>

export const StudioPromotionUndo = z.strictObject({ /** The newest version of the target that the person saw. */ target: Version, message: text(L.message).default(''), decisions: Decisions })
export type StudioPromotionUndo = z.input<typeof StudioPromotionUndo>

/**
 * `details` of 409 `conflict`. `both_changed`: `conflicts` are the places that nobody has decided yet, and `open` how many there are;
 * `newer_version`: the branch has a newer version than the one that was seen; `nothing_new`: the target has everything; `waits_already`: one
 * between these two branches waits, `promotion`; `ended`: it does not wait any more; `is_undone`: somebody brought it back already;
 * `later_first`: `promotions` stand on it and are brought back before it; `not_yours`: it waits for another person's yes.
 *
 * Of a pull request: `no_repository`: the target has no place in one; `changed_there`: somebody else pushed to it, which a newer version would take away; `needs_yes`:
 * nobody has said yes yet; `head_moved`: it has a newer commit, `head`; `not_open`: nobody can merge it now; `account`: the person's own account at the host is
 * missing, `needs`; `host`: the host said no, with `words`.
 *
 * Of the way of the organisation (docs/agents/ways.md): `skips_step`: a step lies between the two, `step`; `step_not_ready`: `missing` does not hold yet, and no yes helps.
 */
export const STUDIO_PROMOTION_CONFLICTS = ['both_changed', 'newer_version', 'nothing_new', 'waits_already', 'ended', 'is_undone', 'later_first', 'not_yours', 'no_repository', 'changed_there', 'needs_yes', 'head_moved', 'not_open', 'account', 'host', 'skips_step', 'step_not_ready'] as const
export const STUDIO_STEP_MISSING = ['tests', 'judge'] as const
export const StudioPromotionRefusal = z.strictObject({
  reason: z.enum(STUDIO_PROMOTION_CONFLICTS),
  conflicts: z.array(StudioPromotionConflict).max(STUDIO_PROJECT_LIMITS.conflicts).optional(),
  open: Count.optional(),
  branch: Branch.optional(),
  promotion: Id.optional(),
  promotions: z.array(Id).optional(),
  head: Sha.nullable().optional(),
  needs: z.enum(PULL_REQUEST_ACCOUNTS).optional(),
  words: z.string().max(1_000).optional(),
  step: StepName.optional(),
  missing: z.array(z.enum(STUDIO_STEP_MISSING)).optional(),
})
export type StudioPromotionRefusal = z.infer<typeof StudioPromotionRefusal>

const PROMOTIONS = '/api/v1/orgs/:orgId/studio/projects/:projectId/promotions'
const PROMOTION = `${PROMOTIONS}/:promotionId` as const
const ofProject = z.strictObject({ orgId: Id, projectId: Id })
const ofPromotion = z.strictObject({ orgId: Id, projectId: Id, promotionId: Id })
/** A decision names a place of a file, and there can be some thousands of them. */
const maxBodyBytes = 4 * 1024 * 1024

export const STUDIO_PROMOTION_ROUTES = {
  'studio.promotions.list': defineRoute({ ...studioRead, id: 'studio.promotions.list', method: 'GET', path: PROMOTIONS, params: ofProject, query: StudioPromotionsQuery, response: StudioPromotionList }),
  'studio.promotions.look': defineRoute({ ...studioRead, ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.look', method: 'POST', repeatable: true, path: `${PROMOTIONS}/look`, params: ofProject, body: StudioPromotionLookAt, response: StudioPromotionLook, maxBodyBytes }),
  'studio.promotions.compare': defineRoute({ ...studioRead, ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.compare', method: 'POST', repeatable: true, path: `${PROMOTIONS}/compare`, params: ofProject, body: StudioPromotionLookAt, response: StudioComparison, maxBodyBytes }),
  'studio.promotions.files': defineRoute({ ...studioRead, ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.files', method: 'POST', repeatable: true, path: `${PROMOTIONS}/files`, params: ofProject, body: StudioPromotionFilesOf, response: StudioPromotionFiles, maxBodyBytes }),
  'studio.promotions.bring': defineRoute({ ...studioPeople('git'), ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.bring', method: 'POST', path: PROMOTIONS, params: ofProject, body: StudioPromotionBring, response: StudioPromotion, status: 201, idempotency: 'supported', maxBodyBytes }),
  'studio.promotions.get': defineRoute({ ...studioRead, ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.get', method: 'GET', path: PROMOTION, params: ofPromotion, response: StudioPromotionDetails }),
  'studio.promotions.answer': defineRoute({ ...studioPeople('approve_release'), ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.answer', method: 'POST', path: `${PROMOTION}/answer`, params: ofPromotion, body: StudioPromotionAnswer, response: StudioPromotion, idempotency: 'supported' }),
  'studio.promotions.renew': defineRoute({ ...studioPeople('git'), ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.renew', method: 'POST', path: `${PROMOTION}/renew`, params: ofPromotion, body: StudioPromotionRenew, response: StudioPromotion, idempotency: 'supported', maxBodyBytes }),
  'studio.promotions.withdraw': defineRoute({ ...studioPeople('git'), id: 'studio.promotions.withdraw', method: 'POST', path: `${PROMOTION}/withdraw`, params: ofPromotion, response: StudioPromotion, idempotency: 'supported' }),
  'studio.promotions.undo': defineRoute({ ...studioPeople('git'), ...STUDIO_PACKAGE_WORK, id: 'studio.promotions.undo', method: 'POST', path: `${PROMOTION}/undo`, params: ofPromotion, body: StudioPromotionUndo, response: StudioPromotion, idempotency: 'supported', maxBodyBytes }),
  'studio.promotions.request': defineRoute({ ...studioRead, id: 'studio.promotions.request', method: 'GET', path: `${PROMOTION}/request`, params: ofPromotion, response: StudioPromotionAtHost, answerSeconds: 60 }),
  'studio.promotions.merge': defineRoute({ ...studioPeople('git'), id: 'studio.promotions.merge', method: 'POST', path: `${PROMOTION}/merge`, params: ofPromotion, body: StudioPromotionMerge, response: StudioPromotionMerged, answerSeconds: 60, idempotency: 'supported' }),
} as const
