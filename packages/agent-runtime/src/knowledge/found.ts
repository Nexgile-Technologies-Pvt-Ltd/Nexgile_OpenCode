/**
 * What of the documents that a search has found may be used (KDL-5): with `explain` everything that the person may read, with `decide` only
 * pages that their owner has approved, in exactly this version, for this day and this case. Pure.
 */
import { isDeepStrictEqual } from 'node:util'
import type { ApprovedVersion, DocumentApproval, FoundDocument, JsonObject, LeftOut, SeenPage, SourceDocument } from '../contracts/index.ts'
import { dayOf } from '../ledger/index.ts'
import type { ApprovedPageRow } from '../store/index.ts'
import { isForCase, isOnDay } from './holds.ts'

export type PageApproval = Pick<ApprovedPageRow, 'page' | 'version' | 'owner' | 'from' | 'until' | 'holdsFor' | 'newerVersion'> & Partial<Pick<ApprovedPageRow, 'approvedAt'>>

export interface NowAndHere {
  /** In the time zone of the area. */
  day: string
  timeZone?: string
  /** What the work is about. */
  about: JsonObject
}

/** Why an approval does not hold now, or null when it does. */
export function whyNot(approval: PageApproval, { day, about }: NowAndHere): LeftOut | null {
  if (approval.newerVersion !== null) return 'other_version'
  if (!isOnDay(approval, day)) return 'not_now'
  return isForCase(approval.holdsFor, about) ? null : 'other_case'
}

export const usableOf = (approvals: readonly PageApproval[], at: NowAndHere): ApprovedVersion[] => approvals.filter((one) => whyNot(one, at) === null).map(({ page, version }) => ({ page, version }))

const said = ({ owner, until, holdsFor }: PageApproval): DocumentApproval => ({ owner, until, holdsFor })

/** What the system of these documents says itself about their approval, such as a knowledge base of which its owner has approved a version. */
export const approvalsIn = (documents: readonly FoundDocument[]): PageApproval[] =>
  documents.flatMap(({ page, version, approved }) => (approved ? [{ page, version, ...approved, from: '0001-01-01', holdsFor: {}, newerVersion: null }] : []))

/**
 * From the day on which its owner says that it holds. That of the approval itself says nothing: whoever approves a text today has not said that another one held
 * yesterday. Nor does its last day, by which somebody has to look at it again.
 */
function withFirstDay<Document extends FoundDocument>(document: Document, { from, approvedAt }: PageApproval, { timeZone }: NowAndHere): Document {
  if (approvedAt === undefined || timeZone === undefined || from <= dayOf(approvedAt, timeZone)) return document
  const { spans = [], says = [] } = document.holds ?? {}
  return { ...document, holds: { spans: [...spans, { from, until: null, by: 'owner' }], says } }
}

/** With what the owner of each document has said. In `explain`, only what holds is told: another version is not the one that was approved. */
export function sourcesOf(documents: readonly FoundDocument[], approvals: readonly PageApproval[], use: 'explain' | 'decide', at: NowAndHere): SourceDocument[] {
  const byPage = new Map(approvals.map((one) => [one.page, one]))
  return documents.map(({ approved: _, ...found }) => {
    const approval = byPage.get(found.page)
    const document = approval && whyNot(approval, at) === null && approval.version === found.version ? withFirstDay(found, approval, at) : found
    if (!approval) return { ...document, approval: null }
    const why = whyNot(approval, at) ?? (approval.version === document.version ? null : 'other_version')
    if (use === 'explain') return { ...document, approval: why === null ? said(approval) : null }
    // the connector knows only that it is not among the pages that may be used
    return { ...document, why: document.why === 'not_approved' ? (why ?? 'not_approved') : document.why, approval: said(approval) }
  })
}

/** On which pages whatever comes from this answer rests. For a decision, also approved ones for which it had no room: nobody decides before they are read too. */
export const pagesOf = (sources: readonly SourceDocument[], use: 'explain' | 'decide'): SeenPage[] =>
  sources.filter(({ why, approval }) => why === null || (use === 'decide' && why === 'no_room' && approval !== null)).map(({ page, version, approval, why, holds }) => ({ page, version, holdsFor: approval?.holdsFor ?? null, ...(why === null && holds && { holds: holds.spans }) }))

/** Whether the owner still says about a page what was so when it was read: the same version, for the same cases, and also on this day. */
export function isStillApproved({ page, version, holdsFor }: SeenPage, approvals: readonly PageApproval[], day: string): boolean {
  const now = approvals.find((one) => one.page === page)
  return now !== undefined && now.version === version && now.newerVersion === null && isOnDay(now, day) && isDeepStrictEqual(now.holdsFor, holdsFor)
}

/** The versions of approved pages that somebody sees. A draft is seen by its writers alone and says nothing about the page. */
export const versionsOf = (documents: readonly FoundDocument[]): ApprovedVersion[] => documents.filter(({ why, version }) => why !== 'draft' && version !== 'unknown').map(({ page, version }) => ({ page, version }))

/** For one document, and for several. */
const REASONS: Record<Exclude<LeftOut, 'no_room' | 'not_read'>, [string, string]> = {
  not_approved: ['nobody has approved it for decisions', 'nobody has approved them for decisions'],
  other_version: ['its owner has approved another version', 'their owners have approved other versions'],
  other_case: ['it holds for other cases', 'they hold for other cases'],
  not_now: ['it does not hold today', 'they do not hold today'],
  draft: ['it is a draft', 'they are drafts'],
}

/** How many of these may not be used, and why. Null: none. No title stands here: anybody can give a file any name. */
export function leftOut(documents: readonly SourceDocument[]): { total: number; words: string } | null {
  const left = Object.entries(REASONS).map(([why, words]) => ({ words, count: documents.filter((one) => one.why === why).length })).filter(({ count }) => count > 0)
  if (left.length === 0) return null
  const words = left.map(({ words: [one, several], count }) => `${count === 1 ? one : several}${left.length === 1 ? '' : ` (${count})`}`).join(', ')
  return { total: left.reduce((sum, { count }) => sum + count, 0), words }
}

/** For the agent, after a search for a decision: that there is more, and that it may not guess what it says. People see the titles in the record. */
export function notesFor(documents: readonly SourceDocument[]): string[] {
  const left = leftOut(documents)
  if (!left) return []
  const isOne = left.total === 1
  return [`${isOne ? 'One more document was' : `${left.total} more documents were`} found that may not be used here: ${left.words}. You do not know what ${isOne ? 'it says' : 'they say'}, so do not guess it.`]
}
