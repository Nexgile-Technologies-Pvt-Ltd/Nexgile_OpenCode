/**
 * SRC-19 (#922): files that are deleted because their original had to go, for the organisation's Owners and Admins
 * (`knowledge.erase`, with a session only):
 *
 * GET    /api/v1/orgs/:orgId/knowledge/:fileId/legal-deletion    specs.knowledgeRemovals.preview
 * POST   /api/v1/orgs/:orgId/knowledge/:fileId/legal-deletion    specs.knowledgeRemovals.create (201)
 * GET    /api/v1/orgs/:orgId/knowledge-removals                  specs.knowledgeRemovals.list
 * GET    /api/v1/orgs/:orgId/knowledge-removals/:removalId       specs.knowledgeRemovals.get
 *
 * `create` deletes the file with every copy of its original and what is attached to it, at once and for good, also while
 * the source still has it, and no sync or script brings it back. The other way a file gets here is the rule of its source
 * (`deleteAfterDays` of `specs.knowledge.sources.update`). `list` and `get` are the report: what was removed, when and
 * why, and where 40 characters or more of it still stand. It names no file and holds no word of one.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Page, PageQuery, Timestamp } from './common.ts'
import { SourceWord } from './specs-knowledge.ts'

/** A quote counts from this many characters on, compared without regard to capitals, dashes, Markdown marks and line breaks. */
export const KNOWLEDGE_REMOVAL_QUOTE_CHARS = 40
/** The places kept for one file. */
export const KNOWLEDGE_REMOVAL_PLACES_MAX = 500

/** What can still hold words of a removed file. `knowledge_file`: another file that says nearly the same. */
export const KNOWLEDGE_REMOVAL_PLACE_KINDS = [
  'document',
  'suggestion',
  'comment',
  'drawing',
  'spec',
  'chat',
  'agent_job',
  'work_item',
  'test_case',
  'test_run',
  'test_bug',
  'demand_list',
  'shared_requirement',
  'open_point',
  'difference',
  'old_spec_decision',
  'rule_sample',
  'word_change',
  'value_change',
  'outside_action_list',
  'question_set',
  'feedback_item',
  'feedback_theme',
  'ticket',
  'term',
  'template',
  'parity_plan',
  'cutover_plan',
  'product_merge',
  'lost_program',
  'platform_upgrade',
  'release',
  'automation',
  'project',
  'project_request',
  'expert_interview',
  'urgent_fix',
  'change_request',
  'finding',
  'skill',
  'studio_project',
  'studio_store',
  'company_map',
  'studio_given',
  'studio_text',
  'studio_judge',
  'studio_decision_table',
  'studio_outside_agent',
  'quality_question',
  'topic',
  'knowledge_file',
] as const
export type KnowledgeRemovalPlaceKind = (typeof KNOWLEDGE_REMOVAL_PLACE_KINDS)[number]

const Count = z.number().int().min(0)

export const KnowledgeRemoval = z.strictObject({
  id: Id,
  /** The id the file had. */
  fileId: Id,
  /** Its project; null for one of the organisation's own files, and once the project is gone. */
  project: z.strictObject({ id: Id, key: z.string().max(20), name: z.string().max(200) }).nullable(),
  /** `source`: the rule of its source; `legal`: an Owner or Admin deleted it for legal reasons. */
  reason: SourceWord,
  /** The source it came from, while that is here, and its kind; both null for a file a person added. */
  source: z.strictObject({ id: Id, name: z.string().max(100) }).nullable(),
  sourceKind: SourceWord.nullable(),
  /** The file it was attached to and went with. */
  withFileId: Id.nullable(),
  /** `source`: since when it was gone there, and after how many days the rule deleted it. */
  goneAt: Timestamp.nullable(),
  afterDays: Count.nullable(),
  /** Who asked, and when; null for the rule of a source, and once that person's account is deleted. */
  askedBy: z.strictObject({ id: Id, name: z.string().max(200) }).nullable(),
  askedAt: Timestamp,
  /** `removing`: its text and stored bytes go within minutes; `removed`: nothing of it is left here. */
  state: z.enum(['removing', 'removed']),
  removedAt: Timestamp.nullable(),
  /** What was stored of it. */
  versions: Count,
  bytes: Count,
  /** Quotes kept in links to it (sources of requirements, open points, a document's earlier history) that went with it. */
  quotesCleared: Count,
  /** `waiting`: not looked for yet; `known`; `partly`: there are more than KNOWLEDGE_REMOVAL_PLACES_MAX; `unknown`: they could not be looked for before the text went. */
  placesState: z.enum(['waiting', 'known', 'partly', 'unknown']),
  /** The places where words of it still stood when it went. */
  placeCount: Count,
})
export type KnowledgeRemoval = z.infer<typeof KnowledgeRemoval>

export const KnowledgeRemovalPlace = z.strictObject({
  /** One of KNOWLEDGE_REMOVAL_PLACE_KINDS; an open list. */
  kind: SourceWord,
  objectId: z.string().max(200),
  /** What it is called; null for what only some people may see (a conversation, a restricted finding), and once it is gone. */
  title: z.string().max(300).nullable(),
  /** Its page in the web app, starting with `/o/`; null when it has none, or is gone. */
  url: z.string().max(500).nullable(),
  /** Its project's name; null for something of the organisation. */
  projectName: z.string().max(200).nullable(),
  /** Whose conversation it is. */
  person: z.string().max(200).nullable(),
  /** How many passages of the file, and the characters of the longest. */
  passages: z.number().int().min(1),
  chars: z.number().int().min(1),
  /** False: only an earlier version, or its history, has them. */
  current: z.boolean(),
  /** It was deleted since. */
  gone: z.boolean(),
})
export type KnowledgeRemovalPlace = z.infer<typeof KnowledgeRemovalPlace>

export const KnowledgeRemovalDetail = z.strictObject({ removal: KnowledgeRemoval, places: z.array(KnowledgeRemovalPlace).max(KNOWLEDGE_REMOVAL_PLACES_MAX) })
export type KnowledgeRemovalDetail = z.infer<typeof KnowledgeRemovalDetail>

/** What a deletion for legal reasons would take. */
export const KnowledgeRemovalPreview = z.strictObject({
  versions: Count,
  bytes: Count,
  /** Files attached to it. */
  attached: Count,
  /** Copies of the same original elsewhere in the organisation. */
  copies: Count,
  /** Quotes kept in links to these files. */
  quotes: Count,
  /** Whether it has an original that would not be copied again. */
  hasOriginal: z.boolean(),
})
export type KnowledgeRemovalPreview = z.infer<typeof KnowledgeRemovalPreview>

/** The rows of the report for the file, the ones attached to it and the other copies; the file itself last. */
export const KnowledgeRemovalResult = z.strictObject({ removals: z.array(z.strictObject({ id: Id, fileId: Id })) })
export type KnowledgeRemovalResult = z.infer<typeof KnowledgeRemovalResult>

const FileParams = z.strictObject({ orgId: Id, fileId: Id })
const session = { auth: 'session', scope: 'org' } as const

export const KNOWLEDGE_REMOVAL_ROUTES = {
  'specs.knowledgeRemovals.preview': defineRoute({ id: 'specs.knowledgeRemovals.preview', method: 'GET', path: '/api/v1/orgs/:orgId/knowledge/:fileId/legal-deletion', params: FileParams, response: KnowledgeRemovalPreview, ...session }),
  'specs.knowledgeRemovals.create': defineRoute({
    id: 'specs.knowledgeRemovals.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/knowledge/:fileId/legal-deletion',
    params: FileParams,
    response: KnowledgeRemovalResult,
    status: 201,
    idempotency: 'supported',
    ...session,
  }),
  'specs.knowledgeRemovals.list': defineRoute({ id: 'specs.knowledgeRemovals.list', method: 'GET', path: '/api/v1/orgs/:orgId/knowledge-removals', params: z.strictObject({ orgId: Id }), query: PageQuery, response: Page(KnowledgeRemoval), ...session }),
  'specs.knowledgeRemovals.get': defineRoute({
    id: 'specs.knowledgeRemovals.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/knowledge-removals/:removalId',
    params: z.strictObject({ orgId: Id, removalId: Id }),
    response: KnowledgeRemovalDetail,
    ...session,
  }),
} as const
