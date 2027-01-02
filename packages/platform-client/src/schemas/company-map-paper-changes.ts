/**
 * What changed in the documents of Knowledge on which the company map rests, and which entries it hits (DRF-3, docs/cloud/company-map-drafts.md#when-a-document-changes). Shapes only.
 *
 * GET  /api/v1/orgs/:orgId/company-map/paper-changes           companyMap.paperChanges         company_map.read
 * POST /api/v1/orgs/:orgId/company-map/paper-changes/:paper    companyMap.answerPaperChanges   company_map.approve   "it is right as it is", "use it again"
 *
 * Everybody sees that a document changed on which an entry rests that they may see. Its name, the sentence and what stands there now are for those who may open it.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { CompanyMapSourceChange, COMPANY_MAP_CHANGE_STATES } from './company-map-changes.ts'
import { CompanyMapVersionMark } from './company-map.ts'

export const COMPANY_MAP_PAPER_CHANGE_LIMITS = {
  /** Documents in one answer, those because of which an entry gives no answer first. `total` counts all. */
  papers: 50,
  /** Changes of one document in one answer. */
  changes: 100,
} as const
const L = COMPANY_MAP_PAPER_CHANGE_LIMITS
const Count = z.number().int().min(0)
const ChangeId = z.string().min(1).max(64)

/**
 * `words`: the sentence says something else now. `around`: it stands there, and the paragraph around it says something else. `gone`: it does not stand there any more. `deleted`, `replaced` and
 * `ended` are about the document: it was deleted, another one counts instead of it, or it does not count any more.
 */
export const COMPANY_MAP_PAPER_CHANGE_CODES = ['words', 'around', 'gone', 'deleted', 'replaced', 'ended'] as const

export const CompanyMapPaperChange = z.strictObject({
  id: ChangeId,
  code: z.enum(COMPANY_MAP_PAPER_CHANGE_CODES),
  /** The sentence on which the entries rest. Null: the change is about the document, or the caller may not open it. */
  was: z.string().max(4_000).nullable(),
  /** What stands there now, or the paragraph around it. Null also when nothing does. */
  is: z.string().max(2_000).nullable(),
  state: z.enum(COMPANY_MAP_CHANGE_STATES),
  /** So long the entries give answers while somebody is asked. */
  until: Timestamp.nullable(),
  hits: CompanyMapSourceChange.shape.hits,
  /** What the caller can answer now. `right`: the entries are right as they are. `again`: the document is as it was. */
  answers: z.array(z.enum(['right', 'again'])).max(1),
})
export type CompanyMapPaperChange = z.infer<typeof CompanyMapPaperChange>

export const CompanyMapPaperChanges = z.strictObject({
  /** Names the document here, and nowhere else. */
  paper: ChangeId,
  /** Null: the caller may not open it, or it is gone. */
  file: Id.nullable(),
  name: z.string().max(400).nullable(),
  /** When the first of these changes was seen. */
  foundAt: Timestamp,
  changes: z.array(CompanyMapPaperChange).min(1).max(L.changes),
  total: Count,
  /** Names all of this together. An answer says to which one it belongs. */
  mark: z.string().min(1).max(64),
})
export type CompanyMapPaperChanges = z.infer<typeof CompanyMapPaperChanges>

export const CompanyMapPaperChangesList = z.strictObject({ items: z.array(CompanyMapPaperChanges).max(L.papers), total: Count })
export type CompanyMapPaperChangesList = z.infer<typeof CompanyMapPaperChangesList>

export const CompanyMapAnswerPaperChanges = z.strictObject({
  mark: z.string().min(1).max(64),
  answers: z.array(z.strictObject({ id: ChangeId, is: z.enum(['right', 'again']) })).min(1).max(L.changes).refine((all) => new Set(all.map(({ id }) => id)).size === all.length, 'A change is answered twice.'),
})
export type CompanyMapAnswerPaperChanges = z.input<typeof CompanyMapAnswerPaperChanges>

export const CompanyMapPaperChangesAnswered = z.strictObject({
  /** The document as it is now. Null: nothing is left to say about it. */
  paper: CompanyMapPaperChanges.nullable(),
  /** So many entries give an answer again, or go on with the answer that they gave. */
  right: Count,
  /** So many that the caller sees are still stopped or asked about: because of another change, or because a part of them is not for the caller. */
  open: Count,
  version: CompanyMapVersionMark.nullable(),
})
export type CompanyMapPaperChangesAnswered = z.infer<typeof CompanyMapPaperChangesAnswered>

const at = '/api/v1/orgs/:orgId/company-map/paper-changes'
export const COMPANY_MAP_PAPER_CHANGE_ROUTES = {
  'companyMap.paperChanges': defineRoute({
    auth: 'session_or_token', scopes: ['company_map:read'], scope: 'org', id: 'companyMap.paperChanges', method: 'GET', path: at, params: z.strictObject({ orgId: Id }), response: CompanyMapPaperChangesList,
  }),
  'companyMap.answerPaperChanges': defineRoute({
    auth: 'session', scope: 'org', id: 'companyMap.answerPaperChanges', method: 'POST', path: `${at}/:paper`, params: z.strictObject({ orgId: Id, paper: ChangeId }), body: CompanyMapAnswerPaperChanges, response: CompanyMapPaperChangesAnswered,
    idempotency: 'supported',
  }),
} as const
