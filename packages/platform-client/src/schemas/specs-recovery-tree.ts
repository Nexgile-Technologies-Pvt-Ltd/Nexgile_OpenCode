/**
 * WHL-2: the tree of the whole product that a long recovery run begins with (docs/specs/recovery-runs.md#the-tree-of-the-product;
 * service: `apps/platform-api/src/specs/recovery/tree-service.ts`). Below
 * `/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/tree`:
 *
 * GET    /           specs.recovery.tree.get       specs.document.read: what was read, the features, what is left out, what it will be
 * POST   /changes    specs.recovery.tree.change    specs.document.edit: one or more changes, all of them or none
 * POST   /undo       specs.recovery.tree.undo      specs.document.edit: takes the last change back
 * POST   /asks       specs.recovery.tree.ask       specs.document.edit: a change in words, which the agent makes
 * POST   /answers    specs.recovery.tree.answer    specs.document.edit: an answer to one of the questions beside the tree of a product without code (WHL-7)
 * POST   /approval   specs.recovery.tree.approve   specs.document.edit: writes everything, or some of its features first
 * GET    /place      specs.recovery.tree.place     specs.document.read: the files of a place of a feature, or the text of one
 *
 * GET /orgs/:orgId/spec-projects/:projectId/recovery-start   specs.recovery.start   specs.document.read: what is there for a run, so that its page asks only the rest (WHL-6)
 *
 * A tree has a version that is one higher after each change, and each feature one of its own. Who changes a feature that somebody
 * else changed since is refused (409 `version_conflict`), and nobody approves a tree that is not the one of now. A feature is
 * changed until it is approved. Refusals are 409 `conflict` with `details.reason`, one of `RECOVERY_TREE_REFUSALS`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Id, noBidiControls, Timestamp } from './common.ts'
import { TRACKER_CONNECTION_KINDS } from './limits-and-names.ts'
import { ModelWordChoice } from './model-words.ts'
import { FEATURE_TREE_MAX_DEPTH } from './specs-features.ts'
import { AGENT_NOT_READY_REASONS } from './specs-agent-readiness.ts'
import { RECOVERY_LIMITS, RECOVERY_RUN_STATES, RecoveryRun } from './specs-recovery.ts'
import { SPEC_LANGUAGES } from './specs-templates.ts'

export const RECOVERY_TREE_LIMITS = {
  /** Features of one tree, those that are left out included. */
  features: 1_000,
  levels: FEATURE_TREE_MAX_DEPTH,
  nameChars: 200,
  sentenceChars: 300,
  codeChars: 43,
  reasonChars: 500,
  /** WHL-7: why people will expect what no document asks for; the questions beside a tree, their answers, and what nobody wrote. */
  ideaChars: 300,
  questions: 5,
  questionChars: 200,
  answers: 4,
  answerSayChars: 240,
  /** The features that one answer asks for. */
  answerWants: 20,
  answerTextChars: 1_000,
  needs: 16,
  /** Folders and files, sources and differences of one feature. */
  places: 300,
  sources: 50,
  differences: 50,
  /** Changes of one request, and the parts that one feature is divided into. */
  changes: 50,
  parts: 20,
  /** Changes that can be taken back, one after another. */
  undoSteps: 30,
  /** What a person says to the agent, and the sentence that it answers. */
  askChars: 2_000,
  answerChars: 600,
  /** People who may approve, that somebody who may not is told of. */
  approvers: 5,
  /** What was read, what is left out, and what features share. */
  read: 500,
  leftOut: 300,
  shared: 300,
  /** Texts that speak to an agent. */
  orders: 200,
  /** Files that one place lists, and what is shown of the text of one. */
  placeFiles: 500,
  fileChars: 200_000,
} as const
const L = RECOVERY_TREE_LIMITS

const Count = z.number().int().min(0)
const Version = z.number().int().min(1)
const line = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !/[\u0000-\u001f\u007f]/.test(v), { message: 'must be one line' })
    .refine(noBidiControls, BIDI_CONTROLS_MESSAGE)
const Name = line(L.nameChars).min(1)
const Sentence = line(L.sentenceChars)
/** Capital letters and digits, parts of a family after a dash: `ORD`, `ORD-C`. */
const Code = z.string().regex(/^[A-Z][A-Z0-9]{0,9}(?:-[A-Z][A-Z0-9]{0,9}){0,3}$/, 'must be up to four words of capital letters and digits with a dash between them, each beginning with a letter')

/** What two sources say of the same thing (the kinds of a flag, #2219). */
export const RECOVERY_DIFFERENCE_KINDS = ['contradicts', 'missing', 'unclear', 'written_twice', 'differs'] as const
export type RecoveryDifferenceKind = (typeof RECOVERY_DIFFERENCE_KINDS)[number]

/** A folder with everything below it (`src/orders/`), only its own files (`src/*`; `*`: those at the top), one file, or the whole repository (`/`). */
export const RecoveryTreePlace = z.strictObject({
  /** The connection's id; null once the repository is disconnected. */
  repositoryId: Id.nullable(),
  repository: z.string().min(1).max(300),
  path: z.string().min(1).max(4_100),
  /** Those that count for this feature. */
  files: Count,
  /** Another feature, or a part that several share, writes it down: this one only reads it, and its `files` is 0. */
  alsoRead: z.literal(true).optional(),
})
export type RecoveryTreePlace = z.infer<typeof RecoveryTreePlace>

/**
 * `page`, `description` and `answers`: of a product without code, a page of the project, its description, and what somebody answered in Get started (WHL-7).
 * `decision`: what a person said about this tree: `title` is one of its questions and `at` the answer, or `title` is what they told the agent.
 */
export const RECOVERY_SOURCE_KINDS = ['repository', 'document', 'recording', 'tickets', 'message', 'page', 'description', 'answers', 'decision', 'other'] as const
export type RecoverySourceKind = (typeof RECOVERY_SOURCE_KINDS)[number]
/** A document, a recording or a ticket that speaks of a feature. */
export const RecoveryTreeSource = z.strictObject({
  kind: z.enum(RECOVERY_SOURCE_KINDS),
  /** Of a file of Knowledge: its id. */
  fileId: Id.nullable(),
  /** Of a page: its id. */
  documentId: Id.optional(),
  /** Of a page: its name as it is now, the last part of its address; absent: the page is gone. */
  documentName: z.string().min(1).max(200).optional(),
  title: z.string().min(1).max(300),
  /** Where in it: a page, a heading, a minute. */
  at: z.string().min(1).max(200).nullable(),
})
export type RecoveryTreeSource = z.infer<typeof RecoveryTreeSource>

export const RecoveryTreeDifference = z.strictObject({
  kind: z.enum(RECOVERY_DIFFERENCE_KINDS),
  /** In a few words, as the tree shows it: "handbook says allowed". */
  short: z.string().min(1).max(120),
  /** What each side says. */
  text: z.string().min(1).max(1_000),
  /** WHL-7: a document asks for it, and nothing that was found in the code does it. */
  notBuilt: z.literal(true).optional(),
  /** WLK-3: the feature has its page, and both sides are as the last run read them: the report of an earlier run has it, and that of this one does not name it again. */
  known: z.literal(true).optional(),
})
export type RecoveryTreeDifference = z.infer<typeof RecoveryTreeDifference>

export const RECOVERY_FEATURE_STATES = ['in', 'left_out'] as const
/** What somebody changed of a feature since the agent made the tree. */
export const RECOVERY_FEATURE_CHANGES = ['added', 'name', 'sentence', 'code', 'moved', 'joined', 'divided', 'left_out', 'taken_back', 'release'] as const
export type RecoveryFeatureChange = (typeof RECOVERY_FEATURE_CHANGES)[number]
export const RECOVERY_CHANGED_BY = ['person', 'agent'] as const
export type RecoveryChangedBy = (typeof RECOVERY_CHANGED_BY)[number]

export const RecoveryFeature = z.strictObject({
  id: Id,
  parentId: Id.nullable(),
  /** Its place among the features under the same one, from 1. */
  position: z.number().int().min(1),
  /** Short, no two alike in a tree; the prefix of the numbers of its requirements. */
  code: z.string().min(1).max(L.codeChars),
  name: z.string().min(1).max(L.nameChars),
  /** What a person does with it; empty: nothing is said. */
  sentence: z.string().max(L.sentenceChars),
  places: z.array(RecoveryTreePlace).max(L.places),
  sources: z.array(RecoveryTreeSource).max(L.sources),
  differences: z.array(RecoveryTreeDifference).max(L.differences),
  /** Files that belong to this feature and to none of its parts. */
  files: Count,
  /** Requirements that the agent expects of it; null: they are guessed from its files. */
  requirements: Count.nullable(),
  /** WHL-7: it comes after the first release: its page says what it is for, and has no requirement. */
  later: z.literal(true).optional(),
  /** WHL-7: no document asks for it: why the agent thinks that people will expect it; empty: it did not say. Absent: somebody asks for it. */
  idea: z.string().max(L.ideaChars).optional(),
  state: z.enum(RECOVERY_FEATURE_STATES),
  /**
   * Why it is left out, in the words of who left it out. While `changed` has neither `left_out` nor `added`, nobody did: its files are as the last run
   * read them, and these are the titles of the pages that tell of them.
   */
  reason: z.string().max(L.reasonChars).nullable(),
  /** The feature that it was left out with: it comes back with that one. */
  leftWith: Id.nullable(),
  /** The page that the project has of it already. */
  documentId: Id.nullable(),
  /** The name of that page, the last part of its address. */
  documentName: z.string().min(1).max(200).optional(),
  changed: z.array(z.enum(RECOVERY_FEATURE_CHANGES)),
  changedBy: z.enum(RECOVERY_CHANGED_BY).nullable(),
  /** When a person approved it: from then on it stays as it is. */
  approvedAt: Timestamp.nullable(),
  version: Version,
})
export type RecoveryFeature = z.infer<typeof RecoveryFeature>

/** What was read to make the tree. */
export const RECOVERY_READ_KINDS = ['repository', 'documents', 'knowledge', 'tickets', 'page', 'description', 'answers'] as const
export type RecoveryReadKind = (typeof RECOVERY_READ_KINDS)[number]
export const RECOVERY_AMOUNT_UNITS = ['pages', 'minutes'] as const
/** `left_out`: the person who started the run said so (WHL-6). */
export const RECOVERY_NOT_READ_REASONS = ['no_access', 'too_many', 'too_large', 'failed', 'no_text', 'stopped', 'left_out', 'held', 'in_work', 'later'] as const
export type RecoveryNotReadReason = (typeof RECOVERY_NOT_READ_REASONS)[number]
export const RecoveryTreeRead = z.strictObject({
  kind: z.enum(RECOVERY_READ_KINDS),
  /** Of a repository, and of the guides in one, its connection; of a file of Knowledge the file; of a page the page; null: several files or tickets together, the description, and the answers in Get started. */
  id: Id.nullable(),
  name: z.string().min(1).max(300),
  /** Its files, documents or tickets, and how many of them were read. */
  files: Count,
  read: Count,
  /** Why it is fewer. */
  why: z.enum(RECOVERY_NOT_READ_REASONS).nullable(),
  /** How long one document or recording is. */
  amount: z.strictObject({ unit: z.enum(RECOVERY_AMOUNT_UNITS), count: Count }).optional(),
  /** The day of its text, where it is known: an old handbook is read otherwise than a new one. */
  date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
  /**
   * WLK-2, of a file of Knowledge: it is about another product, as the agent saw it. Nobody of the run gets it from then on, unless a person says that it is about this
   * one (`isUsed`; `use_document` of `specs.recovery.tree.change`).
   */
  otherProduct: z.strictObject({ name: z.string().min(1).max(200), why: z.string().max(L.sentenceChars), isUsed: z.boolean() }).optional(),
})
export type RecoveryTreeRead = z.infer<typeof RecoveryTreeRead>

/** Why files are in no feature; `not_sorted`: nobody could say what they are for. `not_wanted`: a document says that a new product shall not do it (WHL-7). */
export const RECOVERY_NO_FEATURE_REASONS = ['plan_only', 'not_wanted', 'tools', 'tests', 'generated', 'unused', 'no_code', 'not_sorted'] as const
export type RecoveryNoFeatureReason = (typeof RECOVERY_NO_FEATURE_REASONS)[number]
/**
 * WHL-1: what the files say by themselves, so that nobody had to read them: tests, code that nobody uses, packages of others, generated files,
 * tools of the work, documents of the project, what the project leaves out of everything, what is kept from agents (`.nexgileignore`), files
 * that are too large, settings, and pictures, texts and data.
 */
export const RECOVERY_UNREAD_KINDS = ['tests', 'unused', 'dependency', 'generated', 'tools', 'project_document', 'ignored', 'hidden', 'too_large', 'settings', 'other'] as const
export type RecoveryUnreadKind = (typeof RECOVERY_UNREAD_KINDS)[number]
/** What is no feature of the product: files that nothing is written of, or something that is only planned. */
export const RecoveryTreeLeftOut = z.strictObject({
  why: z.enum(RECOVERY_NO_FEATURE_REASONS),
  /** What it is, in the agent's words; empty: the agent did not have to say it (`kind`), or did not. */
  text: z.string().max(300),
  kind: z.enum(RECOVERY_UNREAD_KINDS).optional(),
  files: Count,
  places: z.array(RecoveryTreePlace).max(L.places),
})
export type RecoveryTreeLeftOut = z.infer<typeof RecoveryTreeLeftOut>
/** A part that several features use, which gets a page of design and none of its own. */
export const RecoveryTreeShared = z.strictObject({ name: z.string().min(1).max(200), sentence: z.string().max(L.sentenceChars), files: Count, places: z.array(RecoveryTreePlace).max(L.places) })
export type RecoveryTreeShared = z.infer<typeof RecoveryTreeShared>
/** Every file once: the last three together are the first. */
export const RecoveryTreeCount = z.strictObject({ files: Count, inFeatures: Count, shared: Count, leftOut: Count })
export type RecoveryTreeCount = z.infer<typeof RecoveryTreeCount>

/** What one requirement costs and takes, for `treeEstimate`. */
export const RecoveryTreeRates = z.strictObject({
  /** Criteria of one requirement. */
  criteria: z.number().min(1),
  /** US dollars for one requirement with its criteria, the look at whether it is complete and the checks of its rules. */
  lowUsd: z.number().min(0),
  highUsd: z.number().min(0),
  /** Minutes that one helper works on it, and how many work at the same time. */
  minutes: z.number().min(0),
  /** Minutes until its criteria are compared with the code, which goes on after the last page is written. */
  checkMinutes: z.number().min(0),
  helpers: z.number().int().min(1),
  /** `measured`: from the runs before; `assumed`: before there are any. */
  basis: z.enum(['assumed', 'measured']),
})
export type RecoveryTreeRates = z.infer<typeof RecoveryTreeRates>

/**
 * TIM-3: what a word does to the cost and the time of a requirement, compared with `rates`, which are those of Strong: from what the models behind it cost.
 * `branchUsd`: what a branch costs however little it writes, because it reads its sources first; `pageUsd`: what a page of the design costs.
 */
const WordFactor = z.strictObject({ usd: z.number().min(0), minutes: z.number().min(0), branchUsd: z.number().min(0), pageUsd: z.number().min(0) })
export const RecoveryTreeFactors = z.strictObject({ recommended: WordFactor, strong: WordFactor, quick: WordFactor })
export type RecoveryTreeFactors = z.infer<typeof RecoveryTreeFactors>

/** What somebody asked the agent for in words, and what became of it. */
export const RecoveryTreeAsk = z.strictObject({
  id: Id,
  text: z.string().max(L.askChars),
  person: z.strictObject({ id: Id, name: z.string().nullable() }).nullable(),
  at: Timestamp,
  /** `working`: the agent reads the tree; `nothing`: it changed nothing, and `answer` says why; `taken_back`: somebody took back what it did. */
  state: z.enum(['working', 'done', 'nothing', 'failed', 'taken_back']),
  /** The agent's sentence about what it did, or did not. */
  answer: z.string().max(L.answerChars).nullable(),
  /** With `failed`: the code of the agent's job. */
  error: z.string().max(60).nullable(),
  /** The features that it changed. */
  featureIds: z.array(Id),
  /** Changes that it could not make: somebody changed or approved the feature meanwhile, or the tree has no such place. */
  skipped: Count,
  /** With `working`: the agent's job, which who asked can cancel (`specs.agentJobs.cancel`). */
  jobId: Id.nullable(),
})
export type RecoveryTreeAsk = z.infer<typeof RecoveryTreeAsk>

/** WHL-7: a question whose answer adds a feature, takes one away or moves one between the first release and later. The tree is made as if the recommended answer was given. */
export const RecoveryTreeQuestion = z.strictObject({
  id: z.string().min(1).max(10),
  text: z.string().min(1).max(L.questionChars),
  /** What the answer changes. */
  why: z.string().max(L.sentenceChars),
  options: z
    .array(
      z.strictObject({
        label: z.string().min(1).max(L.answerSayChars),
        pro: z.string().max(L.sentenceChars),
        con: z.string().max(L.sentenceChars),
        /** The features of the tree that it asks for: once somebody takes it, none of them is an idea any more. Absent: it asks for none that is there, or the agent did not say so. */
        wants: z.array(Id).max(L.answerWants).optional(),
      }),
    )
    .min(2)
    .max(L.answers),
  /** The place of the answer that the agent would take, from 0. */
  recommended: Count,
  /** Null: nobody answered. `option` null: in own words. */
  answer: z.strictObject({ option: Count.nullable(), text: z.string().max(L.answerTextChars), person: z.strictObject({ id: Id, name: z.string().nullable() }).nullable(), at: Timestamp }).nullable(),
})
export type RecoveryTreeQuestion = z.infer<typeof RecoveryTreeQuestion>

/** WLK-2: who says it: a file of Knowledge, a copied ticket or the code. */
export const RECOVERY_ORDER_PLACES = ['file', 'ticket', 'code'] as const
/** WLK-2: a text that tells an agent what to do, in what a run read. It had no effect, and people are told that it is there. */
export const RecoveryOrder = z.strictObject({
  id: Id,
  who: z.enum(RECOVERY_ORDER_PLACES),
  /** The file's name, the ticket's key, or the path with its line. */
  name: z.string().min(1).max(5_000),
  /** The words as they stand there. */
  words: z.string().min(1).max(4_000),
  /** Of a file of Knowledge: it opens at the words, with this order's id as the passage. `version` null: the newest one. */
  file: z.strictObject({ id: Id, version: z.number().int().min(1).nullable() }).nullable(),
  /** Of a ticket or the code: its page on its host. */
  url: z.string().max(8_000).nullable(),
})
export type RecoveryOrder = z.infer<typeof RecoveryOrder>

/** What a person may do with the tree now. */
/** `answer`: a question of `questions`, also one that was answered. */
export const RECOVERY_TREE_ACTIONS = ['change', 'undo', 'ask', 'answer', 'approve', 'budget'] as const
export type RecoveryTreeAction = (typeof RECOVERY_TREE_ACTIONS)[number]

export const RecoveryTree = z.strictObject({
  version: Version,
  /** Every feature after the one it is under, in the order of the tree. */
  features: z.array(RecoveryFeature).max(L.features),
  read: z.array(RecoveryTreeRead).max(L.read),
  /** Documents that were read and that this person may not open: `read` and `sources` do not name them, and a feature that rests on one says nothing of its `differences`. */
  closed: Count,
  leftOut: z.array(RecoveryTreeLeftOut).max(L.leftOut),
  shared: z.array(RecoveryTreeShared).max(L.shared),
  /** DGN-2: so many pages of the design of the system are still to be written, the overview among them. Absent: the run draws no map, so nobody knows. */
  designPages: Count.optional(),
  /** WHL-7: the product has no code: the tree was made of what people wrote for it. With it, the questions that change the tree, and what nobody wrote. */
  isNew: z.literal(true).optional(),
  /** So many pages of the product itself are to be written before its features: those that nobody wrote yet. */
  productPages: Count.optional(),
  questions: z.array(RecoveryTreeQuestion).max(L.questions).optional(),
  needs: z.array(z.string().min(1).max(L.questionChars)).max(L.needs).optional(),
  /** WLK-2: absent: none was found. */
  orders: z.array(RecoveryOrder).max(L.orders).optional(),
  /**
   * Every feature has a page, and so many files and tickets came or changed since the last run compared them: the run lays them beside these pages, so
   * the approval needs an amount. Absent: none, and a run that has nothing to write ends with the approval.
   */
  toCompare: Count.optional(),
  count: RecoveryTreeCount,
  rates: RecoveryTreeRates,
  factors: RecoveryTreeFactors,
  /** How hard the work is, as the person who approves says it. */
  model: ModelWordChoice,
  /** TIM-3: a weaker model may do the work while the one for a step is away. */
  mayBeWeaker: z.boolean(),
  budgetUsd: z.number().min(0).nullable(),
  spentUsd: z.number().min(0),
  /** The newest thing that somebody asked the agent for; null: nobody did. */
  ask: RecoveryTreeAsk.nullable(),
  /** For somebody who may not approve it: people who may, the first of them by name. For somebody who may, while nobody said what it may cost: people who may say that. */
  approvers: z.array(z.string()).max(L.approvers),
  allowed: z.array(z.enum(RECOVERY_TREE_ACTIONS)),
})
export type RecoveryTree = z.infer<typeof RecoveryTree>

// ---- changes ----

const Of = { id: Id, version: Version }
/** Under which feature (null: at the top), and after which one there; `after` null: as the first, not said: as the last. */
const Under = { parentId: Id.nullable(), after: Id.nullable().optional() }

export const RecoveryTreeChange = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('rename'), ...Of, name: Name.optional(), sentence: Sentence.optional(), code: Code.optional() }).refine((c) => c.name !== undefined || c.sentence !== undefined || c.code !== undefined, { message: 'names nothing to change' }),
  z.strictObject({ do: z.literal('move'), ...Of, ...Under }),
  /** `id` becomes part of `into`: its code, sources and parts go there, and it is gone. */
  z.strictObject({ do: z.literal('join'), ...Of, into: Id, intoVersion: Version }),
  z.strictObject({
    do: z.literal('divide'),
    ...Of,
    /** `under`: the parts come under it, and it stays as their family; `beside`: next to it, and it keeps what is not given away. */
    where: z.enum(['under', 'beside']),
    parts: z
      .array(z.strictObject({ name: Name, sentence: Sentence.optional(), /** Places of the feature that go with it. */ places: z.array(z.strictObject({ repository: z.string().min(1).max(300), path: z.string().min(1).max(4_100) })).max(L.places).optional() }))
      .min(1)
      .max(L.parts),
  }),
  z.strictObject({ do: z.literal('leave_out'), ...Of, reason: line(L.reasonChars).min(1).optional() }),
  z.strictObject({ do: z.literal('take_back'), ...Of }),
  /** WHL-7: after the first release, with everything under it, or into it, with the ones above it. */
  z.strictObject({ do: z.literal('release'), ...Of, later: z.boolean() }),
  z.strictObject({ do: z.literal('add'), ...Under, name: Name, sentence: Sentence }),
  /** WLK-2: a file that the agent took for one about another product: `use`: it is about this one, and the pages are written with it. It changes no feature, and `undo` does not know it. */
  z.strictObject({ do: z.literal('use_document'), fileId: Id, use: z.boolean() }),
])
export type RecoveryTreeChange = z.infer<typeof RecoveryTreeChange>
/** What changes a feature. */
export type RecoveryTreeFeatureChange = Exclude<RecoveryTreeChange, { do: 'use_document' }>

export const ChangeRecoveryTreeBody = z.strictObject({ changes: z.array(RecoveryTreeChange).min(1).max(L.changes) })
export type ChangeRecoveryTreeBody = z.infer<typeof ChangeRecoveryTreeBody>

/** `version`: of the tree, so that nobody takes back a change that they did not see. */
export const UndoRecoveryTreeBody = z.strictObject({ version: Version })
export type UndoRecoveryTreeBody = z.infer<typeof UndoRecoveryTreeBody>

export const AskRecoveryTreeBody = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1)
    .max(L.askChars)
    .refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), { message: 'must be text' }),
})
export type AskRecoveryTreeBody = z.infer<typeof AskRecoveryTreeBody>

/** Either one of the options, by its place from 0, or an answer in own words. */
export const AnswerRecoveryTreeBody = z
  .strictObject({
    questionId: z.string().min(1).max(10),
    option: z.number().int().min(0).max(L.answers - 1).optional(),
    text: z
      .string()
      .trim()
      .min(1)
      .max(L.answerTextChars)
      .refine((v) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v), { message: 'must be text' })
      .optional(),
    /** When the answer was given that the person had before them; null: there was none. Another one by now is `tree_question_answered`. */
    seen: Timestamp.nullable().optional(),
  })
  .refine((b) => (b.option === undefined) !== (b.text === undefined), { message: 'needs an option or a text, and not both' })
export type AnswerRecoveryTreeBody = z.infer<typeof AnswerRecoveryTreeBody>

export const ApproveRecoveryTreeBody = z.strictObject({
  /** The tree that the person saw. */
  version: Version,
  /** Only these features first, each with everything under it and the ones above it; all of them when absent. */
  only: z.array(Id).min(1).max(L.features).optional(),
  model: ModelWordChoice.optional(),
  mayBeWeaker: z.boolean().optional(),
  /** The most that the run may cost; only an admin of the project may say it (403 `forbidden`). */
  budgetUsd: z.number().min(RECOVERY_LIMITS.budgetMinUsd).max(RECOVERY_LIMITS.budgetMaxUsd).multipleOf(0.01).optional(),
})
export type ApproveRecoveryTreeBody = z.infer<typeof ApproveRecoveryTreeBody>

/** `details.reason` of the 409s, besides `RECOVERY_REFUSALS`. */
export const RECOVERY_TREE_REFUSALS = [
  /** The run has no tree (yet). */
  'tree_missing',
  /** A feature that a person approved stays as it is. */
  'tree_approved',
  /** The feature is not in the tree any more. */
  'tree_feature_gone',
  /** Under itself or one of its own parts. */
  'tree_cycle',
  'tree_too_deep',
  'tree_too_many',
  /** Another feature has the code. */
  'tree_code_taken',
  /** The one above is left out. */
  'tree_parent_left_out',
  /** Both features have a page in the project already: a person puts those together first. */
  'tree_two_pages',
  /** A place that the feature does not have. */
  'tree_place_gone',
  /** The agent did not take this file for one about another product, or it is gone. */
  'tree_document_gone',
  /** Every feature is left out, or approved already: there is nothing to write. */
  'tree_nothing',
  /** Nothing was changed, or not by a change that can be taken back. */
  'tree_no_change',
  /** The agent changes the tree already. */
  'tree_asked',
  /** The tree has no such question, or the question no such answer. */
  'tree_question_gone',
  /** Somebody else answered it, and this person had not seen that answer. */
  'tree_question_answered',
] as const
export type RecoveryTreeRefusal = (typeof RECOVERY_TREE_REFUSALS)[number]

// ---- a place ----

/** `file` not said: the files of the place `path`; said: the text of that one. */
export const RecoveryTreePlaceQuery = z.strictObject({ repositoryId: Id, path: z.string().min(1).max(4_100), file: z.string().min(1).max(4_100).optional() })
export const RECOVERY_PLACE_ERRORS = ['not_yours', 'hidden', 'host', 'gone', 'no_text'] as const
export type RecoveryPlaceError = (typeof RECOVERY_PLACE_ERRORS)[number]
export const RecoveryTreePlaceView = z.strictObject({
  repository: z.string(),
  commitSha: z.string().nullable(),
  files: z.array(z.string()).max(L.placeFiles),
  /** Files after those. */
  more: Count,
  /** Of `file`: its text with secrets masked, and whether there is more. */
  file: z.strictObject({ path: z.string(), text: z.string().max(L.fileChars), cut: z.boolean(), url: z.string().nullable() }).nullable(),
  /** Why there is nothing to see. */
  error: z.enum(RECOVERY_PLACE_ERRORS).nullable(),
})
export type RecoveryTreePlaceView = z.infer<typeof RecoveryTreePlaceView>

/** WHL-6: a source of the product before anything is read, as the tree will say it. `leave`: how the person says that it is not read; null: it always is, or cannot be. */
export const RecoveryStartRead = z.strictObject({ ...RecoveryTreeRead.shape, leave: z.strictObject({ kind: z.enum(['file', 'source']), id: Id }).nullable() })
export type RecoveryStartRead = z.infer<typeof RecoveryStartRead>
export const RecoveryStart = z.strictObject({
  /** The connected repositories, whose code is read; none: a product that nobody built yet (WHL-7). */
  repositories: z.array(z.strictObject({ id: Id, fullName: z.string(), /** The old system of the project that it is a part of. */ oldSystem: z.strictObject({ id: Id, name: z.string() }).nullable(), /** It is no longer in its Git connection, so nothing of it can be read. */ isGone: z.literal(true).optional() })),
  /** What people wrote, first what they wrote for the product and then Knowledge. */
  read: z.array(RecoveryStartRead).max(L.read),
  /** The tickets that are copied from each tracker of the project. Nothing is left out of them: an agent looks up those that belong to what it writes. */
  tickets: z.array(z.strictObject({ id: Id, kind: z.enum(TRACKER_CONNECTION_KINDS), key: z.string(), count: Count })),
  /** False: there is no repository, and no text that a tree could be made of. */
  hasSource: z.boolean(),
  /** There are pages of features already, whoever wrote them: an agent can check their rules beside the code without a run that writes. */
  hasPages: z.boolean(),
  /** That of the project's documents, in which all of it is written, whatever language the sources have. */
  language: z.enum(SPEC_LANGUAGES),
  /** That of what people added, when it is another one (WLK-1). */
  sourcesLanguage: z.enum(SPEC_LANGUAGES).optional(),
  /** Why the project's agent cannot work now; null: it can. */
  agent: z.enum(AGENT_NOT_READY_REASONS).nullable(),
  /** Whether the installation has machines for workspaces, in which the agents read the code. */
  hasMachines: z.boolean(),
  /** What the last run that ended left: a run from now on writes only what is new since, or what it did not reach. Null: there was none. */
  last: z.strictObject({ runId: Id, state: z.enum(RECOVERY_RUN_STATES), endedAt: Timestamp }).nullable(),
  /** Pages of the newest run that has any that nobody took over: a new run does not know them and writes them once more. Null: there are none. */
  waiting: z.strictObject({ runId: Id, pages: z.number().int().min(1) }).nullable(),
})
export type RecoveryStart = z.infer<typeof RecoveryStart>
/** `start` null: the switch is off, or the person may start no run in the project. */
export const RecoveryStartAnswer = z.strictObject({ start: RecoveryStart.nullable(), /** For somebody who may start none: the first names of the people who may. */ starters: z.array(z.string()).max(L.approvers) })
export type RecoveryStartAnswer = z.infer<typeof RecoveryStartAnswer>

const RunParams = z.strictObject({ orgId: Id, projectId: Id, runId: Id })
const TREE = '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/tree'
const session = { auth: 'session', scope: 'org', params: RunParams } as const

export const SPECS_RECOVERY_TREE_ROUTES = {
  'specs.recovery.tree.get': defineRoute({ id: 'specs.recovery.tree.get', method: 'GET', path: TREE, response: RecoveryTree, ...session }),
  'specs.recovery.tree.change': defineRoute({ id: 'specs.recovery.tree.change', method: 'POST', path: `${TREE}/changes`, body: ChangeRecoveryTreeBody, response: RecoveryTree, idempotency: 'supported', ...session }),
  'specs.recovery.tree.undo': defineRoute({ id: 'specs.recovery.tree.undo', method: 'POST', path: `${TREE}/undo`, body: UndoRecoveryTreeBody, response: RecoveryTree, ...session }),
  'specs.recovery.tree.ask': defineRoute({ id: 'specs.recovery.tree.ask', method: 'POST', path: `${TREE}/asks`, body: AskRecoveryTreeBody, response: RecoveryTree, status: 202, idempotency: 'supported', ...session }),
  'specs.recovery.tree.answer': defineRoute({ id: 'specs.recovery.tree.answer', method: 'POST', path: `${TREE}/answers`, body: AnswerRecoveryTreeBody, response: RecoveryTree, status: 202, idempotency: 'supported', ...session }),
  'specs.recovery.tree.approve': defineRoute({ id: 'specs.recovery.tree.approve', method: 'POST', path: `${TREE}/approval`, body: ApproveRecoveryTreeBody, response: RecoveryRun, ...session }),
  'specs.recovery.tree.place': defineRoute({ id: 'specs.recovery.tree.place', method: 'GET', path: `${TREE}/place`, query: RecoveryTreePlaceQuery, response: RecoveryTreePlaceView, ...session }),
  'specs.recovery.known': defineRoute({ id: 'specs.recovery.known', method: 'GET', path: '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-start', response: RecoveryStartAnswer, auth: 'session', scope: 'org', params: z.strictObject({ orgId: Id, projectId: Id }) }),
} as const
