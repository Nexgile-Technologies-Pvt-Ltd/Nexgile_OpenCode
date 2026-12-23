/** SCP-1 and SCP-2 test data: a list, a demand, a clause and a requirement as the service returns them. */
import { Demand, DemandList, DemandWorkbook, type ContractClause, type ContractScopeItem, type DemandRequirement, type DemandSection, type DocumentDemand } from '@nexgile/platform-client'

export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const ORG = id(1)
export const PROJECT = id(2)
export const LIST = id(3)
export const FILE = id(4)
export const DOCUMENT = id(5)
export const EDDIE = { userId: id(6), name: 'Eddie Editor' }
export const AT = '2026-12-22T10:00:00.000Z'

export const requirement = (over: Partial<DemandRequirement> = {}): DemandRequirement => ({
  id: id(20), documentId: DOCUMENT, documentKind: 'requirements', title: 'Invoices', specSlug: 'invoices', documentName: null, anchor: '1.2', text: 'THE SYSTEM SHALL keep an invoice for 10 years.', status: 'accepted', reason: '', source: 'person', quote: null, isGone: false, ...over,
})
export const demand = (over: Partial<Demand> = {}): Demand =>
  Demand.parse({
    id: id(10), listId: LIST, sectionId: id(11), number: '1.1', title: null, text: 'Invoices must be kept for 10 years.', kind: 'must', headingPath: ['Invoices'], fileId: FILE, fileVersion: 1, row: 3, status: 'listed', pending: null, replaces: null, change: null, changeEdition: null, previousNumber: null, previousText: null,
    source: 'agent', state: 'open', answer: '', reason: '', stateBy: null, stateByName: null, stateAt: null, ownerUserId: null, ownerName: null, dueOn: null, note: null, noteDetail: null, clause: null, requirements: [], revision: 1, updatedAt: AT, ...over,
  })
export const clause = (over: Partial<ContractClause> = {}): ContractClause => ({ deliverable: 'Archive of all invoices', acceptance: null, hasPenalty: null, delivery: 'not_started', work: { total: 0, done: 0 }, accepted: null, ...over })
export const outside = (over: Partial<ContractScopeItem> = {}): ContractScopeItem => ({ type: 'spec', id: id(70), title: 'Dark mode', ref: 'dark-mode', openItems: 0, mark: null, ...over })
export const list = (over: Partial<DemandList> = {}): DemandList =>
  DemandList.parse({
    id: LIST, projectId: PROJECT, name: 'Exampleville 2026', kind: 'tender', isOrganisations: false, sourceUrl: null, sourceOn: null, edition: 1, editionStartedAt: AT, files: [{ fileId: FILE, name: 'Annex A.xlsx', version: 1, isNewer: false, isWorkbook: true }], sections: { total: 5, read: 5 }, places: 300, found: 300,
    counts: { listed: 300, waiting: 0, open: 290, met: 8, partly_met: 0, refused: 2, not_a_demand: 0, linked: 8, proposed: 0 }, comparison: null, delivery: null, people: null, revision: 1, createdAt: AT, updatedAt: AT, ...over,
  })
export const section = (over: Partial<DemandSection> = {}): DemandSection => ({ id: id(11), position: 1, title: 'Invoices', headingPath: ['Invoices'], fileId: FILE, places: 4, found: 4, declined: 0, readBy: 'agent', ...over }) as DemandSection
export const documentDemand = (over: Partial<DocumentDemand> = {}): DocumentDemand => ({ anchor: '1.1', anchorText: '', status: 'accepted', demandId: id(10), listId: LIST, listName: 'Exampleville 2026', number: '1.1', text: 'Invoices must be kept for 10 years.', state: 'met', control: null, ...over })
export const column = (over: Partial<DemandWorkbook['sheets'][number]['columns'][number]> = {}) => ({ column: 5, heading: 'Answer', filled: 0, formulas: 0, isHidden: false, choices: [], ...over })
export const workbook = (over: Partial<DemandWorkbook> = {}): DemandWorkbook =>
  DemandWorkbook.parse({
    fileId: FILE, withoutRow: 0, words: { open: '', met: 'Met', partly_met: 'Partly met', refused: 'Refused', not_a_demand: 'Not a demand' },
    sheets: [{ name: 'Demands', isHidden: false, demands: 300, columns: [column(), column({ column: 6, heading: 'Comment' })], suggested: { state: null, answer: 5, requirement: null, reason: null } }], ...over,
  })
