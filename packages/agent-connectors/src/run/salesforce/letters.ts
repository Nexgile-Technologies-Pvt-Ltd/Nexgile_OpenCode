/**
 * A template of an email with the values of one person and one record in it. Salesforce says each value as it writes it itself, an amount with its currency
 * and a day in the language of the account, and we put it into the text. So what a person has seen is what goes out.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_emailtemplate.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_renderemailtemplate.htm
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import { asText, decoded } from '../../calls/html.ts'
import type { Json, JsonObject } from '../../json.ts'
import { asHtml, isText, textOrNull } from '../common.ts'
import type { PrepareParts } from '../index.ts'
import type { Somebody } from './people.ts'
import { asked, idOf, quoted, rowsOf } from './records.ts'

/** Whose value it is: of the person who gets it, of the one who sends it, of the company that has this Salesforce, or of the record that it is about. */
export type Whose = 'person' | 'sender' | 'company' | 'about'
interface Value { whose: Whose; kind: string; field: string }
export interface Template { id: string; name: string; subject: string; html: string | null; text: string; isLightning: boolean; row: JsonObject }

const COLUMNS = ['Id', 'Name', 'DeveloperName', 'Subject', 'Body', 'HtmlValue', 'TemplateType', 'UiType', 'IsActive', 'FolderName', 'Description', 'RelatedEntityType', 'BrandTemplateId', 'EnhancedLetterheadId']
export const seenOf = async (parts: Pick<PrepareParts, 'fields'>, object: string, names: readonly string[]): Promise<string[]> => {
  const there = new Set((await parts.fields(object)).fields.map(({ name }) => name))
  return names.filter((name) => there.has(name))
}
export async function templateAt(parts: Pick<PrepareParts, 'ask' | 'fields'>, value: Json | undefined): Promise<Template> {
  const id = idOf(value, 'template')
  const [row] = await rowsOf(parts, asked(await seenOf(parts, 'EmailTemplate', COLUMNS), 'EmailTemplate', [`Id = ${quoted(id)}`], ''))
  if (!row) {
    await parts.ask({ method: 'GET', path: '/sobjects/EmailTemplate/{id}', query: { fields: 'Id' } }, { id })
    throw new TypeError('a template that is there and cannot be found')
  }
  const say = (one: Json | undefined): string => (isText(one) ? one : '')
  return { id: textOrNull(row.Id) ?? id, name: say(row.Name) || id, subject: say(row.Subject), html: isText(row.HtmlValue) ? row.HtmlValue : null, text: say(row.Body), isLightning: say(row.UiType).startsWith('SFX'), row }
}

/** "{!Contact.FirstName}" in the older templates, "{{{Recipient.FirstName}}}" in the newer ones. */
const PLACES = { older: /\{!([^{}]*)\}/g, newer: /\{\{\{?([^{}]*)\}\}\}?/g } as const
const WHOSE: Readonly<Record<string, Whose>> = { Recipient: 'person', Contact: 'person', Lead: 'person', Sender: 'sender', User: 'sender', Organization: 'company' }
function valueIn(inside: string): Value | null {
  const found = /^([A-Za-z]\w*)\.([A-Za-z]\w*)$/.exec(inside.trim())
  return found ? { whose: WHOSE[found[1]!] ?? 'about', kind: found[1]!, field: found[2]! } : null
}
const placesOf = ({ isLightning }: Template): RegExp => (isLightning ? PLACES.newer : PLACES.older)
/** All that goes out: the text beside a page is a second version of the same, which nobody gets. */
const wordsOf = (template: Template): string[] => [template.subject, template.html ?? template.text]

export interface Reading { values: Value[]; whyNot: string | null }
/** What a template asks for, and why nobody but Salesforce itself can send it. */
export function readingOf(template: Template): Reading {
  const { row, html, text } = template
  const values = new Map<string, Value>()
  let odd: string | null = null
  for (const words of wordsOf(template)) for (const [whole, inside = ''] of words.matchAll(placesOf(template))) {
    const value = valueIn(inside)
    if (value) values.set(`${value.kind}.${value.field}`, value)
    else odd ??= whole
  }
  const whyNot = row.TemplateType === 'visualforce' ? 'It is a page with code of its own (Visualforce), and only Salesforce itself can make a mail of it.'
    : isText(row.BrandTemplateId) || isText(row.EnhancedLetterheadId) ? 'It has a letterhead, which only Salesforce itself puts around it.'
    : row.IsActive === false ? 'It is not available for use in Salesforce.'
    : odd !== null ? `It has ${JSON.stringify(startOf(odd, 80))} in it, which only Salesforce itself can fill in.`
    : html === null && text.trim() === '' ? 'It is empty.'
    : template.subject.trim() === '' ? 'It has no subject.'
    : null
  return { values: [...values.values()], whyNot }
}

/** Both limits: "up to 10 RenderEmailTemplateRequest elements", each with "up to 10 template bodies". */
const AT_ONCE = 10
const inTens = <T>(all: readonly T[]): T[][] => Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, at) => all.slice(at * AT_ONCE, (at + 1) * AT_ONCE))
const listed = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]) as JsonObject[]
const isYes = (value: Json | undefined): boolean => value === true || value === 'true'

interface Wanted { who: string; what: string | null; bodies: string[] }
/** For each one its bodies with the values in them. Salesforce keeps nothing of it. */
async function rendered({ ask }: Pick<PrepareParts, 'ask'>, all: readonly Wanted[]): Promise<string[][]> {
  const requests = all.flatMap(({ who, what, bodies }, one) => inTens(bodies).map((some) => ({ one, request: { templateBodies: some, ...(what !== null && { whatId: what }), whoId: who } })))
  const texts: string[][] = all.map(() => [])
  for (const some of inTens(requests)) {
    const { value } = await ask({ at: 'site', method: 'POST', path: '/services/Soap/u/69.0', as: 'soap', body: { renderEmailTemplate: { renderRequests: '${input.requests}' } } }, { requests: some.map(({ request }) => request) as Json })
    const results = listed((value as JsonObject | undefined)?.result)
    if (results.length !== some.length) throw new TypeError('not one result for each request')
    for (const [at, result] of results.entries()) {
      const { one, request } = some[at]!
      const bodies = listed(result.bodyResults)
      const wrong = [...listed(result.errors), ...bodies.flatMap(({ errors }) => listed(errors))][0]
      if (wrong) throw new BadInput(`Salesforce cannot fill in a value of this template: ${String(wrong.message ?? 'it does not say why')}`)
      if (!isYes(result.success) || bodies.length !== request.templateBodies.length) throw new TypeError('not one text for each body')
      texts[one]!.push(...bodies.map(({ mergedBody }) => (typeof mergedBody === 'string' ? mergedBody : '')))
    }
  }
  return texts
}

export interface About { id: string; kind: string }
/** The values for each of the people, in the order of `reading.values`. */
export async function valuesFor(parts: Pick<PrepareParts, 'ask' | 'me'>, { values }: Reading, people: readonly Somebody[], about: About | null): Promise<string[][]> {
  const other = values.find(({ whose, kind }) => whose === 'about' && kind !== about?.kind)
  if (other) throw new BadInput(about === null ? `This template needs a value of a record: "${other.kind}.${other.field}". Name the record in "about".` : `This template needs a value of another kind of record: "${other.kind}.${other.field}", and "about" is one of "${about.kind}".`)
  const forOthers = values.find(({ kind }) => (kind === 'Contact' || kind === 'Lead') && people.some((one) => one.kind !== kind))
  if (forOthers) throw new BadInput(`This template is only for ${forOthers.kind === 'Contact' ? 'contacts' : 'leads'}, because it has "${forOthers.kind}.${forOthers.field}" in it, and there are ${forOthers.kind === 'Contact' ? 'leads' : 'contacts'} among these people.`)
  const nameOf = ({ whose, kind, field }: Value, person: string): string => `{!${whose === 'person' ? person : whose === 'sender' ? 'User' : kind}.${field}}`
  const ofSender = values.filter(({ whose }) => whose === 'sender')
  const others = values.filter(({ whose }) => whose !== 'sender')
  const [mine = [], ...theirs] = await rendered(parts, [
    { who: ofSender.length === 0 ? '' : await parts.me(), what: null, bodies: ofSender.map((one) => nameOf(one, '')) },
    ...people.map(({ id, kind }) => ({ who: id, what: about?.id ?? null, bodies: others.map((one) => nameOf(one, kind)) })),
  ])
  return theirs.map((own) => values.map((one) => (one.whose === 'sender' ? mine[ofSender.indexOf(one)]! : own[others.indexOf(one)]!)))
}

/** A value stands in the page as text, also in an attribute: whoever has filled in a form of the company cannot put a link into its mails. */
const inHtml = (value: string): string => asHtml(value).replaceAll('"', '&quot;').replaceAll("'", '&#39;')
export interface Letter { subject: string; html: string | null; text: string }
export function letterOf(template: Pick<Template, 'subject' | 'html' | 'text' | 'isLightning'>, { values }: Reading, theirs: readonly string[]): Letter {
  const fill = (words: string, write: (value: string) => string): string => words.replace(template.isLightning ? PLACES.newer : PLACES.older, (whole, inside: string) => {
    const value = valueIn(inside)
    const at = value ? values.findIndex(({ kind, field }) => kind === value.kind && field === value.field) : -1
    return at < 0 ? whole : write(theirs[at] ?? '')
  })
  const html = template.html === null ? null : fill(template.html, inHtml)
  return { subject: fill(template.subject, (value) => value.replace(/\s+/g, ' ')).trim(), html, text: html === null ? fill(template.text, (value) => value) : textOf(html) }
}
/** What a person reads of a page, with the address behind each link. */
export const textOf = (html: string): string => asText(html.replace(/<a\b[^<>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^<>]*>([^]*?)<\/a\s*>/gi, (whole, double: string | undefined, single: string | undefined, inside: string) => {
  const [link, words] = [(double ?? single ?? '').trim(), asText(inside)]
  return link === '' || link.startsWith('#') || words.includes(decoded(link).replace(/^mailto:/i, '')) ? whole : `${inside} (${link})`
}))
