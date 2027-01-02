/**
 * Contentful, where the contents of websites and apps are written. https://www.contentful.com/developers/docs/references/content-management-api/
 *
 * What somebody writes is a draft until it is published, and each change makes the next version. A change goes over with the version that it was made
 * from, and Contentful refuses it when somebody was faster. A new entry gets a number of ours, so sent twice it is there once.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { SEEN_BY } from '@nexgile/agent-spec/shown-before'
import { BadInput, ChangedThere, NotYet } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type Asks, each, got, isSameJson, type Query, sent, textsIn } from './asking.ts'
import { filled, inAnswer, isText, mostOf, NOTHING_BEGUN, versionOf } from './common.ts'
import { isHeldAsNumber, jsonOfText } from './fields.ts'
import type { AppFile, AppFunction, AppFunctions, ChoiceReader, FunctionParts, PrepareParts } from './index.ts'
import { type AppShows, beforeItGoes, type ShownBefore, type ShownPart } from './shown.ts'
import { type Pages, richTextOf } from './texts/rich-text.ts'

type Link = { sys: { type: 'Link'; linkType: string; id: string } }
type Values = Record<string, Record<string, Json>>
interface Sys {
  id: string
  version: number
  publishedVersion?: number
  archivedVersion?: number
  publishedAt?: string
  updatedAt: string
  contentType?: Link
  /** Only where languages are published one by one. */
  fieldStatus?: { '*'?: Record<string, string> }
}
interface Thing { sys: Sys; fields?: Values; metadata?: JsonObject & { tags?: Link[] } }
interface Field { id: string; name: string; type: string; linkType?: string; items?: { type: string; linkType?: string; validations?: Rule[] }; required?: boolean; localized?: boolean; disabled?: boolean; omitted?: boolean; validations?: Rule[] }
interface Rule { in?: Json[]; linkContentType?: string[]; linkMimetypeGroup?: string[]; size?: { min?: number; max?: number } }
interface Kind { sys: { id: string }; name: string; description?: string | null; displayField?: string | null; fields: Field[] }
interface Language { code: string; name: string; default?: boolean; optional?: boolean; fallbackCode?: string | null; contentManagementApi?: boolean; contentDeliveryApi?: boolean }
type What = 'Entry' | 'Asset'

const WHERE: Readonly<Record<What, { path: string; word: string }>> = { Entry: { path: 'entries', word: 'entry' }, Asset: { path: 'assets', word: 'asset' } }
const USUAL = 50
/** As many as one page of a list holds here: Contentful gives no answer that is larger than seven megabytes. */
const PAGE = 100
/** So many are looked at when only the answer says which of them are wanted. */
const MOST_LOOKED_AT = 2_000
const MOST_BYTES = 100_000_000
/** Contentful fetches a file and reads it before it has an address. https://www.contentful.com/developers/docs/references/content-management-api/assets/ */
const READY_MS = [500, 1_000, 1_500, 2_000, 3_000, 4_000]

const half = () => new TypeError('Contentful gave half an answer.')

// ── The place ────────────────────────────────────────────────────────────────

interface Place { space: string; environment: string; app: string }
type Placed = Pick<FunctionParts, 'input' | 'settings'> & Asks
const environmentsOf = ({ settings }: Pick<FunctionParts, 'settings'>): string[] => String(settings.environments).split(',').map((one) => one.trim())
function placeOf(parts: Pick<FunctionParts, 'input' | 'settings'>): Place {
  const { input, settings } = parts
  const all = environmentsOf(parts)
  const environment = isText(input.environment) ? input.environment.trim() : all[0]!
  if (!all.includes(environment)) throw new BadInput(`This connection may use the environment ${all.map((one) => `"${one}"`).join(' and ')}, and not "${environment}".`)
  return { space: settings.space!, environment, app: `https://app.${settings.host}` }
}
const valuesOf = ({ space, environment }: Place, more: JsonObject = {}): JsonObject => ({ space, environment, ...more })
const BASE = '/spaces/{space}/environments/{environment}'
const pageOf = ({ app, space, environment }: Place, what: What, id: string): string | null => filled`${app}/spaces/${space}/environments/${environment}/${WHERE[what].path}/${id}`
const linkIn = (address: string): { space: string; environment: string; what: What; id: string } | null => {
  const [, space, environment = 'master', kind, id] = /^https:\/\/app(?:\.eu)?\.contentful\.com\/spaces\/([\w-]+)(?:\/environments\/([\w.-]+))?\/(entries|assets)\/([\w.-]{1,64})(?:[/?#]\S*)?$/.exec(address.trim()) ?? []
  return space && id ? { space, environment, what: kind === 'entries' ? 'Entry' : 'Asset', id } : null
}
const pagesOf = (place: Place): Pages => ({
  addressOf: (kind, id) => inAnswer(pageOf(place, kind, id), 'the number of what a link leads to'),
  linkOf: (address) => {
    const found = linkIn(address)
    return found && found.space === place.space && found.environment === place.environment ? { kind: found.what, id: found.id } : null
  },
})
/** The number of an entry or of an asset, also from the address of its page. */
function idIn(named: Json | undefined, what: What, place: Place): string {
  const text = String(named ?? '').trim()
  if (/^[\w.-]{1,64}$/.test(text)) return text
  const found = linkIn(text)
  const { word } = WHERE[what]
  if (found === null || found.what !== what) throw new BadInput(`"${startOf(text, 200)}" is neither the number of an ${word} nor the address of its page.`)
  if (found.space !== place.space) throw new BadInput(`This ${word} lies in the space "${found.space}", and the connection uses "${place.space}".`)
  if (found.environment !== place.environment) throw new BadInput(`This address leads to the environment "${found.environment}". Say it in "environment" too.`)
  return found.id
}

// ── What the company has made ────────────────────────────────────────────────

async function listOf<One>(asks: Asks, place: Place, path: string, query: Query, most = 1_000): Promise<{ items: One[]; total: number }> {
  const items: One[] = []
  for (;;) {
    const value = await got(asks, `${BASE}/${path}`, { values: valuesOf(place), query: { ...query, limit: Math.min(1_000, most - items.length), ...(items.length > 0 && { skip: items.length }) } })
    if (!isObject(value) || !Array.isArray(value.items)) throw half()
    items.push(...(value.items as unknown as One[]))
    const total = typeof value.total === 'number' ? value.total : items.length
    if (value.items.length === 0 || items.length >= Math.min(total, most)) return { items, total }
  }
}
const languagesOf = async (asks: Asks, place: Place): Promise<Language[]> => {
  const { items } = await listOf<Language>(asks, place, 'locales', {})
  if (items.length === 0 || !items.every(({ code }) => isText(code))) throw half()
  return items.toSorted((a, b) => Number(b.default === true) - Number(a.default === true))
}
const same = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase()
async function kindIn(asks: Asks, place: Place, named: string): Promise<Kind> {
  if (/^[\w.-]{1,64}$/.test(named.trim())) {
    const { status, value } = await asks.ask({ method: 'GET', path: `${BASE}/content_types/{kind}` }, valuesOf(place, { kind: named.trim() }), { takes: [404] })
    if (status !== 404) return value as unknown as Kind
  }
  const found = (await listOf<Kind>(asks, place, 'content_types', { order: 'name' })).items.filter(({ name }) => same(name, named))
  if (found.length === 0) throw new BadInput(`This space has no kind of content with the name or the number "${startOf(named, 200)}". "list-kinds-of-content" shows those that there are.`)
  if (found.length > 1) throw new BadInput(`${found.length} kinds of content have this name. Take the number of one: ${found.map(({ sys }) => sys.id).join(', ')}.`)
  return found[0]!
}
async function kindsOf(asks: Asks, place: Place, things: readonly Thing[]): Promise<Map<string, Kind>> {
  const ids = [...new Set(things.flatMap(({ sys }) => (sys.contentType ? [sys.contentType.sys.id] : [])))]
  const found = await each(ids.length === 0 ? [] : Array.from({ length: Math.ceil(ids.length / 50) }, (_, at) => ids.slice(at * 50, at * 50 + 50)), (some) => listOf<Kind>(asks, place, 'content_types', { 'sys.id[in]': some.join(',') }))
  return new Map(found.flatMap(({ items }) => items).map((one) => [one.sys.id, one]))
}

/** What they are called in a sentence. A name that the answer lacks is not made up. */
const languageName = ({ code, name }: Language): string => (isText(name) && isText(code) ? `${name} (${code})` : inAnswer(name ?? code, 'the name of a language'))
const fieldName = ({ name, id }: Field): string => inAnswer(name ?? id, 'the name of a field')
const fieldsOf = ({ fields }: Kind): string => fields.flatMap(({ id }) => (isText(id) ? [`"${id}"`] : [])).join(', ')

const withCode = (language: Language): Language => {
  inAnswer(language.code, 'the code of a language')
  return language
}
/** A language by its code, or by the name that the company has given it. */
function languageIn(languages: readonly Language[], named: Json | undefined): Language {
  if (!isText(named)) return withCode(languages[0]!)
  const found = languages.find(({ code }) => same(code, named)) ?? languages.find(({ name }) => same(name, named) || same(name.replace(/\s*\(.*\)$/, ''), named))
  if (!found) throw new BadInput(`This environment has no language "${named}". It has ${languages.map(({ code, name }) => (isText(code) && isText(name) ? `${code} (${name})` : languageName({ code, name }))).join(', ')}.`)
  return withCode(found)
}

// ── How far it is ───────────────────────────────────────────────────────────

/** https://www.contentful.com/developers/docs/tutorials/general/determine-entry-asset-state/ */
const stateOf = ({ archivedVersion, publishedVersion, version }: Sys): string => (archivedVersion ? 'archived' : !publishedVersion ? 'draft' : version > publishedVersion + 1 ? 'changed' : 'published')
const statesOf = ({ fieldStatus }: Sys): JsonObject => (fieldStatus?.['*'] ? { states: Object.entries(fieldStatus['*']).map(([language, state]) => ({ language, state })) } : {})
/** The version of an environment says nothing about the same entry in another one. */
function versionIn({ environment }: Place, { version }: Sys): string {
  if (typeof version !== 'number') throw half()
  return `${environment}/${version}`
}
function holds({ run }: Pick<FunctionParts, 'run'>, place: Place, sys: Sys, word: string): void {
  if (!isText(run.version ?? undefined)) return
  const isOfAnother = run.version!.includes('/') && !run.version!.startsWith(`${place.environment}/`)
  if (!isOfAnother && run.version !== versionIn(place, sys)) throw new ChangedThere(`Somebody has changed this ${word} since it was read. Read it again.`)
}

async function thingBy(asks: Asks, place: Place, what: What, id: string): Promise<Thing | null> {
  const { status, value } = await asks.ask({ method: 'GET', path: `${BASE}/${WHERE[what].path}/{id}` }, valuesOf(place, { id }), { takes: [404] })
  if (status === 404) return null
  if (!isObject(value) || !isObject(value.sys) || typeof value.sys.version !== 'number' || !isText(value.sys.id)) throw half()
  return value as unknown as Thing
}
async function thingIn(asks: Asks, place: Place, what: What, named: Json | undefined): Promise<Thing> {
  const id = idIn(named, what, place)
  const found = await thingBy(asks, place, what, id)
  if (!found) throw new BadInput(`The environment "${place.environment}" has no ${WHERE[what].word} "${id}", or the account may not see it.`)
  return found
}
const inOne = (values: Record<string, Json> | undefined, language: string): Json | undefined => values?.[language] ?? Object.values(values ?? {}).find((one) => one !== null)
function titleOf(thing: Thing, kind: Kind | undefined, language: string): string {
  const name = thing.sys.contentType ? kind?.displayField : 'title'
  const value = name ? inOne(thing.fields?.[name], language) : undefined
  return value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
}

// ── What stands in a field ────────────────────────────────────────────────

const KINDS_OF_FIELD: Readonly<Record<string, string>> = { Symbol: 'text', Text: 'long_text', RichText: 'long_text', Integer: 'whole_number', Number: 'number', Date: 'time', Boolean: 'yes_or_no', Object: 'json', Location: 'place' }
const typeOf = ({ type, linkType, items }: Pick<Field, 'type' | 'linkType' | 'items'>): string =>
  type === 'Array' ? (items?.type === 'Link' ? (items.linkType === 'Asset' ? 'assets' : 'entries') : 'texts') : type === 'Link' ? (linkType === 'Asset' ? 'asset' : 'entry') : (KINDS_OF_FIELD[type] ?? 'json')
const isLink = (value: Json | undefined): value is Link & JsonObject => isObject(value) && isObject(value.sys) && value.sys.type === 'Link' && typeof value.sys.id === 'string'
const plain = (value: Json): string => (isLink(value) ? value.sys.id : typeof value === 'string' ? value : JSON.stringify(value))
/** As an agent reads it: one text, or a list of them. */
function readIn(field: Field, value: Json, pages: Pages): { value: string } | { list: string[] } {
  if (field.type === 'RichText') return { value: richTextOf(pages).read(value) }
  if (field.type === 'Array' && Array.isArray(value)) return { list: value.map(plain) }
  return { value: plain(value) }
}
/** As a person reads it. `titles`: of what the links lead to. */
function shownIn(field: Field, value: Json | undefined, pages: Pages, titles: ReadonlyMap<string, string>): string {
  if (value === undefined || value === null) return ''
  const read = readIn(field, value, pages)
  const named = (one: string): string => titles.get(one) || one
  const isLinks = ['entry', 'asset', 'entries', 'assets'].includes(typeOf(field))
  return 'list' in read ? read.list.map((one) => (isLinks ? named(one) : one)).join('\n') : isLinks ? named(read.value) : read.value
}
const isEmpty = (value: Json | undefined): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)

const choicesOf = ({ validations = [], items }: Field): string[] => [...validations, ...(items?.validations ?? [])].flatMap((one) => (one.in ?? []).map(String))
const sizeOf = ({ type, validations = [] }: Field): number | undefined => validations.find(({ size }) => size?.max !== undefined)?.size?.max ?? ({ Symbol: 256, Text: 50_000 } as Record<string, number>)[type]

interface Asked { field: string; language?: string; value?: string; list?: string[] }
/** What of the input goes into the field, as Contentful keeps it. */
function valueFor(field: Field, { value, list }: Asked, { place, before, mayLose }: { place: Place; before?: Json; mayLose?: boolean }): Json {
  const name = `"${field.name}"`
  const type = typeOf(field)
  if (type === 'texts' || type === 'entries' || type === 'assets') {
    if (list === undefined) throw new BadInput(`${name} takes several, so give them in "list".`)
    const all = type === 'texts' ? list : list.map((one) => linkTo(type === 'entries' ? 'Entry' : 'Asset', one, place))
    if (type === 'texts') checkChoice(field, list)
    return all
  }
  if (value === undefined) throw new BadInput(`${name} takes one value, so give it in "value".`)
  const text = value.trim()
  switch (field.type) {
    case 'Symbol':
    case 'Text': {
      checkChoice(field, [value])
      const most = sizeOf(field)!
      if (value.length > most) throw new BadInput(`${name} takes ${most} signs at most, and this has ${value.length}.`)
      if (field.type === 'Symbol' && /[\r\n]/.test(value)) throw new BadInput(`${name} takes one line.`)
      return value
    }
    case 'RichText': return before === undefined ? richTextOf(pagesOf(place)).written(value) : richTextOf(pagesOf(place)).instead(before, value, mayLose === true)
    case 'Integer':
    case 'Number': {
      const number = Number(text)
      if (text === '' || !Number.isFinite(number) || (field.type === 'Integer' && !Number.isSafeInteger(number))) throw new BadInput(`${name} takes a ${field.type === 'Integer' ? 'whole ' : ''}number, such as ${field.type === 'Integer' ? '12' : '12.5'}.`)
      if (/^-?\d+(?:\.\d+)?$/.test(text) && !isHeldAsNumber(text)) throw new BadInput(`${name} has more digits than a number can hold.`)
      checkChoice(field, [String(number)])
      return number
    }
    case 'Boolean':
      if (text !== 'true' && text !== 'false') throw new BadInput(`${name} takes "true" or "false".`)
      return text === 'true'
    case 'Date':
      // its own form page writes a day without a time, too: https://www.contentful.com/developers/docs/concepts/data-model/
      if (!/^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?)?$/.test(text) || Number.isNaN(Date.parse(text))) throw new BadInput(`${name} takes a time, such as 2027-04-01T09:00+02:00.`)
      return text
    case 'Link': return linkTo(field.linkType === 'Asset' ? 'Asset' : 'Entry', value, place)
    default: {
      let json: Json
      try {
        json = jsonOfText(name, value)
      } catch (error) {
        throw error instanceof BadInput ? error : new BadInput(`${name} takes JSON${field.type === 'Location' ? ', such as {"lat":52.52,"lon":13.4}' : ''}.`)
      }
      if (field.type === 'Location' && !(isObject(json) && typeof json.lat === 'number' && typeof json.lon === 'number')) throw new BadInput(`${name} takes a place, such as {"lat":52.52,"lon":13.4}.`)
      return json
    }
  }
}
const linkTo = (what: What, named: string, place: Place): JsonObject => ({ sys: { type: 'Link', linkType: what, id: idIn(named, what, place) } })
function checkChoice(field: Field, all: readonly string[]): void {
  const choices = choicesOf(field)
  const wrong = choices.length === 0 ? undefined : all.find((one) => !choices.includes(one))
  if (wrong !== undefined) throw new BadInput(`"${field.name}" does not take "${startOf(wrong, 100)}". It takes ${choices.slice(0, 50).map((one) => `"${one}"`).join(', ')}.`)
}

interface Change { field: Field; language: Language; value: Json | null }
function changesIn(input: JsonObject, kind: Kind, languages: readonly Language[], place: Place, before: Values = {}): Change[] {
  const asked = (Array.isArray(input.values) ? input.values : []) as unknown as Asked[]
  if (asked.length === 0) throw new BadInput('"values" has nothing in it.')
  const changes = asked.map((one): Change => {
    const field = kind.fields.find(({ id }) => id === one.field.trim()) ?? kind.fields.find(({ name }) => same(name, one.field))
    if (!field) throw new BadInput(`"${kind.name}" has no field "${one.field}". It has ${fieldsOf(kind)}.`)
    inAnswer(field.id, 'the number of a field')
    const language = languageIn(languages, one.language)
    if (field.localized !== true && language.default !== true) throw new BadInput(`"${field.name}" is the same in all languages, so it stands only in ${languages[0]!.code}.`)
    if (language.contentManagementApi === false) throw new BadInput(`Nobody can write ${language.name} from outside: the settings of this language say so.`)
    if (one.value !== undefined && one.list !== undefined) throw new BadInput(`Give either "value" or "list" for "${field.name}", and not both.`)
    const there = before[field.id]?.[language.code]
    return { field, language, value: one.value === undefined && one.list === undefined ? null : valueFor(field, one, { place, ...(!isEmpty(there) && { before: there! }), mayLose: input.mayLose === true }) }
  })
  const twice = changes.find((one, index) => changes.findIndex((other) => other.field.id === one.field.id && other.language.code === one.language.code) !== index)
  if (twice) throw new BadInput(`"values" has "${twice.field.name}" in ${twice.language.code} twice.`)
  return changes
}
function changed(fields: Values, changes: readonly Change[]): Values {
  const all: Values = structuredClone(fields)
  for (const { field, language, value } of changes) {
    const now = { ...all[field.id] }
    if (value === null) delete now[language.code]
    else now[language.code] = value
    if (Object.keys(now).length === 0) delete all[field.id]
    else all[field.id] = now
  }
  return all
}

/** The links in all fields, each once. */
function linksOf({ fields = {} }: Pick<Thing, 'fields'>): Array<{ what: What; id: string }> {
  const found = new Map<string, { what: What; id: string }>()
  const look = (value: Json | undefined): void => {
    if (Array.isArray(value)) value.forEach(look)
    else if (isLink(value)) {
      const what = value.sys.linkType
      if (what === 'Entry' || what === 'Asset') found.set(`${what}/${value.sys.id}`, { what, id: value.sys.id })
    } else if (isObject(value)) Object.values(value).forEach(look)
  }
  look(fields as unknown as Json)
  return [...found.values()]
}
interface Linked { what: What; id: string; title: string; state: string }
/** What the links lead to, with its title. One that leads nowhere has the state "gone". */
async function linkedOf(asks: Asks, place: Place, thing: Pick<Thing, 'fields'>, language: string): Promise<Linked[]> {
  const links = linksOf(thing).slice(0, 200)
  const all = await each((['Entry', 'Asset'] as const).flatMap((what) => {
    const ids = links.filter((one) => one.what === what).map(({ id }) => id)
    return ids.length === 0 ? [] : [{ what, ids }]
  }), async ({ what, ids }) => {
    const { items } = await listOf<Thing>(asks, place, WHERE[what].path, { 'sys.id[in]': ids.join(',') })
    const kinds = what === 'Entry' ? await kindsOf(asks, place, items) : new Map<string, Kind>()
    return items.map((one): Linked => ({ what, id: one.sys.id, title: titleOf(one, kinds.get(one.sys.contentType?.sys.id ?? ''), language), state: stateOf(one.sys) }))
  })
  const known = all.flat()
  return links.map(({ what, id }) => known.find((one) => one.what === what && one.id === id) ?? { what, id, title: '', state: 'gone' })
}

// ── Reading ───────────────────────────────────────────────────────────────────

const WANTED: Readonly<Record<string, Query>> = {
  draft: { 'sys.publishedAt[exists]': false, 'sys.archivedAt[exists]': false },
  published: { 'sys.publishedAt[exists]': true, 'sys.archivedAt[exists]': false },
  changed: { 'sys.publishedAt[exists]': true, 'sys.archivedAt[exists]': false },
  archived: { 'sys.archivedAt[exists]': true },
}
/** The newest ones first. No question tells "published" from "changed since", so the answers are looked at. */
async function found(parts: FunctionParts, place: Place, what: What, query: Query, most: number): Promise<{ all: Thing[]; more: boolean }> {
  const { input, note } = parts
  const state = isText(input.state) ? input.state : null
  const all: Thing[] = []
  for (let skip = 0; ; ) {
    const value = await got(parts, `${BASE}/${WHERE[what].path}`, { values: valuesOf(place), query: { ...query, ...(state === null ? { 'sys.archivedAt[exists]': false } : WANTED[state]), order: '-sys.updatedAt', limit: state === 'published' || state === 'changed' ? PAGE : Math.min(PAGE, most + 1), skip } })
    if (!isObject(value) || !Array.isArray(value.items)) throw half()
    const items = value.items as unknown as Thing[]
    all.push(...items.filter(({ sys }) => state === null || stateOf(sys) === state))
    skip += items.length
    if (all.length > most) return { all: all.slice(0, most), more: true }
    if (items.length === 0 || skip >= Number(value.total ?? 0)) return { all, more: false }
    if (skip >= MOST_LOOKED_AT) {
      note(`The newest ${skip} were looked at, and there are ${Number(value.total)}. Say more about what you look for.`)
      return { all, more: true }
    }
  }
}
const since = ({ changedSince }: JsonObject): Query => (isText(changedSince) ? { 'sys.updatedAt[gte]': new Date(changedSince).toISOString() } : {})
const filledIn = ({ fields = {} }: Thing): string[] => [...new Set(Object.values(fields).flatMap((one) => Object.entries(one).flatMap(([language, value]) => (isEmpty(value) ? [] : [language]))))]

const findEntries: AppFunction = async (parts) => {
  const { input } = parts
  const place = placeOf(parts)
  const kind = isText(input.kind) ? await kindIn(parts, place, input.kind) : null
  const where = (Array.isArray(input.where) ? input.where : []) as unknown as Array<{ field: string; language?: string; is: string }>
  if (where.length > 0 && !kind) throw new BadInput('Say with "kind" of which kind they are: only then Contentful looks into single fields.')
  const languages = await languagesOf(parts, place)
  const fields = where.map(({ field: named, language, is }): [string, string] => {
    const field = kind!.fields.find(({ id }) => id === named) ?? kind!.fields.find(({ name }) => same(name, named))
    if (!field) throw new BadInput(`"${kind!.name}" has no field "${named}". It has ${fieldsOf(kind!)}.`)
    inAnswer(field.id, 'the number of a field')
    if (field.type === 'Text' || field.type === 'RichText' || field.type === 'Object') throw new BadInput(`Contentful does not look for a whole "${field.name}". Look for words of it with "words".`)
    const path = `fields.${field.id}${field.type === 'Link' || field.items?.type === 'Link' ? '.sys.id' : ''}`
    return [language === undefined ? path : `fields.${field.id}.${languageIn(languages, language).code}${path.slice(`fields.${field.id}`.length)}`, is]
  })
  const { all, more } = await found(parts, place, 'Entry', { select: 'sys,fields._displayField', ...(kind && { content_type: kind.sys.id }), ...(isText(input.words) && { query: input.words }), ...Object.fromEntries(fields), ...since(input) }, mostOf(parts, USUAL))
  const kinds = kind ? new Map([[kind.sys.id, kind]]) : await kindsOf(parts, place, all)
  return {
    found: all.map((one) => {
      const its = kinds.get(one.sys.contentType?.sys.id ?? '')
      return { entry: one.sys.id, title: titleOf(one, its, languages[0]!.code), kind: one.sys.contentType?.sys.id ?? '', kindName: its?.name ?? '', state: stateOf(one.sys), ...statesOf(one.sys), languages: filledIn(one), changedAt: one.sys.updatedAt, link: pageOf(place, 'Entry', one.sys.id) }
    }),
    more,
  }
}

const readEntry: AppFunction = async (parts) => {
  const place = placeOf(parts)
  const entry = await thingIn(parts, place, 'Entry', parts.input.entry)
  const [languages, kinds] = await Promise.all([languagesOf(parts, place), kindsOf(parts, place, [entry])])
  const kind = kinds.get(entry.sys.contentType?.sys.id ?? '')
  if (!kind) throw half()
  const pages = pagesOf(place)
  const only = isText(parts.input.language) ? languageIn(languages, parts.input.language).code : null
  const values = kind.fields.flatMap((field) => languages.flatMap(({ code, default: isDefault }) => {
    const value = entry.fields?.[field.id]?.[code]
    if (value === undefined || value === null || (only !== null && code !== only && !(isDefault && field.localized !== true))) return []
    return [{ field: field.id, name: field.name, type: typeOf(field), language: code, ...readIn(field, value, pages) }]
  }))
  const links = await linkedOf(parts, place, entry, languages[0]!.code)
  return {
    entry: entry.sys.id, version: versionIn(place, entry.sys), title: titleOf(entry, kind, languages[0]!.code), kind: kind.sys.id, kindName: kind.name, state: stateOf(entry.sys), ...statesOf(entry.sys), values,
    links: links.map(({ what, ...one }) => ({ kind: WHERE[what].word, ...one })), lacks: lacksOf(entry, kind, languages).map(({ field, language }) => ({ field: field.id, name: field.name, language: language.code })),
    tags: (entry.metadata?.tags ?? []).map(({ sys }) => sys.id), ...(isText(entry.sys.publishedAt) && { publishedAt: entry.sys.publishedAt }), changedAt: entry.sys.updatedAt, link: pageOf(place, 'Entry', entry.sys.id),
  }
}

interface FileOf { url?: string; fileName?: string; contentType?: string; details?: { size?: number; image?: { width: number; height: number } } }
function assetFrom(place: Place, { sys, fields = {} }: Thing, language: string): JsonObject {
  const file = inOne(fields.file, language) as FileOf | undefined
  const [title, about] = [inOne(fields.title, language), inOne(fields.description, language)]
  return {
    asset: sys.id, version: versionIn(place, sys), title: isText(title) ? title : '', ...(isText(about) && { about }), state: stateOf(sys), ...statesOf(sys), name: file?.fileName ?? '', type: file?.contentType ?? '', ...(file?.details?.size !== undefined && { bytes: file.details.size }),
    ...(file?.details?.image && { width: file.details.image.width, height: file.details.image.height }), ...(isText(file?.url) && { address: file.url.replace(/^\/\//, 'https://') }), changedAt: sys.updatedAt, link: pageOf(place, 'Asset', sys.id),
  }
}
const findAssets: AppFunction = async (parts) => {
  const { input } = parts
  const place = placeOf(parts)
  const languages = await languagesOf(parts, place)
  const { all, more } = await found(parts, place, 'Asset', { ...(isText(input.words) && { query: input.words }), ...(isText(input.kind) && { mimetype_group: input.kind }), ...since(input) }, mostOf(parts, USUAL))
  return { found: all.map((one) => assetFrom(place, one, languages[0]!.code)), more }
}

const listKinds: AppFunction = async (parts) => {
  const place = placeOf(parts)
  const most = mostOf(parts, 200)
  const { items } = await listOf<Kind>(parts, place, 'content_types', { order: 'name' })
  const all = items.filter(({ name, sys, description }) => hasWords(parts.input, name, sys.id, description ?? ''))
  return {
    found: all.slice(0, most).map((one) => ({
      kind: one.sys.id, name: one.name, ...(isText(one.description ?? undefined) && { about: one.description! }), ...(isText(one.displayField ?? undefined) && { titleField: one.displayField! }),
      fields: one.fields.map((field) => {
        const [choices, longest, leads] = [choicesOf(field), sizeOf(field), [...(field.validations ?? []), ...(field.items?.validations ?? [])].flatMap(({ linkContentType = [] }) => linkContentType)]
        return { field: field.id, name: field.name, type: typeOf(field), isNeeded: field.required === true, isPerLanguage: field.localized === true, ...(choices.length > 0 && { choices }), ...(longest !== undefined && { longest }), ...(leads.length > 0 && { leadsTo: leads }) }
      }),
    })),
    more: all.length > most,
  }
}
const hasWords = ({ words }: JsonObject, ...all: string[]): boolean => !isText(words) || words.trim().toLowerCase().split(/\s+/).every((one) => all.join(' ').toLowerCase().includes(one))
const listLanguages: AppFunction = async (parts) => ({
  found: (await languagesOf(parts, placeOf(parts))).filter(({ code, name }) => hasWords(parts.input, code, name)).map(({ code, name, default: isDefault, optional, fallbackCode, contentDeliveryApi, contentManagementApi }) => ({
    language: code, name, isMain: isDefault === true, mayBeEmpty: optional === true, ...(isText(fallbackCode ?? undefined) && { insteadOfNothing: fallbackCode! }), isShown: contentDeliveryApi !== false, canBeWritten: contentManagementApi !== false,
  })),
})
type EnvironmentThere = { name?: string; sys: { id: string; aliasedEnvironment?: Link } }
async function environmentsThere(parts: Pick<PrepareParts, 'ask' | 'settings'>): Promise<Array<{ id: string; name: string; standsFor?: string; isOurs: boolean; isUsual: boolean }>> {
  const all: EnvironmentThere[] = []
  for (;;) {
    const value = await got(parts, '/spaces/{space}/environments', { values: { space: parts.settings.space! }, query: { limit: 100, ...(all.length > 0 && { skip: all.length }) } })
    if (!isObject(value) || !Array.isArray(value.items)) throw half()
    all.push(...(value.items as unknown as EnvironmentThere[]))
    if (value.items.length === 0 || all.length >= Number(value.total ?? 0)) break
  }
  const ours = environmentsOf(parts)
  return all.map(({ name, sys: { id, aliasedEnvironment } }) => ({ id, name: name ?? id, isOurs: ours.includes(id), isUsual: ours[0] === id, ...(aliasedEnvironment && { standsFor: aliasedEnvironment.sys.id }) }))
}
const listEnvironments: AppFunction = async (parts) => ({ found: (await environmentsThere(parts)).filter(({ id, name }) => hasWords(parts.input, id, name)).map(({ id, ...one }) => ({ environment: id, ...one })) })

// ── Writing ──────────────────────────────────────────────────────────────────

const VERSION = 'X-Contentful-Version'
/** A change of a thing that has this version. Null: Contentful has a newer one. */
async function put(asks: Asks, method: 'PUT' | 'DELETE', path: string, { place, id, version, body }: { place: Place; id: string; version: number; body?: Json }): Promise<Thing | null> {
  const { status, value } = await asks.ask({ method, path: `${BASE}/${path}`, headers: { [VERSION]: '${input.version}' }, ...(body !== undefined && { body: '${input.body}' }) }, valuesOf(place, { id, version: String(version), ...(body !== undefined && { body }) }), { takes: [409], only: ['VersionMismatch'] })
  return status === 409 ? null : ((value ?? null) as unknown as Thing)
}
const faster = (word: string) => new ChangedThere(`Somebody was faster and has changed this ${word}. Nothing was written. Read it again.`)
/** Contentful has a newer version than the one that was read a moment ago: the try before this one has come through after all, or somebody else was faster. */
async function oursThere(parts: Pick<FunctionParts, 'known'> & Asks, place: Place, what: What, id: string, isOurs: (there: Thing) => boolean | Promise<boolean>): Promise<Thing> {
  const there = parts.known === null ? null : await thingBy(parts, place, what, id)
  if (there && (await isOurs(there))) return there
  throw faster(WHERE[what].word)
}
const madeFrom = (place: Place, what: What, { sys }: Thing): JsonObject => ({ [WHERE[what].word]: sys.id, version: versionIn(place, sys), state: stateOf(sys), ...statesOf(sys), link: pageOf(place, what, sys.id) })

const makeEntry: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const place = placeOf(parts)
  const id = isText(known?.entry) ? known.entry : String(run.attempt)
  if (known !== null) {
    const there = await thingBy(parts, place, 'Entry', id)
    if (there) return madeFrom(place, 'Entry', there)
  }
  const kind = await kindIn(parts, place, String(input.kind))
  const languages = await languagesOf(parts, place)
  const fields = changed({}, changesIn(input, kind, languages, place))
  await writeDown({ entry: id, environment: place.environment })
  const { status, value } = await parts.ask({ method: 'PUT', path: `${BASE}/entries/{id}`, headers: { 'X-Contentful-Content-Type': '${input.kind}' }, body: { fields: '${input.fields}' } }, valuesOf(place, { id, kind: kind.sys.id, fields: fields as unknown as Json }), { takes: [409], only: ['VersionMismatch'] })
  // the try before this one has come through after all
  const made = status === 409 ? await thingBy(parts, place, 'Entry', id) : (value as unknown as Thing)
  if (!made) throw half()
  return madeFrom(place, 'Entry', made)
}
const madeEntry: AppFunction = async (parts) => {
  if (!isText(parts.known?.entry)) return NOTHING_BEGUN
  const place = placeOf(parts)
  const there = await thingBy(parts, place, 'Entry', parts.known.entry)
  // with the same number it can go once more, whatever has become of the first one
  return there ? { found: [madeFrom(place, 'Entry', there)] } : NOTHING_BEGUN
}

interface Worked { place: Place; entry: Thing; kind: Kind; languages: Language[]; changes: Change[] }
async function changesOf(parts: Pick<FunctionParts, 'input' | 'settings' | 'run'> & Asks): Promise<Worked> {
  const place = placeOf(parts)
  const entry = await thingIn(parts, place, 'Entry', parts.input.entry)
  if (entry.sys.archivedVersion) throw new BadInput('This entry is in the archive. "bring-back-entry" brings it back.')
  const [languages, kinds] = await Promise.all([languagesOf(parts, place), kindsOf(parts, place, [entry])])
  const kind = kinds.get(entry.sys.contentType?.sys.id ?? '')
  if (!kind) throw half()
  const changes = changesIn(parts.input, kind, languages, place, entry.fields).filter(({ field, language, value }) => !isSameJson(value, entry.fields?.[field.id]?.[language.code]))
  return { place, entry, kind, languages, changes }
}
const SAYS_SO = 'Everything in "values" stands there like this already.'
const digestOf = (value: Json | null | undefined): Promise<string> => versionOf(value ?? null)
/** Whether the entry says now what the call wanted. */
async function hasOurs({ fields = {} }: Thing, written: Json | undefined): Promise<boolean> {
  const all = (Array.isArray(written) ? written : []) as Array<{ field: string; language: string; digest: string }>
  return all.length > 0 && (await Promise.all(all.map(async ({ field, language, digest }) => (await digestOf(fields[field]?.[language])) === digest))).every(Boolean)
}
const changeEntry: AppFunction = async (parts) => {
  const { known, writeDown } = parts
  const { place, entry, changes } = await changesOf(parts)
  if (known !== null && entry.sys.version > Number(known.version) && (await hasOurs(entry, known.wrote))) return changedFrom(place, entry, known.wrote)
  if (known === null) holds(parts, place, entry.sys, 'entry')
  else if (entry.sys.version !== Number(known.version)) throw faster('entry')
  if (changes.length === 0) throw new BadInput(SAYS_SO)
  const wrote = await Promise.all(changes.map(async ({ field, language, value }) => ({ field: field.id, language: language.code, digest: await digestOf(value) })))
  await writeDown({ entry: entry.sys.id, version: entry.sys.version, wrote })
  const { sys, fields = {}, ...rest } = entry
  const now = await put(parts, 'PUT', 'entries/{id}', { place, id: sys.id, version: sys.version, body: { ...rest, fields: changed(fields, changes) } as unknown as Json })
  return changedFrom(place, now ?? (await oursThere(parts, place, 'Entry', sys.id, (there) => hasOurs(there, wrote))), wrote)
}
const changedFrom = (place: Place, entry: Thing, wrote: Json | undefined): JsonObject => ({ ...madeFrom(place, 'Entry', entry), changed: ((wrote ?? []) as Array<{ field: string; language: string }>).map(({ field, language }) => ({ field, language })) })
const changedEntry: AppFunction = async (parts) => {
  const { known } = parts
  if (!isText(known?.entry)) return NOTHING_BEGUN
  const place = placeOf(parts)
  const there = await thingBy(parts, place, 'Entry', known.entry)
  if (!there) return { found: [] }
  // Contentful takes the change only for this version, so it can go once more
  if (there.sys.version === Number(known.version)) return NOTHING_BEGUN
  return { found: (await hasOurs(there, known.wrote)) ? [changedFrom(place, there, known.wrote)] : [] }
}

// ── What the public sees ────────────────────────────────────────────────

interface Lack { field: Field; language: Language }
/** What Contentful wants before it publishes. A language in which fields may stay empty lacks nothing. */
const lacksOf = ({ fields = {} }: Thing, kind: Kind, languages: readonly Language[], only?: readonly string[]): Lack[] =>
  kind.fields.filter(({ required, omitted }) => required === true && omitted !== true).flatMap((field) => languages.filter(({ code, default: isDefault, optional }) => (isDefault || (field.localized === true && optional !== true)) && (only === undefined || only.includes(code)) && isEmpty(fields[field.id]?.[code])).map((language) => ({ field, language })))
const ASSET: Kind = { sys: { id: '' }, name: 'Asset', displayField: 'title', fields: [{ id: 'title', name: 'Title', type: 'Symbol', localized: true }, { id: 'description', name: 'Description', type: 'Text', localized: true }, { id: 'file', name: 'File', type: 'File', localized: true }] }
const fileNamed = (value: Json | undefined): Json | undefined => (isObject(value) && isText(value.fileName) ? value.fileName : undefined)

interface Public { place: Place; thing: Thing; kind: Kind; languages: Language[]; only: string[] | null; title: string }
async function publicOf(parts: Pick<FunctionParts, 'input' | 'settings'> & Asks, what: What, there?: Thing): Promise<Public> {
  const place = placeOf(parts)
  const thing = there ?? (await thingIn(parts, place, what, parts.input[WHERE[what].word]))
  const [languages, kinds] = await Promise.all([languagesOf(parts, place), what === 'Entry' ? kindsOf(parts, place, [thing]) : null])
  const kind = kinds === null ? ASSET : kinds.get(thing.sys.contentType?.sys.id ?? '')
  if (!kind) throw half()
  const named = textsIn(parts.input.languages)
  const only = named.length === 0 ? null : [...new Set(named.map((one) => languageIn(languages, one).code))]
  return { place, thing, kind, languages, only, title: titleOf(thing, kind, languages[0]!.code) || thing.sys.id }
}
const namesOf = (all: readonly Lack[]): string => all.slice(0, 10).map(({ field, language }) => `"${fieldName(field)}" in ${languageName(language)}`).join(', ')
/** Says no before anybody is asked for a yes to what cannot be. */
function canBePublished({ thing, kind, languages, only }: Public, what: What): void {
  const { word } = WHERE[what]
  const state = stateOf(thing.sys)
  if (state === 'archived') throw new BadInput(`This ${word} is in the archive. "bring-back-${word}" brings it back.`)
  const states = thing.sys.fieldStatus?.['*']
  if (state === 'published' && (only === null || states === undefined || only.every((one) => states[one] === 'published'))) throw new BadInput(`This ${word} is public already, exactly as it is now.`)
  const lacks = lacksOf(thing, kind, languages, only ?? undefined)
  if (lacks.length > 0) throw new BadInput(`Contentful publishes this ${word} only when these fields have something in them: ${namesOf(lacks)}.`)
  const file = what === 'Asset' ? Object.values(thing.fields?.file ?? {}) : []
  if (what === 'Asset' && !file.some((one) => isObject(one) && isText(one.url))) throw new BadInput('This asset has no file that Contentful has read.')
}
/** What people can see now. Null: nothing. */
async function publicNow(asks: Asks, place: Place, what: What, id: string): Promise<Thing | null> {
  const { items } = await listOf<Thing>(asks, place, `public/${WHERE[what].path}`, { 'sys.id': id }, 1)
  return items[0] ?? null
}
/** Each field that is another one than before, in each of its languages. */
function differencesOf({ kind, languages, place, only }: Public, before: Values, after: Values, titles: ReadonlyMap<string, string>): ShownPart[] {
  const pages = pagesOf(place)
  return languages.filter(({ code }) => only === null || only.includes(code)).flatMap(({ code, name }) => kind.fields.flatMap((field): ShownPart[] => {
    const [old, now] = [before[field.id]?.[code], after[field.id]?.[code]]
    if (isSameJson(old, now)) return []
    const words = (value: Json | undefined): string => (field.type === 'File' ? String(fileNamed(value) ?? '') : shownIn(field, value, pages, titles))
    return [{ title: `${fieldName(field)} · ${languageName({ code, name })}`, ...(!isEmpty(old) && { before: words(old) }), text: words(now) }]
  }))
}
const titlesOf = (linked: readonly Linked[]): Map<string, string> => new Map(linked.map(({ id, title }) => [id, title === '' ? id : `${title} (${id})`]))
const factsOf = ({ place, thing, kind, title }: Public, what: What) => [{ kind: 'belongs_to' as const, value: what === 'Entry' ? `${kind.name ?? kind.sys.id}: ${title}` : title }, { kind: 'stands_in' as const, value: pageOf(place, what, thing.sys.id)! }]

async function whatIsPublished(parts: PrepareParts, what: What): Promise<ShownBefore> {
  const its = await publicOf(parts, what)
  const { thing, place, languages } = its
  holds(parts, place, thing.sys, WHERE[what].word)
  canBePublished(its, what)
  const before = thing.sys.publishedVersion ? await publicNow(parts, place, what, thing.sys.id) : null
  const linked = await linkedOf(parts, place, { fields: { now: (thing.fields ?? {}) as unknown as Record<string, Json>, before: (before?.fields ?? {}) as unknown as Record<string, Json> } }, languages[0]!.code)
  const ours = new Set(linksOf(thing).map(({ id }) => id))
  const hidden = linked.filter(({ id, state }) => ours.has(id) && id !== thing.sys.id && !['published', 'changed'].includes(state))
  const parts_ = differencesOf(its, before?.fields ?? {}, thing.fields ?? {}, titlesOf(linked))
  const [first = { title: its.title }, ...rest] = parts_
  return {
    parts: [{ ...first, raw: { version: thing.sys.version } }, ...rest], records: 1,
    facts: [...factsOf(its, what), { kind: 'seen_by', value: SEEN_BY.everybody }, ...hidden.map(({ title, id }) => ({ kind: 'not_public' as const, value: title === '' ? id : title }))],
  }
}
const isPublic = ({ sys }: Thing, version: number, only: readonly string[] | null): boolean => (sys.publishedVersion ?? 0) >= version && (only === null || only.every((one) => (sys.fieldStatus?.['*']?.[one] ?? 'published') === 'published'))
const publish = (what: What): AppFunction => async (parts) => {
  const { known, agreed, writeDown } = parts
  const its = await publicOf(parts, what)
  const { thing, place, only } = its
  const { path, word } = WHERE[what]
  if (known !== null && isPublic(thing, Number(known.version), only)) return madeFrom(place, what, thing)
  // exactly what the person has seen
  const seen = known === null ? (agreed?.parts[0]?.raw as { version?: number } | undefined)?.version : Number(known.version)
  if (known === null) holds(parts, place, thing.sys, word)
  if (seen !== undefined && seen !== thing.sys.version) throw faster(word)
  canBePublished(its, what)
  await writeDown({ [word]: thing.sys.id, version: thing.sys.version })
  const now = await put(parts, 'PUT', `${path}/{id}/published`, { place, id: thing.sys.id, version: thing.sys.version, ...(only !== null && { body: { add: { fields: { '*': only } } } }) })
  return madeFrom(place, what, now ?? (await oursThere(parts, place, what, thing.sys.id, (there) => isPublic(there, thing.sys.version, only))))
}
const published = (what: What): AppFunction => async (parts) => {
  const { known } = parts
  const id = known?.[WHERE[what].word]
  if (!isText(id)) return NOTHING_BEGUN
  const place = placeOf(parts)
  const [there, languages] = await Promise.all([thingBy(parts, place, what, id), languagesOf(parts, place)])
  if (!there) return { found: [] }
  if (there.sys.version === Number(known!.version)) return NOTHING_BEGUN
  const only = textsIn(parts.input.languages)
  return { found: isPublic(there, Number(known!.version), only.length === 0 ? null : only.map((one) => languageIn(languages, one).code)) ? [madeFrom(place, what, there)] : [] }
}

const isTakenBack = ({ sys }: Thing, only: readonly string[] | null): boolean => (only === null || sys.fieldStatus?.['*'] === undefined ? !sys.publishedVersion : only.every((one) => (sys.fieldStatus!['*']![one] ?? 'draft') === 'draft'))
const canBeTakenBack = ({ thing, only }: Public, what: What): void => {
  if (isTakenBack(thing, only)) throw new BadInput(`This ${WHERE[what].word} is not public${only === null ? '' : ' in these languages'}, so there is nothing to take back.`)
}
async function whatIsTakenBack(parts: PrepareParts, what: What): Promise<ShownBefore> {
  const its = await publicOf(parts, what)
  const { thing, place, languages } = its
  canBeTakenBack(its, what)
  const now = (await publicNow(parts, place, what, thing.sys.id)) ?? thing
  const linked = await linkedOf(parts, place, now, languages[0]!.code)
  // Contentful leaves the links of others to it as they are, and then they lead nowhere
  const { total } = await listOf<Thing>(parts, place, 'entries', { [`links_to_${WHERE[what].word}`]: thing.sys.id, 'sys.publishedAt[exists]': true }, 1)
  const gone = differencesOf(its, now.fields ?? {}, {}, titlesOf(linked)).map(({ title, before }) => ({ title: title!, before: before ?? '', text: '' }))
  if (total > 0) parts.note(`${total === 1 ? 'One public entry links' : `${total} public entries link`} to it, and this link will lead nowhere.`)
  return { parts: gone.length > 0 ? gone : [{ title: its.title }], records: 1, facts: [...factsOf(its, what), { kind: 'seen_by', value: SEEN_BY.nobody }] }
}
const takeBack = (what: What): AppFunction => async (parts) => {
  const its = await publicOf(parts, what)
  const { thing, place, only } = its
  const { path, word } = WHERE[what]
  if (parts.known !== null && isTakenBack(thing, only)) return madeFrom(place, what, thing)
  if (parts.known === null) holds(parts, place, thing.sys, word)
  canBeTakenBack(its, what)
  await parts.writeDown({ [word]: thing.sys.id })
  const now = await put(parts, only === null ? 'DELETE' : 'PUT', `${path}/{id}/published`, { place, id: thing.sys.id, version: thing.sys.version, ...(only !== null && { body: { remove: { fields: { '*': only } } } }) })
  return madeFrom(place, what, now ?? (await oursThere(parts, place, what, thing.sys.id, (there) => isTakenBack(there, only))))
}
const takenBack = (what: What): AppFunction => async (parts) => {
  const id = parts.known?.[WHERE[what].word]
  if (!isText(id)) return NOTHING_BEGUN
  const there = await thingBy(parts, placeOf(parts), what, id)
  if (there === null) return { found: [] }
  const { thing, place, only } = await publicOf(parts, what, there)
  // nothing is taken away twice, so the same goes once more
  return isTakenBack(thing, only) ? { found: [madeFrom(place, what, thing)] } : NOTHING_BEGUN
}

/** Into the archive, and out of it. */
const store = (what: What, isIn: boolean): AppFunction => async (parts) => {
  const place = placeOf(parts)
  const { path, word } = WHERE[what]
  const thing = await thingIn(parts, place, what, parts.input[word])
  const isThere = Boolean(thing.sys.archivedVersion)
  if (isThere === isIn) {
    if (parts.known !== null) return madeFrom(place, what, thing)
    throw new BadInput(isIn ? `This ${word} is in the archive already.` : `This ${word} is not in the archive.`)
  }
  if (parts.known === null) holds(parts, place, thing.sys, word)
  if (isIn && thing.sys.publishedVersion) throw new BadInput(`This ${word} is public. "take-back-${word}" takes it back first.`)
  await parts.writeDown({ [word]: thing.sys.id })
  const now = await put(parts, isIn ? 'PUT' : 'DELETE', `${path}/{id}/archived`, { place, id: thing.sys.id, version: thing.sys.version })
  return madeFrom(place, what, now ?? (await oursThere(parts, place, what, thing.sys.id, ({ sys }) => Boolean(sys.archivedVersion) === isIn)))
}
const stored = (what: What, isIn: boolean): AppFunction => async (parts) => {
  const id = parts.known?.[WHERE[what].word]
  if (!isText(id)) return NOTHING_BEGUN
  const place = placeOf(parts)
  const thing = await thingBy(parts, place, what, id)
  return thing === null ? { found: [] } : Boolean(thing.sys.archivedVersion) === isIn ? { found: [madeFrom(place, what, thing)] } : NOTHING_BEGUN
}

// ── A new asset ──────────────────────────────────────────────────────────

/** "Uploads with MIME types text/html and text/javascript are forbidden": https://www.contentful.com/developers/docs/references/content-management-api/assets/ */
const FORBIDDEN = ['text/html', 'text/javascript', 'application/javascript']
const hasFile = ({ fields = {} }: Thing): boolean => Object.values(fields.file ?? {}).some((one) => isObject(one) && isText(one.url))
function goesOver(file: AppFile): AppFile {
  if (file.size > MOST_BYTES) throw new BadInput(`The file has ${Math.ceil(file.size / 1_000_000)} MB, and ${MOST_BYTES / 1_000_000} MB go over at most.`)
  return file
}
const putAsset: AppFunction = async (parts) => {
  const { input, run, known, writeDown, wait } = parts
  const place = placeOf(parts)
  const file = parts.file(input.file)
  if (FORBIDDEN.includes(file.type)) throw new BadInput('Contentful takes no web pages and no scripts as a file.')
  if (!isText(input.title)) throw new BadInput('"title" is empty.')
  const languages = await languagesOf(parts, place)
  const { code } = languageIn(languages, input.language)
  const id = isText(known?.asset) ? known.asset : String(run.attempt)
  let there = known === null ? null : await thingBy(parts, place, 'Asset', id)
  if (!there) {
    const upload = (await parts.ask({ method: 'POST', at: 'upload', path: `${BASE}/uploads` }, valuesOf(place), { bytes: { data: goesOver(file), type: 'application/octet-stream' }, prepares: true })).value as { sys?: { id?: string } } | undefined
    if (!isText(upload?.sys?.id)) throw half()
    await writeDown({ asset: id })
    const fields = {
      title: { [code]: input.title }, ...(isText(input.about) && { description: { [code]: input.about } }),
      file: { [code]: { contentType: file.type, fileName: isText(input.name) ? input.name : file.name, uploadFrom: { sys: { type: 'Link', linkType: 'Upload', id: upload.sys.id } } } },
    }
    const { status, value } = await parts.ask({ method: 'PUT', path: `${BASE}/assets/{id}`, body: { fields: '${input.fields}' } }, valuesOf(place, { id, fields }), { takes: [409], only: ['VersionMismatch'] })
    there = status === 409 ? await thingBy(parts, place, 'Asset', id) : (value as unknown as Thing)
    if (!there) throw half()
  }
  if (!hasFile(there)) {
    // a file that it reads already, or has read, it does not read again
    await sent(parts, 'PUT', `${BASE}/assets/{id}/files/{language}/process`, { values: valuesOf(place, { id, language: code }), how: { takes: [400, 409, 422], mayRepeat: true } })
    for (const ms of READY_MS) {
      await wait(ms)
      there = (await thingBy(parts, place, 'Asset', id)) ?? there
      if (hasFile(there)) break
    }
  }
  if (!hasFile(there)) throw new NotYet('Contentful is still reading the file.', 15_000)
  return assetFrom(place, there, code)
}
const putThere: AppFunction = async (parts) => {
  if (!isText(parts.known?.asset)) return NOTHING_BEGUN
  const place = placeOf(parts)
  const [there, languages] = await Promise.all([thingBy(parts, place, 'Asset', parts.known.asset), languagesOf(parts, place)])
  return there && hasFile(there) ? { found: [assetFrom(place, there, languageIn(languages, parts.input.language).code)] } : NOTHING_BEGUN
}

export const RUN: AppFunctions[string] = {
  'find-entries': findEntries, 'read-entry': readEntry, 'find-assets': findAssets, 'list-kinds': listKinds, 'list-languages': listLanguages, 'list-environments': listEnvironments,
  'make-entry': makeEntry, 'made-entry': madeEntry, 'change-entry': changeEntry, 'changed-entry': changedEntry, 'put-asset': putAsset, 'put-there': putThere,
  'publish-entry': publish('Entry'), 'published-entry': published('Entry'), 'publish-asset': publish('Asset'), 'published-asset': published('Asset'),
  'take-back-entry': takeBack('Entry'), 'taken-back-entry': takenBack('Entry'), 'take-back-asset': takeBack('Asset'), 'taken-back-asset': takenBack('Asset'),
  'archive-entry': store('Entry', true), 'archived-entry': stored('Entry', true), 'bring-back-entry': store('Entry', false), 'brought-back-entry': stored('Entry', false),
  'archive-asset': store('Asset', true), 'archived-asset': stored('Asset', true), 'bring-back-asset': store('Asset', false), 'brought-back-asset': stored('Asset', false),
}

export const SHOW: AppShows[string] = {
  'what-changes': beforeItGoes(async (parts) => {
    const { place, entry, kind, languages, changes } = await changesOf(parts)
    holds(parts, place, entry.sys, 'entry')
    if (changes.length === 0) throw new BadInput(SAYS_SO)
    const [before, after] = [entry.fields ?? {}, changed(entry.fields ?? {}, changes)]
    const its: Public = { place, thing: entry, kind, languages, only: null, title: titleOf(entry, kind, languages[0]!.code) || entry.sys.id }
    const linked = await linkedOf(parts, place, { fields: { before: before as unknown as Record<string, Json>, after: after as unknown as Record<string, Json> } }, languages[0]!.code)
    return { parts: differencesOf(its, before, after, titlesOf(linked)), records: 1, facts: factsOf(its, 'Entry') }
  }),
  'what-is-published': beforeItGoes((parts) => whatIsPublished(parts, 'Entry')), 'what-is-published-asset': beforeItGoes((parts) => whatIsPublished(parts, 'Asset')),
  'what-is-taken-back': beforeItGoes((parts) => whatIsTakenBack(parts, 'Entry')), 'what-is-taken-back-asset': beforeItGoes((parts) => whatIsTakenBack(parts, 'Asset')),
}

const kindsThere: ChoiceReader = async (parts: Pick<PrepareParts, 'ask' | 'settings'>) => (await listOf<Kind>(parts, placeOf({ ...parts, input: {} }), 'content_types', { order: 'name' })).items.map(({ sys, name }) => ({ value: sys.id, title: name }))
const languagesThere: ChoiceReader = async (parts: Pick<PrepareParts, 'ask' | 'settings'>) => (await languagesOf(parts, placeOf({ ...parts, input: {} }))).map(({ code, name }) => ({ value: code, title: name }))
export const CHOICES: Readonly<Record<string, ChoiceReader>> = { kind: kindsThere, language: languagesThere, environment: async (parts) => (await environmentsThere(parts)).filter(({ isOurs }) => isOurs).map(({ id, name }) => ({ value: id, title: name })) }
