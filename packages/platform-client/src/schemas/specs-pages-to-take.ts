/**
 * The pages that an agent wrote and that wait for a person (BIG-2, docs/specs/ask-the-agent.md#take-over-what-the-agent-wrote).
 *
 * GET /api/v1/orgs/:orgId/agent-chats/:chatId/pages[?messageId=]                                 specs.pagesToTake.ofChat   specs.project.view
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/pages                    specs.pagesToTake.ofRun    specs.project.view
 * GET /api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/pages/:proposalId              specs.pagesToTake.get      specs.project.view
 * GET /api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/pages/:messageId/:proposalId  specs.pagesToTake.getOfRun  specs.project.view
 *
 * The first two list the pages of an answer, of a chat or of a long run, those with a flag first; the third is one of them as it will be
 * when it is taken over, with what it rests on, and the fourth the same of a page of a run. **Take over** is `specs.agentChats.apply` (with `text` when somebody changed it); a page
 * that was made before with its text as suggestions gets it with `specs.suggestions.decide`. Nothing here writes anything.
 *
 * A chat is read by its person only: for everybody else, and in another organisation, it is 404. A page of a run whose answer is somebody
 * else's is in the list by its title, without what it says (`state` `not_yours`). WHL-3: the pages of a run that made a tree are the run's:
 * everybody who may read the run reads them (`mayRead`), but for those whose agent got words of a file that this person may not open.
 *
 * Switch `specs.full_depth`: while off all four answer 403 `feature_disabled`, and **Create** works as before.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { AGENT_CHAT_DOCUMENT_TYPES, AGENT_CHAT_LIMITS, AgentChatApplied, AgentChatChange } from './specs-agent-chat.ts'
import { FINDING_KINDS } from './specs-comments.ts'
import { REQUIREMENT_SOURCE_KINDS } from './specs-sources.ts'
import { PageTake } from './specs-page-takes.ts'

export const TAKE_OVER_LIMITS = {
  /** Pages in one list; `more` says how many there are beside them. */
  pages: 1_000,
  /** Characters of what a flag says. */
  flagChars: 400,
  /** Flags that the page of a preview names. */
  flags: 200,
  /** People that are named as those who may take a page over. */
  names: 5,
  /** Pages that were there before a long run, with what it suggested in them. */
  there: 50,
} as const

const Count = z.number().int().min(0)

/**
 * Why a page has a flag. `said`: the agent gave it, at a sentence. `point`: it rests on an open point. `rule`: an agent that read a rule
 * beside its code could not agree with it. `sections`: nothing is written under a heading. `sources`: what a place rests on is gone since, or
 * is not the reader's to open. `twice`: the run found another page that says the same.
 *
 * What the second agent left open (DPH-5): `asked`: a question that no source answers. `told`: a mistake that only a person can settle.
 * `cases`: cases of a requirement without an answer. `unlooked`: requirements that it did not get to.
 *
 * `edited` (BIG-3): the page exists, and somebody else wrote in it in the last day.
 */
export const PAGE_FLAG_REASONS = ['said', 'point', 'rule', 'sections', 'sources', 'twice', 'asked', 'told', 'cases', 'unlooked', 'edited'] as const
export type PageFlagReason = (typeof PAGE_FLAG_REASONS)[number]

export const PageFlag = z.strictObject({
  kind: z.enum(FINDING_KINDS),
  reason: z.enum(PAGE_FLAG_REASONS),
  /** Its place in the text (`AC-RO-001.2`, `#limits`); null for the whole page. */
  anchor: z.string().max(200).nullable(),
  /** The words of it: what the agent said, the point, the rule, the heading, the name of the source, the other page, the question, the requirement with its cases, the person who wrote in it. */
  text: z.string().max(TAKE_OVER_LIMITS.flagChars),
})
export type PageFlag = z.infer<typeof PageFlag>

/**
 * How a page stands. `writing`: its answer is not over yet. `waits`: nobody took it over. `text_waits`: the page is there, and its text waits
 * on it as suggestions (made before `specs.full_depth`). `taken`: it is there with its text. `gone`: it was deleted since. `not_yours`: it is
 * in an answer to somebody else, who takes it over. A page that was sent to the reader (specs-sent-pages.ts) is theirs to take over, too.
 */
export const PAGE_TO_TAKE_STATES = ['writing', 'waits', 'text_waits', 'taken', 'gone', 'not_yours'] as const
export type PageToTakeState = (typeof PAGE_TO_TAKE_STATES)[number]

export const PageToTake = z.strictObject({
  /** Null: the chat was deleted. */
  chatId: Id.nullable(),
  messageId: Id,
  proposalId: z.string().max(4),
  documentType: z.enum(AGENT_CHAT_DOCUMENT_TYPES),
  title: z.string().max(200),
  /** What the agent said that it is. */
  summary: z.string().max(300),
  /** BIG-3: the agent wants to change a page that exists, at so many places; null: it is a new page. */
  change: z.strictObject({ documentId: Id, places: Count }).nullable(),
  /** The feature or the folder that it goes under; null: the top. */
  under: z.string().max(1_000).nullable(),
  state: z.enum(PAGE_TO_TAKE_STATES),
  /** WHL-3: of a page that is `not_yours`: it belongs to a run, and the reader may read it whole. Absent: no. */
  mayRead: z.boolean().optional(),
  /** Whose answer it is in, when that is somebody else. */
  of: z.strictObject({ id: Id, name: z.string() }).nullable(),
  /** BIG-3: whom it was sent to, to read it and take it over, and by whom. To those two and the person of the chat only; for everybody else null. */
  sent: z.strictObject({ to: z.strictObject({ id: Id, name: z.string() }), by: z.strictObject({ id: Id, name: z.string() }).nullable(), at: Timestamp, /** It is with the reader. */ isToMe: z.boolean() }).nullable(),
  /** BIG-3: the organisation wants a page of a spec read and accepted alone (`orgs.acceptOneByOne`): a press on many leaves it out. */
  oneByOne: z.boolean(),
  /** Where it is, once it was made. */
  created: AgentChatApplied.shape.created.unwrap().nullable(),
  /** The suggestions that still wait on it (`text_waits`). */
  suggestionIds: z.array(Id).max(AGENT_CHAT_LIMITS.sectionsPerDocument),
  requirements: Count,
  criteria: Count,
  /** How many places of the text rest on a file, a ticket or another thing that people wrote, and on lines of code. */
  sources: Count,
  code: Count,
  /** Rules that a run still compares with the code: what it corrects goes into the text until somebody takes it over. */
  checking: Count,
  /** A second agent looks right now whether it is complete (DPH-5): what it adds goes into the text until somebody takes it over. */
  isLookedAt: z.boolean(),
  /** The most important one, and how many there are. */
  flag: PageFlag.nullable(),
  flags: Count,
})
export type PageToTake = z.infer<typeof PageToTake>

/** WLK-2: a page that was there before a long run, on which what the run found waits as suggestions: the overview of the system, a page of the product. */
export const PageWithChanges = z.strictObject({
  documentId: Id,
  documentType: z.enum(['product', 'steering', 'system_design', 'feature']),
  name: z.string().max(200),
  title: z.string().max(200),
  /** How many wait, and the first of them. */
  waiting: z.number().int().min(1),
  suggestionId: Id,
})
export type PageWithChanges = z.infer<typeof PageWithChanges>

export const PagesToTake = z.strictObject({
  projectId: Id,
  /** The chat's title; null for a run. */
  title: z.string().nullable(),
  /** Those that wait with a flag, the others that wait, then what is there; each in the order in which they are made: a feature after the one it goes under. */
  items: z.array(PageToTake).max(TAKE_OVER_LIMITS.pages),
  more: Count,
  /** Whether the reader may take one over, and who may when they may not. */
  mayTake: z.boolean(),
  whoMay: z.array(z.string()).max(TAKE_OVER_LIMITS.names),
  /** Of a long run: the pages that were there before, with what it suggested in them and nobody decided. Absent: none. */
  there: z.array(PageWithChanges).max(TAKE_OVER_LIMITS.there).optional(),
  /** BIG-3: the reader's last press on many of these pages, while it works and as long as it can be taken back. */
  take: PageTake.nullable(),
})
export type PagesToTake = z.infer<typeof PagesToTake>

/** What a place of the text rests on, as the reader may see it. */
export const PageToTakeSource = z.strictObject({
  anchor: z.string().max(200),
  kind: z.enum(REQUIREMENT_SOURCE_KINDS),
  /** The file, the ticket, the point, or the place in the code; null for something that was only concluded. */
  name: z.string().nullable(),
  /** The chapters of the file, from the top. */
  section: z.string().nullable(),
  /** Its words; of a conclusion, why. */
  quote: z.string().nullable(),
})
export type PageToTakeSource = z.infer<typeof PageToTakeSource>

export const PageToTakeText = z.strictObject({
  page: PageToTake,
  /** Which kind of document it becomes: the editor needs it. */
  kind: z.string(),
  /** The page as it will be when it is taken over now. */
  markdown: z.string(),
  /** Parts of the agent's text that a page of this kind cannot hold. */
  leftOut: z.array(z.string()).max(AGENT_CHAT_LIMITS.sectionsPerDocument),
  flags: z.array(PageFlag).max(TAKE_OVER_LIMITS.flags),
  sources: z.array(PageToTakeSource),
  /** Of a change of a page that exists: what stands there and what it becomes, in place of `markdown`, which is empty. */
  changes: z.array(AgentChatChange).max(AGENT_CHAT_LIMITS.changesPerProposal),
})
export type PageToTakeText = z.infer<typeof PageToTakeText>

const ChatParams = z.strictObject({ orgId: Id, chatId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const SPECS_PAGES_TO_TAKE_ROUTES = {
  'specs.pagesToTake.ofChat': defineRoute({
    id: 'specs.pagesToTake.ofChat',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/pages',
    params: ChatParams,
    query: z.strictObject({ /** Only those of this answer. */ messageId: Id.optional() }),
    response: PagesToTake,
    ...session,
  }),
  'specs.pagesToTake.ofRun': defineRoute({
    id: 'specs.pagesToTake.ofRun',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/pages',
    params: z.strictObject({ orgId: Id, projectId: Id, runId: Id }),
    response: PagesToTake,
    ...session,
  }),
  'specs.pagesToTake.get': defineRoute({
    id: 'specs.pagesToTake.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/pages/:proposalId',
    params: ChatParams.extend({ messageId: Id, proposalId: z.string().regex(/^p[0-9]{1,2}$/) }),
    response: PageToTakeText,
    ...session,
  }),
  'specs.pagesToTake.getOfRun': defineRoute({
    id: 'specs.pagesToTake.getOfRun',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/spec-projects/:projectId/recovery-runs/:runId/pages/:messageId/:proposalId',
    params: z.strictObject({ orgId: Id, projectId: Id, runId: Id, messageId: Id, proposalId: z.string().regex(/^p[0-9]{1,2}$/) }),
    response: PageToTakeText,
    ...session,
  }),
} as const
