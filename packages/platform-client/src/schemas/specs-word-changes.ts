/**
 * OLD-6: one word instead of another in the rules of a product, and only what follows runs again (docs/specs/terms.md, "Change
 * a word everywhere"; service: `apps/platform-api/src/specs/word-changes`). Below
 * `/orgs/:orgId/spec-projects/:projectId/word-changes`:
 *
 * GET    /                          specs.wordChanges.list    specs.document.read: the last changes, the newest first
 * POST   /look                      specs.wordChanges.look    specs.document.read: what a change would do, and what it may cost. Stores nothing
 * POST   /                          specs.wordChanges.create  specs.document.edit (201): makes a trial of ten rules
 * GET    /:changeId                 specs.wordChanges.get     specs.document.read: how far it is, and the numbers
 * GET    /:changeId/texts           specs.wordChanges.texts   specs.document.read: the old and the new words, a page at a time
 * POST   /:changeId/make            specs.wordChanges.make    specs.document.edit: makes all new words, for at most so much money
 * POST   /:changeId/put             specs.wordChanges.put     specs.document.edit: writes them into the documents
 * POST   /:changeId/follow          specs.wordChanges.follow  specs.document.edit: the names, or the tests, get the new words too
 * POST   /:changeId/decide          specs.wordChanges.decide  specs.document.edit: what a person says of one text
 * POST   /:changeId/stop, /back     specs.wordChanges.stop …  specs.document.edit
 *
 * 409 `conflict` has `details.reason`: `other_change` (`details.changeId`), `nothing_to_change`, `change_state`.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

export const WORD_CHANGE_LIMITS = {
  /** Words that are exchanged in one go. */
  words: 20,
  wordChars: 100,
  meaningChars: 1_000,
  /** What a person says about how the rules are written. */
  writingChars: 2_000,
  /** Texts of the trial, and the most it may cost, in US dollars. */
  trial: 10,
  trialUsd: 1,
  /** Changes of a project that are kept; the oldest one that is over goes first. */
  changes: 50,
  budgetMinUsd: 0.05,
  budgetMaxUsd: 10_000,
  /** How often an agent is asked about a text before a person sees to it. */
  tries: 2,
  /** Jobs that fail one after another before the work pauses. */
  failuresInARow: 3,
  textChars: 4_000,
  whyChars: 600,
  page: 50,
} as const
const L = WORD_CHANGE_LIMITS

export const WORD_LANGUAGES = ['en', 'de', 'fr'] as const
/** `exchange`: only the word; `rewrite`: an agent writes each rule again, and another one reads it beside the code. */
export const WORD_CHANGE_WAYS = ['exchange', 'rewrite'] as const
export type WordChangeWay = (typeof WORD_CHANGE_WAYS)[number]
export const WORD_CHANGE_STATES = ['trial', 'making', 'ready', 'putting', 'done', 'going_back', 'back', 'stopped'] as const
export type WordChangeState = (typeof WORD_CHANGE_STATES)[number]
export const WORD_CHANGE_PAUSES = ['budget', 'daily_limit', 'failures', 'agent_unavailable'] as const
export type WordChangePause = (typeof WORD_CHANGE_PAUSES)[number]
export const WORD_TEXT_KINDS = ['rule', 'name', 'test'] as const
export type WordTextKind = (typeof WORD_TEXT_KINDS)[number]
export const WORD_TEXT_STATES = [
  /** An agent is asked for it, or reads it. */
  'waiting',
  /** The new words are there, and not in the document yet. */
  'made',
  /** A person sees to it; `reason` says why. */
  'person',
  /** A suggestion in the document waits for a person, for people had confirmed the rule. */
  'proposed',
  'changed',
  /** Somebody said that it stays as it is, or nothing in it has to change. */
  'left',
  /** The old words are back. */
  'back',
  /** Somebody wrote something else since: going back left it as it is. */
  'kept',
] as const
export type WordTextState = (typeof WORD_TEXT_STATES)[number]
export const WORD_TEXT_REASONS = [
  /** The text says the new word already: with both the same, two things have one name. */
  'both_words',
  /** The agent would change more than the grammar. */
  'grammar',
  /** The agent that read the new words beside the code did not agree to them. */
  'against_code',
  /** No lines of code are named for the rule, or nobody can read them: no agent can check the new words. */
  'no_code',
  'no_answer',
  'approved',
  'in_the_way',
  'changed_meanwhile',
  'gone',
  'no_right',
] as const
export type WordTextReason = (typeof WORD_TEXT_REASONS)[number]

export const ChangedWord = z.strictObject({
  from: z.string().trim().min(1).max(L.wordChars),
  to: z.string().trim().min(1).max(L.wordChars),
  meaning: z.string().trim().max(L.meaningChars).default(''),
  language: z.enum(WORD_LANGUAGES).default('en'),
})
export type ChangedWord = z.output<typeof ChangedWord>

const About = {
  way: z.enum(WORD_CHANGE_WAYS),
  words: z.array(ChangedWord).max(L.words),
  /** How the rules are to be written, for the agent that writes them again. */
  writing: z.string().trim().max(L.writingChars).default(''),
  /** With `exchange`: a quick model reads each sentence and puts its grammar in order. */
  grammar: z.boolean().default(true),
}
const saysSomething = (b: { way: WordChangeWay; words: readonly unknown[]; writing: string }) => b.words.length > 0 || (b.way === 'rewrite' && b.writing !== '')
export const LookAtWordsBody = z.strictObject(About).refine(saysSomething, { path: ['words'], message: 'Name a word, or say how the rules are to be written.' })
export type LookAtWordsBody = z.input<typeof LookAtWordsBody>
export const CreateWordChangeBody = z
  .strictObject({
    ...About,
    /** Also for what is written from now on: the new words go on the project's list of terms once the change is in the documents. */
    keep: z.boolean().default(true),
  })
  .refine(saysSomething, { path: ['words'], message: 'Name a word, or say how the rules are to be written.' })
export type CreateWordChangeBody = z.input<typeof CreateWordChangeBody>

const Count = z.int().min(0)
const Estimate = z.object({ lowUsd: z.number().min(0), highUsd: z.number().min(0), measured: z.boolean() })
export type WordChangeEstimate = z.output<typeof Estimate>
const Person = z.object({ id: Id, name: z.string() }).nullable()

/** A part of a text, in UTF-16 code units: what is another word there. */
const Span = z.object({ from: Count, to: Count })
export const WordChangeText = z.object({
  id: Id,
  kind: z.enum(WORD_TEXT_KINDS),
  state: z.enum(WORD_TEXT_STATES),
  reason: z.enum(WORD_TEXT_REASONS).nullable(),
  isTrial: z.boolean(),
  /** People had confirmed the words before. */
  isConfirmed: z.boolean(),
  /** An agent, or a person, changed more than the word. */
  by: z.enum(['words', 'agent', 'person']).nullable(),
  /** The document, or the test case. */
  title: z.string(),
  documentId: Id.nullable(),
  documentName: z.string().nullable(),
  caseId: Id.nullable(),
  caseNumber: z.int().min(1).nullable(),
  ref: z.string().nullable(),
  heading: z.string().nullable(),
  before: z.string(),
  after: z.string().nullable(),
  beforeSpans: z.array(Span),
  afterSpans: z.array(Span),
  /** What the agent said that did not agree, or the sentence that it would write. */
  why: z.string().nullable(),
  suggestionId: Id.nullable(),
})
export type WordChangeText = z.output<typeof WordChangeText>

export const WordChangeLook = z.object({
  /** Rules of the project's features, and those of them that have one of the words. */
  rules: Count,
  using: Count,
  /** Those that get new words without a person, by and by: `confirmed` of them only as a suggestion. */
  change: Count,
  confirmed: Count,
  person: z.array(z.object({ reason: z.enum(WORD_TEXT_REASONS), rules: Count })),
  /** Uses in a quotation, in code or in a name: they stay. */
  left: Count,
  names: Count,
  tests: Count,
  /** Null for who may not start it, and when no agent is asked. */
  estimate: Estimate.nullable(),
  /** The most that the trial may cost; null without an agent. */
  trialUsd: z.number().min(0).nullable(),
  examples: z.array(z.object({ title: z.string(), ref: z.string().nullable(), before: z.string(), after: z.string().nullable(), beforeSpans: z.array(Span), afterSpans: z.array(Span), reason: z.enum(WORD_TEXT_REASONS).nullable() })),
  /** Two rows, or one, that cannot be exchanged so. */
  problem: z.object({ index: Count, problem: z.enum(['no_words', 'same', 'twice']) }).nullable(),
})
export type WordChangeLook = z.output<typeof WordChangeLook>

const Counts = z.object({ all: Count, waiting: Count, made: Count, person: Count, proposed: Count, changed: Count, left: Count, back: Count, kept: Count })
export type WordChangeCounts = z.output<typeof Counts>
export const WORD_CHANGE_ACTIONS = ['make', 'put', 'follow', 'decide', 'stop', 'back'] as const
export type WordChangeAction = (typeof WORD_CHANGE_ACTIONS)[number]

export const WordChange = z.object({
  id: Id,
  state: z.enum(WORD_CHANGE_STATES),
  pause: z.enum(WORD_CHANGE_PAUSES).nullable(),
  error: z.string().nullable(),
  way: z.enum(WORD_CHANGE_WAYS),
  words: z.array(ChangedWord),
  writing: z.string(),
  grammar: z.boolean(),
  keep: z.boolean(),
  createdAt: Timestamp,
  createdBy: Person,
  /** Which texts are being written now. */
  putting: z.enum(WORD_TEXT_KINDS).nullable(),
  putAt: Timestamp.nullable(),
  putBy: Person,
  backAt: Timestamp.nullable(),
  backBy: Person,
  /** The ten of the trial, and all rules. */
  trial: Counts,
  rules: Counts,
  /** Rules whose grammar an agent put in order. */
  byAgent: Count,
  /** Why rules wait for a person, or stayed as they are when the change was taken back. */
  reasons: z.array(z.object({ reason: z.enum(WORD_TEXT_REASONS), rules: Count })),
  names: Counts,
  tests: Counts,
  /** Rules that say something else now and that were compared with a handbook before: they are compared again. */
  handbook: Count,
  /** Null for who may not start agents. */
  spentUsd: z.number().min(0).nullable(),
  budgetUsd: z.number().min(0).nullable(),
  /** What the texts that wait may cost; null when no agent is asked. */
  estimate: Estimate.nullable(),
  /** Whether the new words are on the project's list; a code says why not. */
  terms: z.enum(['not_asked', 'waiting', 'kept', 'refused', 'back']),
  allowed: z.array(z.enum(WORD_CHANGE_ACTIONS)),
})
export type WordChange = z.output<typeof WordChange>
export const WordChanges = z.object({
  changes: z.array(WordChange),
  mayChange: z.boolean(),
  enabled: z.boolean(),
})
export type WordChanges = z.output<typeof WordChanges>

export const WORD_TEXT_SHOWS = ['all', 'agent', 'person', 'proposed', 'trial', 'kept'] as const
export type WordTextShow = (typeof WORD_TEXT_SHOWS)[number]
export const ListWordTextsQuery = z.strictObject({
  kind: z.enum(WORD_TEXT_KINDS).optional(),
  show: z.enum(WORD_TEXT_SHOWS).optional(),
  cursor: z.string().min(1).max(200).optional(),
})
export type ListWordTextsQuery = z.input<typeof ListWordTextsQuery>
export const WordChangeTexts = z.object({ texts: z.array(WordChangeText), nextCursor: z.string().nullable(), total: Count })
export type WordChangeTexts = z.output<typeof WordChangeTexts>

/** `budgetUsd`: what the agents may cost in all; needed when an agent is asked. */
export const MakeWordChangeBody = z.strictObject({ budgetUsd: z.number().min(L.budgetMinUsd).max(L.budgetMaxUsd).optional() })
export type MakeWordChangeBody = z.input<typeof MakeWordChangeBody>
export const FollowWordChangeBody = z.strictObject({ kind: z.enum(['name', 'test']) })
export type FollowWordChangeBody = z.input<typeof FollowWordChangeBody>
/**
 * `take`: the new words go into the document, or these `text`; `leave`: it stays as it is. `seen` is what the person had before them: when
 * somebody else decided here meanwhile, the answer is refused with `decided_meanwhile`, and `details.text` is the text as it is now.
 */
export const DecideWordTextBody = z.strictObject({
  textId: Id,
  decision: z.enum(['take', 'leave']),
  text: z.string().trim().min(1).max(L.textChars).optional(),
  seen: z.strictObject({ state: z.enum(WORD_TEXT_STATES), after: z.string().nullable() }).optional(),
})
export type DecideWordTextBody = z.input<typeof DecideWordTextBody>

export const WORD_CHANGE_REFUSALS = ['other_change', 'nothing_to_change', 'change_state', 'decided_meanwhile'] as const
export type WordChangeRefusal = (typeof WORD_CHANGE_REFUSALS)[number]
/** What `specs.word_change.changed` says happened. */
export const WORD_CHANGE_EVENTS = ['created', 'tried', 'making', 'ready', 'putting', 'put', 'followed', 'decided', 'stopped', 'paused', 'continued', 'going_back', 'back'] as const
export type WordChangeEvent = (typeof WORD_CHANGE_EVENTS)[number]

const CHANGES = '/api/v1/orgs/:orgId/spec-projects/:projectId/word-changes'
const CHANGE = `${CHANGES}/:changeId`
const ProjectParams = z.strictObject({ orgId: Id, projectId: Id })
const ChangeParams = z.strictObject({ orgId: Id, projectId: Id, changeId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_WORD_CHANGE_ROUTES = {
  'specs.wordChanges.list': defineRoute({ id: 'specs.wordChanges.list', method: 'GET', path: CHANGES, params: ProjectParams, response: WordChanges, ...session }),
  'specs.wordChanges.look': defineRoute({ id: 'specs.wordChanges.look', method: 'POST', path: `${CHANGES}/look`, params: ProjectParams, body: LookAtWordsBody, response: WordChangeLook, ...session }),
  'specs.wordChanges.create': defineRoute({ id: 'specs.wordChanges.create', method: 'POST', path: CHANGES, params: ProjectParams, body: CreateWordChangeBody, response: WordChange, status: 201, idempotency: 'supported', ...session }),
  'specs.wordChanges.get': defineRoute({ id: 'specs.wordChanges.get', method: 'GET', path: CHANGE, params: ChangeParams, response: WordChange, ...session }),
  'specs.wordChanges.texts': defineRoute({ id: 'specs.wordChanges.texts', method: 'GET', path: `${CHANGE}/texts`, params: ChangeParams, query: ListWordTextsQuery, response: WordChangeTexts, ...session }),
  'specs.wordChanges.make': defineRoute({ id: 'specs.wordChanges.make', method: 'POST', path: `${CHANGE}/make`, params: ChangeParams, body: MakeWordChangeBody, response: WordChange, ...session }),
  'specs.wordChanges.put': defineRoute({ id: 'specs.wordChanges.put', method: 'POST', path: `${CHANGE}/put`, params: ChangeParams, response: WordChange, ...session }),
  'specs.wordChanges.follow': defineRoute({ id: 'specs.wordChanges.follow', method: 'POST', path: `${CHANGE}/follow`, params: ChangeParams, body: FollowWordChangeBody, response: WordChange, ...session }),
  'specs.wordChanges.decide': defineRoute({ id: 'specs.wordChanges.decide', method: 'POST', path: `${CHANGE}/decide`, params: ChangeParams, body: DecideWordTextBody, response: WordChangeText, ...session }),
  'specs.wordChanges.stop': defineRoute({ id: 'specs.wordChanges.stop', method: 'POST', path: `${CHANGE}/stop`, params: ChangeParams, response: WordChange, ...session }),
  'specs.wordChanges.back': defineRoute({ id: 'specs.wordChanges.back', method: 'POST', path: `${CHANGE}/back`, params: ChangeParams, response: WordChange, ...session }),
} as const
