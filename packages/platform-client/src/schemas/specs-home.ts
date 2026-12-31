/**
 * The project home (ACC-3 step 1): what waits for the person who opened a project, and the prompts the project's state
 * suggests to start work with the agent.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/home    specs.projects.home    specs.project.view (session)
 *
 * `needsAttention` holds one list per kind, each its count and its first {@link PROJECT_HOME_LIMITS.items} entries,
 * with what the web needs for a link. Every list is read with the person's rights on the project:
 * - `approvals`: open review requests of a phase (SPC-07) that ask this person, who may still approve it and has not;
 * - `suggestions`: documents with pending suggestions of other people (SPC-04), for people who may decide them;
 * - `comments`: documents with comment threads this person started, wrote in or was mentioned in that someone else
 *   wrote in since they last opened them (SPC-05's unread mark);
 * - `statusProposals`: open proposals of **Check against code** (SAG-08), for people who may change work items;
 * - `blockedItems`: work items assigned to this person whose status is Blocked (SPC-10);
 * - `automationCalls` (AUTO-3): calls of the project's automations that wait for a person (a tool set to Confirm,
 *   AUTO-1.2), for the people who may decide them: the run's run-as person, and the project's Admins and Owners;
 * - `urgentFixes` (IMP-5): urgent fixes whose spec is owed since before today, for people who may change work items;
 * - `ruleChecks` (RUL-3): the queue of rules that wait for this person's word, as one entry, for people who may suggest.
 * - `contractClauses` (SCP-2): clauses of a contract this person looks after that are due within 14 days, or were, and are
 *   not delivered;
 * - `questionSets` (SCP-6): sets of questions of this project that wait for this person's answers, the first last day first.
 *
 * `prompts` are the ids of {@link PROJECT_HOME_PROMPTS} that apply to the project now and that the person's role may
 * act on, in that order; the web turns each into a chip that fills the agent's question box (nothing runs until the
 * person sends it). Another organisation's project, or one the person cannot view, answers 404.
 *
 * `checklist` (ACC-4) holds the five steps of {@link PROJECT_CHECKLIST_STEPS}, in that order, each done or not from the
 * project's state now; it is empty for people who may not create specs (viewers), who cannot act on it.
 *
 * `areas` (RPL-4): for a product that is partly built and partly new, the next step of each area Get started asked about,
 * until it is done or dismissed, and the areas nobody decided about yet; null when Get started saved none, and for people
 * who may not suggest.
 *
 * PUT /api/v1/orgs/:orgId/spec-projects/:projectId/area-steps   specs.projects.areaStep   specs.document.edit (session)
 * dismisses an area's step for the project, or takes that back; 404 when the area is gone or has another answer now.
 *
 * `stages` (SHL-2) are the five numbers of the home: how much is written, agreed, done,
 * tested and said ({@link ProjectStages}), counted over what the person may see.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/stages/:stage   specs.projects.stage   specs.project.view (session)
 * is the list behind the numbers of the requirements, the designs and the tests; the work items and the feedback have lists of
 * their own. It reads the same rows as the number, so a number and its list never differ.
 *
 * `waits` (SHL-3) is everything that waits for the person as one list, the heaviest first: its
 * first five entries and how many there are ({@link ProjectWaits}). The server puts them in order, so that every client and the
 * agent have the same one.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/waits                     specs.projects.waits    specs.project.view (session)
 * is the whole list, by kind, or what the person put off until tomorrow.
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/waits/:kind/:id           specs.projects.wait     specs.project.view (session)
 * says whether an entry still waits, and else who did it.
 * PUT /api/v1/orgs/:orgId/spec-projects/:projectId/waits/:kind/:id/put-off   specs.projects.putOff   specs.project.view (session)
 * is "Not today"; 404 for what does not wait for the person.
 *
 * `agentsAtWork` (SHL-4) is what agents do in the project now: `specs-agents-at-work.ts`, with its
 * route `specs.projects.agentsAtWork`.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/opened   specs.projects.opened   specs.project.view (session)
 * says of the documents and work items that a browser remembers as opened last what they are now and why they matter to the person
 * (SHL-4). The list itself stays in the browser. What is gone, or hidden from the person, is not in the answer.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/menu-counts   specs.projects.menuCounts   specs.project.view (session)
 * are the numbers in the side menu (SHL-1, {@link ProjectMenuCounts}), which stands on every page of the project.
 *
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/first-steps   specs.projects.firstSteps   specs.project.view (session)
 * are the six steps to the first change that is built (HLP-1, {@link ProjectFirstSteps}), which stand beside every page of the
 * project until they are done. `checklist` above keeps its five steps for the pages that know no others.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, NAME_CURSOR_CHARS, Timestamp } from './common.ts'
import { AgentsAtWork, AgentsAtWorkQuery } from './specs-agents-at-work.ts'
import { RecoveryWriting } from './specs-recovery-work.ts'
import { SPEC_DOCUMENT_NAME_CHARS, SpecDocumentKindSchema } from './specs.ts'
import { SpecPhaseSchema } from './specs-approvals.ts'
import { WORK_ITEM_LIMITS, WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES } from './specs-work-items.ts'
import { FINDING_KINDS } from './specs-comments.ts'
import { OLD_SYSTEM_STEPS } from './specs-old-system.ts'
import { OPEN_POINT_KINDS } from './specs-open-point-kinds.ts'
import { DIFFERENCE_PLACE_KINDS } from './specs-differences.ts'
import { RuleCertaintyCounts } from './specs-feature-rules.ts'
import { LearningSeen, SKILL_PROPOSAL_KINDS } from './specs-skill-proposals.ts'
import { ProjectDepth } from './specs-page-depth.ts'
import { SourceCounts } from './specs-sources.ts'
import { PROJECT_STAGE_LISTS, UNTAKEN_ITEM_STATUSES, type PageAlertKind, type ProjectStageList } from './names-in-addresses.ts'
import { TimeZone } from './workspaces.ts'

export const PROJECT_HOME_LIMITS = {
  /** Entries of each needs-attention list (the count says how many there are). */
  items: 10,
  /** Prompt chips at most. */
  prompts: 6,
  /** The newest specs whose traceability `uncovered_criteria` reads (each is a checks run, cached per revision). */
  traceSpecs: 5,
  /** The newest specs with approved requirements whose design `requirements_without_design` reads. */
  designSpecs: 20,
  /** The newest specs whose requirements (or bug report) the checklist's `first_feature` reads. */
  featureSpecs: 20,
  /** RPL-4: the areas of a product partly built, partly new (`WORKFLOW_STATE_LIMITS.productAreas`), and the folders each step names. */
  areas: 15,
  areaPaths: 5,
  /** SHL-2: rows of a page of the list behind a number, and the days that "this week" has. */
  stageRows: 100,
  stageDays: 7,
  /** SHL-3: the entries of "Waits for you" on the home, and of a page of the whole list. */
  waits: 5,
  waitRows: 100,
  /** The days for which a question of the agent in a chat of the person's own waits there: longer than a holiday. */
  chatQuestionDays: 35,
  /** The days for which pages that the agent wrote in a chat of theirs or in a long run of theirs, and that nobody took over, wait there. */
  writtenPageDays: 35,
  /** Pages of a long run whose report is read for the home, when no flag is open in them: reading it takes about 3 ms for each page. */
  reportPages: 150,
  /** SHL-4: the documents, and the work items, that one question about the last opened ones may name. */
  opened: 10,
  /** QAL: with fewer things opened than this the answer says where to begin: so many documents of each kind, and so many names. */
  beginsBelow: 3,
  begin: 2,
  beginPeople: 3,
} as const

/**
 * The prompt chips, in the order they show:
 * - `write_product_overview`: none of the project's product or steering documents holds text of its own yet (a new
 *   project, or only the starter documents with their headings and hints);
 * - `first_spec`: the project has no spec;
 * - `connect_repository`: no repository is connected (only for people who may connect one);
 * - `items_without_phase`: the project has phases and open work items in none of them;
 * - `requirements_without_design`: a spec whose requirements (or bug report) are approved has a design document with no
 *   text of its own;
 * - `uncovered_criteria`: one of the newest specs with tasks has acceptance criteria no task names (SPC-08's
 *   traceability).
 * The first, fourth, fifth and sixth need the rights to change what they are about (editors and up); `first_spec`
 * needs `spec.create`.
 */
export const PROJECT_HOME_PROMPTS = ['write_product_overview', 'first_spec', 'connect_repository', 'items_without_phase', 'requirements_without_design', 'uncovered_criteria'] as const
export type ProjectHomePrompt = (typeof PROJECT_HOME_PROMPTS)[number]
export const ProjectHomePromptSchema = z.enum(PROJECT_HOME_PROMPTS)

/** A document of an entry, with what its link needs (the same fields as an Ask the agent change's document). */
const HomeDocumentFields = {
  documentId: Id,
  /** The spec, its slug and name; null for a project document (product, steering, system design, feature, skill). */
  specId: Id.nullable(),
  specSlug: z.string().max(200).nullable(),
  specName: z.string().max(200).nullable(),
  kind: SpecDocumentKindSchema,
  /** A project document's name (its file); null for a spec's document. */
  name: z.string().max(SPEC_DOCUMENT_NAME_CHARS).nullable(),
  title: z.string().max(200),
}

export const ProjectHomeApproval = z.strictObject({
  requestId: Id,
  specId: Id,
  specSlug: z.string().max(200),
  specName: z.string().max(200),
  phase: SpecPhaseSchema,
  /** The phase's document (the link opens it). */
  documentId: Id,
  requestedAt: Timestamp,
  /** Who asked; null when their account is gone. */
  requestedByName: z.string().max(200).nullable(),
  /** SGN-8: the person was asked, not the caller, who stands in for them. */
  standsInFor: z.strictObject({ userId: Id, displayName: z.string().max(200).nullable() }).optional(),
})
export type ProjectHomeApproval = z.infer<typeof ProjectHomeApproval>

export const ProjectHomeSuggestions = z.strictObject({
  ...HomeDocumentFields,
  /** Pending suggestions of other people in the document. */
  pending: z.number().int().min(1),
  /** When the newest of them was made. */
  latestAt: Timestamp,
})
export type ProjectHomeSuggestions = z.infer<typeof ProjectHomeSuggestions>

export const ProjectHomeComments = z.strictObject({
  ...HomeDocumentFields,
  /** Threads of the person's with comments they have not seen. */
  threads: z.number().int().min(1),
  /** The thread with the newest unseen comment (the link opens it). */
  threadId: Id,
  latestAt: Timestamp,
})
export type ProjectHomeComments = z.infer<typeof ProjectHomeComments>

export const ProjectHomeStatusProposal = z.strictObject({
  proposalId: Id,
  jobId: Id,
  workItemId: Id,
  /** The work item's key, such as `NEX-12`. */
  key: z.string().max(40),
  title: z.string().max(300),
  /** `done`: the check found it done; `partial`: partly done (shown, never accepted). */
  verdict: z.enum(['done', 'partial']),
  createdAt: Timestamp,
})
export type ProjectHomeStatusProposal = z.infer<typeof ProjectHomeStatusProposal>

/** AUTO-3: an automation's call that waits for this person's approval (the link opens its run). */
export const ProjectHomeAutomationCall = z.strictObject({
  callId: Id,
  runId: Id,
  automationId: Id,
  automationName: z.string().max(200),
  /** The Specs tool it waits to call (`suggest_spec_change`). */
  tool: z.string().max(64),
  /** The run is a Test run. */
  test: z.boolean(),
  createdAt: Timestamp,
  /** When it stops waiting (`AUTOMATION_LIMITS.pendingCallDays` after it was made). */
  expiresAt: Timestamp,
})
export type ProjectHomeAutomationCall = z.infer<typeof ProjectHomeAutomationCall>

/** IMP-5: an urgent fix whose spec is overdue (the link opens the fix). */
export const ProjectHomeUrgentFix = z.strictObject({
  fixId: Id,
  text: z.string().max(300),
  /** The key of the bug made for it; null once it is deleted. */
  workItemKey: z.string().max(40).nullable(),
  /** Who owes the spec; null when their account is gone. */
  ownerName: z.string().max(200).nullable(),
  /** `YYYY-MM-DD`. */
  dueOn: z.iso.date(),
})
export type ProjectHomeUrgentFix = z.infer<typeof ProjectHomeUrgentFix>

/** RUL-3: the rules sent to this person that wait for their answer (the link opens the queue). */
export const ProjectHomeRuleChecks = z.strictObject({
  waiting: z.number().int().min(1),
  /** The newest of them: when it was sent, and by whom (null when their account is gone). */
  sentAt: Timestamp,
  sentByName: z.string().max(200).nullable(),
})
export type ProjectHomeRuleChecks = z.infer<typeof ProjectHomeRuleChecks>

export const ProjectHomeBlockedItem = z.strictObject({
  workItemId: Id,
  key: z.string().max(40),
  title: z.string().max(300),
  /** Why it is blocked, as written (at most 2,000 characters). */
  blockedReason: z.string().max(2000),
  updatedAt: Timestamp,
})
export type ProjectHomeBlockedItem = z.infer<typeof ProjectHomeBlockedItem>

/** RUL-5: what an agent asks this person, as one entry: questions that wait, and sentences made of their answers to read. */
export const ProjectHomeExpertQuestions = z.strictObject({
  waiting: z.number().int().min(0),
  toRead: z.number().int().min(0),
  sentAt: Timestamp,
  sentByName: z.string().max(200).nullable(),
})
export type ProjectHomeExpertQuestions = z.infer<typeof ProjectHomeExpertQuestions>

/**
 * ACC-4's getting-started steps, in the order they show:
 * - `knowledge`: a knowledge file or note of the project is in (processing or ready);
 * - `repository`: a repository is connected;
 * - `first_feature`: a spec's requirements (or bug report) hold text of their own with no template placeholder left,
 *   or are approved, or GRN-1's Get started workflow finished;
 * - `work_items`: the project has a work item;
 * - `coding_agent`: a coding agent's call of a Specs MCP tool on the project succeeded.
 */
export const PROJECT_CHECKLIST_STEPS = ['knowledge', 'repository', 'first_feature', 'work_items', 'coding_agent'] as const
export type ProjectChecklistStep = (typeof PROJECT_CHECKLIST_STEPS)[number]

export const ProjectChecklistItem = z.strictObject({ step: z.enum(PROJECT_CHECKLIST_STEPS), done: z.boolean() })
export type ProjectChecklistItem = z.infer<typeof ProjectChecklistItem>

/**
 * RPL-4: what happens with an area that has a next step, as the person answered: it stays (its documents are written from
 * its code), it is being replaced (what the old one does is listed, to keep, change or drop), or it is new (its first
 * spec).
 */
export const PROJECT_AREA_ANSWERS = ['stays', 'replaced', 'new'] as const
export const ProjectAreaStep = z.strictObject({
  /** The area's name, as the person says it. */
  name: z.string().min(1).max(200),
  answer: z.enum(PROJECT_AREA_ANSWERS),
  /** The first of its folders or files in the connected repositories. */
  paths: z.array(z.string().max(300)).max(PROJECT_HOME_LIMITS.areaPaths),
  /** Its folder in the feature tree (a feature document), once it exists. */
  folder: z.strictObject({ name: z.string().max(64), title: z.string().max(1000) }).nullable(),
  /** `replaced`: what the old one does is listed (its folder holds features), so a parity plan can compare it (RPL-1). */
  listed: z.boolean(),
})
export type ProjectAreaStep = z.infer<typeof ProjectAreaStep>

export const ProjectAreas = z.strictObject({
  steps: z.array(ProjectAreaStep).max(PROJECT_HOME_LIMITS.areas),
  /** The areas the person did not know about yet. */
  undecided: z.array(z.string().max(200)).max(PROJECT_HOME_LIMITS.areas),
})
export type ProjectAreas = z.infer<typeof ProjectAreas>

export const ProjectAreaStepBody = z.strictObject({
  area: z.string().min(1).max(200),
  answer: z.enum(PROJECT_AREA_ANSWERS),
  dismissed: z.boolean(),
})

export const ProjectHomeContractClause = z.strictObject({
  demandId: Id,
  listId: Id,
  listName: z.string().max(200),
  number: z.string().max(60).nullable(),
  /** What is delivered, or how the clause begins. */
  text: z.string().max(1_000),
  dueOn: z.iso.date(),
  delivery: z.enum(['not_started', 'in_work']),
})
export type ProjectHomeContractClause = z.infer<typeof ProjectHomeContractClause>

export const ProjectHomeQuestionSet = z.strictObject({
  setId: Id,
  title: z.string().max(200),
  /** How many of its questions wait for the person. */
  waiting: z.number().int().min(1),
  dueOn: z.iso.date(),
})
export type ProjectHomeQuestionSet = z.infer<typeof ProjectHomeQuestionSet>

/** TRC-9: the texts from restricted sources that wait for the person's answer, as one entry. */
export const ProjectHomeRestrictedTexts = z.strictObject({ waiting: z.number().int().min(1), latestAt: Timestamp })
export type ProjectHomeRestrictedTexts = z.infer<typeof ProjectHomeRestrictedTexts>

const Count = z.number().int().min(0)
/** The project has none of it, or it is switched off; or it could not be counted this time. */
const NotCounted = [z.strictObject({ state: z.literal('unused') }), z.strictObject({ state: z.literal('failed') })] as const
const StageCounts = { state: z.literal('counted'), total: Count, done: Count, waiting: Count }

/**
 * SHL-2: how far the project is, in five numbers. Null for a part that the person has no right to. Deleted specs, documents,
 * test cases and archived themes are not counted.
 * - `requirements`: specs and features. Done: written, that is with a text of its own and nothing of the starter text left to
 *   fill in. Waiting: with open flags, that is comments with a kind (RVW-1), written or not.
 * - `designs`: designs of specs and system design documents that somebody began. Done: agreed, that is an approved phase, or a
 *   system design, that matches and whose text has to change nowhere. Waiting: it no longer matches (a file it names in the code is
 *   gone, or nobody decided a difference between it and the code or another document yet, DFT-1). `decided`: it matches but for
 *   differences that somebody decided, and whose change is still to come (absent from an older server).
 * - `work`: the work items that are not canceled. Done: with the status Done. Waiting: Blocked.
 * - `tests`: the acceptance criteria of the specs, but for those of requirements that are "not now". Done: at least one active
 *   test case checks it. Waiting: none does.
 * - `feedback`: what came in the last seven days. Done: somebody sorted it already. Waiting: still new. `growing`: the open and
 *   planned themes that it belongs to.
 */
export const ProjectStages = z.strictObject({
  requirements: z.discriminatedUnion('state', [z.strictObject(StageCounts), ...NotCounted]),
  designs: z.discriminatedUnion('state', [z.strictObject({ ...StageCounts, decided: Count.optional() }), ...NotCounted]),
  work: z.discriminatedUnion('state', [z.strictObject({ ...StageCounts, inProgress: Count }), ...NotCounted]).nullable(),
  tests: z.discriminatedUnion('state', [z.strictObject(StageCounts), ...NotCounted]).nullable(),
  feedback: z.discriminatedUnion('state', [z.strictObject({ ...StageCounts, growing: Count }), ...NotCounted]).nullable(),
})
export type ProjectStages = z.infer<typeof ProjectStages>
export type ProjectStage = keyof ProjectStages

/** Which rows: every one, those that are done, those that are not, or those with something open (flags, no longer matches). */
export const PROJECT_STAGE_SHOWS = ['all', 'done', 'open', 'waiting'] as const
export type ProjectStageShow = (typeof PROJECT_STAGE_SHOWS)[number]

export const ProjectStageRow = z.strictObject({
  ...HomeDocumentFields,
  kind: z.enum(['requirements', 'bugfix', 'feature', 'design', 'system_design']),
  /** `tests`: the criterion, with its words now (null when the text changed this moment); null in the other lists. */
  criterion: z.strictObject({ id: z.string().max(200), text: z.string().max(500).nullable() }).nullable(),
  done: z.boolean(),
  waiting: z.boolean(),
  /** `designs`: nothing waits, but a difference was decided and the change that follows is still to come. Absent: no, or an older server. */
  decided: z.boolean().optional(),
})
export type ProjectStageRow = z.infer<typeof ProjectStageRow>

export const ProjectStageRows = z.strictObject({
  /** How many rows each choice has. */
  counts: z.strictObject({ all: Count, done: Count, open: Count, waiting: Count }),
  items: z.array(ProjectStageRow).max(PROJECT_HOME_LIMITS.stageRows),
  nextCursor: z.string().nullable(),
})
export type ProjectStageRows = z.infer<typeof ProjectStageRows>

/**
 * SHL-3: everything that waits for the person, as one list with the heaviest first. The first ten kinds and `suggestion` and
 * `status_proposal` are the twelve lists of `needsAttention`, one entry for each thing (a comment is one for each thread); a
 * `difference` is one between the code and a document, or between two documents, that waits for this person (DFT-1). A `skill_proposal` is
 * something that the agents learned from the work of the project and propose for a skill or an automation (LRN-5), for whoever may accept it.
 * A `page_alert` is one of the alerts beside a page that the person looks after (PGE-6): those of `HOME_PAGE_ALERTS`, because the heavier
 * ones are there as a `difference` or a `comment`. A `chat_question` is a chat of the person with the agent that ended with questions to
 * them (GRN-2): the agent goes on once they answered. A `written_page` is a chat of theirs with pages that the agent wrote and nobody took over yet (BIG). A `long_run` is one of theirs that
 * writes the product and does not go on without them, or whose pages nobody took over yet, or have open flags since (WLK-1; `waiting` counts these). `past_work` is the reading of the work already done that they started: it does not go on
 * without them, or its finished items wait for somebody who takes them over (PAS-2). An `open_point` is one that somebody gave the person to decide (REG-1);
 * `proposed_point` is one entry for all that their agent proposed and nobody accepted yet.
 */
export const PROJECT_WAIT_KINDS = [
  'urgent_fix',
  'late_items',
  'approval',
  'comment',
  'blocked_item',
  'automation_call',
  'question_set',
  'sent_page',
  'rule_check',
  'rule_sample',
  'expert_question',
  'restricted_text',
  'contract_clause',
  'open_point',
  'refused_feedback',
  'difference',
  'wrong_code',
  'reworded_item',
  'chat_question',
  'page_alert',
  'old_system',
  'long_run',
  'past_work',
  'meeting',
  'written_page',
  'suggestion',
  'proposed_point',
  'status_proposal',
  'skill_proposal',
] as const
export type ProjectWaitKind = (typeof PROJECT_WAIT_KINDS)[number]

/** What a long run needs of its person: a yes to its tree, that it goes on after a pause, somebody who takes its pages over, or, once they are in the project, who decides what stands open in them. */
export const LONG_RUN_NEEDS = ['tree', 'go_on', 'pages', 'decisions'] as const
export type LongRunNeed = (typeof LONG_RUN_NEEDS)[number]

/** What the reading of the work already done needs of its person: that it goes on after a pause, or somebody who looks at the finished items and takes them over. */
export const PAST_WORK_NEEDS = ['go_on', 'items'] as const
export type PastWorkNeed = (typeof PAST_WORK_NEEDS)[number]

/** The alerts beside a page that are lines of their own on the home, in the same order (`PAGE_ALERT_KINDS`). */
export const HOME_PAGE_ALERTS = ['value_elsewhere', 'untested', 'source_changed', 'summary_behind', 'design_behind', 'work_behind', 'ready'] as const satisfies readonly PageAlertKind[]
export type HomePageAlert = (typeof HOME_PAGE_ALERTS)[number]

/**
 * How heavy an entry is, the heaviest first: urgent or overdue, somebody else cannot go on, two things say something different, a page is
 * not finished, a proposal. Two of the weights have an order of their own, that of the alerts beside a page (PGE-6): a difference with
 * the code, one between two pages, a flag; and `HOME_PAGE_ALERTS`.
 */
export const PROJECT_WAIT_WEIGHTS = ['urgent', 'stops_others', 'differs', 'unfinished', 'proposed'] as const
export type ProjectWaitWeight = (typeof PROJECT_WAIT_WEIGHTS)[number]

/** What the person does with it: the word on its button. */
export const PROJECT_WAIT_ACTIONS = ['decide', 'answer', 'review', 'settle', 'read', 'unblock', 'assign', 'begin', 'finish', 'draft_tests', 'ask_approval', 'go_on'] as const
export type ProjectWaitAction = (typeof PROJECT_WAIT_ACTIONS)[number]

/** `<kind>:<id>`: what it is about, so that it is the same entry each time it is read. */
export const ProjectWaitId = z
  .string()
  .max(80)
  .regex(new RegExp(`^(?:${PROJECT_WAIT_KINDS.join('|')}):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`))

const WaitFields = {
  id: ProjectWaitId,
  weight: z.enum(PROJECT_WAIT_WEIGHTS),
  action: z.enum(PROJECT_WAIT_ACTIONS),
  /** What it is about, in the words of the project; null for a kind that is one entry for all of its things. */
  title: z.string().max(300).nullable(),
  /** Who asked, wrote or proposed it; the name is null when the account is gone. Null when nobody did. */
  person: z.strictObject({ name: z.string().max(200).nullable() }).nullable(),
  /** The agent did it, for `person` or by itself. */
  byAgent: z.boolean(),
  /** Since when it waits. */
  since: Timestamp,
  /** The last day for it, when it has one. */
  dueOn: z.iso.date().nullable(),
}
const WaitDocument = z.strictObject(HomeDocumentFields)
/** The person was not asked themselves: they stand in for this one (SGN-8). */
const StandsInFor = z.strictObject({ name: z.string().max(200).nullable() }).nullable()
const PointNumber = z.number().int().min(1)
/** What every one of them has, whatever its kind. */
export const ProjectWaitCommon = z.strictObject(WaitFields)

/** One thing that waits for the person, with what its line says and where its button leads. */
export const ProjectWait = z.discriminatedUnion('kind', [
  z.strictObject({ ...WaitFields, kind: z.literal('urgent_fix'), fixId: Id, key: z.string().max(40).nullable() }),
  /** The person's own work whose last day is over, without what is blocked: `title` and `key` are those of the item when it is one alone, `dueOn` the first of the days. */
  z.strictObject({ ...WaitFields, kind: z.literal('late_items'), waiting: z.number().int().min(1), key: z.string().max(40).nullable() }),
  z.strictObject({
    ...WaitFields,
    kind: z.literal('approval'),
    phase: SpecPhaseSchema,
    document: WaitDocument,
    standsInFor: StandsInFor,
    /** The comments on the document that the person may read. */
    comments: z.strictObject({ open: Count, settled: Count }),
  }),
  z.strictObject({
    ...WaitFields,
    kind: z.literal('comment'),
    threadId: Id,
    /** What is wrong with the passage, when the comment says it (RVW-1). */
    finding: z.enum(FINDING_KINDS).nullable(),
    document: WaitDocument,
    /** The words it is about; null for a comment on the whole document. */
    quote: z.string().max(200).nullable(),
  }),
  /** KNW-4: decisions of a meeting that are on no page yet. `title` is the file's name; `person` asked for it, null for the reader's own. */
  z.strictObject({ ...WaitFields, kind: z.literal('meeting'), fileId: Id, waiting: z.number().int().min(1) }),
  z.strictObject({ ...WaitFields, kind: z.literal('blocked_item'), key: z.string().max(40), reason: z.string().max(300) }),
  /** `about` is what started the run: a message of Feedback with its key, or a document; null when it was something else, or is gone. */
  z.strictObject({
    ...WaitFields,
    kind: z.literal('automation_call'),
    runId: Id,
    tool: z.string().max(64),
    test: z.boolean(),
    expiresAt: Timestamp,
    about: z.strictObject({ key: z.string().max(40).nullable(), title: z.string().max(200) }).nullable(),
  }),
  z.strictObject({ ...WaitFields, kind: z.literal('question_set'), setId: Id, waiting: z.number().int().min(1) }),
  /** BIG-3: pages of an answer that `person` sent to them, to read and to take over. */
  z.strictObject({ ...WaitFields, kind: z.literal('sent_page'), waiting: z.number().int().min(1) }),
  z.strictObject({ ...WaitFields, kind: z.literal('rule_check'), waiting: z.number().int().min(1) }),
  /** OLD-5: rules of a sample to grade, on the page of the old system. `title` is its name. */
  z.strictObject({ ...WaitFields, kind: z.literal('rule_sample'), systemId: Id, waiting: z.number().int().min(1), /** Of so many that are to be graded in all. */ size: Count.optional() }),
  z.strictObject({ ...WaitFields, kind: z.literal('expert_question'), waiting: Count, toRead: Count }),
  z.strictObject({ ...WaitFields, kind: z.literal('restricted_text'), waiting: z.number().int().min(1) }),
  z.strictObject({ ...WaitFields, kind: z.literal('contract_clause'), demandId: Id, listId: Id, listName: z.string().max(200), number: z.string().max(60).nullable(), delivery: z.enum(['not_started', 'in_work']) }),
  /** REG-1: `title` is the question, `person` gave it to them. */
  z.strictObject({ ...WaitFields, kind: z.literal('open_point'), number: PointNumber, pointKind: z.enum(OPEN_POINT_KINDS), /** An assumption for which nothing is assumed yet: a question to answer. */ isQuestion: z.literal(true).optional(), standsInFor: StandsInFor }),
  /** BTN-3: people cannot send their feedback, because the address of the application is not allowed. `title` is the application's name. */
  z.strictObject({ ...WaitFields, kind: z.literal('refused_feedback'), senderId: Id, from: z.string().max(300) }),
  z.strictObject({
    ...WaitFields,
    kind: z.literal('difference'),
    number: z.number().int().min(1),
    /** What each side says, in a few words; null where the person may not read it, or it says nothing. */
    sides: z.array(z.strictObject({ kind: z.enum(DIFFERENCE_PLACE_KINDS), value: z.string().max(100).nullable() })).max(5),
    /** The first passage of it that is still there, for the way to it. */
    document: WaitDocument.nullable(),
    anchor: z.string().max(200).nullable(),
    /** The comment that marks it there (DFT-2), while that is open. */
    threadId: Id.nullable(),
    pullRequest: z.number().int().min(1).nullable(),
  }),
  /**
   * A bug about code of which a person decided that it is wrong, and which nobody has begun: it is the reader's (`isMine`), or nobody's,
   * and they hand it out. `title` is the bug's, `person` decided. `place`: a work item, or a bug under Tests that is on no card yet.
   * `priority`: the work item's, when it has one.
   */
  z.strictObject({ ...WaitFields, kind: z.literal('wrong_code'), key: z.string().max(40), place: z.enum(['item', 'bug']), isMine: z.boolean(), priority: z.enum(WORK_ITEM_PRIORITIES).optional() }),
  /**
   * QAL-1: a work item that the person builds, and whose requirements say something else than when the work on it began, once the new text is
   * agreed. `title` is the item's; `criteria`: as many of them as a list names, of `count`.
   */
  z.strictObject({ ...WaitFields, kind: z.literal('reworded_item'), key: z.string().max(40), criteria: z.array(z.string().max(64)).min(1).max(WORK_ITEM_LIMITS.rewordedNamed), count: z.number().int().min(1) }),
  /** `title` is the chat's: the start of its first question. */
  z.strictObject({ ...WaitFields, kind: z.literal('chat_question'), chatId: Id, waiting: z.number().int().min(1) }),
  z.strictObject({ ...WaitFields, kind: z.literal('written_page'), chatId: Id, waiting: z.number().int().min(1) }),
  /** `count`: how many criteria, sources or finished specs it is about. */
  z.strictObject({ ...WaitFields, kind: z.literal('page_alert'), alert: z.enum(HOME_PAGE_ALERTS), document: WaitDocument, count: z.number().int().min(1) }),
  /** OLD-1: an old system that does not go on without a person. `title` is its name, `step` the one that is next; `differences`: so many between the old handbook and the code are to be decided there. */
  z.strictObject({ ...WaitFields, kind: z.literal('long_run'), runId: Id, needs: z.enum(LONG_RUN_NEEDS), waiting: z.number().int().min(0) }),
  /** No number of the items: which of them the person may see is asked on the Git host, and the page of the finished work says it. */
  z.strictObject({ ...WaitFields, kind: z.literal('past_work'), needs: z.enum(PAST_WORK_NEEDS) }),
  z.strictObject({ ...WaitFields, kind: z.literal('old_system'), systemId: Id, step: z.enum(OLD_SYSTEM_STEPS), differences: z.number().int().min(1).optional() }),
  z.strictObject({ ...WaitFields, kind: z.literal('suggestion'), document: WaitDocument, suggestionId: Id, pending: z.number().int().min(1) }),
  /** REG-1.2: `title` and `number` are those of the point when there is one alone. */
  z.strictObject({ ...WaitFields, kind: z.literal('proposed_point'), waiting: z.number().int().min(1), number: PointNumber.nullable() }),
  z.strictObject({ ...WaitFields, kind: z.literal('status_proposal'), proposalId: Id, jobId: Id, key: z.string().max(40), verdict: z.enum(['done', 'partial']) }),
  /** `title` is the name of the skill or the automation; `saw` the one sentence about what was seen, `seen` in how many places. */
  z.strictObject({ ...WaitFields, kind: z.literal('skill_proposal'), proposalId: Id, change: z.enum(SKILL_PROPOSAL_KINDS), saw: z.string().max(600), seen: LearningSeen }),
])
export type ProjectWait = z.infer<typeof ProjectWait>

/** Kinds that could not be read this time: the others are there, and the page says what is missing. */
const WaitsMissing = z.array(z.enum(PROJECT_WAIT_KINDS)).max(PROJECT_WAIT_KINDS.length)

export const ProjectWaits = z.strictObject({
  /** How many things wait, without those that the person put off until tomorrow. */
  total: Count,
  /** The heaviest first, and of the same weight the one that waits longest. */
  items: z.array(ProjectWait).max(PROJECT_HOME_LIMITS.waits),
  /** How many the person put off until tomorrow. */
  putOff: Count,
  missing: WaitsMissing,
})
export type ProjectWaits = z.infer<typeof ProjectWaits>

export const ProjectWaitList = z.strictObject({
  total: Count,
  putOff: Count,
  /** How many of each kind wait, for the choices above the list; a kind with none is not there. */
  counts: z.array(z.strictObject({ kind: z.enum(PROJECT_WAIT_KINDS), count: z.number().int().min(1) })).max(PROJECT_WAIT_KINDS.length),
  items: z.array(ProjectWait).max(PROJECT_HOME_LIMITS.waitRows),
  nextCursor: z.string().max(512).nullable(),
  missing: WaitsMissing,
})
export type ProjectWaitList = z.infer<typeof ProjectWaitList>

export const PROJECT_WAIT_SHOWS = ['waiting', 'put_off'] as const
export type ProjectWaitShow = (typeof PROJECT_WAIT_SHOWS)[number]
/** The time zone of the reader's device: a work item is late once its last day is over where they are, as on the page Work. Without it: UTC. */
const WorkDay = { tz: TimeZone.optional() }
export const ListProjectWaitsQuery = z.strictObject({
  kind: z.enum(PROJECT_WAIT_KINDS).optional(),
  show: z.enum(PROJECT_WAIT_SHOWS).default('waiting'),
  limit: z.coerce.number().int().min(1).max(PROJECT_HOME_LIMITS.waitRows).default(50),
  cursor: z.string().min(1).max(512).optional(),
  ...WorkDay,
})

/** One entry, asked for when its button is pressed: whether it still waits, and else who did it and when, as far as that is known. */
export const ProjectWaitState = z.strictObject({
  waits: z.boolean(),
  done: z.strictObject({ by: z.string().max(200).nullable(), byMe: z.boolean(), at: Timestamp }).nullable(),
})
export type ProjectWaitState = z.infer<typeof ProjectWaitState>

/** Which entry: its kind and the rest of its id. */
const ProjectWaitParams = z.strictObject({ orgId: Id, projectId: Id, kind: z.enum(PROJECT_WAIT_KINDS), id: Id })

/** "Not today", or `putOff: false` to have it back. `until` is the first moment of the person's next day, in the time zone of their device. */
export const PutOffBody = z.strictObject({ putOff: z.boolean(), timeZone: TimeZone })
export const PutOffResult = z.strictObject({ until: Timestamp.nullable() })

const list = <T extends z.ZodTypeAny>(item: T) => z.strictObject({ count: z.number().int().min(0), items: z.array(item).max(PROJECT_HOME_LIMITS.items) })

export const ProjectHome = z.strictObject({
  needsAttention: z.strictObject({
    approvals: list(ProjectHomeApproval),
    suggestions: list(ProjectHomeSuggestions),
    comments: list(ProjectHomeComments),
    statusProposals: list(ProjectHomeStatusProposal),
    blockedItems: list(ProjectHomeBlockedItem),
    automationCalls: list(ProjectHomeAutomationCall),
    urgentFixes: list(ProjectHomeUrgentFix),
    ruleChecks: list(ProjectHomeRuleChecks),
    expertQuestions: list(ProjectHomeExpertQuestions),
    contractClauses: list(ProjectHomeContractClause),
    questionSets: list(ProjectHomeQuestionSet),
    restrictedTexts: list(ProjectHomeRestrictedTexts),
  }),
  prompts: z.array(ProjectHomePromptSchema).max(PROJECT_HOME_LIMITS.prompts),
  checklist: z.array(ProjectChecklistItem).max(PROJECT_CHECKLIST_STEPS.length),
  areas: ProjectAreas.nullable(),
  /** RUL-2: how far the rules of the project's features can be relied on: the sum of what their documents say. Null while nobody said anything of them. */
  rules: z.strictObject({ features: z.number().int().min(0), counts: RuleCertaintyCounts }).nullable(),
  /** TRC-7: how many of the project's requirements have a source; null while there is none, or it is switched off. */
  sources: SourceCounts.nullable(),
  /** SHL-2: the five numbers. Optional: a server that is older than the page does not send them. */
  stages: ProjectStages.optional(),
  /** SHL-3: what waits for the person, as one list. */
  waits: ProjectWaits.optional(),
  /** SHL-4: what agents do in the project now, its first entries; not for who has a part of it. */
  agentsAtWork: AgentsAtWork.optional(),
  /** DPH-6: how complete the pages of the features are. Absent: the switch `specs.full_depth` is off, or it could not be counted. */
  depth: ProjectDepth.optional(),
  /** WHL-6: the project has code, no page says what it does, and the person may have an agent write it all down. */
  lacksWholeProduct: z.literal(true).optional(),
})
export type ProjectHome = z.infer<typeof ProjectHome>
export type ProjectHomeKind = keyof ProjectHome['needsAttention']

/** SHL-1: what waits for the person behind three places of the side menu. */
export const ProjectMenuCounts = z.strictObject({
  /** Open comment threads that wait for them (as `needsAttention.comments` has them) in the specs, the features and the product documents. */
  requirements: z.number().int().min(0),
  /** Work items that are theirs and in progress. */
  work: z.number().int().min(0),
  /** Feedback with the status New; null for somebody with a part of the project, and for a guest, who have none. */
  feedback: z.number().int().min(0).nullable(),
  /** WHL-4: a long run writes the specification of the project now. */
  writing: RecoveryWriting.optional(),
})
export type ProjectMenuCounts = z.infer<typeof ProjectMenuCounts>

/**
 * HLP-1: the six steps from an empty project to its first change that is built, in the order they show. Each is read from the
 * project as it is now, so one that is undone is open again:
 * - `documents`: a knowledge file, a note or a recording is in (being read, or read), also one that a connected source shares;
 * - `code`: a repository is connected, or code was uploaded;
 * - `requirement`: a spec's requirements (or bug report) are written, or approved;
 * - `design`: the design of a spec is approved, or somebody wrote one;
 * - `work_items`: there is a work item that is not canceled;
 * - `build`: Cowork finished a work item, or one of them has a pull request.
 */
export const PROJECT_FIRST_STEPS = ['documents', 'code', 'requirement', 'design', 'work_items', 'build'] as const
export type ProjectFirstStep = (typeof PROJECT_FIRST_STEPS)[number]

/** The names of the people who may connect code that somebody without that right reads. */
export const FIRST_STEPS_CONNECTORS = 3

const FirstStepsSpec = z.strictObject({
  slug: z.string().max(200),
  title: z.string().max(200),
  /** DPH-7: it is the page of a feature, and `slug` its name. */
  isFeature: z.literal(true).optional(),
})
export const ProjectFirstSteps = z.strictObject({
  /** The six in their order; none for somebody who may not write in the whole project, and could do none of them. */
  steps: z.array(z.strictObject({ step: z.enum(PROJECT_FIRST_STEPS), done: z.boolean() })).max(PROJECT_FIRST_STEPS.length),
  /** The files behind `documents`. */
  files: z.number().int().min(0),
  /**
   * Where the person goes on: the spec whose requirements somebody began, the one whose requirements are written and that has no
   * design yet, the one with a design and without work items, and the key of the work item that can be built. The newest of each;
   * null when there is none.
   */
  next: z.strictObject({
    /** `begins`: the document that comes first; a bug fix begins with its report. */
    requirement: FirstStepsSpec.extend({ begins: z.enum(['requirements', 'bugfix']) }).nullable(),
    design: FirstStepsSpec.nullable(),
    /** `hasTasks`: its plan has tasks, which become the work items with one press. */
    workItems: FirstStepsSpec.extend({ hasTasks: z.boolean() }).nullable(),
    build: z.string().max(40).nullable(),
  }),
  /** Who may connect code; empty when the person may do it. */
  connectors: z.array(z.string().max(200)).max(FIRST_STEPS_CONNECTORS),
  /** QAL: the project had finished work before the person got a role on it, so its first change is not theirs to build. */
  cameLater: z.literal(true).optional(),
})
export type ProjectFirstSteps = z.infer<typeof ProjectFirstSteps>

/** Ids with commas between them; none when it is left out. */
const OpenedIds = z
  .string()
  .max(PROJECT_HOME_LIMITS.opened * 37)
  .default('')
  .transform((v) => v.split(',').filter(Boolean))
  .pipe(z.array(Id).max(PROJECT_HOME_LIMITS.opened))

/** SHL-4: a document that the person opened, as it is now, with what waits for them in it. */
export const ProjectOpenedDocument = z.strictObject({
  documentId: Id,
  kind: SpecDocumentKindSchema,
  title: z.string().max(200),
  specName: z.string().max(200).nullable(),
  /** The person was asked to approve it. */
  asksApproval: z.boolean(),
  /** Threads of theirs in which somebody else wrote since they looked. */
  comments: z.int().min(0),
  /** Suggestions of others that they may decide. */
  suggestions: z.int().min(0),
})
export type ProjectOpenedDocument = z.infer<typeof ProjectOpenedDocument>

export const ProjectOpenedWorkItem = z.strictObject({
  workItemId: Id,
  key: z.string().max(40),
  title: z.string().max(500),
  status: z.enum(WORK_ITEM_STATUSES),
  /** While it is blocked; empty when nobody said why. */
  blockedReason: z.string().max(300).nullable(),
  /** An agent builds it in the cloud now. */
  agentAtWork: z.boolean(),
})
export type ProjectOpenedWorkItem = z.infer<typeof ProjectOpenedWorkItem>

/** A file of Knowledge; a page that is written there is one of the documents. */
export const ProjectOpenedFile = z.strictObject({ fileId: Id, name: z.string().max(300) })
export type ProjectOpenedFile = z.infer<typeof ProjectOpenedFile>

/** QAL: what somebody who has opened next to nothing in the project reads first, which work nobody has, and whom they can ask. */
export const ProjectBegin = z.strictObject({
  /** The documents that say what the project is about. */
  about: z.array(z.strictObject({ documentId: Id, kind: z.enum(['product', 'steering']), name: z.string().max(64), title: z.string().max(200) })).max(PROJECT_HOME_LIMITS.begin),
  /** The specs that changed last, by their requirements or bug report. */
  changed: z.array(z.strictObject({ documentId: Id, specSlug: z.string().max(200), kind: z.enum(['requirements', 'bugfix']), title: z.string().max(200), at: Timestamp })).max(PROJECT_HOME_LIMITS.begin),
  /** Work items in Backlog or Ready that nobody has; 0 for somebody who may not take one. */
  free: z.int().min(0),
  /** Whoever runs the project, without the person; empty for a guest. */
  people: z.array(z.string().max(200)).max(PROJECT_HOME_LIMITS.beginPeople),
})
export type ProjectBegin = z.infer<typeof ProjectBegin>

export const ProjectOpened = z.strictObject({
  documents: z.array(ProjectOpenedDocument),
  workItems: z.array(ProjectOpenedWorkItem),
  files: z.array(ProjectOpenedFile),
  /** Only while the question names fewer than `beginsBelow` things, and the project has something to begin with. */
  begin: ProjectBegin.optional(),
})
export type ProjectOpened = z.infer<typeof ProjectOpened>

export const SPECS_HOME_ROUTES = {
  'specs.projects.home': defineRoute({
    id: 'specs.projects.home',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/home',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: z.strictObject(WorkDay),
    response: ProjectHome,
    auth: 'session',
    scope: 'org',
  }),
  /** SHL-2: the rows that a number of the home counts. */
  'specs.projects.stage': defineRoute({
    id: 'specs.projects.stage',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/stages/:stage',
    params: z.strictObject({ orgId: Id, projectId: Id, stage: z.enum(PROJECT_STAGE_LISTS) }),
    query: z.strictObject({
      show: z.enum(PROJECT_STAGE_SHOWS).default('all'),
      limit: z.coerce.number().int().min(1).max(PROJECT_HOME_LIMITS.stageRows).default(50),
      cursor: z.string().max(NAME_CURSOR_CHARS).optional(),
    }),
    response: ProjectStageRows,
    auth: 'session',
    scope: 'org',
  }),
  /** SHL-3: the whole list "Waits for you", or what the person put off. */
  'specs.projects.waits': defineRoute({
    id: 'specs.projects.waits',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/waits',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: ListProjectWaitsQuery,
    response: ProjectWaitList,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.wait': defineRoute({
    id: 'specs.projects.wait',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/waits/:kind/:id',
    params: ProjectWaitParams,
    query: z.strictObject(WorkDay),
    response: ProjectWaitState,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.putOff': defineRoute({
    id: 'specs.projects.putOff',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/waits/:kind/:id/put-off',
    params: ProjectWaitParams,
    body: PutOffBody,
    response: PutOffResult,
    auth: 'session',
    scope: 'org',
  }),
  /** SHL-4: what agents do in the project now, and what ended in the last day. */
  'specs.projects.agentsAtWork': defineRoute({
    id: 'specs.projects.agentsAtWork',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/agents-at-work',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: AgentsAtWorkQuery,
    response: AgentsAtWork,
    auth: 'session',
    scope: 'org',
  }),
  /** SHL-4: what the things that the person opened last are now. */
  'specs.projects.opened': defineRoute({
    id: 'specs.projects.opened',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/opened',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    query: z.strictObject({ documents: OpenedIds, workItems: OpenedIds, files: OpenedIds }),
    response: ProjectOpened,
    auth: 'session',
    scope: 'org',
  }),
  /** SHL-1: the numbers in the side menu. */
  'specs.projects.menuCounts': defineRoute({
    id: 'specs.projects.menuCounts',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/menu-counts',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: ProjectMenuCounts,
    auth: 'session',
    scope: 'org',
  }),
  /** HLP-1: the six steps to the first change that is built. */
  'specs.projects.firstSteps': defineRoute({
    id: 'specs.projects.firstSteps',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/first-steps',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    response: ProjectFirstSteps,
    auth: 'session',
    scope: 'org',
  }),
  'specs.projects.areaStep': defineRoute({
    id: 'specs.projects.areaStep',
    method: 'PUT',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/area-steps',
    params: z.strictObject({ orgId: Id, projectId: Id }),
    body: ProjectAreaStepBody,
    response: ProjectAreas,
    auth: 'session',
    scope: 'org',
  }),
} as const
