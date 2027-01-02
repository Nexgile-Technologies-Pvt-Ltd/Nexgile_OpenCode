/**
 * OLD-1: the old systems of a project, each a group of its repositories, and how far each one is on its way from code to
 * rules that experts trust (docs/specs/old-systems.md; service: `apps/platform-api/src/specs/old-system`). Below
 * `/orgs/:orgId/spec-projects/:projectId/old-system`:
 *
 * GET    /            specs.oldSystem.get     specs.document.read: the systems, and one of them with its seven steps
 * POST   /            specs.oldSystem.create  specs.document.edit (201): names it, has its code cut into pieces and a recovery run planned; costs nothing
 * PATCH  /:systemId   specs.oldSystem.update  specs.document.edit; `auto` is for who manages the project
 * DELETE /:systemId   specs.oldSystem.delete  specs.document.edit (204): only the group; what its steps made stays
 *
 * The steps are started where they are done: `specs.codeSorts.start`, `specs.recovery.start`, `specs.oldSpecs.start`. Every
 * number is the one that the page of its step shows.
 * 409 `conflict` has `details.reason`: `repository_taken` (`details.systemId`), `no_repository`, `too_many_systems`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { CODE_SORT_LIMITS, CodeSortUnknown } from './specs-code-sorts.ts'
import { OldSpecKindCounts } from './specs-old-differences.ts'
import { RuleSampleHead } from './specs-rule-samples.ts'

export const OLD_SYSTEM_LIMITS = {
  /** Systems of one project. */
  systems: 20,
  /** Repositories of one system. */
  repositories: 200,
  nameChars: 120,
  /** Languages that an answer names, those with the most lines first; the others are one entry. */
  languages: 8,
  /** Runs in which rules wait for a person that an answer names. */
  runsNamed: 20,
  /** Rules of a number that are named one by one. */
  rulesNamed: 5,
  /** What the steps that start by themselves may cost, in US dollars. */
  autoMinUsd: 1,
  autoMaxUsd: 10_000,
} as const
const L = OLD_SYSTEM_LIMITS

export const OLD_SYSTEM_STEPS = ['read', 'sort', 'write', 'check', 'compare', 'experts', 'publish'] as const
export type OldSystemStepName = (typeof OLD_SYSTEM_STEPS)[number]
/** `unavailable`: its numbers could not be read now. */
export const OLD_SYSTEM_STATES = ['not_begun', 'going', 'needs_you', 'done', 'unavailable'] as const
export type OldSystemState = (typeof OLD_SYSTEM_STATES)[number]
/** Why a step is in its state, where that is not said by the state alone. */
export const OLD_SYSTEM_REASONS = [
  /** Read: a repository could not be read; there is no code in them. */
  'repository_failed',
  'no_code',
  /** The switch of the step is off for the organisation. */
  'switched_off',
  /** Sort: the agents do not agree about pieces. */
  'pieces_to_decide',
  /** Write: the areas are being listed; the plan is there and nobody started it; it has no area to write about; it could not be made. */
  'planning',
  'planned',
  'no_areas',
  'plan_failed',
  /** Write: documents wait for somebody to create them; created ones hold text that nobody accepted yet; areas failed. */
  'documents_to_review',
  'texts_to_accept',
  'areas_failed',
  /** Write: there are rules, and no recovery run wrote them. */
  'without_run',
  /** Check: rules wait for a person to decide; new words for rules wait in the documents, which still say what the code does not do; some were not read beside their code yet (OLD-3), or, in Compare, not looked for in the handbook (OLD-4); features that no second look has read. */
  'rules_to_decide',
  'words_to_accept',
  'rules_left',
  'features_left',
  /** Compare: nobody said what to compare with; it waits for open points to be decided. */
  'no_handbook',
  'points',
  /** People have to say which side is right. */
  'differences_to_decide',
  /** Experts: answers that somebody has to read; fewer rules are right than the goal of the sample says (OLD-5). */
  'answers_to_read',
  'below_goal',
  /** A person paused or stopped it, or why it paused by itself. */
  'person',
  'stopped',
  'budget',
  'daily_limit',
  'failures',
  'agent_unavailable',
  /** TIM-3: the run waits for a model that is away. */
  'model_away',
  /** WHL-2: what somebody approved first of the tree is written, and the rest waits for them. */
  'part',
] as const
export type OldSystemReason = (typeof OLD_SYSTEM_REASONS)[number]

/** Why the steps do not go on by themselves any more, though somebody said they may. */
export const OLD_SYSTEM_AUTO_ERRORS = [
  /** What they may cost is spent. */
  'budget',
  /** Who allowed it may not any more. */
  'not_allowed',
  /** The project's agent has no AI connection, or a switch is off. */
  'agent_unavailable',
] as const
export type OldSystemAutoError = (typeof OLD_SYSTEM_AUTO_ERRORS)[number]
export const OLD_SYSTEM_REFUSALS = ['repository_taken', 'no_repository', 'too_many_systems'] as const
export type OldSystemRefusal = (typeof OLD_SYSTEM_REFUSALS)[number]
/** What the audit entry `specs.old_system.changed` says happened. */
export const OLD_SYSTEM_CHANGES = ['created', 'changed', 'auto_on', 'auto_off', 'auto_started', 'names_shown', 'names_hidden', 'deleted'] as const
export type OldSystemChange = (typeof OLD_SYSTEM_CHANGES)[number]
/** What a person may do with the systems of the project; `budget`: say what a step may cost, and that steps go on by themselves. */
export const OLD_SYSTEM_ACTIONS = ['create', 'change', 'delete', 'start', 'budget'] as const
export type OldSystemAction = (typeof OLD_SYSTEM_ACTIONS)[number]

const Count = z.number().int().min(0)
const Usd = z.number().min(0)
const Person = z.strictObject({ id: Id, name: z.string().max(200).nullable() })
const Repository = z.strictObject({ id: Id, fullName: z.string().max(400) })

const step = <N extends OldSystemStepName, S extends z.ZodRawShape>(name: N, numbers: S) =>
  z.strictObject({
    step: z.literal(name),
    state: z.enum(OLD_SYSTEM_STATES),
    reason: z.enum(OLD_SYSTEM_REASONS).nullable(),
    /** Null while they cannot be read (`unavailable`). */
    numbers: z.strictObject(numbers).nullable(),
  })

export const OldSystemRead = step('read', {
  /** Files of code; of them the programs and the jobs of a mainframe. */
  files: Count,
  programs: Count,
  jobs: Count,
  /** Lines of code: neither empty nor a comment. */
  lines: Count,
  /** Files that could not be read, or that `.nexgileignore` keeps from agents. */
  unreadable: Count,
  /** There are more files than are read. */
  truncated: z.boolean(),
  /** Files of kinds that nothing reads, so they are not among `files`: some of them can be code. The most files first. */
  unknown: z.array(CodeSortUnknown).max(CODE_SORT_LIMITS.unknownKinds + 1),
  /** Those with the most lines first; `language` null: the others, and what nothing says the language of. */
  languages: z.array(z.strictObject({ language: z.string().max(60).nullable(), files: Count, lines: Count })).max(L.languages + 1),
  repositories: z.strictObject({ all: Count, read: Count, failed: Count }),
})
export const OldSystemSort = step('sort', {
  /** Pieces of code, and of them those that are sorted, wait for an agent, and wait for a person. */
  pieces: Count,
  sorted: Count,
  waiting: Count,
  person: Count,
  /** The part of the sorted lines that is about the business, whole or in part, in percent; null before anything is sorted. */
  businessShare: z.number().min(0).max(100).nullable(),
  /** The sortings that have its repositories, the first one with something to do first. */
  sortIds: z.array(Id).max(L.repositories),
})
export const OldSystemWrite = step('write', {
  /** Rules in the text of its features, and the features that have some. */
  rules: Count,
  features: Count,
  /** The newest recovery run of its repositories, and how far that is. */
  runId: Id.nullable(),
  areas: z.strictObject({ all: Count, done: Count, failed: Count }),
  /** Documents of that run that nobody created yet, and the one person who can: the run worked for them. */
  toReview: Count,
  toReviewBy: Person.nullable(),
  /** Documents that somebody created and whose text, as the agent wrote it, still waits to be accepted: its rules do not count yet. And the first one. */
  toAccept: Count,
  firstToAccept: z.strictObject({ kind: z.enum(['feature', 'system_design']), name: z.string().max(200) }).nullable(),
  /** The rules of all those documents that nobody accepted yet, none of them in `rules`. 0 as well where nobody counts them: the check of rules (OLD-3) is switched off. */
  rulesWaiting: Count,
})
export const OldSystemCheck = step('check', {
  /** OLD-3: its rules with lines of code, by what came of reading them beside these; null while that is off. */
  rules: z
    .strictObject({
      withCode: Count,
      agree: Count,
      /** Of `agree`: an agent wrote them again, and somebody accepted that. */
      again: Count,
      /** The code does not say what their documents say, and new words wait there that nobody accepted yet. */
      toAccept: Count,
      person: Count,
      decided: Count,
      /** Agents may not read their code. */
      hidden: Count,
      left: Count,
      /** Rules without lines of code, which nobody can check; in no other number here. */
      noCode: Count,
      /** Rules whose lines of code are named for words they have no longer: nobody checks them until a person says that the lines still fit. In no other number here. */
      reworded: Count.default(0),
      /** The first of them. */
      rewordedFirst: z.array(z.strictObject({ name: z.string().max(64), title: z.string().max(200), anchor: z.string().max(200) })).max(L.rulesNamed).default([]),
      /** The runs in which rules wait for a person, the one with the last check first. */
      personIn: z.array(z.strictObject({ runId: Id, rules: Count })).max(L.runsNamed),
      /** The runs whose new words wait, in the same order, and the first feature of each in the order of the review bar. */
      toAcceptIn: z.array(z.strictObject({ runId: Id, rules: Count, feature: z.string().max(200) })).max(L.runsNamed).default([]),
    })
    .nullable(),
  /** The newest run that only checks rules. */
  runId: Id.nullable(),
  /** Its features with rules, and those that a second look has read. */
  features: Count,
  looked: Count,
  /** Rules that the second look found again as they are, with other words, or not at all, and those that only it found. */
  same: Count,
  different: Count,
  onlyDocument: Count,
  onlyCode: Count,
})
export const OldSystemCompare = step('compare', {
  /** The comparison with the old handbook. */
  planId: Id.nullable(),
  name: z.string().max(400).nullable(),
  files: Count,
  compared: Count,
  /** The rules of the code that are looked for in the handbook (OLD-4): all, those whose answer is there, and those that nobody looked for yet. Null while that is switched off. */
  rules: z.strictObject({ all: Count, looked: Count, left: Count.default(0) }).nullable(),
  /** Where the two differ, by kind; empty without a comparison. As `specs.oldSpecs.differences` counts them. */
  kinds: z.union([OldSpecKindCounts, z.array(z.never()).length(0)]),
  /** Rules of the code that the handbook has too. */
  same: Count,
})
export const OldSystemExperts = step('experts', {
  /** Rules that experts were asked about; of them those they confirmed, those that wait, and those with an answer that somebody has to read. */
  asked: Count,
  confirmed: Count,
  waiting: Count,
  toRead: Count,
  /** OLD-5: the newest sample of its rules that experts grade; null without one, and while `specs.rule_samples` is off. */
  sample: RuleSampleHead.nullable(),
})
export const OldSystemPublish = step('publish', {
  /** OLD-7: the newest publishing whose files were made; null before the first one. */
  newest: z.strictObject({ number: z.number().int().min(1), at: Timestamp, rules: Count, confirmed: Count }).nullable(),
})
export const OldSystemStep = z.discriminatedUnion('step', [OldSystemRead, OldSystemSort, OldSystemWrite, OldSystemCheck, OldSystemCompare, OldSystemExperts, OldSystemPublish])
export type OldSystemStep = z.infer<typeof OldSystemStep>
export type OldSystemStepOf<N extends OldSystemStepName> = Extract<OldSystemStep, { step: N }>
export type OldSystemNumbers<N extends OldSystemStepName> = NonNullable<OldSystemStepOf<N>['numbers']>

/**
 * The step to go on with. `plan`: the code is read, or a recovery run is planned, which costs nothing; `start`: it begins, or begins again;
 * `continue`: a run that paused goes on where it was.
 */
export const OldSystemNext = z.strictObject({
  step: z.enum(['sort', 'write', 'check', 'compare']),
  action: z.enum(['plan', 'start', 'continue']),
  /** The sorting, the recovery run or the comparison; null with `plan`. */
  id: Id.nullable(),
  /** With `plan`: the repositories that are to be sorted or planned. */
  repositoryIds: z.array(Id).max(L.repositories),
  /** Somebody allowed that the steps go on by themselves, and this one does: within a few minutes, without a press. */
  startsItself: z.boolean().default(false),
  /** What it may cost in all, as somebody said before, and what it cost. Null for who may not see costs. */
  money: z
    .strictObject({
      budgetUsd: Usd.nullable(),
      spentUsd: Usd,
      /** What is left of it will cost. Null when nothing is known. */
      estimate: z.strictObject({ lowUsd: Usd, highUsd: Usd, measured: z.boolean() }).nullable(),
    })
    .nullable(),
  /** What all steps that are left will cost together, and which of them have a price: from sorting to the comparison, when one is chosen. Null for who may not see costs, and when no more than one of them has a price. */
  whole: z.strictObject({ lowUsd: Usd, highUsd: Usd, steps: z.array(z.enum(['sort', 'write', 'check', 'compare'])).min(2) }).nullable(),
})
export type OldSystemNext = z.infer<typeof OldSystemNext>

export const OldSystemAuto = z.strictObject({
  /** What the steps may cost since somebody allowed it, and what they cost since. */
  budgetUsd: Usd,
  spentUsd: Usd,
  by: Person.nullable(),
  at: Timestamp,
  error: z.enum(OLD_SYSTEM_AUTO_ERRORS).nullable(),
})
export type OldSystemAuto = z.infer<typeof OldSystemAuto>

export const OldSystem = z.strictObject({
  id: Id,
  name: z.string().max(L.nameChars),
  createdAt: Timestamp,
  createdBy: Person.nullable(),
  repositories: z.array(Repository).max(L.repositories),
  /** The seven, in their order. */
  steps: z.array(OldSystemStep).length(OLD_SYSTEM_STEPS.length),
  /** Null when nothing can be started: a step works, waits for a person, or all are done. */
  next: OldSystemNext.nullable(),
  /** What its steps cost until now; null for who may not see costs. */
  spentUsd: Usd.nullable(),
  /** Null: every step waits for a person to start it. */
  auto: OldSystemAuto.nullable(),
})
export type OldSystem = z.infer<typeof OldSystem>

export const OldSystemView = z.strictObject({
  /** By name. */
  systems: z.array(z.strictObject({ id: Id, name: z.string().max(L.nameChars) })).max(L.systems),
  /** The one that was asked for, or the first; null when the project has none. */
  system: OldSystem.nullable(),
  /** Connected repositories that are in no system. */
  free: z.array(Repository),
  /** Comparisons with old documents that the project has, to take one for "Compare". */
  handbooks: z.array(z.strictObject({ id: Id, name: z.string().max(400) })),
  allowed: z.array(z.enum(OLD_SYSTEM_ACTIONS)),
})
export type OldSystemView = z.infer<typeof OldSystemView>

const Name = z
  .string()
  .trim()
  .min(1)
  .max(L.nameChars)
  .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: 'must be one line' })
  .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const RepositoryIds = z.array(Id).min(1).max(L.repositories)

/** Without `repositoryIds`: every connected repository that is in no system. */
export const CreateOldSystemBody = z.strictObject({ name: Name, repositoryIds: RepositoryIds.optional() })
export type CreateOldSystemBody = z.input<typeof CreateOldSystemBody>
export const UpdateOldSystemBody = z
  .strictObject({
    name: Name.optional(),
    /** All of them, those it has included. */
    repositoryIds: RepositoryIds.optional(),
    /** The comparison with the old handbook (`specs.oldSpecs`); null: none. */
    handbookId: Id.nullable().optional(),
    /** Its paid steps start by themselves, one after the other, for at most this much from now on; null: no more. */
    auto: z.strictObject({ budgetUsd: z.number().min(L.autoMinUsd).max(L.autoMaxUsd) }).nullable().optional(),
    /** What the person saw of what they change. When somebody else has written something else there since, nothing happens: 409 `changed_meanwhile`, with what stands there `now`. Of a list, both changes hold. */
    was: z.strictObject({ name: z.string().max(L.nameChars * 4).optional(), repositoryIds: z.array(Id).max(L.repositories).optional(), handbookId: Id.nullable().optional() }).optional(),
  })
  .refine((b) => Object.entries(b).some(([key, v]) => key !== 'was' && v !== undefined), { message: 'must change something' })
export type UpdateOldSystemBody = z.input<typeof UpdateOldSystemBody>

const SYSTEMS = '/api/v1/orgs/:orgId/spec-projects/:projectId/old-system'
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const SystemParams = z.strictObject({ orgId: Id, projectId: Id, systemId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_OLD_SYSTEM_ROUTES = {
  'specs.oldSystem.get': defineRoute({ id: 'specs.oldSystem.get', method: 'GET', path: SYSTEMS, params: ProjectParams, query: z.strictObject({ system: Id.optional() }), response: OldSystemView, ...session }),
  'specs.oldSystem.create': defineRoute({ id: 'specs.oldSystem.create', method: 'POST', path: SYSTEMS, params: ProjectParams, body: CreateOldSystemBody, response: OldSystemView, status: 201, idempotency: 'supported', ...session }),
  'specs.oldSystem.update': defineRoute({ id: 'specs.oldSystem.update', method: 'PATCH', path: `${SYSTEMS}/:systemId`, params: SystemParams, body: UpdateOldSystemBody, response: OldSystemView, ...session }),
  'specs.oldSystem.delete': defineRoute({ id: 'specs.oldSystem.delete', method: 'DELETE', path: `${SYSTEMS}/:systemId`, params: SystemParams, response: z.undefined(), status: 204, ...session }),
} as const
