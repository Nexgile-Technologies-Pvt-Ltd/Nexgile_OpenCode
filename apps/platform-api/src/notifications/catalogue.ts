/**
 * The notification type catalogue (PLT-12 step 1): every notification platform-api sends, in-app or by email, with
 * its payload schema, its channel defaults and who may receive it. Products send through `Notifier` (notify.ts) with
 * a type of this catalogue; another name does not compile.
 *
 * This issue adds the types of the issues already on `main` (PLT-04's invitations and members, PLT-07's failed
 * workspaces, PLT-15's thread notices). Every other issue adds its rows here in its own change: PLT-14
 * `api_token.expiring`, PLT-11 `quota.warning`, SPC-04/05/07/10 the `specs.*` types (through `SpecsNotifier`),
 * OPS-07 `workspace.retention_warning`, PLT-16 `billing.payment_failed`, PLT-18 `sso.*`, SAG-04
 * `automations.run_as_requested`, PLT-06 `git.token_*`, with their payload schema and `en.json` keys
 * (`web.notifications.types.<type>.title`, and the email strings of M2).
 *
 * Rules (`__tests__/catalogue.test.ts`): names match `^[a-z_]+(\.[a-z_]+)+$`; every type has an in-app title key in
 * `en.json`; payloads are `z.strictObject`s of ids, codes and short display values whose keys never name a token, a
 * secret, a password or content; a type sent to an address (`allowExternalRecipient`) is mandatory email only.
 */
import { AGENT_WORK_ENDS, AI_CONNECTION_STOP_REASONS, AnswerFrom, AnswerMissing, AnswerNotCounted, BROWSER_SIGN_IN_STOPS, BUDGET_ASK_SCOPES, BUDGET_PERIODS, BUDGET_WORKS, CHANGE_REQUEST_DECISIONS, CHANGE_REQUEST_KEY_PATTERN, CLOSING_DATE_KINDS, CODE_FINDING_SEVERITIES, COMPANY_MAP_BECAME, COMPANY_MAP_KINDS, COMPANY_NOTE_CHOICES, FEEDBACK_KEY_PATTERN, GUEST_GRANT_ROLES, GUEST_PROJECT_ROLES, GUEST_ROLES, NUMBER_WATCH_IS, KNOWLEDGE_CONNECTION_KINDS, MEETING_CONNECTION_KINDS, OPEN_POINT_KEY_PATTERN, PAGE_ALERT_KINDS, PARITY_LEVELS, parseNewer, PLUGIN_TROUBLES, PROJECT_REQUEST_KEY_PATTERN, type PushKind, RECOVERY_PAUSES, SETUP_HANDOVER_STEPS, SOURCE_VALIDITY_STEPS, SPECS_SHARE_ROLES, SpecsRoleSchema, STUDIO_FINDING_KINDS, STUDIO_GAPS_GROUPS, STUDIO_HOSTED_PROBLEMS, STUDIO_HOSTED_STOPS, STUDIO_HOSTED_USES, STUDIO_LOCK_PARTS, STUDIO_NOT_RIGHT, STUDIO_PROJECT_RIGHTS, SharedChatCan, STUDIO_SEVERITIES, TASK_CHECK_PROBLEMS, TASK_FULL_BY, THEME_ANSWER_LIMITS, THEME_KEY_PATTERN, WORK_ITEM_KEY_PATTERN, WORK_ITEM_LIMITS, WORK_ITEM_QUERY_LIMITS, WORKSPACE_WORK_KINDS } from '@nexgile/platform-client'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Action } from '../authz/actions.ts'
import type { ResourceRef } from '../authz/authorize.ts'
import type { PartThing } from '../specs/areas/reach.ts'

export type NotificationCategory = 'organization' | 'agents' | 'specs' | 'account' | 'billing' | 'security'

/** `push` (EVR-1): a message on the person's phone or computer while the app is closed (push/). */
export const NOTIFICATION_CHANNELS = ['in_app', 'email', 'push'] as const
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number]

export interface NotificationTypeSpec<P extends z.ZodType = z.ZodType> {
  category: NotificationCategory
  /** The issue that owns the type, for docs. */
  owner: string
  payload: P
  defaults: { inApp: boolean; email: boolean }
  /** EVR-1: which of the four kinds of messages it is on a phone or a computer; a type without one is never sent there. */
  push?: PushKind
  /** Email cannot be turned off (preferences do not apply to email). */
  mandatory?: true
  /** Batched into a digest (PLT-12 step 9): waits 10 minutes, then one email for every pending item. */
  batch?: true
  /** May be sent to an email address that has no account yet (`{ email }` recipients). */
  allowExternalRecipient?: true
  /**
   * FDB-3: it goes to somebody outside who has no account and no switch, so its footer has a link of its own to say no more,
   * and an address that wanted no more emails at all gets it neither. Only with `allowExternalRecipient`.
   */
  ownStopLink?: true
  /** The email's data is encrypted in the outbox (step 4): it carries a link with a secret. */
  sensitive?: true
  /** Still sent when the organisation is deleted (OPS-07's `org.deletion_scheduled`, which says how to restore it). */
  sentForDeletedOrg?: true
  /** Recipients must be allowed `action` on this resource (`{ resource }` recipients: everyone who is). */
  resource?: { action: Action; of(payload: z.infer<P>, orgId: string): ResourceRef }
  /** SGN-2: also sent to a guest of the organisation, while this document is given to them (guests.ts). */
  guests?(payload: z.infer<P>): string
  /** SGN-7: also sent to somebody who has a role on a part of the project only, while this is in it (parts.ts). */
  part?(payload: z.infer<P>): PartThing
}

/** Whether a kind of message reaches a phone or a computer before the person said anything about it. */
export const PUSH_KIND_DEFAULTS: Readonly<Record<PushKind, boolean>> = { waits: true, finished: true, budget: false, named: true }

const Id = z.uuid()
/** A display value people wrote (a title, a name): one line, at most 200 characters. */
const Display = z.string().max(200)
const Role = z.enum(['admin', 'editor', 'viewer'])
const Counted = z.number().int().min(0)
const Moment = z.iso.datetime({ offset: true })
/** An entry of the company map. */
const EntryOfMap = z.strictObject({ kind: z.enum(COMPANY_MAP_KINDS), id: z.string().max(64) })
/** A number as a database wrote it. */
const NumberSaid = z.string().max(100)
const TaskLimitPayload = z.strictObject({ workspaceId: Id, workspaceName: Display, taskId: z.string().min(1).max(100), title: Display.nullable() })
const BudgetPayload = z.strictObject({
  mark: z.enum(['warning', 'end']),
  work: z.enum(BUDGET_WORKS),
  period: z.enum(BUDGET_PERIODS),
  amountUsd: z.number().min(0),
  percent: z.number().int().min(0).max(100_000),
  resetsAt: z.iso.datetime({ offset: true }),
  timeZone: z.string().max(100),
})
/** CTL-2: which budget somebody wants more of. `group`: its name, for one that a group shares. */
const BudgetAskPayload = z.strictObject({
  requestId: Id,
  scope: z.enum(BUDGET_ASK_SCOPES),
  group: Display.nullable(),
  work: z.enum(BUDGET_WORKS),
  period: z.enum(BUDGET_PERIODS),
  until: z.iso.datetime({ offset: true }),
  timeZone: z.string().max(100),
})
const Dollars = z.string().regex(/^\d{1,15}(?:\.\d{1,6})?$/)

/**
 * The six thread notices of PLT-15's runner events share one payload (RUN-08 sends the event; WEB-15 builds the link).
 * `projectSlug` is null when the runner did not name a project; the link then opens the workspace page.
 */
export const ThreadNotificationPayload = z.strictObject({
  workspaceId: Id,
  projectSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).nullable(),
  threadId: z.string().max(200).nullable(),
  title: Display.nullable(),
})

/**
 * Where a `specs.*` notification leads (SPC-16 step 9 builds the link from these): the project's key, the spec's slug
 * (null for a document of the project itself), the document's kind and id, and an API contract's file name.
 */
export const SpecsDocumentPayload = z.strictObject({
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  specSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).nullable(),
  documentKind: z.string().regex(/^[a-z_]{1,40}$/),
  documentId: Id,
  /** The file name of an API contract (DSI-1), which its kind alone does not give; absent for every other document. */
  fileName: z.string().max(100).optional(),
  /** The name of a document of the project itself (a feature, a design, a product or steering document, a skill), which is in its address. */
  docName: z.string().max(100).optional(),
})
/** Why the recipient hears of a request (SGN-8): they stand in for this person (null: whose name is not known). Absent: it is theirs. */
const StandsInFor = { standsInFor: Display.nullable().optional() }
/** An approval step of a phase (SGN-1): the phase's document, the step's name, and who acted (null: nobody in particular). */
export const ApprovalStepPayload = SpecsDocumentPayload.extend({ actorName: Display.nullable(), stepName: z.string().max(60), ...StandsInFor })
/** What a deputy did for the recipient in a phase (SGN-8): the phase's document, the step (empty: a phase without steps), and who. */
export const DoneForYouPayload = SpecsDocumentPayload.extend({ act: z.enum(['approved', 'sent_back', 'reopened']), actorName: Display.nullable(), stepName: z.string().max(60) })
/** A deputy (SGN-8): what became of it (`left`: the other one left the organisation), who the recipient is in it, everybody's name, and its first and last day. */
export const DeputyPayload = z.strictObject({
  kind: z.enum(['set', 'changed', 'ended', 'left']),
  you: z.enum(['deputy', 'person']),
  personName: Display.nullable(),
  deputyName: Display.nullable(),
  actorName: Display.nullable(),
  from: z.iso.date(),
  until: z.iso.date(),
})
/** A work item (SPC-10): its project and key, and who acted (null when not known). */
export const SpecsWorkItemPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  itemKey: z.string().regex(WORK_ITEM_KEY_PATTERN),
  actorName: Display.nullable(),
})
/** `more`: the change was of several things at once (together.ts). The payload names the first, and so many others came with it. */
const Several = { more: z.number().int().min(1).max(WORK_ITEM_QUERY_LIMITS.bulkItems).optional() }
/** The business case of a feedback theme (SCP-8): its project and the theme's key (`THM-3`), for the link to it. Never a word of the case. */
export const ThemeCasePayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  themeKey: z.string().regex(THEME_KEY_PATTERN),
})
/** FDB-2: a theme for which somebody wants Cowork to build a work item, and who. */
export const ThemeAnswerAskedPayload = ThemeCasePayload.extend({ itemKey: z.string().regex(WORK_ITEM_KEY_PATTERN), actorName: Display.nullable() })
/** FDB-3: a theme that is live: how many people wait to hear it, and whether they are told without a person who presses Send. */
export const ThemeLiveReadyPayload = ThemeCasePayload.extend({ people: z.number().int().min(0), byItself: z.boolean() })
/** FDB-3: a theme that came back: the version somebody reported it on, and the one it was fixed in (null: nobody said). */
export const ThemeLiveBackPayload = ThemeCasePayload.extend({ version: Display.nullable(), fixedIn: Display.nullable() })
/** FDB-3: to a member who wrote about it: the subject of the message that a person of the team sent. */
export const FeedbackLivePayload = ThemeCasePayload.extend({ subject: Display })
/** NXT-1: to a member who wrote a message in Feedback: somebody of the team answered it. The answer itself is on the message's page. */
export const FeedbackAnsweredPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), itemKey: z.string().regex(FEEDBACK_KEY_PATTERN), itemId: Id })
/**
 * SRC-5: a connected document source, by its name, and where it is: a project, or (both null) the organisation's own
 * knowledge. Never the name of a file.
 */
export const KnowledgeSourcePayload = z.strictObject({
  sourceId: Id,
  sourceName: Display,
  projectId: Id.nullable(),
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/).nullable(),
})
/** SRC-8: a project whose Admin asks the organisation's Owners and Admins for a source, and who that is. Never what they asked for. */
export const KnowledgeSourceAskedPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), actorName: z.string().max(200).nullable() })
/** TRC-2: a project, and how many of its requirements quote a file that changed, or that was withdrawn (TRC-3), or that ends soon or ended (TRC-4: `period`). Never the file's name or its words. */
export const SourceChangedPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), count: z.number().int().min(1), withdrawn: z.literal(true).optional(), period: z.enum(SOURCE_VALIDITY_STEPS).optional() })
/** KNW-4: a file of a project whose decisions wait, and how many of them. Never the file's name or its words. */
export const MeetingAskedPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), fileId: Id, count: z.number().int().min(1), actorName: z.string().max(200).nullable() })
/** KNW-6: a meeting of the recipient that waits for their word, by when it was; never its name, or who was in it. */
export const MeetingWaitsPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), kind: z.enum(['asked', 'outside']), on: z.iso.datetime({ offset: true }) })
/** KNW-6: the recipient's own sign-in at the place of their meetings ended. `projectId`: one that they chose meetings for. */
export const MeetingSignInPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), system: z.enum(MEETING_CONNECTION_KINDS), on: z.iso.datetime({ offset: true }) })
/** RPL-1: a parity plan of a project, and which of its lists has what waits, for the link `/o/:orgSlug/specs/:projectKey/parity?plan=…&show=waiting`. */
export const ParityAskedPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  planId: Id,
  level: z.enum(PARITY_LEVELS),
  actorName: z.string().max(200).nullable(),
})

/** RPO-7.3: a long recovery run, for the link `/o/:orgSlug/specs/:projectKey/recovery?run=…`. */
const RecoveryRunRef = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  runId: Id,
  /** OLD-3: it checks rules that are there, and writes none. */
  kind: z.literal('check').optional(),
})
const Many = z.number().int().min(0).max(1_000_000)
const Money = z.number().min(0).max(1_000_000)
/** `name`: of the area, when it is one (a folder of the code, or what a person called it). Never a document's or a question's words. `way` (WHL-3): the areas are families of features of one tree. */
export const RecoveryAreasReadyPayload = RecoveryRunRef.extend({ areas: Many, documents: Many, questions: Many, name: Display.nullable(), way: z.literal('tree').optional() })
export const RecoveryBudgetPayload = RecoveryRunRef.extend({ spentUsd: Money, budgetUsd: Money })
export const RecoveryPausedPayload = RecoveryRunRef.extend({ reason: z.enum(RECOVERY_PAUSES) })
/** WHL-5: what the report of a run has: pages with their requirements and criteria, and what a person has to decide (`differs`: documents and code do not agree; `nobody`: nobody could say). */
const RecoveryReportSummary = z.strictObject({ pages: Many, requirements: Many, criteria: Many, minutes: Many.nullable(), costUsd: z.number().min(0).nullable(), differs: Many, nobody: Many, /** WHL-7: of a product without code only the documents can differ. */ newProduct: z.literal(true).optional() })
/** `documents`: those that nobody created yet. `rules` (OLD-3): how many say what the code does, and for how many a person decides. `report` (WHL-5): it opens that. */
export const RecoveryEndedPayload = RecoveryRunRef.extend({ state: z.enum(['done', 'stopped']), done: Many, failed: Many, documents: Many, rules: z.strictObject({ agree: Many, person: Many, /** New words for rules wait in the documents. */ toAccept: Many.optional() }).optional(), report: RecoveryReportSummary.optional() })
/**
 * TIM-1: longer work of Ask the agent ended, for the link `/o/:orgSlug/specs/:projectKey/ask?chat=…`. `why`: how it ended, or `asks`: it asked the
 * person something. `pages`: those it wrote, `written` and `left`: their requirements and parts that are there, and that it planned and did not write;
 * `waiting`: its cards that nobody applied. Never the name of a page.
 */
export const AgentWorkEndedPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  chatId: Id,
  why: z.enum([...AGENT_WORK_ENDS, 'asks']),
  pages: Many,
  written: Many,
  left: Many,
  waiting: Many,
})
/** RPL-9: a later date of a system that was switched off, for the link `/o/:orgSlug/specs/:projectKey/parity?plan=…&view=closing`. `system`: the old one's name; never what is kept or deleted. */
export const ClosingDuePayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  planId: Id,
  kind: z.enum(CLOSING_DATE_KINDS),
  dueOn: z.iso.date(),
  system: z.string().max(200),
})

/** IMP-11: a plan to retire a feature, for its page `/o/:orgSlug/specs/:projectKey/features/:name`; never the reason, a note or who is touched. `day`: when it is retired. */
export const FeatureRetirementPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  documentId: Id,
  name: z.string().max(64),
  title: z.string().max(200),
  what: z.enum(['asked', 'approved', 'refused', 'retired']),
  day: z.iso.date(),
  ...StandsInFor,
})

/** SGN-9: how many things a person who left, or passes them on, looked after: of one project, or of several or none (null). */
const HandoverPayload = z.strictObject({
  projectId: Id.nullable(),
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/).nullable(),
  /** Null: their account is gone. */
  personName: Display.nullable(),
  count: z.number().int().min(1),
})
/** MCH-10: a machine of the organisation, and how many others the same is said of. */
const MachineAndMore = { machineId: Id, name: Display, more: z.number().int().min(1).optional() }
/** SAG-03 (#1308): a version of a library skill, by the skill's name. What the skill says is read on its page. */
const SkillVersionPayload = z.strictObject({ skillId: Id, name: Display, version: z.number().int().min(1), actorName: Display.nullable() })

/** STU-8 (#1580): a release of a project of Studio, by the project's title and the version. Never the words of a person, a finding or a file. */
const StudioReleasePayload = z.strictObject({
  projectId: Id,
  releaseId: Id,
  name: Display,
  version: z.string().min(1).max(60),
  actorName: Display.nullable(),
})
/** BLD-9 (#2208): a branch that somebody brings into another one, by the project's title and the names of both. Never what changes, or what somebody wrote. */
const StudioPromotionPayload = z.strictObject({ projectId: Id, promotionId: Id, name: Display, from: Display, into: Display, actorName: Display.nullable() })
/** What is kept for all projects and counts only after a second person has looked at it: a skill, a decision table, a project for the app store. */
export const STUDIO_KEPT = ['skill', 'table', 'app'] as const
/** `more`: so many others came in together with it. */
const StudioLibraryPayload = z.strictObject({ what: z.enum(STUDIO_KEPT), id: Id, name: Display, version: z.number().int().positive(), more: z.number().int().min(0), actorName: Display.nullable() })
/** What somebody proposes inside a project: cases of a set out of real runs as its tests, or one of its judges for the library. */
export const STUDIO_PROPOSED = ['set', 'judge'] as const
const StudioProposedPayload = z.strictObject({
  projectId: Id, name: Display, what: z.enum(STUDIO_PROPOSED),
  /** What its address says: the id of the set, or the name of the judge. */
  at: z.string().min(1).max(100), title: Display, actorName: Display.nullable(),
})
/** SAF-1 (#2033): a version of the organisation's content rules, by its number. */
const StudioRulesPayload = z.strictObject({ number: z.number().int().positive(), actorName: Display.nullable() })
/** EVA-8 (#2193): a finding of the work of an agent, by its project and its agent, with what it is and how often. Never its sentence, which comes out of cases, and never a word of one. */
const StudioFindingPayload = z.strictObject({ projectId: Id, name: Display, findingId: Id, /** Null: several agents were at it. */ agent: Display.nullable(), severity: z.enum(STUDIO_SEVERITIES), kind: z.enum(STUDIO_FINDING_KINDS) })
/** `runs`: of how many. Null: no Runtime says it. `more`: other findings of this agent of which the same can be said. */
const StudioFindingNewsPayload = StudioFindingPayload.extend({ cases: Counted, runs: Counted.nullable(), more: Counted, isBack: z.boolean() })
/** ORG-1: a project of Studio, for the people who may see it: checked when the notice is made, and again before its email is sent. */
const ofStudioProject = { action: 'studio.project.view' as const, of: (p: { projectId: string }, orgId: string): ResourceRef => ({ type: 'studio_project', id: p.projectId, orgId }) }
/** No document at all: somebody who is no member is not told. */
// SGN-10: the project a guest's access is about, and how many days before its end somebody is asked
const GuestProjectOf = { projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/) }
const guestProject = (p: { projectId: string }, orgId: string): ResourceRef => ({ type: 'spec_project', id: p.projectId, orgId })
const AskDays = z.union([z.literal(14), z.literal(1)])

const NO_DOCUMENT = '00000000-0000-0000-0000-000000000000'
/** REG-1: an open point of a project (`OP-12`), for the link `/o/:orgSlug/specs/:projectKey/open-points/:pointKey`. */
const OpenPointRef = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  pointKey: z.string().regex(OPEN_POINT_KEY_PATTERN),
})
/** What was the recipient's: `to`: given to somebody else (`toName`), or taken off everybody; absent: whoever did it has it now. */
const NoLongerYours = { to: z.enum(['somebody', 'nobody']).optional(), toName: Display.nullable().optional() }
export const OpenPointAssignedPayload = OpenPointRef.extend({ actorName: z.string().max(200).nullable(), ...StandsInFor })
export const OpenPointDecidedPayload = OpenPointRef.extend({ actorName: z.string().max(200).nullable(), outcome: z.enum(['decided', 'confirmed', 'wrong', 'dismissed']) })
export const OpenPointDuePayload = OpenPointRef.extend({ dueOn: z.iso.date(), ...StandsInFor })
/** MAP-5: why somebody is asked whether an oddity still stays as it is: its date is over, or a push changed its lines or took them away. */
export const OPEN_POINT_LOOK_AGAIN = ['date_over', 'code_changed', 'code_gone'] as const
export const OpenPointLookAgainPayload = OpenPointRef.extend({ why: z.enum(OPEN_POINT_LOOK_AGAIN), dueOn: z.iso.date().nullable(), ...StandsInFor })
/** RUL-3: how many rules wait for the recipient, for the link `/o/:orgSlug/specs/:projectKey/checks`. Never a rule's words. */
export const RuleChecksReminderPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), count: z.number().int().min(1).max(100_000) })
/** QAL-1: a run of an automation, for the link `/o/:orgSlug/specs/:projectKey/automations/runs/:runId`. */
const AutomationRunPayload = z.strictObject({
  automationId: Id,
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  automationName: Display,
  runId: Id,
})

/** LRN-5: a proposed automation for the recipient, for the link `/o/:orgSlug/specs/:projectKey/automations?sheet=proposal::proposalId`. Never what it says. */
export const SkillProposalForYouPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), proposalId: Id, actorName: z.string().max(200).nullable() })
/** SCP-6: how many questions of a set wait for the recipient, for the link `/answer/:orgSlug/:setId`. Never their words, nor the project they belong to. */
export const QuestionSetPayload = z.strictObject({ setId: Id, count: z.number().int().min(1).max(1_000), dueOn: z.iso.date(), actorName: z.string().max(200).nullable() })
/** SCP-6: a set the recipient sent is answered or closed, for the link `/o/:orgSlug/specs/:projectKey/question-sets/answers?set=:setId`. */
export const QuestionSetDonePayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), setId: Id, reason: z.enum(['answered', 'closed']), missing: z.number().int().min(0).max(100_000) })
/** TRC-5: how many questions about sources wait for the recipient, for the link `/o/:orgSlug/specs/:projectKey/questions?mine=1`. Never their words. */
export const SourceQuestionsReminderPayload = RuleChecksReminderPayload
/** SCP-7: how many controls of a regulation went back, for the link `/o/:orgSlug/specs/:projectKey/demands?list=:listId&view=gaps`. Never their words or the list's name. */
export const ControlsWentBackPayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), listId: Id, count: z.number().int().min(1).max(100_000) })
export const RuleChecksSentPayload = RuleChecksReminderPayload.extend({ actorName: z.string().max(200).nullable() })
/** BIG-3: pages that an agent wrote and that the recipient may take over now (at `…/take-over?sent=1`): how many, and who sends them. Never a title. */
export const PagesSentPayload = RuleChecksSentPayload
/** OLD-5: rules of an old system to grade (at `…/old-system?system=…&step=experts`): about how many, and who asks. */
export const RuleSamplesAskedPayload = RuleChecksSentPayload.extend({ systemId: Id })
/** RUL-5: questions that wait for the recipient (at `…/checks`, as rules do), and an interview whose person answered everything (`…/checks/interviews/:interviewId`). Never a question or an answer. */
export const ExpertInterviewSentPayload = RuleChecksSentPayload
export const ExpertInterviewDonePayload = z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), interviewId: Id, count: z.number().int().min(0).max(100_000), actorName: z.string().max(200).nullable() })
/** REG-4: an assumption nobody confirmed; whose it is. */
export const OpenPointOverduePayload = OpenPointDuePayload.extend({ ownerName: z.string().max(200).nullable() })
/**
 * SCP-3: a change request of a project (`CR-4`), for the link `/o/:orgSlug/specs/:projectKey/changes/:requestKey`, or for
 * an outside person `/shared/:orgSlug/changes/:requestId`, with a document they were given (null for a member).
 */
const ChangeRequestRef = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  requestId: Id,
  requestKey: z.string().regex(CHANGE_REQUEST_KEY_PATTERN),
  actorName: z.string().max(200).nullable(),
})
export const ChangeRequestWaitingPayload = ChangeRequestRef.extend({ documentId: Id.nullable(), ...StandsInFor })
export const ChangeRequestDecidedPayload = ChangeRequestRef.extend({ decision: z.enum(CHANGE_REQUEST_DECISIONS) })
/** TST-1: a test case (its project and key, `TC-12`, for the link `/o/:orgSlug/specs/:projectKey/tests/cases/:number`) and who acted. */
export const SpecsTestCasePayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  caseId: Id,
  caseKey: z.string().regex(/^TC-[1-9][0-9]{0,8}$/),
  actorName: Display.nullable(),
})
/** TST-3: a run the recipient was given executions of (ids and the project's key; never the run's name). */
export const SpecsTestRunPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  runId: Id,
  actorName: Display.nullable(),
})
/** TST-5: a bug the recipient was made the assignee of, or was mentioned on (ids and keys; never its title, description or a comment). */
export const SpecsTestBugPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  bugId: Id,
  bugKey: z.string().regex(/^BUG-[1-9][0-9]{0,8}$/),
  actorName: Display.nullable(),
})
/** IMP-5: an urgent fix whose spec is owed: ids, the key of its work item and the date; never its text. */
export const SpecsUrgentFixPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  fixId: Id,
  /** The bug made for it; null once it is deleted. */
  itemKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/).nullable(),
  dueOn: z.iso.date(),
})
/** IMP-6: a spec of the recipient that other open specs overlap with, and how many; never which, as the recipient may not be allowed to see them. */
export const SpecsOverlapPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  specSlug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  others: z.number().int().min(1),
})
/** SGN-5: a request between projects as the recipient's own project shows it: ids, keys, dates and the other project's name; never what is needed or why it was refused. */
export const SpecsProjectRequestPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  requestId: Id,
  requestKey: z.string().regex(PROJECT_REQUEST_KEY_PATTERN),
  otherProject: z.string().min(1).max(120),
  neededBy: z.iso.date(),
})
/** SGN-4: the recipient's own project, and the programme it is in by its id and name. */
export const SpecsProgrammePayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  programmeId: Id,
  programme: z.string().min(1).max(120),
})
/** SGN-4.2: whose weekly page, and the day its numbers are of; nothing it says (an email leaves the product). */
export const SpecsProgrammeWeekPayload = z.strictObject({
  /** The programme. */
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  programme: z.string().min(1).max(120),
  weekId: Id,
  day: z.iso.date(),
})
/** IMP-10: which finding, by its id; never a word of it (an email leaves the product). */
export const SpecsSecurityFindingPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  findingId: Id,
})
/** DSI-2: which exception from which numbered rule, and its last day; never the rule's words, the reason or a design's title. */
export const SpecsStandardExceptionPayload = z.strictObject({
  exceptionId: Id,
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  ruleNumber: z.string().regex(/^[0-9]{1,4}([.][0-9]{1,3}){0,3}$/),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})
/** SGN-3: a file made from a page's documents (ids and the project's key; never a title). */
/** OLD-7: what an old system does was published; the page of it lists each with its number. */
export const OldSystemFilesPayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  systemId: Id,
  publicationId: Id,
  number: z.int().min(1),
})
export const SpecsDocumentFilePayload = z.strictObject({
  projectId: Id,
  projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
  fileId: Id,
})
const threadType = (defaults: { inApp: boolean; email: boolean }, more: { batch?: true; push?: PushKind } = {}): NotificationTypeSpec<typeof ThreadNotificationPayload> => ({
  category: 'agents',
  owner: 'PLT-15',
  payload: ThreadNotificationPayload,
  defaults,
  ...more,
  // D11: everyone with workspace.connect on the workspace (its owner, editors and viewers); `thread.needs_you` is sent
  // to those of them who may answer (producers.ts).
  resource: { action: 'workspace.connect', of: (p, orgId) => ({ type: 'workspace', id: p.workspaceId, orgId }) },
})

/** What ends by itself without a notice of its own elsewhere (END-5, docs/cloud/what-ends.md). */
export const ENDING_KINDS = ['sign_in', 'secret', 'own_secret', 'publishing', 'tracker', 'outside_agent'] as const
export type EndingKind = (typeof ENDING_KINDS)[number]

export const NOTIFICATION_TYPES = {
  // PLT-04: the invitation email, to an address that may have no account yet (the link carries the invitation token).
  'invitation.received': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({
      invitationId: Id,
      orgName: Display,
      inviterName: Display.nullable(),
      role: Role,
      acceptUrl: z.url().max(2048),
      expiresAt: z.iso.datetime(),
    }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
    sensitive: true,
  },
  // One step of the setup handed over (docs/cloud/setup.md): the link, to an address that may have no account yet and need not
  // become a member.
  'setup.step_received': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({
      handoverId: Id,
      orgName: Display,
      askedBy: Display.nullable(),
      step: z.enum(SETUP_HANDOVER_STEPS),
      url: z.url().max(2048),
      expiresAt: z.iso.datetime(),
    }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
    sensitive: true,
  },
  // Its last days (modules/setup-handovers/ending.ts), to the same address. `opened`: they have the step open, at its page; else
  // the link is in the email of `sentOn`, because only its hash was kept.
  'setup.step_ending': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ handoverId: Id, orgName: Display, step: z.enum(SETUP_HANDOVER_STEPS), opened: z.boolean(), sentOn: z.iso.datetime(), expiresAt: z.iso.datetime() }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
  },
  // To whoever handed the step over: the colleague is done, or has it for two more days. Never what the colleague wrote (`hasNote`).
  'setup.handover_finished': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ handoverId: Id, step: z.enum(SETUP_HANDOVER_STEPS), personName: Display.nullable(), hasNote: z.boolean() }),
    defaults: { inApp: true, email: true },
  },
  'setup.handover_ending': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ handoverId: Id, step: z.enum(SETUP_HANDOVER_STEPS), personName: Display.nullable(), opened: z.boolean(), expiresAt: z.iso.datetime() }),
    defaults: { inApp: true, email: true },
  },
  // PLT-04: someone accepted an invitation (to owners and admins).
  'member.joined': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ memberId: Id, memberName: Display.nullable(), role: Role }),
    defaults: { inApp: true, email: false },
    batch: true,
  },
  // Somebody with an address at a confirmed domain asks to be let in (modules/join-requests/), and was. Many of one company may
  // ask on one day, so the administrators get one email for all of the last minutes.
  'join_request.made': {
    push: 'waits',
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ requestId: Id, personName: Display.nullable(), domain: Display }),
    defaults: { inApp: true, email: true },
    batch: true,
  },
  'join_request.accepted': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ requestId: Id, role: Role }),
    defaults: { inApp: true, email: true },
  },
  // A viewer asks for the role Editor (modules/role-requests/), and has it. Batched for the same reason.
  'role_request.made': {
    push: 'waits',
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ requestId: Id, personName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    batch: true,
  },
  'role_request.accepted': {
    category: 'organization',
    owner: 'PLT-04',
    payload: z.strictObject({ requestId: Id, role: Role }),
    defaults: { inApp: true, email: true },
  },
  // SGN-2: guests. `invitation_received`: the link, to an address that may have no account yet; never a document's title,
  // nor the words of who invites (the page behind the link shows both to the invited person). `document_added`: a guest
  // was given another document or spec (`documents` of them, `documentId` the first). `invitation_accepted`: to who
  // invited them.
  'guest.invitation_received': {
    category: 'specs',
    owner: 'SGN-2',
    payload: z.strictObject({
      invitationId: Id,
      orgName: Display,
      inviterName: Display.nullable(),
      /** SGN-10: a role on a whole project. */
      wholeProject: z.literal(true).optional(),
      /** SGN-7: features with everything under them. */
      withArea: z.literal(true).optional(),
      role: z.enum(GUEST_GRANT_ROLES),
      endsOn: z.iso.date(),
      acceptUrl: z.url().max(2048),
      expiresAt: z.iso.datetime(),
      /** SCP-6: how many questions the person is asked, when that is what they are invited to. */
      questions: z.number().int().min(1).max(1_000).optional(),
    }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
    sensitive: true,
  },
  // SCP-6: questions wait for somebody outside the organisation who is a guest of it already; a person who is none yet gets
  // the link of `guest.invitation_received`. Their number, never their words.
  'guest.questions': {
    category: 'specs',
    owner: 'SCP-6',
    payload: z.strictObject({ setId: Id, kind: z.enum(['sent', 'reminder']), orgName: Display, actorName: Display.nullable(), count: z.number().int().min(1).max(1_000), dueOn: z.iso.date(), openUrl: z.url().max(2048) }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
  },
  'guest.document_added': {
    category: 'specs',
    owner: 'SGN-2',
    payload: z.strictObject({ documentId: Id, documents: z.number().int().min(1).max(10_000), role: z.enum(GUEST_ROLES), inviterName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  'guest.invitation_accepted': {
    category: 'specs',
    owner: 'SGN-2',
    payload: z.strictObject({ guestId: Id, guestName: Display.nullable(), domain: z.string().max(255), projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/) }),
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SGN-10: a guest was given a role on a whole project. Then what is asked before an access ends (`days` before it), of who gave it:
  // extend it, or let it end. Every few months the Owners of a project confirm its guests; those nobody confirmed are paused.
  'guest.project_added': {
    category: 'specs',
    owner: 'SGN-10',
    payload: z.strictObject({ ...GuestProjectOf, projectName: Display, role: z.enum(GUEST_PROJECT_ROLES), inviterName: Display.nullable(), endsOn: z.iso.date() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: guestProject },
  },
  'guest.access_ending': {
    category: 'specs',
    owner: 'SGN-10',
    payload: z.strictObject({ ...GuestProjectOf, guestId: Id, guestName: Display.nullable(), domain: z.string().max(255), endsOn: z.iso.date(), days: AskDays }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.members.manage', of: guestProject },
  },
  'guest.review_due': {
    category: 'specs',
    owner: 'SGN-10',
    payload: z.strictObject({ ...GuestProjectOf, guests: z.number().int().min(1).max(10_000), confirmBy: z.iso.date() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.members.manage', of: guestProject },
  },
  'guest.access_paused': {
    category: 'specs',
    owner: 'SGN-10',
    payload: z.strictObject({ ...GuestProjectOf, guests: z.number().int().min(1).max(10_000) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.members.manage', of: guestProject },
  },
  'member.access_ending': {
    category: 'organization',
    owner: 'SGN-10',
    payload: z.strictObject({ memberId: Id, memberName: Display.nullable(), endsOn: z.iso.date(), days: AskDays }),
    defaults: { inApp: true, email: true },
  },
  // PLT-15 / RUN-08: the runner's thread notices (ThreadNoticeKind).
  'thread.needs_you': threadType({ inApp: true, email: true }, { push: 'waits' }),
  'thread.failed': threadType({ inApp: true, email: true }, { push: 'finished' }),
  'thread.finished': threadType({ inApp: true, email: false }, { batch: true, push: 'finished' }),
  'thread.turn_finished': threadType({ inApp: true, email: false }, { batch: true }),
  'thread.coordinator_posted': threadType({ inApp: true, email: false }),
  'thread.reminder': threadType({ inApp: true, email: true }, { push: 'waits' }),
  // PLT-07: a workspace ended `failed` (to its owner, and owners and admins of the organisation).
  'workspace.failed': {
    push: 'finished',
    category: 'agents',
    owner: 'PLT-07',
    payload: z.strictObject({ workspaceId: Id, workspaceName: Display, reason: z.string().regex(/^[a-z_]{1,40}$/) }),
    defaults: { inApp: true, email: true },
  },
  // An admin gave a workspace whose owner left to somebody else (to its new owner). byName: who did it.
  'workspace.transferred': {
    category: 'agents',
    owner: 'PLT-07',
    payload: z.strictObject({ workspaceId: Id, workspaceName: Display, byName: Display }),
    defaults: { inApp: true, email: true },
  },
  // MCH-11: an administrator empties the machine on which the workspace runs, at endsAt: to everybody who may change files in it.
  'workspace.machine_ending': {
    push: 'waits',
    category: 'agents',
    owner: 'MCH-11',
    payload: z.strictObject({ workspaceId: Id, workspaceName: Display, endsAt: Moment }),
    defaults: { inApp: true, email: true },
  },
  // AUT-5: a limit of a scheduled task skipped starts (once a day for a task), or the task switched itself off (each time): to the workspace's
  // owner, who alone changes the limits. title: the task's name. count: how many starts; until: when there is room again.
  'workspace.task_full': {
    push: 'budget',
    category: 'agents',
    owner: 'AUT-5',
    payload: TaskLimitPayload.extend({ by: z.enum(TASK_FULL_BY), count: z.number().int().min(1), until: Moment.nullable() }),
    defaults: { inApp: true, email: true },
  },
  'workspace.task_off': {
    push: 'finished',
    category: 'agents',
    owner: 'AUT-5',
    payload: TaskLimitPayload.extend({ why: z.enum(['skipped', 'failed']), count: z.number().int().min(1) }),
    defaults: { inApp: true, email: true },
  },
  // AUT-4: messages for a scheduled task wait until a person says whether they run (once an hour for a task), or its check cannot answer and they are skipped
  // because of that (once a day): to the workspace's owner. count: how many; problem: why the check failed.
  'workspace.task_asks': {
    push: 'waits',
    category: 'agents',
    owner: 'AUT-4',
    payload: TaskLimitPayload.extend({ count: z.number().int().min(1), problem: z.enum(TASK_CHECK_PROBLEMS).nullable() }),
    defaults: { inApp: true, email: true },
  },
  'workspace.task_check_failed': {
    push: 'finished',
    category: 'agents',
    owner: 'AUT-4',
    payload: TaskLimitPayload.extend({ count: z.number().int().min(1), problem: z.enum(TASK_CHECK_PROBLEMS) }),
    defaults: { inApp: true, email: true },
  },
  // TIM-4: somebody whose request waits for a free workspace asks the people whose work keeps one busy. name: the project or the workspace; byName: who waits.
  'workspace.asked_for': {
    push: 'waits',
    category: 'agents',
    owner: 'TIM-4',
    payload: z.strictObject({ name: Display, work: z.enum(WORKSPACE_WORK_KINDS), byName: Display }),
    defaults: { inApp: true, email: false },
  },
  // CTL-11: whoever sees the numbers of the page Benefit sees them for single people from now on (docs/cloud/benefit.md): to every member. byName: who switched it on.
  'benefit.people_shown': {
    category: 'organization',
    owner: 'CTL-11',
    payload: z.strictObject({ byName: Display.nullable() }),
    defaults: { inApp: true, email: false },
  },
  // SHW-4: somebody shared one chat with this person (docs/cloud/share-a-chat.md). title: what the chat is called; actorName: who shared it.
  'chat.shared': {
    push: 'named',
    category: 'agents',
    owner: 'SHW-4',
    payload: z.strictObject({ sharedChatId: Id, title: Display, can: SharedChatCan, actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
  },
  // PLT-11: a monthly limit of the plan reached 80% or 100%, or passed 100% plus the grace (workspaces stop at stopsAt).
  'quota.warning': {
    push: 'budget',
    category: 'billing',
    owner: 'PLT-11',
    payload: z.strictObject({
      limitKey: z.enum(['runner.seconds.monthly', 'ai.cost_estimate_microusd.monthly']),
      threshold: z.enum(['80', '100', 'grace']),
      percent: z.number().int().min(0).max(100_000),
      resetsAt: z.iso.datetime({ offset: true }),
      stopsAt: z.iso.datetime({ offset: true }).nullable(),
    }),
    defaults: { inApp: true, email: true },
  },
  // CTL-1: a budget in money is nearly used up (`warning`), or used up (`end`), once a period: that of the organisation goes to its owners and admins,
  // that of a person to them. Days, weeks and months begin at midnight in `timeZone`.
  'budget.organization': {
    push: 'budget',
    category: 'billing',
    owner: 'CTL-1',
    payload: BudgetPayload,
    defaults: { inApp: true, email: true },
  },
  'budget.person': {
    push: 'budget',
    category: 'billing',
    owner: 'CTL-1',
    payload: BudgetPayload,
    defaults: { inApp: true, email: false },
  },
  // CTL-2: the same of what a group shares (`name`), to whoever looks after it (`isOwn`), else to everybody who may manage budgets; and somebody who asks for more
  // of a budget, to whoever is asked first, and after a day (`isLate`) to everybody who may decide; and what was said. Never why somebody asks: that is in the app.
  'budget.group': {
    push: 'budget',
    category: 'billing',
    owner: 'CTL-2',
    payload: BudgetPayload.extend({ name: Display, isOwn: z.boolean() }),
    defaults: { inApp: true, email: true },
  },
  'budget.request': {
    push: 'waits',
    category: 'billing',
    owner: 'CTL-2',
    payload: BudgetAskPayload.extend({ name: Display, amountUsd: z.number().min(0), isLate: z.boolean() }),
    defaults: { inApp: true, email: true },
  },
  'budget.request_answered': {
    push: 'finished',
    category: 'billing',
    owner: 'CTL-2',
    payload: BudgetAskPayload.extend({ answer: z.enum(['yes', 'less', 'no']), askedUsd: z.number().min(0), grantedUsd: z.number().min(0).nullable() }),
    defaults: { inApp: true, email: true },
  },
  // PLT-14: an API token expires in 7 days (to its owner; a service token's creator and the admins). Mandatory: a script
  // that stops working without warning is worse than one more email. `directory`: the token of the company's directory
  // (modules/directory/), to the owners: when it ends, people who leave the company keep their access.
  'api_token.expiring': {
    category: 'security',
    owner: 'PLT-14',
    payload: z.strictObject({ id: Id, name: Display, kind: z.enum(['personal', 'service']), expiresAt: z.iso.datetime({ offset: true }), directory: z.literal(true).optional() }),
    defaults: { inApp: true, email: true },
    mandatory: true,
  },
  // OPS-13: an operator suspended the organisation (to its owners). The operator's reason stays in the audit log
  // and the runbook's evidence, never in the email: the owner is told when, and to contact support.
  'org.suspended': {
    category: 'security',
    owner: 'OPS-13',
    payload: z.strictObject({ suspendedAt: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
    mandatory: true,
  },
  // CTL-9: the organisation's own key does not open its data any more, so nobody is let in (to its owners). This is the one mail that still goes out then.
  'customer_key.locked': {
    category: 'security',
    owner: 'CTL-9',
    payload: z.strictObject({ reason: z.enum(['refused', 'no_answer']), since: z.iso.datetime({ offset: true }), lockedAt: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
    mandatory: true,
  },
  // PLT-16: a subscription's payment failed (to the owners, at once and 2 days before the grace ends). Mandatory: the
  // plan is downgraded when the grace ends.
  'billing.payment_failed': {
    category: 'billing',
    owner: 'PLT-16',
    payload: z.strictObject({ subscriptionId: Id, planName: Display, graceEndsAt: z.iso.datetime({ offset: true }), reminder: z.boolean() }),
    defaults: { inApp: true, email: true },
    mandatory: true,
  },
  // PLT-06: a GitLab or generic connection's token expires in 14 days, then 3 (to owners and admins), and a token the
  // host refused (revoked, expired, scopes removed). Workspaces cannot clone or push with it once it is gone.
  'git.token_expiring': {
    category: 'security',
    owner: 'PLT-06',
    payload: z.strictObject({ installationId: Id, host: Display, label: Display, expiresAt: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
  },
  'git.token_invalid': {
    category: 'security',
    owner: 'PLT-06',
    // `relay`: a relay in the customer's network signs in, so a new credential goes into the relay's file, not here (RPO-9)
    payload: z.strictObject({ installationId: Id, host: Display, label: Display, expiresAt: z.iso.datetime({ offset: true }).nullable(), relay: z.literal(true).optional() }),
    defaults: { inApp: true, email: true },
  },
  // PRQ-6: a person links their account at a Git server for commits in their name: because the organisation chose that, or an Owner or
  // Admin reminds them (`asked`; `several`: at `host` and other servers), or because the server takes their access no more (`ended`) or wants its own sign-in first (`sso`).
  // `rights`: the server is asked with it what the person may read (CTL-5), and until then private repositories are closed for them.
  'git.account_needed': {
    category: 'agents',
    owner: 'PRQ-6',
    payload: z.strictObject({ why: z.enum(['asked', 'ended', 'sso']), host: Display, several: z.literal(true).optional(), rights: z.literal(true).optional() }),
    defaults: { inApp: true, email: true },
  },
  // QAL: a shared AI connection of the organisation stopped working and stays so until a person does something (to owners and admins).
  'ai.connection_failing': {
    category: 'agents',
    owner: 'QAL-1',
    payload: z.strictObject({ connectionId: Id, name: Display, stop: z.enum(AI_CONNECTION_STOP_REASONS) }),
    defaults: { inApp: true, email: true },
  },
  // SHW-9: a sign-in of the browser that holds for the whole organisation needs a person: three tries with its test account went wrong, or the site did not
  // take it any more (to owners and admins). Until then the workspaces open the environment signed out.
  'browser.sign_in_stopped': {
    category: 'agents',
    owner: 'SHW-9',
    payload: z.strictObject({ signInId: Id, name: Display, environment: Display, why: z.enum(BROWSER_SIGN_IN_STOPS) }),
    defaults: { inApp: true, email: true },
  },
  // SCN-1: `new`: serious findings came into the list (to owners and admins who may open the repository); `assigned`: somebody is to look after one.
  // How bad and how many, but never what: a message stays in a mailbox after a right to the repository is gone.
  'security.findings.new': {
    category: 'agents',
    owner: 'SCN-1',
    payload: z.strictObject({ repositoryId: Id, repository: Display, why: z.enum(['taken', 'accepted_over']), count: Counted, worst: z.enum(CODE_FINDING_SEVERITIES), findingId: Id.nullable() }),
    defaults: { inApp: true, email: true },
  },
  // SCN-4: a weakness of a package became known, and repositories that they may open have it. Which one it is stands on the page alone.
  'security.packages.hit': {
    category: 'agents',
    owner: 'SCN-4',
    payload: z.strictObject({ weaknesses: Counted, repositories: Counted, worst: z.enum(CODE_FINDING_SEVERITIES) }),
    defaults: { inApp: true, email: true },
  },
  'security.finding.assigned': {
    category: 'agents',
    owner: 'SCN-1',
    payload: z.strictObject({ findingId: Id, repository: Display }),
    defaults: { inApp: true, email: true },
  },
  'sso.domain_lapsed': {
    category: 'security',
    owner: 'PLT-18',
    // a DNS name: up to 253 characters
    payload: z.strictObject({ domainId: Id, domain: z.string().max(253), missingSince: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
  },
  // PLT-18 M3: a signing certificate of a SAML provider expires in 30 days, then 7 (to owners); the provider stops
  // accepting sign-ins signed with it once it has.
  'sso.certificate_expiring': {
    category: 'security',
    owner: 'PLT-18',
    payload: z.strictObject({
      providerId: Id,
      providerName: Display,
      // SHA-256, upper-case hex pairs joined by colons
      fingerprint: z.string().max(128),
      notAfter: z.iso.datetime({ offset: true }),
      days: z.number().int().min(0).max(30),
    }),
    defaults: { inApp: true, email: true },
  },
  // OPS-07: a workspace not opened for 60 and 83 days (to its owner): its volume and snapshots are deleted at 90 days.
  'workspace.retention_warning': {
    category: 'agents',
    owner: 'OPS-07',
    payload: z.strictObject({ workspaceId: Id, workspaceName: Display, deleteAfter: z.iso.datetime({ offset: true }), days: z.number().int().min(1).max(90) }),
    defaults: { inApp: true, email: true },
    mandatory: true,
  },
  // OPS-07: an organisation was deleted (to every owner): its data goes at hardDeleteAfter, and until then an owner
  // can restore it. Sent although the organisation is deleted, so it is the one email of a deleted organisation.
  'org.deletion_scheduled': {
    category: 'security',
    owner: 'OPS-07',
    payload: z.strictObject({ orgId: Id, hardDeleteAfter: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    sentForDeletedOrg: true,
  },
  // OPS-07 step 8: an operator tells every owner of an organisation that a security incident affected its data
  // (`bun run admin breach-notice`, docs/runbooks/data-breach.md): the incident's reference, when it was found and the
  // kinds of data; the details follow from support. Sent to an organisation in its deletion grace period too.
  'privacy.breach_notice': {
    category: 'security',
    owner: 'OPS-07',
    payload: z.strictObject({
      incident: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
      detectedAt: z.iso.datetime({ offset: true }),
      data: z.array(z.enum(['personal', 'customer-content', 'credential'])).min(1).max(3),
    }),
    defaults: { inApp: true, email: true },
    mandatory: true,
    sentForDeletedOrg: true,
  },
  // PLT-18 M4: an owner reached the organisation without its enforced identity provider (break-glass), once per session,
  // personal API token or OAuth grant (HND-06); to the other owners.
  'sso.break_glass_used': {
    category: 'security',
    owner: 'PLT-18',
    payload: z.strictObject({
      providerId: Id,
      providerName: Display,
      ownerId: Id,
      ownerName: Display,
      via: z.enum(['session', 'api_token', 'oauth']),
      usedAt: z.iso.datetime({ offset: true }),
    }),
    defaults: { inApp: true, email: true },
  },
  // SPC-04: someone else accepted or rejected the recipient's suggestions in one call (`count` of them, `suggestionId` the
  // first). Ids and codes only: never the text (the email says who decided, not what). To the author, while they may
  // still read the document.
  'specs.suggestion.decided': {
    category: 'specs',
    owner: 'SPC-04',
    payload: SpecsDocumentPayload.extend({
      suggestionId: Id,
      // `overtaken`: another suggestion for the same text was accepted, and this one can no longer be applied
      decision: z.enum(['accepted', 'rejected', 'overtaken']),
      count: z.number().int().min(1).max(500),
      deciderName: Display.nullable(),
      // whoever rejected it wrote why; the reason itself is in the document only
      hasReason: z.literal(true).optional(),
    }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    part: (p: { documentId: string }) => ({ documentId: p.documentId }),
  },
  // SPC-04: an agent or an automation suggested changes in a document (at most once per document in 10 minutes), or a
  // program source was paused there for making too many (`reason: 'paused'`). To everyone who may decide them.
  'specs.suggestion.proposed': {
    category: 'specs',
    owner: 'SPC-04',
    payload: SpecsDocumentPayload.extend({
      suggestionId: Id,
      source: z.enum(['agent', 'automation', 'mcp', 'api']),
      reason: z.enum(['proposed', 'paused']),
    }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'specs.suggestion.decide', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    part: (p: { documentId: string }) => ({ documentId: p.documentId }),
  },
  // SPC-05: comments. Ids and the actor's name only, never the comment's text: the link opens the document with the
  // thread (`?thread=`). One per person per thread per 5 minutes (the producer's dedupe key), to people who may still
  // read the document. `mentioned`: a comment mentions the recipient; `replied`: someone else replied in a thread the
  // recipient wrote in; `resolved`: someone else resolved the recipient's thread.
  'specs.comment.mentioned': {
    push: 'named',
    category: 'specs',
    owner: 'SPC-05',
    payload: SpecsDocumentPayload.extend({ threadId: Id, actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
    part: (p: { documentId: string }) => ({ documentId: p.documentId }),
  },
  'specs.comment.replied': {
    category: 'specs',
    owner: 'SPC-05',
    payload: SpecsDocumentPayload.extend({ threadId: Id, actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    // replies come in bursts: one digest email (PLT-12's table)
    batch: true,
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
    part: (p: { documentId: string }) => ({ documentId: p.documentId }),
  },
  'specs.comment.resolved': {
    category: 'specs',
    owner: 'SPC-05',
    payload: SpecsDocumentPayload.extend({ threadId: Id, actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
    part: (p: { documentId: string }) => ({ documentId: p.documentId }),
  },
  // SPC-07: approvals of a spec's phases. The payload names the phase's document (`documentKind` is the phase) and the
  // person who acted, never a note or a reason. `review.requested`: someone asked the recipient to review a phase (one
  // per phase in 10 minutes); `phase.approved`: a phase the recipient owns the spec of, or asked review of, is approved;
  // `phase.reopened`: a phase the recipient had approved was reopened. To people who may still read the document.
  'specs.review.requested': {
    push: 'waits',
    category: 'specs',
    owner: 'SPC-07',
    payload: SpecsDocumentPayload.extend({ actorName: Display.nullable(), ...StandsInFor }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  'specs.phase.approved': {
    category: 'specs',
    owner: 'SPC-07',
    payload: SpecsDocumentPayload.extend({ actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  'specs.phase.reopened': {
    category: 'specs',
    owner: 'SPC-07',
    payload: SpecsDocumentPayload.extend({ actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  // SGN-1: approval steps. The payload names the phase's document and the step (its name, which the people who set the
  // policy wrote for these people). `step_opened`: the steps before the recipient's are done; `step_reminder`: it is
  // still their turn after the days the policy says; `sent_back`: a step sent back a phase the recipient owns the spec
  // of, approved or asked review of (the reason is a comment, never here); `approval_outdated`: the text changed after
  // the recipient approved it (once for each approval). To people who may still read the document.
  'specs.phase.step_opened': {
    push: 'waits',
    category: 'specs',
    owner: 'SGN-1',
    payload: ApprovalStepPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  'specs.phase.step_reminder': {
    push: 'waits',
    category: 'specs',
    owner: 'SGN-1',
    payload: ApprovalStepPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  'specs.phase.sent_back': {
    category: 'specs',
    owner: 'SGN-1',
    payload: ApprovalStepPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  // SGN-8: a deputy approved in the recipient's name while they were away, sent the text back or reopened it, so that
  // somebody who comes back does not find their name under something they never heard of.
  'specs.phase.done_for_you': {
    category: 'specs',
    owner: 'SGN-8',
    payload: DoneForYouPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
  },
  'specs.phase.approval_outdated': {
    category: 'specs',
    owner: 'SGN-1',
    payload: ApprovalStepPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
    guests: (p: { documentId: string }) => p.documentId,
  },
  // SCP-8: the business case of a feedback theme. `returned`: the date of the decision Later came, so it waits for a
  // decision again; `value_check`: its theme shipped 30 days ago, and somebody should say, once, whether the promised
  // value came true. To who decided last and the theme's assignee, while they may still see the project.
  'specs.theme_case.returned': {
    category: 'specs',
    owner: 'SCP-8',
    payload: ThemeCasePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.theme_case.value_check': {
    category: 'specs',
    owner: 'SCP-8',
    payload: ThemeCasePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // FDB-2: what should happen with a feedback theme. `asked`: somebody wants it fixed now and may not start Cowork
  // themselves, to somebody who may; `returned`: the day of a Not now came, to who decided and the theme's assignee.
  'specs.theme_answer.asked': {
    push: 'waits',
    category: 'specs',
    owner: 'FDB-2',
    payload: ThemeAnswerAskedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  'specs.theme_answer.returned': {
    category: 'specs',
    owner: 'FDB-2',
    payload: ThemeCasePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // FDB-3: a theme that is live. `ready`: a message to the people who wrote waits for the person who looks after the theme, or
  // goes out by itself; `back`: it is reported again on a version that has the fix, once.
  'specs.theme_live.ready': {
    category: 'specs',
    owner: 'FDB-3',
    payload: ThemeLiveReadyPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.theme_live.back': {
    category: 'specs',
    owner: 'FDB-3',
    payload: ThemeLiveBackPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // To a member who wrote about it: in Nexgile, and by email only when they want it.
  'specs.feedback.live': {
    category: 'specs',
    owner: 'FDB-3',
    payload: FeedbackLivePayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // To a member who wrote it: somebody of the team answered, after they saw exactly these words (NXT-1).
  'specs.feedback.answered': {
    category: 'specs',
    owner: 'NXT-1',
    payload: FeedbackAnsweredPayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // To somebody outside who wrote and said that the team may write back: one email for a theme, in the words of the person who
  // sent it (feedback/tell.ts). `toldId` is the message's row, asked again before it goes out.
  'feedback.live': {
    category: 'specs',
    owner: 'FDB-3',
    payload: z.strictObject({ toldId: Id, subject: z.string().min(1).max(200), words: z.string().min(1).max(8_000), wroteAt: z.iso.datetime() }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
    ownStopLink: true,
  },
  // SRC-5: a connected document source. `failing`: three syncs in a row failed, once until one ends well, to the
  // organisation's Owners and Admins; `withdrawal`: a sync stopped because it would have marked many files as withdrawn,
  // to everyone who may answer it.
  'specs.knowledge_source.failing': {
    category: 'specs',
    owner: 'SRC-5',
    payload: KnowledgeSourcePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'knowledge.read', of: (p: { sourceId: string }, orgId: string) => ({ type: 'knowledge_source', id: p.sourceId, orgId }) },
  },
  'specs.knowledge_source.withdrawal': {
    category: 'specs',
    owner: 'SRC-5',
    payload: KnowledgeSourcePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'knowledge.decide', of: (p: { sourceId: string }, orgId: string) => ({ type: 'knowledge_source', id: p.sourceId, orgId }) },
  },
  // SRC-8: the Admin of a project asks for documents of the organisation: to the organisation's Owners and Admins, who share a
  // source with the project or put the ask aside. Once a day for a project.
  'specs.knowledge_source.asked': {
    push: 'waits',
    category: 'specs',
    owner: 'SRC-8',
    payload: KnowledgeSourceAskedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // KNW-4: somebody wants decisions of a meeting on pages where they may not suggest themselves: to somebody who may and can open
  // the file, once for each press.
  'specs.meeting.asked': {
    category: 'specs',
    owner: 'KNW-4',
    payload: MeetingAskedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // KNW-6: a meeting that the recipient wanted to be asked about ended, or one with somebody from outside: once for each, to them
  // alone. In the inbox: whoever wants to be asked after each meeting gets several a day.
  'specs.meeting.waits': {
    category: 'specs',
    owner: 'KNW-6',
    payload: MeetingWaitsPayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // KNW-6: no meeting comes any more until the recipient signs in again: once, by email too, as what is older than 14 days is lost.
  'specs.meeting.sign_in': {
    category: 'specs',
    owner: 'KNW-6',
    payload: MeetingSignInPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // PGE-6: somebody who may do nothing about an alert beside a page told the person who looks after it: its kind and how many things it
  // is about, never what they say. Once for each alert and person, until something new comes to it.
  'specs.alert.told': {
    category: 'specs',
    owner: 'PGE-6',
    payload: SpecsDocumentPayload.extend({ kind: z.enum(PAGE_ALERT_KINDS), count: z.number().int().min(1), actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
  },
  // TRC-2, TRC-3: a file that requirements quote has other words now, or was withdrawn: to the author of each spec and the people who may approve
  // the document, once a day for a file. To people who may still see the project.
  'specs.source.changed': {
    category: 'specs',
    owner: 'TRC-2',
    payload: SourceChangedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RPL-1: someone named the recipient as the second person for a drop in a parity plan. Never the feature's name or the
  // reason. To people who may still see the project.
  'specs.parity.asked': {
    category: 'specs',
    owner: 'RPL-1',
    payload: ParityAskedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RPO-7.3: a long recovery run, to the person it works for (specs/recovery/notices.ts). `areas_ready`: at most one an
  // hour; `budget_low`: once for each budget; `paused`: with its reason; `ended`: done, or stopped by somebody else.
  'specs.recovery_run.areas_ready': {
    push: 'waits',
    category: 'specs',
    owner: 'RPO-7',
    payload: RecoveryAreasReadyPayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.recovery_run.budget_low': {
    push: 'budget',
    category: 'specs',
    owner: 'RPO-7',
    payload: RecoveryBudgetPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.recovery_run.paused': {
    category: 'specs',
    owner: 'RPO-7',
    payload: RecoveryPausedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.recovery_run.ended': {
    push: 'finished',
    category: 'specs',
    owner: 'RPO-7',
    payload: RecoveryEndedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // TIM-1: a request to write that took a while is done, or stopped; to whoever asked, unless they saw it
  'specs.agent_work.ended': {
    push: 'finished',
    category: 'specs',
    owner: 'TIM-1',
    payload: AgentWorkEndedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RPL-9: an archive to read, or data to delete, years after its system was switched off; to whoever has the role then
  'specs.closing.due': {
    category: 'specs',
    owner: 'RPL-9',
    payload: ClosingDuePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // IMP-11: a plan to retire a feature. `asked`: to its approver and who stands in for them; `approved` and `refused`: to who
  // asked; `retired`: on the day, to both
  'specs.feature_retirement.changed': {
    category: 'specs',
    owner: 'IMP-11',
    payload: FeatureRetirementPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document', id: p.documentId, orgId }) },
  },
  // REG-1: open points. `assigned`: someone else made the recipient the person who is to decide it; `due`: its date is at
  // most two days away (to who is to decide it, else who added it); `decided`: decided or dismissed, to who added it, who
  // was to decide it and who commented. Never its title or the decision. To people who may still see the project.
  'specs.open_point.assigned': {
    category: 'specs',
    owner: 'REG-1',
    payload: OpenPointAssignedPayload,
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // a person who was to decide it is not asked any more: somebody else is, or nobody
  'specs.open_point.unassigned': {
    category: 'specs',
    owner: 'REG-1',
    payload: OpenPointRef.extend({ actorName: z.string().max(200).nullable(), ...NoLongerYours }),
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.open_point.due': {
    category: 'specs',
    owner: 'REG-1',
    payload: OpenPointDuePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // REG-4: an assumption that is open five working days after its date, to the project's Admins, once for each date.
  'specs.open_point.overdue': {
    category: 'specs',
    owner: 'REG-4',
    payload: OpenPointOverduePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // MAP-5: something not to be touched whose date is over, or whose code a push changed or took away, to who looks after it,
  // else who added it: once for a date and for a push. Never its title, a path or a line of code.
  'specs.open_point.look_again': {
    category: 'specs',
    owner: 'MAP-5',
    payload: OpenPointLookAgainPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.open_point.decided': {
    category: 'specs',
    owner: 'REG-1',
    payload: OpenPointDecidedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // BIG-3: somebody sent pages of an answer to the recipient, who reads them and takes them over; one for a send, whatever the number.
  'specs.pages.sent': {
    category: 'specs',
    owner: 'BIG-3',
    payload: PagesSentPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RUL-3: single rules to check. `sent`: someone sent rules to the recipient (one for a send, whatever the number);
  // `reminder`: they still wait after 5 and after 10 working days. Never a rule's words. To people who may see the project.
  'specs.rule_checks.sent': {
    category: 'specs',
    owner: 'RUL-3',
    payload: RuleChecksSentPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.rule_checks.reminder': {
    category: 'specs',
    owner: 'RUL-3',
    payload: RuleChecksReminderPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // OLD-5: the recipient is asked to grade rules that were drawn by chance; one for a sample. Never a rule's words.
  'specs.rule_samples.asked': {
    category: 'specs',
    owner: 'OLD-5',
    payload: RuleSamplesAskedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RUL-5: questions to somebody who knows the work. `sent`: they wait for the recipient; `done`: the person who was asked
  // answered everything (`count`: what they said is right), for who asked.
  'specs.expert_interview.sent': {
    category: 'specs',
    owner: 'RUL-5',
    payload: ExpertInterviewSentPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.expert_interview.done': {
    category: 'specs',
    owner: 'RUL-5',
    payload: ExpertInterviewDonePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SCP-6: questions of a set wait for the recipient, a member of the organisation who may have no role on the project (its
  // key is not in it); a reminder before the last day and on it; and, to who sent them, that a set is answered or closed.
  'specs.question_set.sent': { category: 'specs', owner: 'SCP-6', payload: QuestionSetPayload, defaults: { inApp: true, email: true } },
  'specs.question_set.reminder': { category: 'specs', owner: 'SCP-6', payload: QuestionSetPayload, defaults: { inApp: true, email: true } },
  'specs.question_set.done': {
    category: 'specs',
    owner: 'SCP-6',
    payload: QuestionSetDonePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // LRN-5: somebody passed on an automation that an agent proposed for the recipient, who alone can set it up. To people who may see the project.
  'specs.skill_proposal.for_you': {
    category: 'specs',
    owner: 'LRN-5',
    payload: SkillProposalForYouPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // TRC-5: questions about a source that the recipient was asked and has not answered after 5 and after 10 working days; the
  // question itself is a comment that mentions them (`specs.comment.mentioned`). Never its words. To people who may see the project.
  'specs.source_questions.reminder': {
    category: 'specs',
    owner: 'TRC-5',
    payload: SourceQuestionsReminderPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SCP-7: controls of a regulation that stand on less than before (a test failed, a proof ended, a requirement went, or
  // their words changed), to who owns them: one for a list, with their number. To people who may see the project.
  'specs.controls.went_back': {
    category: 'specs',
    owner: 'SCP-7',
    payload: ControlsWentBackPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SCP-3: change requests. `waiting`: it is the recipient's turn to decide one (the people of an open step, or the one
  // outside person who decides, a guest: only while they have a document of the project to approve); `decided`: accepted,
  // refused or postponed, to who wrote it and who sent it. Never its title, its cost or a reason.
  'specs.change_request.waiting': {
    push: 'waits',
    category: 'specs',
    owner: 'SCP-3',
    payload: ChangeRequestWaitingPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    guests: (p: { documentId: string | null }) => p.documentId ?? NO_DOCUMENT,
  },
  'specs.change_request.decided': {
    category: 'specs',
    owner: 'SCP-3',
    payload: ChangeRequestDecidedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // the recipient's deputy decided in their name (SGN-8), also where others still have to decide after it
  'specs.change_request.done_for_you': {
    category: 'specs',
    owner: 'SGN-8',
    payload: ChangeRequestDecidedPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SPC-10: work items. The payload names the item (`projectKey`, `itemKey`: SPC-16 builds the link
  // `/o/:orgSlug/specs/:projectKey/items/:itemKey`) and who acted; `blocked` also carries the reason, which the person
  // (or agent) who set Blocked wrote for the team, and the only text a work item notification carries. `assigned`: the
  // item was assigned to the recipient by someone else; `unassigned`: someone else took over the recipient's item;
  // `blocked`: an agent or another person set Blocked on an item the recipient is assigned to or created. To people
  // who may still see the project.
  // Somebody who goes through a list gives out one after the other: their emails become one
  'specs.work_item.assigned': {
    category: 'specs',
    owner: 'SPC-10',
    payload: SpecsWorkItemPayload.extend(Several),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  'specs.work_item.unassigned': {
    category: 'specs',
    owner: 'SPC-10',
    payload: SpecsWorkItemPayload.extend({ ...Several, ...NoLongerYours }),
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  'specs.work_item.blocked': {
    category: 'specs',
    owner: 'SPC-10',
    payload: SpecsWorkItemPayload.extend({ ...Several, reason: z.string().max(WORK_ITEM_LIMITS.blockedReasonChars) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  // QAL: the requirements of the item were approved again and say something else than when the work on it began. To who has it.
  'specs.work_item.reworded': {
    category: 'specs',
    owner: 'QAL-1',
    payload: SpecsWorkItemPayload.extend(Several),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  // DFT-4: somebody who may not start Cowork asks for the item to be built. To somebody who may.
  'specs.work_item.start_asked': {
    push: 'waits',
    category: 'specs',
    owner: 'DFT-4',
    payload: SpecsWorkItemPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  // FDB-2: feedback made the item urgent: who decided it, for which theme, and why (null: they gave no reason). To the person
  // who has it.
  'specs.work_item.raised': {
    category: 'specs',
    owner: 'FDB-2',
    payload: SpecsWorkItemPayload.extend({ themeKey: z.string().regex(THEME_KEY_PATTERN), reason: z.string().max(THEME_ANSWER_LIMITS.reasonChars).nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  // SPC-12: a merged pull request took the item's change out of the code again (a "Revert"). To its assignee and whoever made it: the name of the
  // pull request, and whether the item still says Done (a person closes the items there, or a ticket says its status).
  'specs.work_item.taken_back': {
    category: 'specs',
    owner: 'SPC-12',
    payload: SpecsWorkItemPayload.omit({ actorName: true }).extend({ ...Several, pullRequest: Display, isStillDone: z.boolean() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
    part: (p: { itemKey: string }) => ({ itemKey: p.itemKey }),
  },
  // TST-1: test cases. `assigned`: someone else made the recipient a case's default assignee; `mentioned`: someone
  // mentioned the recipient in a case's discussion (never the comment's text). To people who may still read the
  // project's tests.
  'specs.test_case.assigned': {
    category: 'specs',
    owner: 'TST-1',
    payload: SpecsTestCasePayload.extend(Several),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'tests.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'tests_project', id: p.projectId, orgId }) },
  },
  'specs.test_case.mentioned': {
    push: 'named',
    category: 'specs',
    owner: 'TST-1',
    payload: SpecsTestCasePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'tests.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'tests_project', id: p.projectId, orgId }) },
    part: (p: { caseId: string }) => ({ caseId: p.caseId }),
  },
  // TST-3: someone else gave the recipient executions of a test run (once per batch and tester; never the run's name).
  // To people who may still read the project's tests.
  'specs.test_run.assigned': {
    category: 'specs',
    owner: 'TST-3',
    payload: SpecsTestRunPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'tests.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'tests_project', id: p.projectId, orgId }) },
  },
  // TST-5: someone else made the recipient the assignee of a bug (when filed or changed; never its title or
  // description). To people who may still read the project's tests.
  'specs.test_bug.assigned': {
    category: 'specs',
    owner: 'TST-5',
    payload: SpecsTestBugPayload,
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'tests.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'tests_project', id: p.projectId, orgId }) },
  },
  // TST-5: an open bug the recipient had is somebody else's now, or nobody's
  'specs.test_bug.unassigned': {
    category: 'specs',
    owner: 'TST-5',
    payload: SpecsTestBugPayload.extend(NoLongerYours),
    defaults: { inApp: true, email: false },
    resource: { action: 'tests.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'tests_project', id: p.projectId, orgId }) },
  },
  // TST-5: someone mentioned the recipient in a bug's discussion (never the comment's text). To people who may still
  // read the project's tests.
  'specs.test_bug.mentioned': {
    push: 'named',
    category: 'specs',
    owner: 'TST-5',
    payload: SpecsTestBugPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'tests.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'tests_project', id: p.projectId, orgId }) },
  },
  // IMP-10: the agent reported a security finding (or found one again that was fixed): to the project's security
  // contacts; and somebody on a finding's list added the recipient to it. To the finding's people only.
  'specs.security_finding.reported': {
    category: 'specs',
    owner: 'IMP-10',
    payload: SpecsSecurityFindingPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { findingId: string }, orgId: string) => ({ type: 'spec_security_finding', id: p.findingId, orgId }) },
  },
  'specs.security_finding.shared': {
    push: 'named',
    category: 'specs',
    owner: 'IMP-10',
    payload: SpecsSecurityFindingPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { findingId: string }, orgId: string) => ({ type: 'spec_security_finding', id: p.findingId, orgId }) },
  },
  // DSI-2: exceptions from the company's standards. `exception_requested`: somebody asked to break a rule the recipient
  // owns (the organisation's Owners and Admins, for a rule without an owner), who decide whether they have a role on the
  // project or not, so nothing but membership is asked; `exception_decided`: to who asked; `exception_ending`: one ends
  // soon, to who asked for it and the project's Owners. The last two while they may see the project.
  'specs.standards.exception_requested': {
    push: 'waits',
    category: 'specs',
    owner: 'DSI-2',
    payload: SpecsStandardExceptionPayload,
    defaults: { inApp: true, email: true },
  },
  'specs.standards.exception_decided': {
    category: 'specs',
    owner: 'DSI-2',
    payload: SpecsStandardExceptionPayload.extend({ decision: z.enum(['approved', 'rejected']) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.standards.exception_ending': {
    category: 'specs',
    owner: 'DSI-2',
    payload: SpecsStandardExceptionPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SGN-3: the file of a page's documents that the recipient asked for is made, or could not be. To them alone, while
  // they may still read the project's documents; no email by default, since they started it themselves.
  'specs.document_file.ready': {
    category: 'specs',
    owner: 'SGN-3',
    payload: SpecsDocumentFilePayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.document.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.document_file.failed': {
    category: 'specs',
    owner: 'SGN-3',
    payload: SpecsDocumentFilePayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.document.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // OLD-7: the files of an old system that the recipient published are made, or could not be. No email by default, since they started it themselves.
  'specs.old_system_files.ready': {
    category: 'specs',
    owner: 'OLD-7',
    payload: OldSystemFilesPayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.document.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.old_system_files.failed': {
    category: 'specs',
    owner: 'OLD-7',
    payload: OldSystemFilesPayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.document.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // IMP-5: the recipient owes the spec of an urgent fix (somebody else said so, or their pull request's label did); its
  // draft is there to decide; it is due today. To the person who owes it.
  'specs.urgent_fix.assigned': {
    category: 'specs',
    owner: 'IMP-5',
    payload: SpecsUrgentFixPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.urgent_fix.draft_ready': {
    category: 'specs',
    owner: 'IMP-5',
    payload: SpecsUrgentFixPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.urgent_fix.due': {
    category: 'specs',
    owner: 'IMP-5',
    payload: SpecsUrgentFixPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // IMP-5: two working days after the date, and once a week while a project has overdue ones (counts only): to the
  // project's Owners and Admins.
  'specs.urgent_fix.overdue': {
    category: 'specs',
    owner: 'IMP-5',
    payload: SpecsUrgentFixPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.urgent_fix.weekly': {
    category: 'specs',
    owner: 'IMP-5',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), overdue: z.number().int().min(1), open: z.number().int().min(1) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RPO-8: once a week while files come that no document links, and folders that wait longer than the project set (counts
  // only, never a folder's name): to the project's Owners and Admins.
  'specs.new_code.weekly': {
    category: 'specs',
    owner: 'RPO-8',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), fresh: z.number().int().min(1), folders: z.number().int().min(1) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.new_code.waiting': {
    category: 'specs',
    owner: 'RPO-8',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), folders: z.number().int().min(1), files: z.number().int().min(0), days: z.number().int().min(1) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // DFT-1: places where code and documents say different things and somebody has to say which one is right (counts and the
  // difference's number, never what they say): to who looks after them and who was asked too, one message a day for each person
  // (DFT-5). `elsewhere`: how many wait for them in other projects of the organisation.
  'specs.drift.differences_waiting': {
    category: 'specs',
    owner: 'DFT-1',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), differences: z.number().int().min(1), number: z.number().int().min(1).nullable(), elsewhere: z.number().int().min(1).optional() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // DFT-5: somebody may not answer differences any more (they left the project, or have another role), and what they looked after
  // has the next person of the rule: how many differences, and how many pages. To the project's Owners and Admins, once.
  'specs.drift.person_left': {
    category: 'specs',
    owner: 'DFT-5',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), personName: z.string().max(200).nullable(), differences: z.number().int().min(0), pages: z.number().int().min(0) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // QAL-2: repositories that cannot be read any more since one moment (the GitHub App suspended, uninstalled or taken away, a repository deleted,
  // a connection removed): to the Owners and Admins of the projects that use them, once, with how many. `projectId`, `projectKey`: the first of
  // their projects; `elsewhere`: how many more of them. `mayRepair`: whether they may give the access again.
  'specs.repositories.unread': {
    category: 'specs',
    owner: 'QAL-2',
    payload: z.strictObject({
      projectId: Id,
      projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
      repositories: z.number().int().min(1),
      why: z.enum(['removed', 'suspended']),
      elsewhere: z.number().int().min(1).optional(),
      mayRepair: z.boolean(),
    }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // RPO-14: fixes of release branches that the default branch does not have after a day (counts only, never a branch or a
  // commit): to the project's Owners and Admins.
  'specs.release_fixes.missing': {
    category: 'specs',
    owner: 'RPO-14',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), fixes: z.number().int().min(1) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SGN-5: another project asks the recipient's for something by a date, or changed, withdrew or no longer needs it: to
  // the person the project names for requests, else to its Owners and Admins.
  'specs.project_request.received': {
    push: 'waits',
    category: 'specs',
    owner: 'SGN-5',
    payload: SpecsProjectRequestPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.project_request.changed': {
    category: 'specs',
    owner: 'SGN-5',
    payload: SpecsProjectRequestPayload.extend({ kind: z.enum(['edited', 'withdrawn', 'asking_canceled']) }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SGN-5: the other project answered a request, or something about its promise changed (`date`: the one promised): to who
  // sent it and who works on its item.
  'specs.project_request.answered': {
    category: 'specs',
    owner: 'SGN-5',
    payload: SpecsProjectRequestPayload.extend({ kind: z.enum(['accepted', 'refused', 'done']), date: z.iso.date().nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.project_request.warning': {
    category: 'specs',
    owner: 'SGN-5',
    payload: SpecsProjectRequestPayload.extend({ kind: z.enum(['late', 'moved', 'reopened', 'unanswered', 'item_canceled']), date: z.iso.date().nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // IMP-6: another open spec changes a rule that the recipient's changes (`conflict`), or its wording changed after they
  // had agreed (`reworded`), or works on the same feature or file (`area`): to the authors of both, once for each pair.
  'specs.overlap.conflict': {
    category: 'specs',
    owner: 'IMP-6',
    payload: SpecsOverlapPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.overlap.reworded': {
    category: 'specs',
    owner: 'IMP-6',
    payload: SpecsOverlapPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  'specs.overlap.area': {
    category: 'specs',
    owner: 'IMP-6',
    payload: SpecsOverlapPayload,
    defaults: { inApp: true, email: false },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // IMP-6: someone whose spec overlaps with one of the recipient's project may not see that project: to its Owners and Admins.
  'specs.overlap.asked': {
    category: 'specs',
    owner: 'IMP-6',
    payload: SpecsOverlapPayload.omit({ others: true }).extend({ personName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SAG-04: a member was asked to run an automation as themselves (`new_person`), or the person it runs as to agree to
  // wider restrictions (`wider_restrictions`); nothing changes until they press Take over. Ids, the project's key, the
  // automation's name and who asked; never its prompt, body template or URL. To that member, while they may read the
  // project's automations.
  'automations.run_as_requested': {
    push: 'waits',
    category: 'specs',
    owner: 'SAG-04',
    payload: z.strictObject({
      automationId: Id,
      projectId: Id,
      projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
      automationName: Display,
      requestedBy: Id,
      requestedByName: Display.nullable(),
      reason: z.enum(['new_person', 'wider_restrictions']),
    }),
    defaults: { inApp: true, email: true },
    resource: { action: 'automations.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'automation_project', id: p.projectId, orgId }) },
  },
  // SAG-04: an automation was paused because its run-as person lost access to the project (`run_as_no_access`) or their
  // account was deleted (`run_as_left`), or after five refusals in a row (`failing`). To its creator, its run-as person
  // and the project's Owners and Admins, chosen by the automation module (a run-as person who lost access is told too,
  // so no resource check). Ids, the project's key and the automation's name only.
  'automations.paused': {
    category: 'specs',
    owner: 'SAG-04',
    payload: z.strictObject({
      automationId: Id,
      projectId: Id,
      projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/),
      automationName: Display,
      reason: z.enum(['run_as_no_access', 'run_as_left', 'failing']),
    }),
    defaults: { inApp: true, email: true },
  },
  // QAL-1: the agent of an automation wants to do something it must ask about first: to the person it runs as, once for each answer of the
  // agent. On the last day before the run is canceled the project's Owners and Admins, who may decide as well, are told too. Batched, and not
  // sent when nothing waits any more: whoever looks at the run decides within minutes. How many calls, never which ones.
  'automations.run_waits': {
    push: 'waits',
    category: 'specs',
    owner: 'QAL-1',
    payload: AutomationRunPayload.extend({ kind: z.enum(['first', 'last_day']), count: z.number().int().positive(), date: z.iso.date() }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: { action: 'automations.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'automation_project', id: p.projectId, orgId }) },
  },
  // QAL-1: an automation started by itself and did not do its work: to whoever made it and to the person it runs as. The first failure of a row
  // (the fifth pauses it, `automations.paused`), and the first time in a month that a limit of the month or of a day stopped it. `date` is the
  // day it runs again. Ids and the automation's name only: the run's page says why.
  'automations.needs_look': {
    category: 'specs',
    owner: 'QAL-1',
    payload: AutomationRunPayload.extend({ reason: z.enum(['failed', 'month_limit', 'day_limit']), date: z.iso.date().nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'automations.read', of: (p: { projectId: string }, orgId: string) => ({ type: 'automation_project', id: p.projectId, orgId }) },
  },
  // SGN-8: a deputy was set, got other days or projects, or was ended by somebody else: to the deputy (`you: 'deputy'`),
  // and to the person who is away when it was not their own doing (`you: 'person'`). Names and days, never a project.
  'specs.deputy.changed': {
    category: 'specs',
    owner: 'SGN-8',
    payload: DeputyPayload,
    defaults: { inApp: true, email: true },
  },
  // QAL-1: somebody gave the recipient a role on a project they had none on.
  'specs.member.added': {
    push: 'named',
    category: 'specs',
    owner: 'QAL-1',
    payload: z.strictObject({ projectId: Id, projectKey: z.string().regex(/^[A-Z][A-Z0-9]{1,5}$/), projectName: Display, role: SpecsRoleSchema, actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // QAL-1: somebody shared one document with the recipient (`role`), who may open its project anyhow (null) or nothing else of it.
  'specs.document.shared': {
    push: 'named',
    category: 'specs',
    owner: 'QAL-1',
    payload: SpecsDocumentPayload.extend({ title: Display, role: z.enum(SPECS_SHARE_ROLES).nullable(), actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    // the type with which a share counts
    resource: { action: 'specs.document.read', of: (p: { documentId: string }, orgId: string) => ({ type: 'spec_document_shared', id: p.documentId, orgId }) },
  },
  // SGN-4: somebody took the recipient's project into a programme: to its Owners and Admins, who decide whether the
  // programme may read its numbers.
  'specs.programme.joined': {
    category: 'specs',
    owner: 'SGN-4',
    payload: SpecsProgrammePayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SGN-4.2: a person sent the weekly state of a programme: to the programme's members.
  'specs.programme.week_sent': {
    category: 'specs',
    owner: 'SGN-4',
    payload: SpecsProgrammeWeekPayload,
    defaults: { inApp: true, email: true },
    resource: { action: 'specs.project.view', of: (p: { projectId: string }, orgId: string) => ({ type: 'spec_project', id: p.projectId, orgId }) },
  },
  // SGN-9: somebody left the organisation and nobody looks after what was theirs: to the Owners and Admins of each
  // project it is of, and to the organisation's of what belongs to no project (`projectId` null). The one task of a
  // departure, whichever way they left. Counts and their name, never what it is.
  'handover.left': {
    category: 'specs',
    owner: 'SGN-9',
    payload: HandoverPayload,
    defaults: { inApp: true, email: true },
  },
  // SRC-9: the access of a connection to a document system ends (30, 14, 7 and 1 day before, and on the day) or ended before
  // its time, to the person who looks after it and to the Owners. Its name and days, never what it signs in with.
  'knowledge.connection_ending': {
    category: 'security',
    owner: 'SRC-9',
    payload: z.strictObject({
      connectionId: Id,
      name: Display,
      system: z.enum(KNOWLEDGE_CONNECTION_KINDS),
      kind: z.enum(['ends', 'ended']),
      /** A relay signs in there: what it signs in with is in the relay's file. */
      relay: z.literal(true).optional(),
      on: z.iso.datetime({ offset: true }),
      /** When the files close that are read by whom the system names; null: none are. */
      closesOn: z.iso.datetime({ offset: true }).nullable(),
    }),
    defaults: { inApp: true, email: true },
  },
  // END-5: something that has a last day ends by itself (30, 7 and 1 day before, and once it is over), to whoever looks after it, and near the end to
  // everybody who may change it (`endings/tell.ts`, docs/cloud/what-ends.md). Its name and its day, never a value.
  'ending.near': {
    category: 'security',
    owner: 'END-5',
    payload: z.strictObject({
      kind: z.enum(ENDING_KINDS),
      id: Id,
      name: Display,
      /** The last whole day on which it works. */
      lastDay: z.iso.date(),
      over: z.boolean(),
      /** The workspace whose own secret it is. */
      workspaceId: Id.nullable(),
      /** Where the next access that writes to a tracker is entered. */
      sends: z.strictObject({ projectKey: Display, trackerId: Id }).nullable(),
    }),
    defaults: { inApp: true, email: true },
  },
  // SRC-10: nothing was heard of a relay for an hour, to the person who looks after its connection and to the Owners
  'knowledge.relay_away': {
    category: 'security',
    owner: 'SRC-10',
    payload: z.strictObject({ connectionId: Id, name: Display, since: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
  },
  // WIS-5: an answer from a database that somebody ordered by the clock, to them alone (docs/cloud/data-questions.md). It holds numbers of the organisation, so its email is encrypted while it waits.
  'data.answer': {
    push: 'finished',
    category: 'agents',
    owner: 'WIS-5',
    payload: z.strictObject({
      pageId: Id, title: Display, connection: Display, value: NumberSaid.nullable(), unit: z.string().max(40).nullable(), period: Display.nullable(), askedAt: Moment, timeZone: z.string().max(100),
      change: z.strictObject({ percent: z.number().nullable(), value: NumberSaid, label: Display }).nullable(),
      /** Of an answer that is no single number: its first rows, and how many more there are. */
      rows: z.array(z.strictObject({ label: Display, value: NumberSaid.nullable() })).max(10), moreRows: Counted,
      check: z.enum(['same', 'differs', 'none']), second: NumberSaid.nullable(),
      /** A number that the company map has approved: it is not counted in a second way (USE-3). */
      isChecked: z.literal(true).optional(),
      /** The sources that only the second way asked (ACR-6). */
      checkedIn: z.array(z.string().max(300)).max(20).optional(),
      /** Only the rows that this person may see were counted (ACR-5). */
      ownRows: z.literal(true).optional(),
      /** ACR-6: the sources with their times and rows, and which rows found no partner in another one. */
      from: z.array(AnswerFrom).max(20).optional(),
      missing: z.array(AnswerMissing).max(20).optional(),
      notCounted: z.array(AnswerNotCounted).max(20).optional(),
      says: z.array(z.string().max(2_000)).max(20).optional(),
      /** USE-3: the first and the last of the rows that the sources do not have whole any more, and from when those numbers are. */
      older: z.strictObject({ labels: z.array(Display).min(1).max(2), at: Moment }).optional(),
      /** It was asked over the company map (USE-3): the subject of its email has no number. */
      ofMap: z.literal(true).optional(),
      /** What the answer goes by and that says something else since this person heard of it last. Said once. */
      changes: z.array(z.strictObject({ kind: z.string().max(40), title: z.string().max(400), became: z.string().max(40), number: z.number().int().nullable(), at: Moment, note: z.string().max(300).nullable() })).max(3).optional(), moreChanges: Counted.optional(),
    }),
    defaults: { inApp: true, email: true },
    sensitive: true,
  },
  // WIS-5: there is no such answer, with why: the database does not answer (`later`: it comes; `left_out`: it does not), it has no number, the question cannot be asked any more, or the order stopped.
  'data.answer_missing': {
    push: 'finished',
    category: 'agents',
    owner: 'WIS-5',
    payload: z.strictObject({ pageId: Id, title: Display, why: z.enum(['later', 'left_out', 'no_rows', 'no_value', 'failed', 'no_right', 'no_place']), message: z.string().max(500).nullable(), /** Which one of several sources is away (USE-3). */ source: Display.optional() }),
    defaults: { inApp: true, email: true },
  },
  // CMP-7: an entry of the company map that somebody uses gives other numbers now, or none any more (docs/cloud/company-map-versions.md). `title`: what it is called, `more`: how many others changed
  // as well, `places`: where this person uses them, `since` and `at`: the two versions that are compared.
  'company_map.changed': {
    category: 'agents',
    owner: 'CMP-7',
    payload: z.strictObject({
      kind: z.enum(COMPANY_MAP_KINDS), id: z.string().max(64), title: Display, became: z.enum(COMPANY_MAP_BECAME), more: Counted, places: z.array(Display).min(1).max(3), morePlaces: Counted,
      since: Moment.nullable(), at: Moment,
    }),
    defaults: { inApp: true, email: false },
  },
  // CMP-8: a source of the company map has changed (docs/cloud/company-map-changes.md), to whoever is responsible for the entries that rest on it: they give no answer any more (`stopped`), somebody
  // has to say whether they are still right (`asked`), or the source is as it was and one press lets them count again (`back`). `title` is the first entry, `more` how many others there are.
  'company_map.source_changed': {
    push: 'waits',
    category: 'agents',
    owner: 'CMP-8',
    // without a source it is a document of Knowledge, and its name is there for whoever may open it
    payload: z.strictObject({ source: z.string().min(1).max(100).nullable(), name: Display.nullable(), what: z.enum(['stopped', 'asked', 'back']), title: Display, more: Counted, reason: z.string().max(500) }),
    defaults: { inApp: true, email: true },
  },
  // CMP-8: somebody has put it right, to the same people without the one who did it
  'company_map.source_repaired': {
    category: 'agents',
    owner: 'CMP-8',
    payload: z.strictObject({ source: z.string().min(1).max(100).nullable(), name: Display.nullable(), title: Display, more: Counted, actorName: Display.nullable() }),
    defaults: { inApp: true, email: false },
  },
  // CMP-6: whoever wrote a note on a database or a term of Specs is asked whether it is still right, because the company map says something else. `entry`: where that stands, for those who may see it.
  'company_map.note_asked': {
    category: 'agents',
    owner: 'CMP-6',
    payload: z.strictObject({ word: Display, actorName: Display.nullable(), entry: EntryOfMap.nullable() }),
    defaults: { inApp: true, email: true },
  },
  // CMP-6: somebody decided which of the two is right. `isYours`: the note or the term is of this person; otherwise the entry is.
  'company_map.note_decided': {
    category: 'agents',
    owner: 'CMP-6',
    payload: z.strictObject({ word: Display, actorName: Display.nullable(), right: z.enum(COMPANY_NOTE_CHOICES), isYours: z.boolean(), entry: EntryOfMap }),
    defaults: { inApp: true, email: false },
  },
  // PRV-2: a new version of the company map, or another model, answers questions wrong that were right before, so it does not count (docs/cloud/company-map-quality.md). `worse`: how many of those that
  // this person sees. No question is named: what it asks and what comes out stand in no message.
  'company_map.worse': {
    push: 'waits',
    category: 'agents',
    owner: 'PRV-2',
    payload: z.strictObject({ what: z.enum(['version', 'model']), worse: Counted }),
    defaults: { inApp: true, email: true },
  },
  // DRF-5: somebody said that an answer about data is wrong, to whoever may approve in the map and ask its sources (docs/cloud/company-map-wrong-answers.md): the agent proposes a change (`found`), or it
  // found nothing and somebody has to look (`unsure`). Nothing of what people wrote is in it, nor the question.
  'company_map.wrong_found': {
    push: 'waits',
    category: 'agents',
    owner: 'DRF-5',
    payload: z.strictObject({ wrongId: z.uuid(), what: z.enum(['found', 'unsure']) }),
    defaults: { inApp: true, email: true },
  },
  // DRF-5: what became of it, to whoever said it: the map is better (`better`), the answer was right (`right`), or somebody said no (`refused`)
  'company_map.wrong_answered': {
    category: 'agents',
    owner: 'DRF-5',
    payload: z.strictObject({ wrongId: z.uuid(), what: z.enum(['better', 'right', 'refused']) }),
    defaults: { inApp: true, email: false },
  },
  // USE-6: a watched number of the company map is not as it should be (docs/cloud/company-map-watched-numbers.md). `by`: who watches it, null for that person themselves. Whoever may not ask for the
  // number hears only that and by whom: every field that says which number it is, or anything of its value, is null for them.
  'company_map.number_told': {
    push: 'finished',
    category: 'agents',
    owner: 'USE-6',
    payload: z.strictObject({
      watchId: Id, numberId: z.string().max(64).nullable(), title: Display.nullable(), by: Display.nullable(), is: z.enum(NUMBER_WATCH_IS), isStill: z.boolean(),
      value: NumberSaid.nullable(), unit: z.string().max(40).nullable(), limit: z.string().max(40).nullable(), before: NumberSaid.nullable(), change: z.string().max(100).nullable(),
      from: z.iso.date().nullable(), to: z.iso.date().nullable(), sources: z.array(Display).max(5), lookedAt: Moment, timeZone: z.string().max(100),
      /** ACR-6: so many rows have no partner in another source that it belongs beside the number. */
      missing: z.array(AnswerMissing).max(20).optional(),
      /** What the answer says beside the number, such as that its table ends before these days. */
      says: z.array(z.string().max(2_000)).max(20).optional(),
    }),
    defaults: { inApp: true, email: true },
    sensitive: true,
  },
  // USE-6: to whoever watches a number: it is not watched any more, with why (`no_right`: they may not ask for it, so it has no name here), or its sources give no answer for a longer time (`no_answer`: it goes on)
  'company_map.watch_stopped': {
    push: 'finished',
    category: 'agents',
    owner: 'USE-6',
    payload: z.strictObject({ watchId: Id, numberId: z.string().max(64).nullable(), title: Display.nullable(), why: z.enum(['no_right', 'not_there', 'meaning', 'own_rows', 'no_answer']), message: z.string().max(500).nullable() }),
    defaults: { inApp: true, email: true },
    // one source that is away, or one field that means something else, stops every number that is made with it
    batch: true,
  },
  // MCH-10: what an organisation's own machines need and nobody sees while the page is closed, to whoever looks after them. `more`: how many other machines have the same.
  'machine.away': {
    category: 'agents',
    owner: 'MCH-10',
    payload: z.strictObject({ ...MachineAndMore, since: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
  },
  'machine.disk_full': {
    category: 'agents',
    owner: 'MCH-10',
    payload: z.strictObject({ ...MachineAndMore, percent: z.number().int().min(0).max(100) }),
    defaults: { inApp: true, email: true },
  },
  'machine.outdated': {
    category: 'agents',
    owner: 'MCH-10',
    payload: z.strictObject({ ...MachineAndMore, version: Display }),
    defaults: { inApp: true, email: true },
  },
  // MCH-4: two builds of an environment failed one after the other, to whoever looks after environments. `used`: the version that new workspaces go on starting from.
  'environment.builds_failing': {
    category: 'agents',
    owner: 'MCH-4',
    payload: z.strictObject({ environmentId: Id, name: Display, number: z.number().int().min(1), used: z.number().int().min(1).nullable() }),
    defaults: { inApp: true, email: true },
  },
  // MCH-4: "Write it for me" is over, to the person who asked. `pullRequest`: its number; null: the agent gave up, and the page says why.
  'environment.proposal_ended': {
    category: 'agents',
    owner: 'MCH-4',
    payload: z.strictObject({ proposalId: Id, name: Display, pullRequest: z.number().int().min(1).nullable() }),
    defaults: { inApp: true, email: false },
  },
  // SGN-9: somebody passed things on to the recipient (`passed`), asks them to look after a connection, which waits for
  // their yes (`asked`), or the one they asked said no (`declined`, with the connection's name: they asked for it by name).
  'handover.passed_on': {
    category: 'specs',
    owner: 'SGN-9',
    payload: HandoverPayload.extend({ kind: z.enum(['passed', 'asked', 'declined']), actorName: Display.nullable(), connectionName: Display.optional() }),
    defaults: { inApp: true, email: true },
  },
  // SAG-03 (#1308): a version of a skill in the organisation's Skills Library waits for a review: to the Owners and Admins.
  'skills.version.waits': {
    push: 'waits',
    category: 'organization',
    owner: 'SAG-03',
    payload: SkillVersionPayload,
    defaults: { inApp: true, email: true },
  },
  // SAG-03 (#1308): somebody else approved or rejected it: to whoever published it.
  'skills.version.decided': {
    category: 'organization',
    owner: 'SAG-03',
    payload: SkillVersionPayload.extend({ decision: z.enum(['approved', 'rejected']) }),
    defaults: { inApp: true, email: false },
  },
  // CTL-14: new versions of plugins wait for somebody to take them over, the place of one cannot be read, or a workspace cannot use one: to whoever may change the rules.
  'plugins.version.waits': {
    push: 'waits',
    category: 'security',
    owner: 'CTL-14',
    payload: z.strictObject({ pluginId: z.uuid(), name: z.string().max(64), version: z.string().max(100).nullable(), more: z.number().int().min(0), marketplace: z.string().max(200).nullable() }),
    defaults: { inApp: true, email: true },
  },
  'plugins.place.problem': {
    category: 'security',
    owner: 'CTL-14',
    payload: z.strictObject({ name: z.string().max(200), isMarketplace: z.boolean(), problem: z.enum(['not_read', 'gone', 'refused']) }),
    defaults: { inApp: true, email: false },
  },
  'plugins.trouble': {
    category: 'security',
    owner: 'CTL-14',
    payload: z.strictObject({ pluginId: z.uuid(), name: z.string().max(64), what: z.enum(PLUGIN_TROUBLES), workspaceId: z.uuid(), workspace: z.string().max(200) }),
    defaults: { inApp: true, email: true },
  },
  // STU-8 (#1580): somebody asked for a release of a project of Studio: to everybody who may approve exactly this one.
  'studio.release.waits': {
    push: 'waits',
    category: 'agents',
    owner: 'STU-8',
    payload: StudioReleasePayload,
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // STU-8 (#1580): what became of a release: to whoever asked for it, and to whoever approved or signed one that somebody
  // else refuses or takes back. Batched: the approval and the signature often come within a minute.
  'studio.release.decided': {
    category: 'agents',
    owner: 'STU-8',
    payload: StudioReleasePayload.extend({ what: z.enum(['approved', 'refused', 'signed', 'taken_back']) }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: ofStudioProject,
  },
  // BLD-9 (#2208): somebody brings a branch of a project into another one, and it waits for a yes: to everybody whose yes it needs.
  'studio.promotion.waits': {
    push: 'waits',
    category: 'agents',
    owner: 'BLD-9',
    payload: StudioPromotionPayload,
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // BLD-9 (#2208): what became of it: to whoever asked for it, and to whoever said yes when it ended or somebody brought it back. No name: it happened
  // at the host. Batched: the yes and the merge often come within a minute.
  'studio.promotion.decided': {
    category: 'agents',
    owner: 'BLD-9',
    payload: StudioPromotionPayload.extend({ what: z.enum(['yes', 'no', 'came_in', 'closed', 'withdrawn', 'undone']) }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: ofStudioProject,
  },
  // ORG-1: an Owner or Admin let themselves into a project of Studio that was shut to them: to the people who manage it. The reason that
  // they gave is read on the project's members page.
  'studio.access.let_in': {
    push: 'named',
    category: 'agents',
    owner: 'ORG-1',
    payload: z.strictObject({ projectId: Id, name: Display, actorName: Display.nullable(), may: z.enum(STUDIO_PROJECT_RIGHTS) }),
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // ORG-4: somebody asks that a project of Studio, or a part of it, is unlocked: to whoever locked it. Their words are read on the project's
  // members page.
  'studio.lock.asked': {
    push: 'waits',
    category: 'agents',
    owner: 'ORG-4',
    payload: z.strictObject({ projectId: Id, name: Display, actorName: Display.nullable(), part: z.enum(STUDIO_LOCK_PARTS) }),
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // ORG-4: it was unlocked: to those who asked for that, and to whoever had locked it.
  'studio.lock.ended': {
    category: 'agents',
    owner: 'ORG-4',
    payload: z.strictObject({ projectId: Id, name: Display, actorName: Display.nullable(), part: z.enum(STUDIO_LOCK_PARTS) }),
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // FLW-8 (#2069): a note on a picture of a project, or an answer to one, names the recipient. Never its words: they are read beside the
  // picture. Batched: several notes are often written at one sitting.
  'studio.note.named': {
    push: 'named',
    category: 'agents',
    owner: 'FLW-8',
    payload: z.strictObject({ projectId: Id, noteId: z.string().max(PACKAGE_LIMITS.id), name: Display, actorName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: ofStudioProject,
  },
  // DAT-6 (#2008): an answer out of a number or a table was not right: to whoever answers for its meaning, or where nobody does, to those who may approve
  // it. Never the question or what somebody wrote about it: they are read beside the entry. Batched: whoever tries an agent often says it of several.
  'studio.answer.not_right': {
    category: 'agents',
    owner: 'DAT-6',
    payload: z.strictObject({ projectId: Id, name: Display, actorName: Display.nullable(), what: z.enum(STUDIO_NOT_RIGHT), kind: z.enum(['number', 'object']), entryId: z.string().max(PACKAGE_LIMITS.id), entryTitle: Display }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: ofStudioProject,
  },
  // SAF-1 (#2033): a version of the organisation's content rules waits: to everybody who may approve it and wrote nothing in it. Never a word of a rule.
  'studio.rules.waits': {
    push: 'waits',
    category: 'agents',
    owner: 'SAF-1',
    payload: StudioRulesPayload,
    defaults: { inApp: true, email: true },
  },
  // SAF-1 (#2033): what became of it: to everybody who wrote in it, to whoever asked for the approval, and to whoever gave it. Batched: the approval and
  // the signature often come within a minute.
  'studio.rules.decided': {
    category: 'agents',
    owner: 'SAF-1',
    payload: StudioRulesPayload.extend({ what: z.enum(['approved', 'refused', 'signed']) }),
    defaults: { inApp: true, email: true },
    batch: true,
  },
  // #2215: a version of a skill, a decision table or a project for the app store waits for a second person: to everybody who may approve it and wrote
  // nothing in it. Once a day for each, however often it is changed, and once for all that came in together.
  'studio.library.waits': {
    push: 'waits',
    category: 'agents',
    owner: 'LIB-2',
    payload: StudioLibraryPayload,
    defaults: { inApp: true, email: true },
  },
  // #2215: what became of it: to everybody who wrote in it. The reason of a no is read on its page. Batched: several are often decided at one sitting.
  'studio.library.decided': {
    category: 'agents',
    owner: 'LIB-2',
    payload: StudioLibraryPayload.extend({ decision: z.enum(['approved', 'refused']) }),
    defaults: { inApp: true, email: true },
    batch: true,
  },
  // #2215: somebody proposes cases of a set as tests of the project, or a judge of it for the library: to everybody who may decide that and sees the project.
  'studio.proposal.waits': {
    push: 'waits',
    category: 'agents',
    owner: 'EVA-4',
    payload: StudioProposedPayload,
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // #2215: what became of it: to whoever proposed it, as long as they see the project.
  'studio.proposal.decided': {
    category: 'agents',
    owner: 'EVA-4',
    payload: StudioProposedPayload.extend({ decision: z.enum(['approved', 'refused']) }),
    defaults: { inApp: true, email: true },
    batch: true,
    resource: ofStudioProject,
  },
  // LIB-1 (#2076): somebody who answered for agents left: to the Owners and Admins, once. How many agents, never which ones.
  'studio.agents.nobody': {
    category: 'agents',
    owner: 'LIB-1',
    payload: z.strictObject({ personName: Display.nullable(), count: z.number().int().positive() }),
    defaults: { inApp: true, email: true },
    // the company's directory takes many people out at once (#2215)
    batch: true,
  },
  // ORG-3 (#2055): the last administrator of a unit left or gave it up: to those who look after what is above it, once.
  'studio.unit.no_administrator': {
    category: 'agents',
    owner: 'ORG-3',
    payload: z.strictObject({ unitId: Id, name: Display, personName: Display.nullable() }),
    defaults: { inApp: true, email: true },
    batch: true,
  },
  // RDY-1 (#2127): Nexgile opened a new part of Studio for which somebody had asked: to them, or to the Owners and Admins when they are gone, once.
  'studio.part.opened': {
    category: 'agents',
    owner: 'RDY-1',
    payload: z.strictObject({ part: z.enum(STUDIO_GAPS_GROUPS), name: Display }),
    defaults: { inApp: true, email: true },
  },
  // HST-1 (#2085): the trial of the organisation ends in three days, and everything in it is deleted: to whoever asked for it, and to the Owners and Admins, once.
  'studio.trial.ends': {
    category: 'agents',
    owner: 'HST-1',
    payload: z.strictObject({ trialId: Id, endsAt: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
  },
  // RDY-6 (#2132): something about the hosted Runtime of the organisation waits for a person: to the Owners and Admins, and to whoever ordered it, once each time.
  'studio.hosted.needs_you': {
    push: 'waits',
    category: 'agents',
    owner: 'RDY-6',
    payload: z.strictObject({ hostedId: Id, why: z.enum([...STUDIO_HOSTED_PROBLEMS, ...STUDIO_HOSTED_STOPS, 'certificate']) }),
    defaults: { inApp: true, email: true },
  },
  // RDY-6 (#2132): the export of the hosted Runtime can be downloaded, until everything is deleted: to the same people, once.
  'studio.hosted.export_ready': {
    category: 'agents',
    owner: 'RDY-6',
    payload: z.strictObject({ hostedId: Id, deletesAt: z.iso.datetime({ offset: true }) }),
    defaults: { inApp: true, email: true },
  },
  // RDY-8 (#2134): the hosted Runtime is not there, and it is there again: to the Owners and Admins, once each. `until` is null at the beginning.
  'studio.hosted.break': {
    category: 'agents',
    owner: 'RDY-8',
    payload: z.strictObject({ hostedId: Id, breakId: Id, from: Moment, until: Moment.nullable(), minutes: Counted }),
    defaults: { inApp: true, email: true },
  },
  // RDY-8 (#2134): the same, and planned work, to the address that the customer gave for it. It names the Runtime by its address. `test`: somebody tried the address.
  'studio.hosted.elsewhere': {
    category: 'agents',
    owner: 'RDY-8',
    payload: z.strictObject({ runtime: Display, what: z.enum(['began', 'ended', 'planned', 'test']), from: Moment, until: Moment.nullable(), minutes: Counted }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
  },
  // RDY-8 (#2134): work on the hosted Runtime is announced, at least three days before: to the Owners and Admins.
  'studio.hosted.planned': {
    category: 'agents',
    owner: 'RDY-8',
    payload: z.strictObject({ hostedId: Id, from: Moment, until: Moment }),
    defaults: { inApp: true, email: true },
  },
  // RDY-8 (#2134): the hosted Runtime has used 80 or 100 percent of one of its limits: to the Owners.
  'studio.hosted.limit': {
    push: 'budget',
    category: 'agents',
    owner: 'RDY-8',
    payload: z.strictObject({ hostedId: Id, what: z.enum(STUDIO_HOSTED_USES), level: z.union([z.literal(80), z.literal(100)]) }),
    defaults: { inApp: true, email: true },
  },
  // RDY-8 (#2134): the person of the support can look inside now, or does not any more: to the Owner who asked for it.
  'studio.hosted.help': {
    category: 'agents',
    owner: 'RDY-8',
    payload: z.strictObject({ hostedId: Id, doorId: Id, name: Display, what: z.enum(['open', 'refused', 'unanswered', 'ended']), until: Moment.nullable() }),
    defaults: { inApp: true, email: true },
  },
  // RDY-8 (#2134): to the person of the support of Nexgile: they can look into this hosted Runtime now. They need not be a member there.
  'studio.hosted.help_open': {
    category: 'agents',
    owner: 'RDY-8',
    payload: z.strictObject({ organization: Display, until: Moment }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
  },
  // RDY-7 (#2133): the hosted Runtime gets another version, or got one, or keeps the one of before: to the Owners and Admins.
  'studio.hosted.update': {
    category: 'agents',
    owner: 'RDY-7',
    payload: z.strictObject({ hostedId: Id, what: z.enum(['planned', 'security', 'done', 'kept']), version: Display, at: Moment }),
    defaults: { inApp: true, email: true },
  },
  // RDY-7 (#2133): somebody wants a moment of before back and a second person has to say yes; the copy can be looked at; it took the place of the Runtime; it could not be made; nobody said yes; or the Runtime
  // lost its volume and came back by itself: to the Owners and Admins. `moment` is null when it is not known.
  'studio.hosted.restore': {
    category: 'agents',
    owner: 'RDY-7',
    payload: z.strictObject({ hostedId: Id, what: z.enum(['asked', 'ready', 'used', 'failed', 'unanswered', 'came_back']), name: Display.nullable(), moment: Moment.nullable() }),
    defaults: { inApp: true, email: true },
  },
  // RDY-7 (#2133): everything of the hosted Runtime, which goes on, is in one file: to the Owners and Admins.
  'studio.hosted.takeaway': {
    category: 'agents',
    owner: 'RDY-7',
    payload: z.strictObject({ hostedId: Id, deletesAt: Moment }),
    defaults: { inApp: true, email: true },
  },
  // RDY-7 (#2133): to the operators of Nexgile: the copies, a restore or a new version of a hosted Runtime needs them. They need not be members there. `problem` and `version` are words of ours.
  'studio.hosted.operators': {
    category: 'agents',
    owner: 'RDY-7',
    payload: z.strictObject({
      organization: Display, region: z.string().max(16), what: z.enum(['not_copied', 'no_whole_copy', 'not_whole', 'not_restored', 'lost', 'lost_for_good', 'falls_over', 'not_updated', 'work_lost']), problem: z.string().max(60).nullable(),
      version: Display.nullable(),
    }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
  },
  // LIB-4 (#2079): what somebody at Nexgile did with a project that the organisation gives to others: to whoever sent it, and when it was taken down also to the Owners and Admins. The reason is read on
  // its page.
  'studio.given.decided': {
    category: 'agents',
    owner: 'LIB-4',
    payload: z.strictObject({ givenId: Id, name: Display, number: z.number().int().positive(), what: z.enum(['approved', 'refused', 'taken_down']) }),
    defaults: { inApp: true, email: true },
  },
  // LIB-4 (#2079): the project from which one here was made was taken back: to the people who manage that one. It stays as it is.
  'studio.given.ended': {
    category: 'agents',
    owner: 'LIB-4',
    payload: z.strictObject({ projectId: Id, name: Display, from: Display }),
    defaults: { inApp: true, email: true },
    resource: ofStudioProject,
  },
  // LIB-4 (#2079): somebody at Nexgile answered what the recipient had reported. The answer is read on the page.
  'studio.given.answered': {
    category: 'agents',
    owner: 'LIB-4',
    payload: z.strictObject({ givenId: Id, name: Display }),
    defaults: { inApp: true, email: true },
  },
  // LIB-4 (#2079): something waits for the people at Nexgile who check projects for other organisations: to each address of STUDIO_GIVEN_CHECKERS, who need not belong to the organisation. `maker`: the
  // organisation that gives the project, and never the one from which a report came.
  'studio.given.waits': {
    category: 'agents',
    owner: 'LIB-4',
    payload: z.strictObject({ what: z.enum(['sent', 'reported']), name: Display, maker: Display }),
    defaults: { inApp: false, email: true },
    mandatory: true,
    allowExternalRecipient: true,
  },
  // OBS-5 (#2051): each Monday, what the agents of all Runtimes did in the week before, for those who want it. Counts only, of what the reader may see.
  'studio.all_runtimes.weekly': {
    category: 'agents',
    owner: 'OBS-5',
    payload: z.strictObject({
      from: z.iso.date(), to: z.iso.date(), runtimes: z.number().int().positive(), notReached: Counted,
      // null: no Runtime says it
      runs: Counted.nullable(), runsBefore: Counted.nullable(), failed: Counted.nullable(), costUsd: Dollars.nullable(), costBefore: Dollars.nullable(),
      /** Areas that do not say one of the three. */
      without: Counted, nobody: Counted, behind: Counted,
    }),
    defaults: { inApp: false, email: false },
  },
  // EVA-8 (#2193): a critical finding is new, came back, or became critical: at once, to whoever looks after it.
  'studio.finding.critical': { category: 'agents', owner: 'EVA-8', payload: StudioFindingNewsPayload, defaults: { inApp: true, email: true }, resource: ofStudioProject },
  // EVA-8 (#2193): any other finding came back after somebody had repaired it.
  'studio.finding.back': { category: 'agents', owner: 'EVA-8', payload: StudioFindingNewsPayload, defaults: { inApp: true, email: true }, resource: ofStudioProject },
  // EVA-8 (#2193): somebody gave a finding to the recipient. Batched: whoever goes through a list gives several at one sitting.
  'studio.finding.given': {
    category: 'agents', owner: 'EVA-8', payload: StudioFindingPayload.extend({ until: z.iso.date().nullable(), actorName: Display.nullable() }), defaults: { inApp: true, email: true }, batch: true, resource: ofStudioProject,
  },
  // EVA-8 (#2193): new findings, proposals that wait and days that are over, once a day or once a week in one message, however many agents somebody looks after.
  'studio.findings.digest': {
    category: 'agents',
    owner: 'EVA-8',
    payload: z.strictObject({
      every: z.enum(['day', 'week']), ofAll: z.boolean(), fresh: Counted, back: Counted, proposals: Counted, needs: Counted, late: Counted,
      /** The worst first, with their findings that wait. */
      agents: z.array(z.strictObject({ name: Display, agent: Display.nullable(), open: Counted, worst: z.enum(STUDIO_SEVERITIES) })).max(10), moreAgents: Counted, moreOpen: Counted,
    }),
    defaults: { inApp: false, email: true },
  },
} as const satisfies Record<string, NotificationTypeSpec>

export type NotificationType = keyof typeof NOTIFICATION_TYPES
export type NotificationPayload<T extends NotificationType> = z.infer<(typeof NOTIFICATION_TYPES)[T]['payload']>

export const NOTIFICATION_TYPE_NAME = /^[a-z_]+(\.[a-z_]+)+$/

export function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === 'string' && Object.hasOwn(NOTIFICATION_TYPES, value)
}

export function notificationTypeSpec(type: NotificationType): NotificationTypeSpec {
  return NOTIFICATION_TYPES[type] as NotificationTypeSpec
}

/**
 * What a kept notification holds, for what is sent a moment or a night later. It may have been made by a later release, while one follows another or before one was
 * taken back: a field that this release does not know is left out, so that the message goes out as this one words it instead of not at all.
 */
export function keptPayload<T extends NotificationType>(type: T, data: unknown): NotificationPayload<T> {
  const { result } = parseNewer<z.ZodType>(NOTIFICATION_TYPES[type].payload, structuredClone(data))
  if (!result.success) throw result.error
  return result.data as NotificationPayload<T>
}

/** The `en.json` key of a type's in-app title. */
export const titleKey = (type: string) => `web.notifications.types.${type}.title`

/** What clients may know of a type (WEB-15): `NOTIFICATION_TYPES_PUBLIC` in platform-client is generated from this. */
export interface PublicNotificationType {
  type: string
  category: NotificationCategory
  defaults: { inApp: boolean; email: boolean }
  mandatory: boolean
  titleKey: string
  push?: PushKind
}

export function publicNotificationTypes(): PublicNotificationType[] {
  return Object.entries(NOTIFICATION_TYPES).map(([type, raw]) => {
    const spec = raw as NotificationTypeSpec
    return { type, category: spec.category, defaults: { ...spec.defaults }, mandatory: spec.mandatory === true, titleKey: titleKey(type), ...(spec.push ? { push: spec.push } : {}) }
  })
}
