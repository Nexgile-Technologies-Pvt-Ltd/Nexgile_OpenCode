/**
 * The lists of SharePoint in the made-up Microsoft 365 (BAS-3, #1982), over Microsoft Graph.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/list and https://learn.microsoft.com/en-us/graph/api/resources/listitem
 * - https://learn.microsoft.com/en-us/graph/api/listitem-list and the pages of the other methods, with listitem-delta
 * - https://learn.microsoft.com/en-us/graph/api/list-create and https://learn.microsoft.com/en-us/graph/api/list-post-columns
 *
 * Behind each library is a list too: each file is an entry of it, with the columns of the library.
 */
import { randomUUID } from 'node:crypto'
import { BadCommand, filesIn, isRecord, onlyFields, PEOPLE, personOf, textIn, uuidOf, type Person, type Refusal } from '../core.ts'
import { GRAPH } from './entra.ts'
import type { Drive, FilesArea, Item, Site, SiteNeed } from './files.ts'
import { DOCS, GraphError, ownerOf, type Area, type GraphBase, type GraphCall } from './graph.ts'
import { fieldsIn, selected } from './odata.ts'
import type { Place } from './site-rights.ts'
import type { Subscriptions } from './subscriptions.ts'

/** `dateTime` holds a day, and `moment` a day with its time. `choices`: several at once. */
type Kind = 'text' | 'long' | 'number' | 'amount' | 'boolean' | 'dateTime' | 'moment' | 'choice' | 'choices' | 'person' | 'lookup' | 'calculated'
/** `facts`: what whoever made it has said beside the kind, such as the country of an amount. `of`: the list from which its entries are. */
interface Column { name: string; title: string; kind: Kind; indexed: boolean; required: boolean; choices: string[]; about?: string; unique?: boolean; facts?: Record<string, unknown>; of?: string }
/** A file that hangs on an entry. */
export interface Hanging { name: string; type: string; bytes: Uint8Array }
/** `folder`: "2026/May", and "" at the top. */
export interface Entry { folder: string; isFolder: boolean; files: Hanging[]; id: string; fields: Record<string, unknown>; version: number; created: string; createdBy: Person | null; modified: string; modifiedBy: Person | null; change: number }
export interface List {
  id: string
  name: string
  /** The last part of its address, which stays when somebody renames it. */
  leaf: string
  about: string
  site: Site
  columns: Column[]
  entries: Entry[]
  gone: { id: string; change: number }[]
  next: number
  created: string
  createdBy: Person | null
  modified: string
  takesFiles: boolean
  keepsVersions: boolean
  /** The library that it stands for. */
  drive: Drive | null
}
export interface ListsArea extends Area {
  of(site: Site): List[]
  /** All lists, the libraries too. */
  find(site: Site, id: string): List | undefined
  placeOf(list: List, entry?: Entry): Place
  touched(list: List, entry: Entry, person: Person | null): void
  shown(list: List, entry: Entry, expand: string | null): Record<string, unknown>
  /** Takes it out of its site, and gives the way back. */
  takeOut(list: List): () => string | null
}

const failure = (status: number, code: string, message: string) => new GraphError(status, code, message)
const missing = () => failure(404, 'itemNotFound', 'The specified list was not found')
const KIND_NAMES = ['text', 'number', 'currency', 'boolean', 'dateTime', 'choice', 'personOrGroup', 'lookup', 'calculated', 'hyperlinkOrPicture', 'geolocation', 'term', 'thumbnail'] as const
const KINDS: readonly Kind[] = ['text', 'long', 'number', 'amount', 'boolean', 'dateTime', 'moment', 'choice', 'choices', 'person', 'lookup', 'calculated']
/** "The List View Threshold … is 5,000" */
const VIEW = 5_000
/** "Invoice number" is `Invoice_x0020_number` in every call, and people see the first one. */
const nameOf = (title: string): string => title.replace(/[^A-Za-z0-9_]/g, sign => `_x${sign.charCodeAt(0).toString(16).padStart(4, '0')}_`).slice(0, 32)
/** The kind of content in a list is one of its own, below that of the site. */
const KIND_OF = '00A1B2C3D4E5F60718293A4B5C6D7E8F90'
/** Beside its own columns a list has those of SharePoint, and it names them with the others. */
const OF_SHAREPOINT: readonly [string, string, string, boolean][] = [
  ['ContentType', 'Content Type', 'text', false], ['Modified', 'Modified', 'dateTime', true], ['Created', 'Created', 'dateTime', true], ['Author', 'Created By', 'personOrGroup', true], ['Editor', 'Modified By', 'personOrGroup', true],
  ['_UIVersionString', 'Version', 'text', true], ['Attachments', 'Attachments', 'boolean', false], ['Edit', 'Edit', 'text', true], ['LinkTitleNoMenu', 'Title', 'text', true], ['LinkTitle', 'Title', 'text', true], ['DocIcon', 'Type', 'text', true],
  ['ItemChildCount', 'Item Child Count', 'lookup', true], ['FolderChildCount', 'Folder Child Count', 'lookup', true], ['_ComplianceFlags', 'Label setting', 'text', true], ['_ComplianceTag', 'Retention label', 'text', true], ['AppAuthor', 'App Created By', 'lookup', true], ['AppEditor', 'App Modified By', 'lookup', true], ['ID', 'ID', 'number', true],
]

export function createLists(base: GraphBase, files: FilesArea, subscriptions: Subscriptions): ListsArea {
  const { around } = base
  let lists: List[] = []
  let counter = 0
  let forgotten = 0
  const nowText = () => around.now().toISOString().replace(/\.\d+Z$/, 'Z')

  const TITLE: Column = { name: 'Title', title: 'Title', kind: 'text', indexed: false, required: true, choices: [] }
  function listOf(site: Site, name: string, columns: Column[], more: Partial<List> = {}): List {
    const made: List = {
      id: uuidOf(`list/${site.key}/${name}`), name, leaf: name, about: '', site, columns: [{ ...TITLE }, ...columns], entries: [], gone: [], next: 1, created: '2026-01-01T00:00:00Z', createdBy: personOf('olivia'), modified: nowText(), takesFiles: true, keepsVersions: true,
      drive: null, ...more,
    }
    lists.push(made)
    return made
  }
  /** The columns of a library, and what stands in them beside a file. */
  const ofLibraries = new Map<string, { columns: Column[]; about: string; name: string | null; values: Map<Item, Record<string, unknown>> }>()
  function behind(drive: Drive): List {
    const id = files.listOf(drive)
    const its = ofLibraries.get(id) ?? { columns: [{ ...TITLE, required: false }], about: '', name: null, values: new Map<Item, Record<string, unknown>>() }
    ofLibraries.set(id, its)
    const entries = drive.items.filter(i => i.parent !== null && !i.gone).map((i): Entry => {
      const fields = its.values.get(i) ?? {}
      its.values.set(i, fields)
      return { folder: '', isFolder: i.bytes === null, files: [], id: String(i.entry), fields, version: i.version, created: i.created, createdBy: i.createdBy.person, modified: i.modified, modifiedBy: i.modifiedBy.person, change: i.change }
    })
    return {
      id, name: its.name ?? drive.name, leaf: drive.name, about: its.about, site: drive.site!, columns: its.columns, entries, gone: [], next: 0, created: '2026-01-01T00:00:00Z', createdBy: null, modified: drive.root.modified, takesFiles: false, keepsVersions: true, drive,
    }
  }
  function reset(): void {
    lists = []
    counter = 0
    forgotten = 0
    ofLibraries.clear()
    const finance = files.sites().find(s => s.key === 'finance')!
    listOf(finance, 'Approvals', [
      { name: 'Invoice', title: 'Invoice', kind: 'text', indexed: true, required: false, choices: [] },
      { name: 'Amount', title: 'Amount', kind: 'number', indexed: false, required: false, choices: [] },
      { name: 'Status', title: 'Status', kind: 'choice', indexed: false, required: false, choices: ['Open', 'Approved', 'Rejected'] },
      { name: 'Due', title: 'Due', kind: 'dateTime', indexed: false, required: false, choices: [] },
      { name: 'Paid', title: 'Paid', kind: 'boolean', indexed: false, required: false, choices: [] },
    ])
  }

  const inIt = (site: Site): List[] => [...lists.filter(l => l.site === site), ...site.drives.map(behind)]
  const placeOf = (list: List, entry?: Entry): Place => {
    if (list.drive) return files.placeOf(entry ? list.drive.items.find(i => String(i.entry) === entry.id)! : list.drive.root)
    const its: Place = { key: `list/${list.id}`, above: files.placeOf(list.site), site: list.site }
    if (!entry) return its
    const folder = entry.folder === '' ? undefined : list.entries.find(e => e.isFolder && pathOf(e) === entry.folder)
    return { key: `entry/${list.id}/${entry.id}`, above: folder ? placeOf(list, folder) : its, site: list.site }
  }
  /** A folder stands below its own name, an entry only in its folder. */
  const pathOf = (entry: Entry): string => [entry.folder, String(entry.fields.Title ?? '')].filter(part => part !== '').join('/')
  function listIn(c: GraphCall, need: SiteNeed): List {
    const asked = c.at.list!.toLowerCase()
    const named = (site: Site) => inIt(site).find(l => l.id === asked || l.name.toLowerCase() === asked)
    const site = files.site(c, need, (its) => {
      const found = named(its)
      const entry = found && c.at.item !== undefined ? found.entries.find(e => e.id === c.at.item) : undefined
      return found ? placeOf(found, entry) : null
    })
    const found = named(site)
    if (!found) throw missing()
    return found
  }
  function entryIn(c: GraphCall, need: 'read' | 'write'): { list: List; entry: Entry } {
    const list = listIn(c, need)
    const entry = list.entries.find(e => e.id === c.at.item)
    if (!entry) throw failure(404, 'itemNotFound', 'The specified item was not found')
    return { list, entry }
  }
  function isOfKind({ kind, of }: Column, value: unknown): boolean {
    switch (kind) {
      case 'number':
      case 'amount': return typeof value === 'number' && Number.isFinite(value)
      case 'boolean': return typeof value === 'boolean'
      case 'dateTime':
      case 'moment': return typeof value === 'string' && !Number.isNaN(Date.parse(value))
      case 'choices': return Array.isArray(value) && value.every(one => typeof one === 'string')
      case 'person': return PEOPLE[Number(value) - 10] !== undefined
      case 'lookup': return lists.find(l => l.id === of)?.entries.some(e => e.id === String(value)) === true
      default: return typeof value === 'string' && value.length <= (kind === 'long' ? 63_999 : 255)
    }
  }
  const isNumbered = ({ kind }: Column) => kind === 'person' || kind === 'lookup'
  /** Fields as SharePoint takes them: only columns that are there, and only values of their kind; null empties one. */
  function fieldsOf(list: List, input: unknown): Record<string, unknown> {
    if (!isRecord(input)) throw failure(400, 'invalidRequest', 'fields is a record of the columns and their values.')
    const out: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(input)) {
      if (name.startsWith('@') || name.includes('@odata')) continue
      // A column that names a person is written with the number of the person in this site, below a name of its own
      const column = list.columns.find(one => (isNumbered(one) ? `${one.name}LookupId` : one.name) === name)
      // The name of a column has large and small letters: `status` is another one than `Status`
      if (!column) throw failure(400, 'invalidRequest', `Field '${name.slice(0, 60)}' is not recognized`)
      if (column.kind === 'calculated') throw failure(400, 'invalidRequest', `Field '${name.slice(0, 60)}' is read-only`)
      if ((value !== null && !isOfKind(column, value)) || (column.kind === 'choices' && value !== null && input[`${name}@odata.type`] !== 'Collection(Edm.String)')) throw failure(400, 'invalidRequest', `Invalid value for the column '${name}'.`)
      out[name] = isNumbered(column) && value !== null ? String(value) : value
    }
    return out
  }
  function touched(list: List, entry: Entry, person: Person | null): void {
    if (list.drive) {
      files.changed(list.drive.items.find(i => String(i.entry) === entry.id)!, person)
      return
    }
    entry.version++
    entry.change = ++counter
    entry.modified = nowText()
    entry.modifiedBy = person
    list.modified = entry.modified
    // "Only the updated changeType" for a list, and it says that something changed, not what
    subscriptions.changed({ what: 'list', owner: ownerOf('olivia')!, before: { part: list.id, item: {} }, after: { part: list.id, item: {} }, id: list.id, resource: `sites/${list.site.id}/lists/${list.id}` })
  }
  function change(entry: Entry, fields: Record<string, unknown>): void {
    // A column without a value is not there in an answer
    for (const [name, value] of Object.entries(fields)) {
      if (value === null) delete entry.fields[name]
      else entry.fields[name] = value
    }
  }
  function add(list: List, fields: Record<string, unknown>, person: Person | null, folder = '', isFolder = false): Entry {
    if (list.drive) throw failure(400, 'invalidRequest', 'To add an item to a document library, use SPFileCollection.Add()')
    const at = nowText()
    const entry: Entry = { folder, isFolder, files: [], id: String(list.next++), fields: {}, version: 0, created: at, createdBy: person, modified: at, modifiedBy: person, change: 0 }
    change(entry, fields)
    list.entries.push(entry)
    touched(list, entry, person)
    return entry
  }

  const etag = (list: List, entry: Entry) => `"${uuidOf(`${list.id}/${entry.id}`)},${entry.version}"`
  const fieldsShown = (list: List, entry: Entry): Record<string, unknown> => ({ '@odata.etag': etag(list, entry), id: entry.id, ...entry.fields, AuthorLookupId: String(PEOPLE.indexOf(entry.createdBy!) + 10), EditorLookupId: String(PEOPLE.indexOf(entry.modifiedBy!) + 10), ContentType: entry.isFolder ? 'Folder' : list.drive ? 'Document' : 'Item', Modified: entry.modified, Created: entry.created, _UIVersionString: `${entry.version}.0`, Attachments: entry.files.length > 0, LinkTitle: entry.fields.Title, ...Object.fromEntries(list.columns.filter(({ kind }) => kind === 'calculated').map(({ name }) => [name, String(entry.fields.Title ?? '')])) })
  /** What people see of a column that names a person. It only comes when it is asked for by its name. */
  const personIn = (entry: Entry, name: string): string | undefined => (name === 'Author' ? entry.createdBy : name === 'Editor' ? entry.modifiedBy : PEOPLE[Number(entry.fields[`${name}LookupId`]) - 10])?.name
  /** The title of the entry of another list. */
  const titleIn = (list: List, entry: Entry, name: string): unknown => {
    const column = list.columns.find(one => one.name === name && one.kind === 'lookup')
    return column && lists.find(l => l.id === column.of)?.entries.find(e => e.id === entry.fields[`${name}LookupId`])?.fields.Title
  }
  function shown(list: List, entry: Entry, expand: string | null): Record<string, unknown> {
    const wanted = expand === null ? null : /^fields(?:\((?:\$?select=([^)]*))?\))?$/i.exec(expand.trim())
    if (expand !== null && !wanted) throw failure(400, 'invalidRequest', `Could not expand '${expand.slice(0, 80)}'.`)
    const names = wanted?.[1]?.split(',').map(name => name.trim()) ?? null
    const fields = fieldsShown(list, entry)
    return {
      '@odata.etag': etag(list, entry), createdDateTime: entry.created, eTag: etag(list, entry), id: entry.id, lastModifiedDateTime: entry.modified, webUrl: `https://${list.site.id.split(',')[0]}/sites/${list.site.key}/Lists/${encodeURIComponent(list.leaf)}/${entry.id}_.000`,
      createdBy: files.who({ person: entry.createdBy }), lastModifiedBy: files.who({ person: entry.modifiedBy }), parentReference: { id: uuidOf(`list/folder/${list.id}`), siteId: list.site.id }, contentType: entry.isFolder ? { id: `0x0120${KIND_OF}`, name: 'Folder' } : list.drive ? { id: `0x0101${KIND_OF}`, name: 'Document' } : { id: `0x0100${KIND_OF}`, name: 'Item' },
      ...(wanted ? { 'fields@odata.context': `${GRAPH}/v1.0/$metadata#sites('${encodeURIComponent(list.site.id)}')/lists('${list.id}')/items('${entry.id}')/fields/$entity`, fields: names ? { '@odata.etag': fields['@odata.etag'], ...Object.fromEntries(names.flatMap((name): [string, unknown][] => { const value = fields[name] ?? titleIn(list, entry, name) ?? personIn(entry, name); return value === undefined ? [] : [[name, value]] })) } : fields } : {}),
    }
  }
  const listShown = (list: List, c?: GraphCall) => ({
    createdDateTime: list.created, description: list.about, displayName: list.name, eTag: `"${list.id},1"`, id: list.id, lastModifiedDateTime: list.modified, name: list.leaf, parentReference: { siteId: list.site.id }, createdBy: files.who({ person: list.createdBy }),
    webUrl: `https://${list.site.id.split(',')[0]}/sites/${list.site.key}/${list.drive ? (list.drive.name === 'Documents' ? 'Shared%20Documents' : list.drive.name === 'Site Assets' ? 'SiteAssets' : encodeURIComponent(list.drive.name)) : `Lists/${encodeURIComponent(list.leaf)}`}`,
    list: { contentTypesEnabled: false, hidden: false, template: list.drive ? 'documentLibrary' : 'genericList' },
    // "To return hidden lists, include system in your $select statement"
    ...(c && isHidden(list) && /(^|,)\s*system\s*(,|$)/.test(c.query.get('$select') ?? '') ? { system: {} } : {}),
  })
  const isHidden = (list: List) => list.drive?.name === 'Site Assets'
  const about = (title: string, name: string, list: List, more: object) => ({ columnGroup: 'Custom Columns', description: '', displayName: title, enforceUniqueValues: false, hidden: false, id: uuidOf(`column/${list.id}/${name}`), indexed: false, name, readOnly: false, required: false, ...more })
  const columnShown = (list: List, { name, title, kind, indexed, required, choices, about: text = '', unique = false, facts, of }: Column) => about(title, name, list, {
    indexed, required, readOnly: kind === 'calculated', description: text, enforceUniqueValues: unique, isDeletable: name !== 'Title', isSealed: false,
    ...(kind === 'text' ? { text: { allowMultipleLines: false, appendChangesToExistingText: false, linesForEditing: 0, maxLength: 255 } }
    : kind === 'long' ? { text: { allowMultipleLines: true, appendChangesToExistingText: false, linesForEditing: 6, textType: 'plain' } }
    : kind === 'choice' || kind === 'choices' ? { choice: { allowTextEntry: false, choices, displayAs: kind === 'choice' ? 'dropDownMenu' : 'checkBoxes' } }
    : kind === 'number' ? { number: { decimalPlaces: 'automatic', displayAs: 'number', ...facts } }
    : kind === 'amount' ? { currency: { locale: 'de-de', ...facts } }
    : kind === 'lookup' ? { lookup: { allowMultipleValues: false, allowUnlimitedLength: false, columnName: 'Title', listId: of } }
    : kind === 'dateTime' || kind === 'moment' ? { dateTime: { displayAs: 'default', format: kind === 'moment' ? 'dateTime' : 'dateOnly' } }
    : kind === 'person' ? { personOrGroup: { allowMultipleSelection: false, chooseFromType: 'peopleOnly', displayAs: 'nameWithPresence' } }
    : kind === 'calculated' ? { calculated: { formula: '=[Title]', outputType: 'text' } }
    : { boolean: {} }),
  })
  /** https://learn.microsoft.com/en-us/graph/api/resources/columndefinition: one kind, and a name that no other column has. */
  function columnFrom(list: List, given: unknown): Column {
    const wrong = (text: string) => failure(400, 'invalidRequest', text)
    if (!isRecord(given)) throw wrong('A column is a columnDefinition.')
    const its = KIND_NAMES.filter(name => isRecord(given[name]))
    if (its.length !== 1) throw wrong('A column has exactly one kind, such as text, number or choice.')
    const facts = given[its[0]!] as Record<string, unknown>
    const name = String(given.name ?? '')
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name)) throw wrong(`'${name.slice(0, 60)}' is no name of a column: it has letters, digits and "_", and at most 32 of them.`)
    if ([...list.columns.map(one => one.name), ...OF_SHAREPOINT.map(([one]) => one)].some(one => one.toLowerCase() === name.toLowerCase())) throw failure(409, 'nameAlreadyExists', `A column with the name '${name}' exists already.`)
    const known: Partial<Record<(typeof KIND_NAMES)[number], Kind>> = { text: facts.allowMultipleLines === true ? 'long' : 'text', number: 'number', currency: 'amount', boolean: 'boolean', dateTime: facts.format === 'dateTime' ? 'moment' : 'dateTime', choice: facts.displayAs === 'checkBoxes' ? 'choices' : 'choice', personOrGroup: 'person', lookup: 'lookup' }
    const kind = known[its[0]!]
    if (!kind) throw wrong(`The made-up service does not make a column of the kind ${its[0]}.`)
    const choices = Array.isArray(facts.choices) ? facts.choices.map(String) : []
    if (its[0] === 'choice' && choices.length === 0) throw wrong('A column with choices has at least one.')
    if (kind === 'lookup' && !lists.some(l => l.site === list.site && l.id === facts.listId)) throw wrong('The list of the lookup was not found in this site.')
    if (given.enforceUniqueValues === true && given.indexed !== true) throw wrong('A column whose values are unique has to be indexed.')
    if (given.enforceUniqueValues === true && ['boolean', 'long', 'choices'].includes(kind)) throw wrong('The values of a column of this kind cannot be unique.')
    return {
      name, title: typeof given.displayName === 'string' && given.displayName !== '' ? given.displayName : name, kind, indexed: given.indexed === true, required: given.required === true, choices, about: String(given.description ?? ''), unique: given.enforceUniqueValues === true,
      ...(kind === 'number' || kind === 'amount' ? { facts } : {}), ...(kind === 'lookup' ? { of: String(facts.listId) } : {}),
    }
  }
  function columnIn(c: GraphCall): { list: List; column: Column } {
    const list = listIn(c, 'manage')
    const column = list.columns.find(one => uuidOf(`column/${list.id}/${one.name}`) === c.at.column!.toLowerCase() || one.name === c.at.column)
    if (!column) throw failure(404, 'itemNotFound', 'The specified column was not found')
    return { list, column }
  }
  const expandIn = (c: GraphCall) => c.query.get('$expand') ?? c.query.get('expand')
  /** Before a change: an item that another one changed since stays as it is. */
  function matches(c: GraphCall, list: List, entry: Entry): void {
    const match = c.call.headers['if-match']
    if (match !== undefined && match !== '*' && match.replace(/^W\//, '') !== etag(list, entry)) throw failure(412, 'resourceModified', 'ETag does not match current item\'s value')
  }

  const READ = { person: ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
  const WRITE = { person: ['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
  const MANAGE = { person: ['Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
  subscriptions.watch('list', { type: '#Microsoft.Graph.list', resources: ['sites/{site}/lists/{folder}'], person: READ.person, app: READ.person, longest: 42_300, changes: ['updated'], part: (_owner, id) => lists.find(l => l.id === id.toLowerCase())?.id ?? null })
  reset()

  const inSite = (method: string, rest: string) => [`${method} /sites/{site}/lists${rest}`, `${method} /sites/{site}:/{*place}:/lists${rest}`]
  const route = (method: string, rest: string, needs: typeof READ, run: Area['routes'][number]['run']): Area['routes'] => inSite(method, rest).map(on => ({ on, ...needs, run }))
  function update(c: GraphCall, input: unknown): { list: List; entry: Entry } {
    const { list, entry } = entryIn(c, 'write')
    matches(c, list, entry)
    change(entry, fieldsOf(list, input))
    touched(list, entry, c.person)
    return { list, entry }
  }

  return {
    of: inIt, placeOf, touched, shown,
    find: (site, id) => inIt(site).find(l => l.id === id.toLowerCase()),
    takeOut(list) {
      if (list.drive) {
        const { site, drive } = list
        site.drives = site.drives.filter(d => d !== drive)
        return () => (site.drives.push(drive), null)
      }
      lists = lists.filter(l => l !== list)
      return () => {
        if (inIt(list.site).some(l => l.name.toLowerCase() === list.name.toLowerCase())) return `A list with the name ${list.name} already exists.`
        lists.push(list)
        return null
      }
    },
    speaks: 'files',
    // The resource units of SharePoint: the same purse as for the files
    limit: c => files.pay(c.call.method === 'GET' && c.at.item !== undefined ? 1 : 2),
    routes: [
      ...route('GET', '', READ, (c) => {
        const site = files.site(c, 'read')
        const isWanted = /(^|,)\s*system\s*(,|$)/.test(c.query.get('$select') ?? '')
        return base.list(c, [...site.drives.map(behind), ...lists.filter(l => l.site === site)].filter(list => isWanted || !isHidden(list)).map(list => listShown(list, c)), { context: 'lists' })
      }),
      ...route('GET', '/{list}', READ, c => base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#lists/$entity`, ...listShown(listIn(c, 'read'), c) })),
      ...route('GET', '/{list}/drive', READ, (c) => {
        const { drive } = listIn(c, 'read')
        if (!drive) throw missing()
        return base.one(c, { id: drive.id, driveType: 'documentLibrary', name: drive.name })
      }),
      // https://learn.microsoft.com/en-us/graph/api/list-create
      ...route('POST', '', MANAGE, (c) => {
        const site = files.site(c, 'manage')
        const { displayName, description = '', columns = [] } = c.body
        if (typeof displayName !== 'string' || displayName.trim() === '' || displayName.length > 255) throw failure(400, 'invalidRequest', "'displayName' is required, with at most 255 characters.")
        if (inIt(site).some(l => [l.name, l.leaf].some(name => name.toLowerCase() === displayName.toLowerCase()))) throw failure(409, 'nameAlreadyExists', 'The specified list name already exists.')
        if (!Array.isArray(columns)) throw failure(400, 'invalidRequest', "'columns' is a list.")
        const made: List = { ...listOf(site, displayName, []), id: randomUUID(), about: String(description), createdBy: c.person, created: nowText() }
        lists.pop()
        for (const one of columns) made.columns.push(columnFrom(made, one))
        lists.push(made)
        return { status: 201, body: listShown(made) }
      }),
      // https://learn.microsoft.com/en-us/graph/api/list-post-columns
      ...route('POST', '/{list}/columns', MANAGE, (c) => {
        const list = listIn(c, 'manage')
        const column = columnFrom(list, c.body)
        list.columns.push(column)
        return { status: 201, body: columnShown(list, column) }
      }),
      // https://learn.microsoft.com/en-us/graph/api/columndefinition-update
      ...route('PATCH', '/{list}/columns/{column}', MANAGE, (c) => {
        const { list, column } = columnIn(c)
        if (column.kind === 'calculated') throw failure(400, 'invalidRequest', 'The column cannot be changed.')
        const { displayName, description, required, choice } = c.body
        if (c.body.name !== undefined && c.body.name !== column.name) throw failure(400, 'invalidRequest', 'The name of a column cannot be changed.')
        if (choice !== undefined) {
          if (!isRecord(choice) || !['choice', 'choices'].includes(column.kind) || !Array.isArray(choice.choices) || choice.choices.length === 0) throw failure(400, 'invalidRequest', "'choice' belongs to a column with choices, and has at least one.")
          column.choices = choice.choices.map(String)
        }
        if (typeof displayName === 'string') column.title = displayName
        if (typeof description === 'string') column.about = description
        if (typeof required === 'boolean') column.required = required
        return { status: 200, body: columnShown(list, column) }
      }),
      // https://learn.microsoft.com/en-us/graph/api/columndefinition-delete: what stood in it is gone
      ...route('DELETE', '/{list}/columns/{column}', MANAGE, (c) => {
        const { list, column } = columnIn(c)
        if (column.name === 'Title') throw failure(400, 'invalidRequest', 'The column cannot be deleted.')
        list.columns.splice(list.columns.indexOf(column), 1)
        for (const { fields } of list.entries) for (const name of [column.name, `${column.name}LookupId`]) delete fields[name]
        return { status: 204 }
      }),
      ...route('GET', '/{list}/columns', READ, (c) => {
        const list = listIn(c, 'read')
        return base.list(c, [...list.columns.map(column => columnShown(list, column)), ...OF_SHAREPOINT.map(([name, title, kind, readOnly]) => about(title, name, list, { readOnly, columnGroup: name === 'ContentType' ? '_Hidden' : 'Custom Columns', [kind]: {} }))], { context: 'columns' })
      }),
      ...route('GET', '/{list}/items', READ, (c) => {
        const list = listIn(c, 'read')
        const allowed = /HonorNonIndexedQueriesWarningMayFailRandomly/i.test(c.call.headers.prefer ?? '')
        const named = [...(c.query.get('$filter') ? fieldsIn(c.query.get('$filter')!) : []), ...(c.query.get('$orderby') ?? '').split(',').map(part => part.trim().split(/\s/)[0]!)].flatMap(name => /^fields\/(.+)$/.exec(name)?.[1] ?? [])
        for (const name of named) {
          const column = list.columns.find(one => one.name === name)
          if (!column && !['id', 'Created', 'Modified'].includes(name)) throw failure(400, 'invalidRequest', `Field '${name.slice(0, 60)}' is not recognized`)
          // https://support.microsoft.com/en-us/office/manage-large-lists-and-libraries-b8588dae-9387-48c2-9248-c24122f07c59
          if (column && !column.indexed && list.entries.length > VIEW) throw failure(400, 'notSupported', 'The attempted operation is prohibited because it exceeds the list view threshold.')
          if (column && !column.indexed && !allowed) throw failure(400, 'invalidRequest', `Field '${name}' cannot be referenced in filter or orderby as it is not indexed. Provide the 'Prefer: HonorNonIndexedQueriesWarningMayFailRandomly' header to allow this, but be warned that such queries may fail on large lists.`)
        }
        // The filter sees all fields, the answer only those that `expand` asks for
        const seen = new Map(list.entries.map(entry => [entry.id, entry]))
        const isPlain = !c.query.get('$filter') && !c.query.get('$orderby')
        const page = base.list(c, list.entries.map(entry => (isPlain ? { id: entry.id } : { ...shown(list, entry, null), fields: fieldsShown(list, entry) })), { usual: 200, context: `sites('${encodeURIComponent(list.site.id)}')/lists('${list.id}')/items`, done: ['$select'] })
        const body = page.body as { value: { id: string }[] }
        return { ...page, body: { ...body, value: body.value.map(item => selected(shown(list, seen.get(item.id)!, expandIn(c)), expandIn(c) === null || c.query.get('$select') === null ? c.query.get('$select') : `${c.query.get('$select')},fields`)) } }
      }),
      ...route('GET', '/{list}/items/delta', READ, (c) => {
        const list = listIn(c, 'read')
        const link = (more: Record<string, string>) => `${base.address(c.path)}?${new URLSearchParams(more)}`
        const token = c.query.get('token')
        if (token === 'latest') return { status: 200, body: { value: [], '@odata.deltaLink': link({ token: String(counter) }) } }
        const from = token === null ? 0 : Number(token)
        // "410 Gone … a Location header that contains a new nextLink that starts a fresh delta enumeration"
        if (Number.isNaN(from) || (token !== null && from < forgotten)) throw new GraphError(410, 'resyncChangesApplyDifferences', 'Resync required. Replace any local items with the server\'s version (including deletes).', {}, { location: base.address(c.path) })
        const changed = [...list.entries, ...(token === null ? [] : list.gone)].filter(one => one.change > from).sort((a, b) => a.change - b.change)
        const page = changed.slice(0, Math.min(Number(c.query.get('$top') ?? 200), c.call.pageSize ?? Infinity))
        const more = page.length < changed.length
        return { status: 200, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#Collection(listItem)`, value: page.map(({ id }) => { const entry = list.entries.find(one => one.id === id); return entry ? shown(list, entry, expandIn(c)) : { id, deleted: { state: 'deleted' } } }), [more ? '@odata.nextLink' : '@odata.deltaLink']: link({ ...(expandIn(c) !== null && { $expand: expandIn(c)! }), token: String(more ? page.at(-1)!.change : counter) }) } }
      }),
      ...route('POST', '/{list}/items', WRITE, (c) => {
        const list = listIn(c, 'write')
        const entry = add(list, fieldsOf(list, c.body.fields), c.person)
        return { status: 201, body: shown(list, entry, 'fields') }
      }),
      ...route('GET', '/{list}/items/{item}', READ, (c) => {
        const { list, entry } = entryIn(c, 'read')
        return base.one(c, shown(list, entry, expandIn(c) ?? 'fields'))
      }),
      ...route('PATCH', '/{list}/items/{item}', WRITE, (c) => {
        const { list, entry } = update(c, c.body.fields ?? {})
        return { status: 200, body: shown(list, entry, 'fields') }
      }),
      ...route('GET', '/{list}/items/{item}/fields', READ, (c) => {
        const { list, entry } = entryIn(c, 'read')
        return base.one(c, fieldsShown(list, entry))
      }),
      ...route('PATCH', '/{list}/items/{item}/fields', WRITE, (c) => {
        const { list, entry } = update(c, c.body)
        return { status: 200, body: fieldsShown(list, entry) }
      }),
      ...route('DELETE', '/{list}/items/{item}', WRITE, (c) => {
        const { list, entry } = entryIn(c, 'write')
        matches(c, list, entry)
        const { modified, modifiedBy } = entry
        list.entries.splice(list.entries.indexOf(entry), 1)
        touched(list, entry, c.person)
        list.gone.push({ id: entry.id, change: entry.change })
        // it lies in the bin of the site, by the name that SharePoint gives to an entry: https://support.microsoft.com/en-us/office/restore-items-in-the-recycle-bin-that-were-deleted-from-sharepoint-or-teams-6df466b6-55f2-4898-8d6e-c0dff851a0be
        if (!list.drive) {
          files.throwAway(list.site, {
            name: `${entry.id}_.000`, title: String(entry.fields.Title ?? ''), folder: `sites/${list.site.key}/Lists/${list.leaf}`, type: 3, size: 0, by: c.person,
            back() {
              if (!lists.includes(list)) return 'The list to which it belongs does not exist any more.'
              list.gone = list.gone.filter(({ id }) => id !== entry.id)
              list.entries.push(entry)
              list.entries.sort((one, other) => Number(one.id) - Number(other.id))
              touched(list, entry, modifiedBy)
              // it is as it was, with the day of its last change
              entry.modified = modified
              return null
            },
          })
        }
        return { status: 204 }
      }),
    ],
    commands: {
      list: {
        takes: '`{ site: "Finance", name: "Suppliers", columns: { Country: "text, indexed", Rating: "number", Kind: "choice: A, B" }, items?: [{ Title: "Northwind", Rating: 3 }], forget_changes?: true }` a new list, or the same one from the start. A column is a text, long, number, boolean, dateTime, moment, choice, choices, person or calculated. `forget_changes`: tokens of `delta` are too old (410)',
        run(input) {
          onlyFields(input, 'site', 'name', 'columns', 'items', 'forget_changes')
          if (input.forget_changes === true) {
            forgotten = ++counter
            if (input.name === undefined) return { forgotten }
          }
          const site = files.sites().find(s => s.name === input.site || s.key === input.site)
          if (!site) throw new BadCommand(`there is no site ${JSON.stringify(input.site)}: there is ${files.sites().map(s => s.name).join(', ')}`)
          const columns = Object.entries(isRecord(input.columns) ? input.columns : {}).map(([title, value]): Column => {
            const [, kind, indexed, required, choices] = /^(\w+)(,\s*indexed)?(,\s*required)?(?::\s*(.+))?$/.exec(String(value)) ?? []
            if (!KINDS.includes(kind as Kind) || title.trim() === '' || title === 'Title') throw new BadCommand(`${JSON.stringify(title.slice(0, 40))}: a column is ${KINDS.join(', ')}, with ", indexed", ", required" or ": A, B" behind it`)
            return { name: nameOf(title), title, kind: kind as Kind, indexed: indexed !== undefined, required: required !== undefined, choices: choices?.split(',').map(one => one.trim()) ?? [] }
          })
          const name = textIn(input, 'name')
          for (const one of columns) if (one.kind === 'lookup') one.of = lists.find(l => l.site === site && l.name === one.choices[0])?.id
          lists = lists.filter(l => l.site !== site || l.name !== name)
          const list = listOf(site, name, columns)
          entries(list, input.items ?? [], personOf('olivia'))
          return { id: list.id, site: site.id, items: list.entries.length }
        },
      },
      list_item: {
        takes: '`{ list: "Approvals", id?, fields: { Status: "Approved" }, by?: "adam", folder?: "2026", is_folder?: true, files?: [{ name, text }] }` a person writes a new line, or changes the one with this id; a folder in the list; files that hang on the line',
        run(input) {
          onlyFields(input, 'list', 'id', 'fields', 'by', 'folder', 'is_folder', 'files')
          const list = lists.find(l => l.name === input.list || l.id === input.list)
          if (!list) throw new BadCommand(`there is no list ${JSON.stringify(input.list)}: there is ${lists.map(l => l.name).join(', ')}`)
          const person = personOf(input.by ?? 'olivia')
          const hanging = filesIn(input).map(({ name, type, bytes }) => ({ name, type, bytes }))
          if (input.id === undefined) {
            const made = add(list, checked(list, input.fields), person, textIn(input, 'folder', ''), input.is_folder === true)
            made.files.push(...hanging)
            return { id: made.id }
          }
          const entry = list.entries.find(e => e.id === String(input.id))
          if (!entry) throw new BadCommand(`there is no line ${String(input.id).slice(0, 20)} in ${list.name}`)
          change(entry, checked(list, input.fields ?? {}))
          entry.files.push(...hanging)
          touched(list, entry, person)
          return { id: entry.id }
        },
      },
    },
    state: () => ({ lists: Object.fromEntries(lists.map(l => [l.name, { id: l.id, site: l.site.name, columns: l.columns.map(one => one.title), ...(l.about === '' ? {} : { about: l.about }), items: l.entries.map(e => ({ id: e.id, ...e.fields, ...(e.folder === '' ? {} : { folder: e.folder }), ...(e.files.length === 0 ? {} : { files: e.files.map(f => f.name) }), changed_by: e.modifiedBy?.key ?? 'app' })) }])) }),
    reset,
  }

  function checked(list: List, fields: unknown): Record<string, unknown> {
    try {
      return fieldsOf(list, fields)
    } catch (error) {
      if (error instanceof GraphError) throw new BadCommand(error.message)
      throw error
    }
  }
  function entries(list: List, items: unknown, person: Person): Entry[] {
    if (!Array.isArray(items)) throw new BadCommand('items is a list of records')
    return items.map(item => checked(list, item)).map(fields => add(list, fields, person))
  }
}

export const LISTS_FOLLOWS: readonly string[] = ['resources/list', 'resources/listitem', 'list-list', 'listitem-list', 'listitem-create', 'listitem-update', 'listitem-delete', 'listitem-delta', 'list-create', 'list-post-columns', 'columndefinition-update', 'columndefinition-delete'].map(page => `${DOCS}/api/${page}`)
export const LISTS_REFUSALS: readonly Refusal[] = [
  { what: 'A list with a right for files only, or a line written with `Sites.Read.All`', answer: '403 accessDenied', document: `${DOCS}/api/listitem-create` },
  { what: 'A filter or an order by a column without an index, without `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly`', answer: '400 invalidRequest', document: `${DOCS}/api/listitem-list` },
  { what: 'A column that the list does not have (`status` is not `Status`), or a value of another kind', answer: '400 invalidRequest', document: `${DOCS}/api/resources/fieldvalueset` },
  { what: 'Several choices without the type of the list beside them, or a value for a column that calculates', answer: '400 invalidRequest', document: `${DOCS}/api/resources/fieldvalueset` },
  { what: 'A new list or a column with a right to write only: it needs `Sites.Manage.All`, or the role "manage" of a site', answer: '403 accessDenied', document: `${DOCS}/api/list-create` },
  { what: 'A list or a column with a name that is there already', answer: '409 nameAlreadyExists', document: `${DOCS}/api/list-create` },
  { what: 'A column of no kind or of two, or unique without an index', answer: '400 invalidRequest', document: `${DOCS}/api/resources/columndefinition` },
  { what: 'A filter or an order by a column without an index in a list with more than 5,000 lines', answer: '400 notSupported, "exceeds the list view threshold"', document: 'https://support.microsoft.com/en-us/office/manage-large-lists-and-libraries-b8588dae-9387-48c2-9248-c24122f07c59' },
  { what: 'A token of `delta` that is too old', answer: '410 resyncChangesApplyDifferences', document: `${DOCS}/api/listitem-delta` },
  { what: 'A change or a deletion with an `If-Match` of before', answer: '412 resourceModified', document: `${DOCS}/api/listitem-update` },
]
