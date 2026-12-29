/** TRC-1.3 test data: a source as the service returns it, a requirements document and an editor's state of it. */
import { EditorState, type Plugin } from '@tiptap/pm/state'
import type { RequirementSource } from '@nexgile/platform-client'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import { serializeSpecDocWithLines } from '@nexgile/spec-editor/codec'
import { sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { sourceMarksPlugin } from '../source-marks'

/** Lines of code as the service returns them (RUL-1). */
export const CODE: NonNullable<RequirementSource['code']> = {
  repository: 'octo-org/shop',
  repositoryId: '00000000-0000-4000-8000-000000000e01',
  path: 'src/billing/refund.ts',
  lineFrom: 41,
  lineTo: 43,
  commit: 'c0ffee1234567890c0ffee1234567890c0ffee12',
  routine: 'mayRefund',
  part: 'the limit',
  text: 'const LIMIT = 14\nif (days > LIMIT) return false',
  state: 'checked',
  checkedAt: '2026-12-02T10:00:00.000Z',
  url: 'https://github.com/octo-org/shop/blob/c0ffee1234567890c0ffee1234567890c0ffee12/src/billing/refund.ts#L41-L43',
  changedAt: null,
  commitGone: false,
  now: null,
}

/** The same after a push changed the limit (RUL-1.2). */
export const CHANGED: Partial<typeof CODE> = {
  state: 'changed',
  changedAt: '2026-12-04T10:00:00.000Z',
  now: { path: 'src/billing/refund.ts', lineFrom: 44, lineTo: 46, commit: 'beef001234567890beef001234567890beef0012', text: 'const LIMIT = 30\nif (days > LIMIT) return false', url: 'https://github.com/octo-org/shop/blob/beef001234567890beef001234567890beef0012/src/billing/refund.ts#L44-L46' },
}

/** A frame in Figma as the service returns it (DSI-5). */
export const FRAME: NonNullable<RequirementSource['frame']> = {
  frameId: '00000000-0000-4000-8000-00000000ff01',
  fileName: 'Checkout',
  fileState: 'followed',
  state: 'same',
  ready: null,
  seen: { version: 1, readAt: '2026-12-02T10:00:00.000Z', width: 360, height: 640, picture: 'here' },
  now: null,
  changedAt: null,
  differences: [],
  differenceCount: 0,
  waitUntil: null,
}

/** The same after somebody changed the label of its button. */
export const FRAME_CHANGED: Partial<typeof FRAME> = {
  state: 'changed',
  changedAt: '2026-12-20T10:00:00.000Z',
  now: { version: 2, readAt: '2026-12-20T10:00:00.000Z', width: 360, height: 700, picture: 'here' },
  differences: [{ what: 'text', part: 'Pay by card', before: 'Pay now', after: 'Pay by card' }],
  differenceCount: 1,
}

/** A cell of a configuration table as the service returns it (DBR-2). */
export const CELL: NonNullable<RequirementSource['configRow']> = {
  tableId: '00000000-0000-4000-8000-00000000c001',
  table: 'T_LIMITS',
  system: 'ERP',
  removed: false,
  key: [{ column: 'CUSTOMER_TYPE', value: 'NEW' }, { column: 'COUNTRY', value: 'DE' }],
  column: 'LIMIT_VALUE',
  seen: { value: '5000', takenOn: '2027-03-03', version: 1 },
  state: 'same',
  now: null,
  lastTakenOn: '2027-03-03',
  changedAt: null,
}

/** The same after a later export had another limit. */
export const CELL_CHANGED: Partial<typeof CELL> = {
  state: 'changed',
  now: { value: '7500', takenOn: '2027-04-04', version: 2 },
  lastTakenOn: '2027-04-04',
  changedAt: '2027-04-05T10:00:00.000Z',
}

export const ORG = '00000000-0000-4000-8000-0000000000a1'
export const PROJECT = '00000000-0000-4000-8000-000000000501'
export const DOCUMENT = '00000000-0000-4000-8000-000000000d01'
export const FILE = '00000000-0000-4000-8000-000000000f01'

export const A = 'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the request.'
export const B = 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.'
export const C = 'WHEN a refund is accepted THE SYSTEM SHALL pay it to the original card.'

/** A requirements document with these criteria under its one requirement, as `[number, words]`. */
export const text = (...criteria: Array<[number, string]>) =>
  ['# Requirements: Refunds', '', '## Introduction', '', 'Words.', '', '### Requirement 1: Request a refund', '', '#### Acceptance Criteria', '', ...criteria.map(([n, words]) => `${n}. ${words}`), ''].join('\n')

export const places = (markdown: string) => sourceAnchorsOf(markdown, 'requirements')

let made = 0
export function source(over: Partial<RequirementSource> = {}): RequirementSource {
  made++
  return {
    id: `00000000-0000-4000-8000-${String(made).padStart(12, '0')}`,
    documentId: DOCUMENT,
    anchor: '1.1',
    anchorText: A,
    anchorGone: false,
    state: 'active',
    kind: 'knowledge',
    createdAt: '2026-12-02T10:00:00.000Z',
    readable: true,
    suggestionId: null,
    name: 'Refund policy.pdf',
    fileId: FILE,
    fileVersion: 3,
    fileCurrentVersion: 3,
    refId: null,
    url: null,
    headingPath: ['Refunds', 'Periods'],
    quote: 'A refund is paid within 14 days.',
    fileState: 'here',
    passageRemovedAt: null,
    documentState: null,
    code: null,
    frame: null,
    configRow: null,
    change: null,
    withdrawn: null,
    confirmed: null,
    origin: 'named',
    changedAfterNamed: false,
    source: 'person',
    sourceRef: null,
    createdBy: '00000000-0000-4000-8000-0000000000b1',
    createdByName: 'Ana Editor',
    ...over,
  }
}

/** A source of the kind `code`. */
export const code = (over: Partial<typeof CODE> = {}, source_: Partial<RequirementSource> = {}) => {
  const lines = { ...CODE, ...over }
  return source({ kind: 'code', name: `${lines.path}:${lines.lineFrom}-${lines.lineTo}`, url: lines.url, code: lines, fileId: null, fileVersion: null, fileCurrentVersion: null, headingPath: [], quote: null, fileState: null, documentState: null, ...source_ })
}

/** A source of the kind `frame`. */
export const frame = (over: Partial<typeof FRAME> = {}, source_: Partial<RequirementSource> = {}) =>
  source({ kind: 'frame', name: 'Checkout / Pay', url: 'https://www.figma.com/design/Made0Up?node-id=1-2', frame: { ...FRAME, ...over }, fileId: null, fileVersion: null, fileCurrentVersion: null, headingPath: null, quote: null, fileState: null, documentState: null, ...source_ })

/** A source of the kind `config_row`. */
export const cell = (over: Partial<typeof CELL> = {}, source_: Partial<RequirementSource> = {}) =>
  source({ kind: 'config_row', name: 'T_LIMITS (ERP): NEW · DE, LIMIT_VALUE', refId: CELL.tableId, configRow: { ...CELL, ...over }, fileId: null, fileVersion: null, fileCurrentVersion: null, headingPath: null, quote: '5000', fileState: null, documentState: null, ...source_ })
/** A comment of a ticket as the service returns it (JSY-3). */
export const TICKET: NonNullable<RequirementSource['ticket']> = { key: 'SHOP-14', comment: 14, author: 'Lena Lead', at: '2026-12-02T10:00:00.000Z', state: 'here' }

/** A source of the kind `ticket`. */
export const ticket = (over: Partial<typeof TICKET> = {}, source_: Partial<RequirementSource> = {}) => {
  const words = { ...TICKET, ...over }
  return source({ kind: 'ticket', name: words.comment === null ? words.key : `${words.key} #${words.comment}`, url: 'https://fabrikam.atlassian.net/browse/SHOP-14?focusedCommentId=10203', ticket: words, quote: 'Refunds over €500 need an approval.', fileId: null, fileVersion: null, fileCurrentVersion: null, headingPath: null, fileState: null, ...source_ })
}

/** A source whose file the reader may not open, as the service sends it. */
export const hidden = (over: Partial<RequirementSource> = {}) =>
  source({ readable: false, name: null, fileId: null, fileVersion: null, fileCurrentVersion: null, refId: null, url: null, headingPath: null, quote: null, fileState: null, documentState: null, origin: null, changedAfterNamed: null, source: null, sourceRef: null, createdBy: null, createdByName: null, code: null, frame: null, configRow: null, ...over })

const schema = specSchema('requirements')

export const docOf = (markdown: string) => schema.nodeFromJSON(parseSpecMarkdown(markdown, 'requirements').doc)
export const stateOf = (markdown: string, plugins: Plugin[] = [sourceMarksPlugin()]) => EditorState.create({ schema, doc: docOf(markdown), plugins })
export const markdownOf = (state: EditorState) => serializeSpecDocWithLines(state.doc).markdown
