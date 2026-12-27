/**
 * What Jira wants of a new ticket of one type (`GET /issue/createmeta/{project}/issuetypes/{type}`, Cloud and Data Center 8.4
 * or later), and how each value is written there.
 *
 * - **Only what a person has to say**: a mandatory field with a default is left to Jira, and what Nexgile gives itself, or
 *   what follows from where the ticket stands, is not asked for. The components are offered although nobody must choose one.
 * - **By the field's schema**: its type says the form of the value. One with values to choose from is a choice, whatever its
 *   type; a field with a second level (cascading) is one list with both levels.
 *
 * Sources (read on 27 December 2026):
 * https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-createmeta-projectidorkey-issuetypes-issuetypeid-get,
 * https://developer.atlassian.com/server/jira/platform/rest/v11003/api-group-issue/,
 * https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/.
 */
import type { WantedField } from '../new-fields.ts'
import { idOf, isObject, lineOf, listOf, type Json } from './fields.ts'
import { markdownToAdf } from './texts.ts'

/** `project`, `issuetype` and the links upwards are where the ticket stands; the title and the text are Nexgile's. */
export const GIVEN: ReadonlySet<string> = new Set(['project', 'issuetype', 'parent', 'summary', 'description', 'issuelinks', 'attachment', 'comment'])
/** Data Center: the epic of a story, and the name of an epic, which gets the title. */
const GIVEN_CUSTOM: ReadonlySet<string> = new Set(['com.pyxis.greenhopper.jira:gh-epic-link', 'com.pyxis.greenhopper.jira:gh-epic-label'])
/** Offered although nobody must choose one. */
const OFFERED: ReadonlySet<string> = new Set(['components'])
/** Fields of many lines: a document in Cloud. */
const LONG_TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textarea'

type Option = WantedField['options'][number]

function optionsOf(field: Json): Option[] {
  return listOf(field.allowedValues).flatMap((v): Option[] => {
    const [id, name] = [idOf(v.id) ?? idOf(v.accountId), lineOf(v.value) ?? lineOf(v.name) ?? lineOf(v.displayName)]
    if (!id || !name || v.disabled === true || v.archived === true) return []
    const below = listOf(v.children).flatMap((c): Option[] => (idOf(c.id) && lineOf(c.value) && c.disabled !== true ? [{ id: `${id}/${idOf(c.id)}`, name: `${name} – ${lineOf(c.value)}` }] : []))
    return [{ id, name }, ...below]
  })
}

const numberOf = (text: string): number | undefined => (text !== '' && Number.isFinite(Number(text)) ? Number(text) : undefined)
const dayOf = (text: string): string | undefined => (/^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined)
/** The option, or the one below it. */
const chosen = (id: string): Json => {
  const [first, second] = id.split('/')
  return { id: first, ...(second === undefined ? {} : { child: { id: second } }) }
}

export interface JiraWants {
  cloud: boolean
  /** Fields that a ticket of the type was refused for before. */
  also?: readonly string[]
  /** How this Jira names an account in a field for a person. */
  person(account: string): Promise<Json>
}

/** One field, or null for one that nobody has to be asked for. */
export function wantedField(field: Json, { cloud, also = [], person }: JiraWants): WantedField | null {
  const [id, schema] = [idOf(field.fieldId) ?? idOf(field.key), isObject(field.schema) ? field.schema : {}]
  const [type, custom] = [lineOf(schema.type) ?? '', lineOf(schema.custom) ?? '']
  if (!id || GIVEN.has(id) || GIVEN_CUSTOM.has(custom)) return null
  const required = also.includes(id) || (field.required === true && field.hasDefaultValue !== true)
  const options = optionsOf(field)
  if (!required && !(OFFERED.has(id) && options.length > 0)) return null

  const of = (kind: WantedField['kind'], put: WantedField['put'], choices: readonly Option[] = []): WantedField => ({ id, name: lineOf(field.name) ?? id, kind, required, options: choices, put })
  const many = type === 'array'
  const items = many ? (lineOf(schema.items) ?? '') : type
  if (items === 'user') return of('person', async ([one]) => (many ? [await person(one!)] : person(one!)), options)
  // a field that has only certain values, whatever they are: options, versions, components, priorities, a security level
  if (options.length > 0) return many ? of('choices', (ids) => ids.map(chosen), options) : of('choice', ([one]) => chosen(one!), options)
  if (many) return items === 'string' ? of('words', (words) => words.flatMap((w) => w.split(/[\s,]+/).filter(Boolean))) : of('other', () => undefined)
  if (type === 'string' && !Array.isArray(field.allowedValues)) return of('text', ([text]) => (cloud && (custom === LONG_TEXT || id === 'environment') ? (markdownToAdf(text!) ?? undefined) : text))
  if (type === 'number') return of('number', ([text]) => numberOf(text!))
  if (type === 'date') return of('date', ([text]) => dayOf(text!))
  if (type === 'datetime') return of('date', ([text]) => (dayOf(text!) ? `${text}T10:00:00.000+0000` : undefined))
  return of('other', () => undefined)
}
