/**
 * The lists of SharePoint themselves (ACT-3, #2137): making and changing them, their columns, the folders in them, and the files that hang on an entry.
 * https://learn.microsoft.com/en-us/graph/api/resources/list
 *
 * Graph makes a list and its columns. It says nowhere how a list is renamed or thrown into the bin, so SharePoint's own interface does that. Taking a
 * column out would lose what stands in it for good, as the bin holds no columns. So only an empty column goes.
 */
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { type Asks, got, sent, textsIn } from '../asking.ts'
import { isText } from '../common.ts'
import { wholeOf } from '../files.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import type { Show } from '../shown.ts'
import { timeOf } from './common.ts'
import { isOurs, MOST } from './files.ts'
import { all, type Column, fieldsOf, isLibrary, isOfSharePoint, type List, listNamed, LISTS, numberOf } from './lists.ts'
import { atSite, inQuotes, isAtHome, listedAt, MERGE, pathOfSite, readAt } from './sharepoint.ts'
import { nameOfSite, siteAt } from './sites.ts'

const NAMED = 'id,displayName,description,webUrl,createdBy,list'
const LONGEST = 255
/** SharePoint takes more, and nobody chooses among them: https://support.microsoft.com/en-us/office/sharepoint-limits */
const MOST_COLUMNS = 100
/** Longest name that SharePoint keeps for its own use. */
const INNER = 32

// ── Columns ───────────────────────────────────────────────────────────────────────────

interface Asked { name: string; kind: string; about?: string; isNeeded?: boolean; isUnique?: boolean; choices?: string[]; currency?: string; fromList?: string }
/** SharePoint writes an amount as this country does, and that says the currency: https://learn.microsoft.com/en-us/graph/api/resources/currencycolumn */
const LOCALES: Readonly<Record<string, string>> = {
  EUR: 'de-de', USD: 'en-us', GBP: 'en-gb', CHF: 'de-ch', INR: 'en-in', JPY: 'ja-jp', CNY: 'zh-cn', AUD: 'en-au', CAD: 'en-ca', NZD: 'en-nz', SEK: 'sv-se', NOK: 'nb-no', DKK: 'da-dk', PLN: 'pl-pl', CZK: 'cs-cz', HUF: 'hu-hu', RON: 'ro-ro',
  TRY: 'tr-tr', BRL: 'pt-br', MXN: 'es-mx', ZAR: 'en-za', SGD: 'en-sg', HKD: 'zh-hk', KRW: 'ko-kr', THB: 'th-th', ILS: 'he-il', AED: 'ar-ae', SAR: 'ar-sa',
}
const isLocale = (locale: string) => ([, one]: [string, string]): boolean => one === locale.toLowerCase()
const choicesIn = (value: Json | undefined): string[] => {
  const choices = [...new Set(textsIn(value).map((one) => one.trim()).filter((one) => one !== ''))]
  // the sign between two of them, where SharePoint gives several as one text
  const wrong = choices.find((one) => one.includes(';#'))
  if (wrong !== undefined) throw new BadInput(`";#" cannot stand in a choice: "${wrong.slice(0, 80)}".`)
  return choices
}
/** Letters of the alphabet and digits, so that the name of the field is easy to read: "Approved by" is "ApprovedBy". */
function innerName(title: string, taken: Set<string>): string {
  const words = title.normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').split(/[^A-Za-z0-9]+/).filter((word) => word !== '')
  const plain = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('').replace(/^\d+/, '').slice(0, INNER) || 'Column'
  for (let at = 1; ; at++) {
    const name = at === 1 ? plain : `${plain.slice(0, INNER - String(at).length)}${at}`
    if (!taken.has(name.toLowerCase())) {
      taken.add(name.toLowerCase())
      return name
    }
  }
}
/** Names that every list has for itself. A column with one of them is refused, or worse, hides what SharePoint keeps there. */
const OF_EVERY_LIST = ['id', 'title', 'modified', 'created', 'author', 'editor', 'attachments', 'edit', 'contenttype', 'linktitle', 'linktitlenomenu', 'docicon', 'order', 'guid', 'version', 'name', 'filename', 'type', 'folder', 'fileleafref', 'itemchildcount', 'folderchildcount']

/** What makes the kind of a column: https://learn.microsoft.com/en-us/graph/api/resources/columndefinition */
async function kindOf(parts: Asks, site: string, { name, kind, choices, currency, fromList }: Asked): Promise<JsonObject> {
  switch (kind) {
    case 'text': return { text: { allowMultipleLines: false, maxLength: LONGEST } }
    case 'long_text': return { text: { allowMultipleLines: true, textType: 'plain', linesForEditing: 6 } }
    case 'number': return { number: { decimalPlaces: 'automatic', displayAs: 'number' } }
    case 'whole_number': return { number: { decimalPlaces: 'none', displayAs: 'number' } }
    case 'amount': {
      const locale = LOCALES[(currency ?? '').toUpperCase()]
      if (locale === undefined) throw new BadInput(`Say in "currency" of the column "${name}" in which one the amounts are: ${Object.keys(LOCALES).join(', ')}.`)
      return { currency: { locale } }
    }
    case 'yes_no': return { boolean: {} }
    case 'day': return { dateTime: { format: 'dateOnly', displayAs: 'standard' } }
    case 'time': return { dateTime: { format: 'dateTime', displayAs: 'standard' } }
    case 'choice': case 'choices': {
      const all = choicesIn(choices)
      if (all.length === 0) throw new BadInput(`Say in "choices" what somebody can choose in the column "${name}".`)
      return { choice: { allowTextEntry: false, choices: all, displayAs: kind === 'choice' ? 'dropDownMenu' : 'checkBoxes' } }
    }
    case 'person': return { personOrGroup: { allowMultipleSelection: false, chooseFromType: 'peopleOnly' } }
    default: {
      if (!isText(fromList)) throw new BadInput(`Say in "fromList" of the column "${name}" from which list its entries are.`)
      const other = await listNamed(parts, fromList)
      if (other.site !== site) throw new BadInput(`The column "${name}" can take entries only from a list of the same site.`)
      return { lookup: { listId: other.list, columnName: 'Title', allowMultipleValues: false } }
    }
  }
}
async function columnFor(parts: Asks, site: string, asked: Asked, taken: Set<string>): Promise<JsonObject> {
  const { about, isNeeded, isUnique, kind } = asked
  if (isUnique === true && !['text', 'number', 'whole_number', 'amount', 'day', 'time', 'choice', 'person', 'lookup'].includes(kind)) throw new BadInput(`"isUnique" does not go with the kind of the column "${asked.name}".`)
  const name = titleIn(asked.name)
  return {
    name: innerName(name, taken), displayName: name, ...(isText(about) && { description: about }), ...(await kindOf(parts, site, asked)), ...(isNeeded === true && { required: true }),
    // SharePoint takes the one only with the other
    ...(isUnique === true && { enforceUniqueValues: true, indexed: true }),
  }
}
function titleIn(value: Json | undefined): string {
  const name = String(value).trim()
  if (name === '') throw new BadInput('A column and a list need a name.')
  return name
}
function notTwice(names: readonly string[]): void {
  const twice = names.find((name, at) => names.findIndex((one) => one.toLowerCase() === name.toLowerCase()) !== at)
  if (twice !== undefined) throw new BadInput(`There are two columns with the name "${twice}".`)
}

function shownColumn(column: Column): JsonObject {
  const { id = '', name, displayName, description, required, choice, currency, dateTime, text, number, lookup, personOrGroup, calculated } = column
  const kind = text ? (text.allowMultipleLines === true ? 'long_text' : 'text') : number ? (number.decimalPlaces === 'none' ? 'whole_number' : 'number') : currency ? 'amount' : column.boolean ? 'yes_no'
    : dateTime ? (dateTime.format === 'dateOnly' ? 'day' : 'time') : choice ? (choice.displayAs === 'checkBoxes' ? 'choices' : 'choice') : personOrGroup ? 'person' : lookup ? 'lookup' : calculated ? 'calculated' : 'other'
  return {
    column: id, name: displayName ?? name, field: fieldsOf(column)[0]?.name ?? fieldNameOf(name), kind, about: isText(description) ? description : null, isNeeded: required === true, isUnique: column.enforceUniqueValues === true,
    choices: choice?.choices ?? [], currency: currency === undefined ? null : (Object.entries(LOCALES).find(isLocale(currency.locale ?? ''))?.[0] ?? null), isFixed: column.readOnly === true || calculated !== undefined || column.isSealed === true,
  }
}
interface There { site: string; list: string; title: string; webUrl?: string }
const columnsOf = async (parts: Asks, { site, list }: Pick<There, 'site' | 'list'>): Promise<Column[]> => all<Column>(parts, `${LISTS}/columns`, { site, list })
/** Those that people see and that are the company's. The title is one of them. */
const isTheirs = (one: Column): boolean => one.hidden !== true && !isOfSharePoint(one)
const listColumns: AppFunction = async (parts) => ({ columns: (await columnsOf(parts, await listNamed(parts, String(parts.input.list)))).filter(isTheirs).map(shownColumn) })

/** By its number, by the name that people see, or by the name of its field. */
async function columnIn(parts: Asks, there: There, text: string): Promise<Column> {
  const wanted = text.trim().toLowerCase()
  const its = (await columnsOf(parts, there)).filter(isTheirs)
  const found = its.filter(({ id, name, displayName }) => [id, name, fieldNameOf(name), displayName].some((one) => one?.toLowerCase() === wanted))
  if (found.length > 1) throw new BadInput(`"${there.title}" has several columns "${text.slice(0, 100)}". Say the number from "list-columns".`)
  if (!found[0]) throw new BadInput(`"${there.title}" has no column "${text.slice(0, 100)}". It has ${its.slice(0, 50).map((one) => `"${one.displayName ?? one.name}"`).join(', ')}.`)
  return found[0]
}
const canChange = (column: Column): void => {
  if (column.isSealed === true || column.calculated !== undefined) throw new BadInput(`SharePoint keeps the column "${column.displayName ?? column.name}" as it is.`)
}

const addColumn: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const there = await listNamed(parts, String(input.list))
  const now = await columnsOf(parts, there)
  const name = titleIn(input.name)
  const same = now.find((one) => one.hidden !== true && (one.displayName ?? '').toLowerCase() === name.toLowerCase())
  if (same !== undefined) {
    // the try before has made it, under the name that was written down
    if (known !== null && same.name === known.field) return shownColumn(same)
    throw new BadInput(`"${there.title}" has a column "${name}" already.`)
  }
  const column = await columnFor(parts, there.site, input as unknown as Asked, new Set([...OF_EVERY_LIST, ...now.map((one) => one.name.toLowerCase())]))
  if (isText(known?.field)) column.name = known.field
  else await writeDown({ field: column.name! })
  const { value } = await sent(parts, 'POST', `${LISTS}/columns`, { values: { site: there.site, list: there.list }, body: column, how: { mayRepeat: true } })
  return shownColumn(value as unknown as Column)
}

const PAGE = 999
const MOST_PAGES = 101
/** What stands in one column, entry by entry. A list of any length gives that, because nothing is searched for. */
async function* standsIn(parts: Asks, { site, list }: There, name: string): AsyncGenerator<Json> {
  const field = name
  let link: string | undefined
  for (let page = 0; page < MOST_PAGES; page++) {
    const { value } = await parts.ask({ method: 'GET', path: `${LISTS}/items`, query: { $select: 'id', $expand: '${input.fields}', $top: String(PAGE) } }, { site, list, fields: `fields($select=${field})` }, link === undefined ? {} : { link })
    const { value: items, '@odata.nextLink': next } = value as unknown as { value: Array<{ fields?: JsonObject }>; '@odata.nextLink'?: string }
    if (!Array.isArray(items)) throw new TypeError('These are no entries.')
    for (const { fields = {} } of items) yield fields[name] ?? null
    if (next === undefined || items.length === 0) return
    link = next
  }
  throw new BadInput(`This list has more than ${(PAGE * MOST_PAGES).toLocaleString('en')} entries, and nobody looks through all of them here.`)
}

const changeColumn: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const there = await listNamed(parts, String(input.list))
  const column = await columnIn(parts, there, String(known?.column ?? input.column))
  canChange(column)
  const more: JsonObject = {}
  if (input.name !== undefined && input.name !== null) {
    const name = titleIn(input.name)
    if ((await columnsOf(parts, there)).some((one) => one.id !== column.id && one.hidden !== true && (one.displayName ?? '').toLowerCase() === name.toLowerCase())) throw new BadInput(`"${there.title}" has a column "${name}" already.`)
    more.displayName = name
  }
  if (typeof input.about === 'string') more.description = input.about
  if (typeof input.isNeeded === 'boolean') more.required = input.isNeeded
  const choices = Array.isArray(input.choices) ? choicesIn(input.choices) : null
  if (choices !== null) {
    if (!column.choice) throw new BadInput(`Nobody chooses in the column "${column.displayName ?? column.name}".`)
    if (choices.length === 0) throw new BadInput('At least one choice has to be left.')
    const { allowTextEntry = false, displayAs = 'dropDownMenu' } = column.choice
    more.choice = { allowTextEntry, choices, displayAs }
  }
  if (Object.keys(more).length === 0) throw new BadInput('Say what to change: "name", "about", "isNeeded" or "choices".')
  const before = known ?? { column: column.id!, ...('displayName' in more && { name: column.displayName ?? column.name }), ...('description' in more && { about: column.description ?? '' }), ...('required' in more && { isNeeded: column.required === true }), ...(choices !== null && { choices: column.choice?.choices ?? [] }) }
  if (known === null) await writeDown(before)
  const { value } = await sent(parts, 'PATCH', `${LISTS}/columns/{column}`, { values: { site: there.site, list: there.list, column: column.id! }, body: more, how: { mayRepeat: true } })
  // an entry keeps what somebody has chosen, also when nobody can choose it any more
  const gone = choices === null ? [] : textsIn(before.choices).filter((one) => !choices.includes(one))
  if (gone.length > 0) {
    let count = 0
    for await (const its of standsIn(parts, there, column.name)) if ((Array.isArray(its) ? its : [its]).some((one) => gone.includes(String(one)))) count++
    if (count > 0) parts.note(`${count} ${count === 1 ? 'entry still has' : 'entries still have'} a choice that was taken out: ${gone.slice(0, 10).map((one) => `"${one}"`).join(', ')}.`)
  }
  const { column: _column, ...was } = before
  return { ...shownColumn(value as unknown as Column), before: was }
}
const putColumnBack: AppFunction = async (parts) => {
  const { before, ...rest } = parts.input
  if (typeof before !== 'object' || before === null || Array.isArray(before)) throw new BadInput('"before" is what "change-list-column" has given.')
  return changeColumn({ ...parts, input: { ...rest, ...before } })
}

/** Only when nothing stands in it: the bin of SharePoint holds no columns, so what stood there would be lost for good. */
const deleteColumn: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const there = await listNamed(parts, String(input.list))
  if (known !== null && !(await columnsOf(parts, there)).some(({ id }) => id === known.column)) return { name: String(known.name) }
  const column = await columnIn(parts, there, String(known?.column ?? input.column))
  const name = column.displayName ?? column.name
  if (column.isDeletable === false || column.name === 'Title') throw new BadInput(`SharePoint keeps the column "${name}".`)
  canChange(column)
  for await (const its of standsIn(parts, there, column.name)) {
    // "no" is what an entry has when nobody has said anything
    if (its !== null && its !== false && its !== '' && !(Array.isArray(its) && its.length === 0)) throw new BadInput(`Something stands in the column "${name}", and that would be lost for good. Only an empty column can be deleted here.`)
  }
  if (known === null) await writeDown({ column: column.id!, name })
  await sent(parts, 'DELETE', `${LISTS}/columns/{column}`, { values: { site: there.site, list: there.list, column: column.id! }, how: { mayRepeat: true, takes: [404] } })
  return { name }
}

// ── The list itself ───────────────────────────────────────────────────────────────────

const shownList = async (parts: Asks, site: string, siteName: string, { id, displayName = '', description, webUrl }: List): Promise<JsonObject> =>
  ({ list: `${site}/${id}`, name: displayName, about: isText(description) ? description : null, site: siteName, link: webUrl ?? null, columns: (await columnsOf(parts, { site, list: id })).filter(isTheirs).map(shownColumn) })
const listCalled = async (parts: Asks, site: string, name: string): Promise<List | undefined> =>
  (await all<List>(parts, '/sites/{site}/lists', { site }, { $select: NAMED })).find(({ displayName }) => (displayName ?? '').toLowerCase() === name.toLowerCase())

/** SharePoint has a name only once in a site, so nothing makes the same list twice. The columns that an earlier try has not made are made now. */
const makeList: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const site = await siteAt(parts, input.site)
  const name = titleIn(input.name)
  const asked = (Array.isArray(input.columns) ? input.columns : []) as unknown as Asked[]
  if (asked.length > MOST_COLUMNS) throw new BadInput(`A list takes at most ${MOST_COLUMNS} columns here.`)
  notTwice(asked.map((one) => titleIn(one.name)))
  const title = asked.find((one) => titleIn(one.name).toLowerCase() === 'title')
  if (title) throw new BadInput('Every list has a column "Title" already. Leave it out.')
  const taken = new Set(OF_EVERY_LIST)
  const columns: JsonObject[] = []
  for (const one of asked) columns.push(await columnFor(parts, site.id, one, taken))
  const there = await listCalled(parts, site.id, name)
  if (there !== undefined && (known === null || !(await isOurs(parts, there.createdBy)))) throw new BadInput(`${nameOfSite(site)} has a list "${name}" already.`)
  if (there !== undefined) {
    const has = new Set((await columnsOf(parts, { site: site.id, list: there.id })).map((one) => one.name.toLowerCase()))
    for (const column of columns.filter((one) => !has.has(String(one.name).toLowerCase()))) await sent(parts, 'POST', `${LISTS}/columns`, { values: { site: site.id, list: there.id }, body: column, how: { mayRepeat: true } })
    return shownList(parts, site.id, nameOfSite(site), there)
  }
  if (known === null) await writeDown({ begun: true })
  const { status, value } = await sent(parts, 'POST', '/sites/{site}/lists', { values: { site: site.id }, body: { displayName: name, ...(isText(input.about) && { description: input.about }), columns, list: { template: 'genericList' } }, how: { mayRepeat: true, takes: [409] } })
  if (status === 409) throw new BadInput(`${nameOfSite(site)} has a list "${name}" already, or one with this address.`)
  return shownList(parts, site.id, nameOfSite(site), value as unknown as List)
}

/** Where its site lies, for SharePoint's own interface. */
async function placeOf(parts: Pick<FunctionParts, 'ask' | 'settings'>, { site }: Pick<There, 'site'>): Promise<{ place: string; webUrl: string }> {
  const { webUrl = '' } = (await got(parts, '/sites/{site}', { values: { site }, query: { $select: 'id,webUrl' } })) as { webUrl?: string }
  isAtHome(webUrl, parts.settings)
  return { place: pathOfSite(webUrl), webUrl }
}
const LIST = "/_api/web/lists(guid'{list}')"
interface Kept { Title?: string; Description?: string; EnableVersioning?: boolean; EnableAttachments?: boolean; ItemCount?: number }
const changeList: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const its = await listNamed(parts, String(input.list))
  const body: JsonObject = {
    ...(input.name !== undefined && input.name !== null && { Title: titleIn(input.name) }), ...(typeof input.about === 'string' && { Description: input.about }), ...(typeof input.keepsVersions === 'boolean' && { EnableVersioning: input.keepsVersions }),
    ...(typeof input.takesFiles === 'boolean' && { EnableAttachments: input.takesFiles }),
  }
  if (Object.keys(body).length === 0) throw new BadInput('Say what to change: "name", "about", "keepsVersions" or "takesFiles".')
  const { place } = await placeOf(parts, its)
  let before = known
  if (before === null) {
    const now = await readAt<Kept>(parts, place, LIST, { values: { list: its.list }, query: { $select: 'Title,Description,EnableVersioning,EnableAttachments,ItemCount' } })
    if (isText(body.Title)) {
      const other = await listCalled(parts, its.site, body.Title)
      if (other !== undefined && other.id !== its.list) throw new BadInput(`This site has a list "${body.Title}" already.`)
    }
    // SharePoint throws the files at the entries away with it, for good
    if (body.EnableAttachments === false && now.EnableAttachments === true) await noFilesIn(parts, place, its.list)
    if (body.EnableVersioning === false && now.EnableVersioning === true && (now.ItemCount ?? 0) > 0) throw new BadInput('The versions of the entries would be lost for good. Only a person turns them off.')
    before = { ...('Title' in body && { name: now.Title ?? '' }), ...('Description' in body && { about: now.Description ?? '' }), ...('EnableVersioning' in body && { keepsVersions: now.EnableVersioning === true }), ...('EnableAttachments' in body && { takesFiles: now.EnableAttachments === true }) }
    await writeDown(before)
  }
  await atSite(parts, 'POST', place, LIST, { values: { list: its.list }, body, headers: MERGE, how: { mayRepeat: true } })
  return { list: `${its.site}/${its.list}`, name: isText(body.Title) ? body.Title : its.title, link: its.webUrl ?? null, before }
}
async function noFilesIn(parts: Asks, place: string, list: string): Promise<void> {
  const { all: entries } = await listedAt<{ Attachments?: boolean }>(parts, place, `${LIST}/items`, 100_000, { values: { list }, query: { $select: 'Id,Attachments' } })
  if (entries.some((one) => one.Attachments === true)) throw new BadInput('Files hang on some entries, and they would be lost for good. Only a person turns them off.')
}
const putListBack: AppFunction = async (parts) => {
  const { before, list } = parts.input
  if (typeof before !== 'object' || before === null || Array.isArray(before)) throw new BadInput('"before" is what "change-list" has given.')
  return changeList({ ...parts, input: { list: list!, ...before } })
}

/** Into the bin of the site, with everything in it. `bring-back-file` takes it out again. */
const deleteList: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (known === null) {
    const { site, list, title } = await listNamed(parts, String(input.list))
    const { place, webUrl } = await placeOf(parts, { site })
    await writeDown({ place, list, name: title, site: webUrl })
    return recycled(parts, { place, list, name: title, site: webUrl })
  }
  return recycled(parts, known as unknown as Recycled)
}
interface Recycled extends JsonObject { place: string; list: string; name: string; site: string }
async function recycled(parts: FunctionParts, { place, list, name, site }: Recycled): Promise<JsonObject> {
  const { status, value } = await atSite(parts, 'POST', place, `${LIST}/recycle()`, { values: { list }, how: { mayRepeat: true, takes: [404] } })
  // the try before has thrown it away, and the bin says as what
  const thrown = status === 404 ? await thrownAs(parts, place, name) : ((value as { value?: string } | undefined)?.value ?? null)
  if (thrown === null) throw new TypeError('SharePoint did not say as what this lies in the bin.')
  return { thrown, name, site }
}
async function thrownAs(parts: Asks, place: string, name: string): Promise<string | null> {
  const { all: newest } = await listedAt<{ Id: string; Title?: string; LeafName?: string }>(parts, place, '/_api/web/RecycleBin', 200, { query: { $orderby: 'DeletedDate desc' } })
  return newest.find(({ Title: title, LeafName: leaf }) => title === name || leaf === name)?.Id ?? null
}
const shownListThatGoes: Show = async (parts) => {
  const { known } = parts
  if (known !== null) return { parts: [{ title: String(known.name) }] }
  const its = await listNamed(parts, String(parts.input.list))
  const { place, webUrl } = await placeOf(parts, its)
  const { ItemCount: count = 0 } = await readAt<Kept>(parts, place, LIST, { values: { list: its.list }, query: { $select: 'ItemCount' } })
  const columns = (await columnsOf(parts, its)).filter(isTheirs).map((one) => one.displayName ?? one.name)
  return { parts: [{ title: its.title, text: columns.join('\n') }], records: count, facts: [{ kind: 'stands_in', value: its.webUrl ?? webUrl }] }
}

// ── Folders in a list ─────────────────────────────────────────────────────────────────

interface Below { Name: string; ServerRelativeUrl: string; ItemCount?: number; TimeLastModified?: string; ListItemAllFields?: { Id?: number } }
/** The folders of one level. Asked for by their place, because a search for them is refused in a list with more than 5,000 entries. */
const foldersInList: AppFunction = async (parts) => {
  const { input, limit } = parts
  const its = await listNamed(parts, String(input.list))
  const { place } = await placeOf(parts, its)
  const { RootFolder: root } = await readAt<{ RootFolder?: { ServerRelativeUrl?: string } }>(parts, place, LIST, { values: { list: its.list }, query: { $select: 'RootFolder/ServerRelativeUrl', $expand: 'RootFolder' } })
  if (!isText(root?.ServerRelativeUrl)) throw new TypeError('SharePoint did not say where this list lies.')
  const steps = isText(input.folder) ? input.folder.split('/').map((one) => one.trim()).filter((one) => one !== '') : []
  if (steps.includes('..')) throw new BadInput('".." is no folder.')
  const path = [root.ServerRelativeUrl, ...steps].join('/')
  const found = await atSite(parts, 'GET', place, "/_api/web/GetFolderByServerRelativePath(decodedurl='{folder}')/Folders", { values: { folder: inQuotes(path) }, query: { $select: 'Name,ServerRelativeUrl,ItemCount,TimeLastModified,ListItemAllFields/Id', $expand: 'ListItemAllFields', $top: 5_000 }, how: { takes: [404] } })
  if (found.status === 404) throw new BadInput(`"${its.title}" has no folder "${steps.join('/').slice(0, 200)}".`)
  const { value: below } = found.value as unknown as { value: Below[] }
  if (!Array.isArray(below)) throw new TypeError('These are no folders.')
  // "Attachments" and others of SharePoint itself are no entries
  return { folders: below.filter((one) => typeof one.ListItemAllFields?.Id === 'number').slice(0, limit + 1).map(({ Name: name, ItemCount: count, TimeLastModified: at, ListItemAllFields: own }) => ({ folder: [...steps, name].join('/'), name, item: String(own!.Id), entries: count ?? 0, changedAt: at === undefined ? null : timeOf(at) })) }
}

// ── Files at an entry ─────────────────────────────────────────────────────────────────

interface Hangs { FileName: string; ServerRelativeUrl: string }
const FILES = `${LIST}/items({item})/AttachmentFiles`
interface Entry { place: string; site: string; values: JsonObject; title: string }
async function entryIn(parts: Pick<FunctionParts, 'ask' | 'input' | 'settings'>): Promise<Entry> {
  const item = numberOf(parts.input)
  const its = await listNamed(parts, String(parts.input.list))
  if (isLibrary(its.list_)) throw new BadInput(`"${its.title}" is a library, so its entries are files themselves.`)
  const { place, webUrl: site } = await placeOf(parts, its)
  return { place, site, values: { list: its.list, item }, title: its.title }
}
const filesAt = async (parts: Asks, { place, values }: Entry): Promise<Hangs[]> => (await listedAt<Hangs>(parts, place, FILES, 1_000, { values })).all
const itemFiles: AppFunction = async (parts) => ({ files: (await filesAt(parts, await entryIn(parts))).map(({ FileName: name }) => ({ name })) })
const fileCalled = (files: readonly Hangs[], name: string): Hangs => {
  const found = files.find(({ FileName: one }) => one.toLowerCase() === name.trim().toLowerCase())
  if (!found) throw new BadInput(`No file "${name.slice(0, 200)}" hangs on this entry. ${files.length === 0 ? 'It has none.' : `It has ${files.slice(0, 50).map((one) => `"${one.FileName}"`).join(', ')}.`}`)
  return found
}
const readItemFile: AppFunction = async (parts) => {
  const entry = await entryIn(parts)
  const { FileName: name, ServerRelativeUrl: path } = fileCalled(await filesAt(parts, entry), String(parts.input.name))
  const { file } = await atSite(parts, 'GET', entry.place, "/_api/web/GetFileByServerRelativePath(decodedurl='{path}')/$value", { values: { path: inQuotes(path) }, how: { asFile: MOST } })
  return { name, size: file!.bytes.length, content: parts.keep({ name, type: mediaTypeOf(name), bytes: file!.bytes }) }
}
/** "The attachment name can't contain ...": the same signs as in a library. */
const NOT_IN_NAMES = /["*:<>?/\\|]/
const addItemFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const file = parts.file(String(input.content))
  const name = (isText(input.name) ? input.name : file.name).trim()
  if (name === '' || NOT_IN_NAMES.test(name)) throw new BadInput(`SharePoint takes no file with the name "${name.slice(0, 200)}". These signs cannot stand in it: " * : < > ? / \\ |`)
  if (file.size > MOST) throw new BadInput(`This file has ${Math.ceil(file.size / 1024 / 1024)} MB, and one at an entry has at most ${MOST / 1024 / 1024} MB here. Put it into a library and write its link into the entry.`)
  const entry = await entryIn(parts)
  if ((await filesAt(parts, entry)).some(({ FileName: one }) => one.toLowerCase() === name.toLowerCase())) {
    if (known === null) throw new BadInput(`A file "${name}" hangs on this entry already.`)
    return { name }
  }
  if (known === null) await writeDown({ begun: true })
  // SharePoint takes a name only once, so it cannot hang there twice
  await atSite(parts, 'POST', entry.place, `${FILES}/addUsingPath(decodedUrl='{name}')`, { values: { ...entry.values, name: inQuotes(name) }, how: { bytes: { data: await wholeOf(file, MOST), type: 'application/octet-stream' } } })
  return { name }
}
const deleteItemFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const entry = await entryIn(parts)
  const files = await filesAt(parts, entry)
  const name = isText(known?.name) ? known.name : fileCalled(files, String(input.name)).FileName
  if (known === null) await writeDown({ name })
  // the first try has thrown it away already
  else if (!files.some(({ FileName: one }) => one === name)) return { name, thrown: name, site: entry.site }
  await atSite(parts, 'POST', entry.place, `${FILES}/getByFileNameAsPath(decodedUrl='{name}')/recycleObject()`, { values: { ...entry.values, name: inQuotes(name) }, how: { mayRepeat: true, takes: [404] } })
  return { name, thrown: name, site: entry.site }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'make-list': makeList, 'change-list': changeList, 'put-list-back': putListBack, 'delete-list': deleteList, 'list-columns': listColumns, 'add-list-column': addColumn, 'change-list-column': changeColumn, 'put-list-column-back': putColumnBack,
  'delete-list-column': deleteColumn, 'list-folders-in-list': foldersInList, 'list-item-files': itemFiles, 'read-item-file': readItemFile, 'add-item-file': addItemFile, 'delete-item-file': deleteItemFile,
}
export const SHOW: Readonly<Record<string, Show>> = { 'list-that-goes': shownListThatGoes }
