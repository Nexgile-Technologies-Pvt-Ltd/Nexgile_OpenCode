/**
 * What of the input of an action somebody reads as a text, and whether something goes along with it. From its JSON Schema, which can be the one of a system.
 * A choice, a day, an address and a query are no texts. A field that says itself that it is a template has its gaps on purpose: the system fills them in.
 */
import type { AroundIt, WrittenText } from './index.ts'
import { wordsOf } from './gaps.ts'

export interface ActionWithTexts {
  id: string
  title: string
  description?: string | undefined
}
export interface InputTexts extends AroundIt {
  texts: WrittenText[]
  /** The action has a place for files, whether one is there or not. */
  hasPlace: boolean
}

/** Code and ways to something: `{id}` is right there. */
const NO_TEXT = new Set('query sql jql soql cql filter expression formula regex pattern script code source snippet schema json xml yaml css selector path url uri href locale timezone'.split(' '))
const FILES = /^(?:attach\p{L}*|files?|enclosures?|anhang|anhänge|anlagen?|dateien?|pi[eè]ces?|jointes?|adjuntos?|allegat[oi]|bijlagen?|anexos?)$/u
const SUBJECT = /^(?:subject|betreff|objet|asunto|oggetto|onderwerp|assunto|title|titel|summary|headline)$/u
/** "Save a template", "Make a campaign", and not "Send a mail from a template": that one gives the words for the gaps. */
const TEMPLATE = /(?<!\p{L})(?:templates?|placeholders?|merge (?:fields?|tags?)|mail merge|(?:mail|e-?mail) (?:campaigns?|sequences?)|variables|vorlagen?|platzhaltern?|serien(?:brief|mail)s?|e?mail-?kampagnen?|modèles?|plantillas?|sjablo(?:on|nen))(?!\p{L})|\{\{|\$\{/iu
const FROM_TEMPLATE = /(?<!\p{L})(?:from|with|by|using|aus|mit|nach|selon|con|met)(?: \p{L}+){0,2} (?:templates?|vorlagen?|modèles?|plantillas?|sjablo(?:on|nen))(?!\p{L})/iu
/** The system itself can put it to the letter: "Send an invoice" with a few words for the customer. */
const SENDS_PAPER = /(?<!\p{L})(?:attach\p{L}*|invoices?|documents?|files?|contracts?|labels?|receipts?|statements?|offers?|quotes?|quotations?|reports?|pdfs?|certificates?|envelopes?|\p{L}*(?:rechnung|dokument|datei|vertrag|etikett|angebot|beleg|bericht|anhang|anhänge|bescheinigung)(?:en|e|s|er)?)(?!\p{L})/iu

interface FieldSchema {
  type?: unknown
  title?: unknown
  description?: unknown
  format?: unknown
  enum?: unknown
  const?: unknown
  items?: unknown
  properties?: Record<string, unknown>
}
const schemaOf = (value: unknown): FieldSchema => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as FieldSchema) : {})
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const isEmpty = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (typeof value === 'object' && Object.values(value).every(isEmpty))
const isJson = (text: string): boolean => {
  if (!/^\s*[[{]/u.test(text)) return false
  try {
    return typeof JSON.parse(text) === 'object'
  } catch {
    return false
  }
}

export function textsOfInput(action: ActionWithTexts, schema: unknown, input: unknown): InputTexts {
  const texts: WrittenText[] = []
  let hasPlace = false
  let hasFiles = false
  let hasSubject = false
  const walk = (given: unknown, value: unknown, path: string, name: string, isTemplate: boolean): void => {
    const field = schemaOf(given)
    const words = wordsOf(name)
    const isFile = words.some((word) => FILES.test(word)) || field.format === 'file' || schemaOf(field.items).format === 'file'
    if (isFile) {
      hasPlace = true
      hasFiles ||= !isEmpty(value)
    }
    if (words.some((word) => SUBJECT.test(word)) && !isEmpty(value)) hasSubject = true
    const isOne = isTemplate || TEMPLATE.test(`${name.replaceAll('_', ' ')} ${textOf(field.title)} ${textOf(field.description)}`)
    if (typeof value === 'string') {
      if (value.trim() === '' || field.enum !== undefined || field.const !== undefined || typeof field.format === 'string' || words.some((word) => NO_TEXT.has(word)) || isJson(value)) return
      texts.push({ path, text: value, ...(isOne && { isTemplate: true }) })
      return
    }
    if (Array.isArray(value)) return value.forEach((one, at) => walk(field.items, one, `${path}/${at}`, name, isOne))
    const properties = schemaOf(field.properties) as Record<string, unknown>
    // also those that the input leaves out: a place for files that stays empty says that nothing goes along
    const inside = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
    for (const key of new Set([...Object.keys(properties), ...Object.keys(inside)])) walk(Object.hasOwn(properties, key) ? properties[key] : undefined, Object.hasOwn(inside, key) ? inside[key] : undefined, `${path}/${key}`, key, isOne)
  }
  const title = `${action.id.replaceAll('-', ' ')} ${action.title}`
  walk(schema, input, '', '', TEMPLATE.test(title) && !FROM_TEMPLATE.test(title))
  const isPaper = SENDS_PAPER.test(`${title} ${action.description ?? ''}`)
  return { texts, attachments: hasFiles ? 'some' : hasPlace || !isPaper ? 'none' : 'unknown', hasSubject, hasPlace }
}
