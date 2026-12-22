/**
 * The values of **Add source** (TRC-1.3) and what they become: the place, the kind and what that kind needs. What is
 * wrong is said under its own field, before anything is sent.
 */
import { REQUIREMENT_SOURCE_LIMITS, RequirementSourceTarget, type CreateRequirementSourceBody } from '@nexgile/platform-client'
import type { Choice, FileChoice, QuoteChoice } from './choices'

/** What a person can name; a file of a chat is the agent's to name. */
export const ADD_KINDS = ['knowledge', 'web', 'work_item', 'comment', 'statement'] as const
export type AddKind = (typeof ADD_KINDS)[number]
/** On a document that is only shared with the person: nothing that is read from the project. */
export const SHARED_ADD_KINDS: readonly AddKind[] = ['web', 'comment', 'statement']

export interface AddValues {
  place: string
  kind: AddKind
  file: FileChoice | null
  quote: QuoteChoice | null
  url: string
  title: string
  webQuote: string
  item: Choice | null
  comment: Choice | null
  statement: string
}

export const emptyValues = (place: string | null, kind: AddKind): AddValues => ({ place: place ?? '', kind, file: null, quote: null, url: '', title: '', webQuote: '', item: null, comment: null, statement: '' })

export type AddField = 'place' | 'file' | 'quote' | 'url' | 'title' | 'webQuote' | 'item' | 'comment' | 'statement'
export type AddFaults = Partial<Record<AddField, { key: string; values?: Record<string, number> }>>

const L = REQUIREMENT_SOURCE_LIMITS
const length = (text: string) => Array.from(text.trim()).length
const tooLong = (text: string, max: number) => (length(text) > max ? { key: 'specs.sources.add.tooLong', values: { max } } : undefined)

/** An address as typed: `example.com/policy` is `https://example.com/policy`. */
export function webAddress(typed: string): string {
  const url = typed.trim()
  return url && !/^[a-z][a-z0-9+.-]*:/i.test(url) ? `https://${url}` : url
}

/** What is missing or wrong, field by field, in the order of the form. */
export function checkAdd(values: AddValues): AddFaults {
  const faults: AddFaults = {}
  const put = (field: AddField, fault: { key: string; values?: Record<string, number> } | undefined) => {
    if (fault) faults[field] = fault
  }
  if (!values.place) put('place', { key: 'specs.sources.add.placeMissing' })
  switch (values.kind) {
    case 'knowledge':
      if (!values.file) put('file', { key: 'specs.sources.add.fileMissing' })
      else if (!values.quote) put('quote', { key: 'specs.sources.add.quoteMissing' })
      break
    case 'web':
      put('url', RequirementSourceTarget.safeParse({ kind: 'web', url: webAddress(values.url) }).success ? undefined : { key: 'specs.sources.add.urlInvalid' })
      put('title', tooLong(values.title, L.labelChars))
      put('webQuote', tooLong(values.webQuote, L.quoteChars))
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

/** The request of values that `checkAdd` finds nothing wrong with. */
export function bodyOf(values: AddValues): CreateRequirementSourceBody {
  const target = ((): RequirementSourceTarget => {
    switch (values.kind) {
      case 'knowledge':
        return { kind: 'knowledge', fileId: values.file!.id, version: values.quote!.version, quote: values.quote!.text, ...sectionOf(values.quote!.headingPath) }
      case 'web':
        return { kind: 'web', url: webAddress(values.url), ...(values.title.trim() ? { title: values.title.trim() } : {}), ...(values.webQuote.trim() ? { quote: values.webQuote.trim() } : {}) }
      case 'work_item':
        return { kind: 'work_item', workItemId: values.item!.id }
      case 'comment':
        return { kind: 'comment', commentId: values.comment!.id }
      case 'statement':
        return { kind: 'statement', statement: values.statement.trim() }
    }
  })()
  return { anchor: values.place, target }
}
