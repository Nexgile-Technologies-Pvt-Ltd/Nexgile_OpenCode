/**
 * The values of **Add source** (TRC-1.3) and what they become: the place, the kind and what that kind needs. What is
 * wrong is said under its own field, before anything is sent.
 */
import { figmaPlaceOf, REQUIREMENT_SOURCE_LIMITS, RequirementSourceTarget, ticketPlaceOf, type CreateRequirementSourceBody, type OpenPointSideBody } from '@nexgile/platform-client'
import type { Choice, FileChoice, QuoteChoice, RowChoice } from './choices'

/** What a person can name; a file of a chat is the agent's to name. */
export const ADD_KINDS = ['knowledge', 'web', 'frame', 'config_row', 'work_item', 'comment', 'statement', 'ticket'] as const
export type AddKind = (typeof ADD_KINDS)[number]
/** What a form can ask for: a side of an open point (REG-1) can also be a document of the project. */
export type TargetKind = AddKind | 'document'
/** On a document that is only shared with the person: nothing that is read from the project. */
export const SHARED_ADD_KINDS: readonly AddKind[] = ['web', 'comment', 'statement']

/** The kinds a form offers: a comment only where the document's comments are listed, and what the organisation has. */
export function kindsToAdd(has: { shared?: boolean; comment: boolean; frame: boolean; configRow: boolean; ticket: boolean }): AddKind[] {
  const without: Partial<Record<AddKind, boolean>> = { comment: !has.comment, frame: !has.frame, config_row: !has.configRow, ticket: !has.ticket }
  return (has.shared ? SHARED_ADD_KINDS : ADD_KINDS).filter((kind) => !without[kind])
}

export interface AddValues {
  place: string
  kind: TargetKind
  file: FileChoice | null
  /** The words of the file, or of the document. */
  quote: QuoteChoice | null
  document: Choice | null
  url: string
  title: string
  webQuote: string
  /** The link of a frame in Figma (DSI-5). */
  link: string
  /** A cell of a configuration table (DBR-2): the table, the row and the name of the column. */
  table: Choice | null
  row: RowChoice | null
  column: string
  /** The key of a ticket in Jira, or the address of a comment of it, and its words (JSY-3). */
  ticket: string
  ticketQuote: string
  item: Choice | null
  comment: Choice | null
  statement: string
}

export const emptyValues = (place: string | null, kind: TargetKind): AddValues => ({ place: place ?? '', kind, file: null, quote: null, document: null, url: '', title: '', webQuote: '', link: '', table: null, row: null, column: '', ticket: '', ticketQuote: '', item: null, comment: null, statement: '' })

export type AddField = 'place' | 'file' | 'document' | 'quote' | 'url' | 'title' | 'webQuote' | 'link' | 'table' | 'row' | 'column' | 'ticket' | 'ticketQuote' | 'item' | 'comment' | 'statement'
export type AddFaults = Partial<Record<AddField, { key: string; values?: Record<string, number> }>>

const L = REQUIREMENT_SOURCE_LIMITS
const length = (text: string) => Array.from(text.trim()).length
const tooLong = (text: string, max: number) => (length(text) > max ? { key: 'specs.sources.add.tooLong', values: { max } } : undefined)

/** An address as typed: `example.com/policy` is `https://example.com/policy`. */
export function webAddress(typed: string): string {
  const url = typed.trim()
  return url && !/^[a-z][a-z0-9+.-]*:/i.test(url) ? `https://${url}` : url
}

/** The link of a frame in Figma as somebody typed or pasted it; null for any other address, also for that of a whole file. */
export function frameLinkOf(typed: string): string | null {
  const link = webAddress(typed)
  return figmaPlaceOf(link)?.node ? link : null
}

/** What is missing or wrong, field by field, in the order of the form. */
export const checkAdd = (values: AddValues): AddFaults => ({ ...(values.place ? {} : { place: { key: 'specs.sources.add.placeMissing' } }), ...checkTarget(values) })

/** The same of what it rests on, without the place. */
export function checkTarget(values: AddValues): AddFaults {
  const faults: AddFaults = {}
  const put = (field: AddField, fault: { key: string; values?: Record<string, number> } | undefined) => {
    if (fault) faults[field] = fault
  }
  switch (values.kind) {
    case 'knowledge':
      if (!values.file) put('file', { key: 'specs.sources.add.fileMissing' })
      else if (!values.quote) put('quote', { key: 'specs.sources.add.quoteMissing' })
      break
    case 'document':
      if (!values.document) put('document', { key: 'specs.openPoints.add.documentMissing' })
      else if (!values.quote) put('quote', { key: 'specs.sources.add.quoteMissing' })
      break
    case 'web':
      put('url', RequirementSourceTarget.safeParse({ kind: 'web', url: webAddress(values.url) }).success ? undefined : { key: 'specs.sources.add.urlInvalid' })
      put('title', tooLong(values.title, L.labelChars))
      put('webQuote', tooLong(values.webQuote, L.quoteChars))
      break
    case 'frame':
      if (!frameLinkOf(values.link)) put('link', { key: 'specs.sources.add.linkInvalid' })
      break
    case 'config_row':
      if (!values.table) put('table', { key: 'specs.sources.add.tableMissing' })
      else if (!values.row) put('row', { key: 'specs.sources.add.rowMissing' })
      else if (!values.column) put('column', { key: 'specs.sources.add.columnMissing' })
      break
    case 'ticket':
      if (!ticketPlaceOf(values.ticket)) put('ticket', { key: 'specs.sources.add.ticketInvalid' })
      put('ticketQuote', values.ticketQuote.trim() ? tooLong(values.ticketQuote, L.quoteChars) : { key: 'specs.sources.add.ticketQuoteMissing' })
      break
    case 'work_item':
      if (!values.item) put('item', { key: 'specs.sources.add.itemMissing' })
      break
    case 'comment':
      if (!values.comment) put('comment', { key: 'specs.sources.add.commentMissing' })
      break
    case 'statement':
      put('statement', length(values.statement) < 3 ? { key: 'specs.sources.add.statementMissing' } : tooLong(values.statement, L.quoteChars))
      break
  }
  return faults
}

/** The headings above the words, which choose between equal passages of one file. */
function sectionOf(path: readonly string[]): { section?: string } {
  const all = path.join(' > ')
  const last = path[path.length - 1] ?? ''
  const section = all.length <= 600 ? all : last.length <= 600 ? last : ''
  return section ? { section } : {}
}

/** What the values name, once `checkTarget` finds nothing wrong with them. A frame and a cell are sources, never a side of an open point. */
export function targetOf(values: AddValues): OpenPointSideBody['target'] {
  switch (values.kind) {
    case 'knowledge':
      return { kind: 'knowledge', fileId: values.file!.id, version: values.quote!.version, quote: values.quote!.text, ...sectionOf(values.quote!.headingPath) }
    case 'document':
      return { kind: 'document', documentId: values.document!.id, quote: values.quote!.text, ...sectionOf(values.quote!.headingPath) }
    case 'web':
      return { kind: 'web', url: webAddress(values.url), ...(values.title.trim() ? { title: values.title.trim() } : {}), ...(values.webQuote.trim() ? { quote: values.webQuote.trim() } : {}) }
    case 'frame':
      throw new Error('a frame in Figma is no side of an open point')
    case 'config_row':
      throw new Error('a cell of a configuration table is no side of an open point')
    case 'ticket':
      return { kind: 'ticket', ...ticketPlaceOf(values.ticket)!, quote: values.ticketQuote.trim() }
    case 'work_item':
      return { kind: 'work_item', workItemId: values.item!.id }
    case 'comment':
      return { kind: 'comment', commentId: values.comment!.id }
    case 'statement':
      return { kind: 'statement', statement: values.statement.trim() }
  }
}

/** What a source rests on: also what no side of an open point can. */
function sourceTargetOf(values: AddValues) {
  if (values.kind === 'frame') return { kind: 'frame', link: frameLinkOf(values.link) }
  if (values.kind === 'config_row') return { kind: 'config_row', tableId: values.table!.id, key: values.row!.key, column: values.column }
  return targetOf(values)
}

/** The request of values that `checkAdd` finds nothing wrong with. */
export const bodyOf = (values: AddValues): CreateRequirementSourceBody => ({ anchor: values.place, target: RequirementSourceTarget.parse(sourceTargetOf(values)) })
