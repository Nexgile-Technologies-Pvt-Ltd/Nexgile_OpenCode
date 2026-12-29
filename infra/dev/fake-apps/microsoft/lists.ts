/**
 * The lists of SharePoint in the made-up Microsoft 365 (BAS-3, #1982), over Microsoft Graph.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/list and https://learn.microsoft.com/en-us/graph/api/resources/listitem
 * - https://learn.microsoft.com/en-us/graph/api/listitem-list and the pages of the other methods, with listitem-delta
 */
import { BadCommand, isRecord, onlyFields, PEOPLE, personOf, textIn, uuidOf, type Person, type Refusal } from '../core.ts'
import { GRAPH } from './entra.ts'
import type { FilesArea, Site } from './files.ts'
import { DOCS, GraphError, ownerOf, type Area, type GraphBase, type GraphCall } from './graph.ts'
import { fieldsIn, selected } from './odata.ts'
import type { Subscriptions } from './subscriptions.ts'

/** `dateTime` holds a day, and `moment` a day with its time. `choices`: several at once. */
type Kind = 'text' | 'long' | 'number' | 'boolean' | 'dateTime' | 'moment' | 'choice' | 'choices' | 'person' | 'calculated'
interface Column { name: string; title: string; kind: Kind; indexed: boolean; required: boolean; choices: string[] }
interface Entry { id: string; fields: Record<string, unknown>; version: number; created: string; createdBy: Person | null; modified: string; modifiedBy: Person | null; change: number }
interface List { id: string; name: string; site: Site; columns: Column[]; entries: Entry[]; gone: { id: string; change: number }[]; next: number; modified: string }

const failure = (status: number, code: string, message: string) => new GraphError(status, code, message)
const missing = () => failure(404, 'itemNotFound', 'The specified list was not found')
const KINDS: readonly Kind[] = ['text', 'long', 'number', 'boolean', 'dateTime', 'moment', 'choice', 'choices', 'person', 'calculated']
/** "Invoice number" is `Invoice_x0020_number` in every call, and people see the first one. */
const nameOf = (title: string): string => title.replace(/[^A-Za-z0-9_]/g, sign => `_x${sign.charCodeAt(0).toString(16).padStart(4, '0')}_`).slice(0, 32)
/** Beside its own columns a list has those of SharePoint, and it names them with the others. */
const OF_SHAREPOINT: readonly [string, string, string, boolean][] = [
  ['ContentType', 'Content Type', 'text', false], ['Modified', 'Modified', 'dateTime', true], ['Created', 'Created', 'dateTime', true], ['Author', 'Created By', 'personOrGroup', true], ['Editor', 'Modified By', 'personOrGroup', true],
  ['_UIVersionString', 'Version', 'text', true], ['Attachments', 'Attachments', 'boolean', false], ['Edit', 'Edit', 'text', true], ['LinkTitleNoMenu', 'Title', 'text', true], ['LinkTitle', 'Title', 'text', true], ['DocIcon', 'Type', 'text', true],
  ['ItemChildCount', 'Item Child Count', 'lookup', true], ['FolderChildCount', 'Folder Child Count', 'lookup', true], ['_ComplianceFlags', 'Label setting', 'text', true], ['_ComplianceTag', 'Retention label', 'text', true], ['AppAuthor', 'App Created By', 'lookup', true], ['AppEditor', 'App Modified By', 'lookup', true], ['ID', 'ID', 'number', true],
]

export function createLists(base: GraphBase, files: FilesArea, subscriptions: Subscriptions): Area {
  const { around } = base
  let lists: List[] = []
  let counter = 0
  let forgotten = 0
  const nowText = () => around.now().toISOString().replace(/\.\d+Z$/, 'Z')

  function listOf(site: Site, name: string, columns: Column[]): List {
    const made: List = { id: uuidOf(`list/${site.key}/${name}`), name, site, columns: [{ name: 'Title', title: 'Title', kind: 'text', indexed: false, required: true, choices: [] }, ...columns], entries: [], gone: [], next: 1, modified: nowText() }
    lists.push(made)
    return made
  }
  function reset(): void {
    lists = []
    counter = 0
    forgotten = 0
    const finance = files.sites().find(s => s.key === 'finance')!
    listOf(finance, 'Approvals', [
      { name: 'Invoice', title: 'Invoice', kind: 'text', indexed: true, required: false, choices: [] },
      { name: 'Amount', title: 'Amount', kind: 'number', indexed: false, required: false, choices: [] },
      { name: 'Status', title: 'Status', kind: 'choice', indexed: false, required: false, choices: ['Open', 'Approved', 'Rejected'] },
      { name: 'Due', title: 'Due', kind: 'dateTime', indexed: false, required: false, choices: [] },
      { name: 'Paid', title: 'Paid', kind: 'boolean', indexed: false, required: false, choices: [] },
    ])
  }

  function listIn(c: GraphCall, need: 'read' | 'write'): List {
    const site = files.site(c, need)
    const asked = c.at.list!.toLowerCase()
    const found = lists.find(l => l.site === site && (l.id === asked || l.name.toLowerCase() === asked))
    if (!found) throw missing()
    return found
  }
  function entryIn(c: GraphCall, need: 'read' | 'write'): { list: List; entry: Entry } {
    const list = listIn(c, need)
    const entry = list.entries.find(e => e.id === c.at.item)
    if (!entry) throw failure(404, 'itemNotFound', 'The specified item was not found')
    return { list, entry }
  }
  function isOfKind({ kind }: Column, value: unknown): boolean {
    switch (kind) {
      case 'number': return typeof value === 'number' && Number.isFinite(value)
      case 'boolean': return typeof value === 'boolean'
      case 'dateTime':
      case 'moment': return typeof value === 'string' && !Number.isNaN(Date.parse(value))
      case 'choices': return Array.isArray(value) && value.every(one => typeof one === 'string')
      case 'person': return PEOPLE[Number(value) - 10] !== undefined
      default: return typeof value === 'string' && value.length <= (kind === 'long' ? 63_999 : 255)
    }
  }
  /** Fields as SharePoint takes them: only columns that are there, and only values of their kind; null empties one. */
  function fieldsOf(list: List, input: unknown): Record<string, unknown> {
    if (!isRecord(input)) throw failure(400, 'invalidRequest', 'fields is a record of the columns and their values.')
    const out: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(input)) {
      if (name.startsWith('@') || name.includes('@odata')) continue
      // A column that names a person is written with the number of the person in this site, below a name of its own
      const column = list.columns.find(one => (one.kind === 'person' ? `${one.name}LookupId` : one.name) === name)
      // The name of a column has large and small letters: `status` is another one than `Status`
      if (!column) throw failure(400, 'invalidRequest', `Field '${name.slice(0, 60)}' is not recognized`)
      if (column.kind === 'calculated') throw failure(400, 'invalidRequest', `Field '${name.slice(0, 60)}' is read-only`)
      if ((value !== null && !isOfKind(column, value)) || (column.kind === 'choices' && value !== null && input[`${name}@odata.type`] !== 'Collection(Edm.String)')) throw failure(400, 'invalidRequest', `Invalid value for the column '${name}'.`)
      out[name] = column.kind === 'person' && value !== null ? String(value) : value
    }
    return out
  }
  function touched(list: List, entry: Entry, person: Person | null): void {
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
  function add(list: List, fields: Record<string, unknown>, person: Person | null): Entry {
    const at = nowText()
    const entry: Entry = { id: String(list.next++), fields: {}, version: 0, created: at, createdBy: person, modified: at, modifiedBy: person, change: 0 }
    change(entry, fields)
    list.entries.push(entry)
    touched(list, entry, person)
    return entry
  }

  const etag = (list: List, entry: Entry) => `"${uuidOf(`${list.id}/${entry.id}`)},${entry.version}"`
  const fieldsShown = (list: List, entry: Entry): Record<string, unknown> => ({ '@odata.etag': etag(list, entry), id: entry.id, ...entry.fields, AuthorLookupId: String(PEOPLE.indexOf(entry.createdBy!) + 10), EditorLookupId: String(PEOPLE.indexOf(entry.modifiedBy!) + 10), ContentType: 'Item', Modified: entry.modified, Created: entry.created, _UIVersionString: `${entry.version}.0`, Attachments: false, LinkTitle: entry.fields.Title, ...Object.fromEntries(list.columns.filter(({ kind }) => kind === 'calculated').map(({ name }) => [name, String(entry.fields.Title ?? '')])) })
  /** What people see of a column that names a person. It only comes when it is asked for by its name. */
  const personIn = (entry: Entry, name: string): string | undefined => (name === 'Author' ? entry.createdBy : name === 'Editor' ? entry.modifiedBy : PEOPLE[Number(entry.fields[`${name}LookupId`]) - 10])?.name
  function shown(list: List, entry: Entry, expand: string | null): Record<string, unknown> {
    const wanted = expand === null ? null : /^fields(?:\((?:\$?select=([^)]*))?\))?$/i.exec(expand.trim())
    if (expand !== null && !wanted) throw failure(400, 'invalidRequest', `Could not expand '${expand.slice(0, 80)}'.`)
    const names = wanted?.[1]?.split(',').map(name => name.trim()) ?? null
    const fields = fieldsShown(list, entry)
    return {
      '@odata.etag': etag(list, entry), createdDateTime: entry.created, eTag: etag(list, entry), id: entry.id, lastModifiedDateTime: entry.modified, webUrl: `https://${list.site.id.split(',')[0]}/sites/${list.site.key}/Lists/${encodeURIComponent(list.name)}/${entry.id}_.000`,
      createdBy: files.who({ person: entry.createdBy }), lastModifiedBy: files.who({ person: entry.modifiedBy }), parentReference: { id: uuidOf(`list/folder/${list.id}`), siteId: list.site.id }, contentType: { id: '0x0100', name: 'Item' },
      ...(wanted ? { 'fields@odata.context': `${GRAPH}/v1.0/$metadata#sites('${encodeURIComponent(list.site.id)}')/lists('${list.id}')/items('${entry.id}')/fields/$entity`, fields: names ? { '@odata.etag': fields['@odata.etag'], ...Object.fromEntries(names.flatMap((name): [string, unknown][] => { const value = fields[name] ?? personIn(entry, name); return value === undefined ? [] : [[name, value]] })) } : fields } : {}),
    }
  }
  const listShown = (list: List) => ({ createdDateTime: '2026-01-01T00:00:00Z', description: '', displayName: list.name, eTag: `"${list.id},1"`, id: list.id, lastModifiedDateTime: list.modified, name: list.name, webUrl: `https://${list.site.id.split(',')[0]}/sites/${list.site.key}/Lists/${encodeURIComponent(list.name)}`, parentReference: { siteId: list.site.id }, list: { contentTypesEnabled: false, hidden: false, template: 'genericList' } })
  const librariesOf = (site: Site) => site.drives.map(d => ({ createdDateTime: '2026-01-01T00:00:00Z', description: '', displayName: d.name, id: uuidOf(`list/library/${d.id}`), name: d.name, lastModifiedDateTime: d.root.modified, parentReference: { siteId: site.id }, list: { contentTypesEnabled: false, hidden: false, template: 'documentLibrary' } }))
  const about = (title: string, name: string, list: List, more: object) => ({ columnGroup: 'Custom Columns', description: '', displayName: title, enforceUniqueValues: false, hidden: false, id: uuidOf(`column/${list.id}/${name}`), indexed: false, name, readOnly: false, required: false, ...more })
  const columnShown = (list: List, { name, title, kind, indexed, required, choices }: Column) => about(title, name, list, {
    indexed, required, readOnly: kind === 'calculated',
    ...(kind === 'text' ? { text: { allowMultipleLines: false, appendChangesToExistingText: false, linesForEditing: 0, maxLength: 255 } }
    : kind === 'long' ? { text: { allowMultipleLines: true, appendChangesToExistingText: false, linesForEditing: 6, textType: 'plain' } }
    : kind === 'choice' || kind === 'choices' ? { choice: { allowTextEntry: false, choices, displayAs: kind === 'choice' ? 'dropDownMenu' : 'checkBoxes' } }
    : kind === 'number' ? { number: { decimalPlaces: 'automatic', displayAs: 'number' } }
    : kind === 'dateTime' || kind === 'moment' ? { dateTime: { displayAs: 'default', format: kind === 'moment' ? 'dateTime' : 'dateOnly' } }
    : kind === 'person' ? { personOrGroup: { allowMultipleSelection: false, chooseFromType: 'peopleOnly', displayAs: 'nameWithPresence' } }
    : kind === 'calculated' ? { calculated: { formula: '=[Title]', outputType: 'text' } }
    : { boolean: {} }),
  })
  const expandIn = (c: GraphCall) => c.query.get('$expand') ?? c.query.get('expand')
  /** Before a change: an item that another one changed since stays as it is. */
  function matches(c: GraphCall, list: List, entry: Entry): void {
    const match = c.call.headers['if-match']
    if (match !== undefined && match !== '*' && match.replace(/^W\//, '') !== etag(list, entry)) throw failure(412, 'resourceModified', 'ETag does not match current item\'s value')
  }

  const READ = { person: ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
  const WRITE = { person: ['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'], app: ['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'] }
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
    speaks: 'files',
    // The resource units of SharePoint: the same purse as for the files
    limit: c => files.pay(c.call.method === 'GET' && c.at.item !== undefined ? 1 : 2),
    routes: [
      ...route('GET', '', READ, (c) => {
        const site = files.site(c, 'read')
        return base.list(c, [...librariesOf(site), ...lists.filter(l => l.site === site).map(listShown)], { context: 'lists' })
      }),
      ...route('GET', '/{list}', READ, c => base.one(c, librariesOf(files.site(c, 'read')).find(one => one.id === c.at.list!.toLowerCase()) ?? { '@odata.context': `${GRAPH}/v1.0/$metadata#lists/$entity`, ...listShown(listIn(c, 'read')) })),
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
          if (column && !column.indexed && !allowed) throw failure(400, 'invalidRequest', `Field '${name}' cannot be referenced in filter or orderby as it is not indexed. Provide the 'Prefer: HonorNonIndexedQueriesWarningMayFailRandomly' header to allow this, but be warned that such queries may fail on large lists.`)
        }
        // The filter sees all fields, the answer only those that `expand` asks for
        const seen = new Map(list.entries.map(entry => [entry.id, entry]))
        const page = base.list(c, list.entries.map(entry => ({ ...shown(list, entry, null), fields: fieldsShown(list, entry) })), { usual: 200, context: `sites('${encodeURIComponent(list.site.id)}')/lists('${list.id}')/items`, done: ['$select'] })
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
        const page = changed.slice(0, Math.min(200, c.call.pageSize ?? Infinity))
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
        list.entries.splice(list.entries.indexOf(entry), 1)
        touched(list, entry, c.person)
        list.gone.push({ id: entry.id, change: entry.change })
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
          lists = lists.filter(l => l.site !== site || l.name !== name)
          const list = listOf(site, name, columns)
          entries(list, input.items ?? [], personOf('olivia'))
          return { id: list.id, site: site.id, items: list.entries.length }
        },
      },
      list_item: {
        takes: '`{ list: "Approvals", id?, fields: { Status: "Approved" }, by?: "adam" }` a person writes a new line, or changes the one with this id',
        run(input) {
          onlyFields(input, 'list', 'id', 'fields', 'by')
          const list = lists.find(l => l.name === input.list || l.id === input.list)
          if (!list) throw new BadCommand(`there is no list ${JSON.stringify(input.list)}: there is ${lists.map(l => l.name).join(', ')}`)
          const person = personOf(input.by ?? 'olivia')
          if (input.id === undefined) return { id: entries(list, [input.fields], person)[0]!.id }
          const entry = list.entries.find(e => e.id === String(input.id))
          if (!entry) throw new BadCommand(`there is no line ${String(input.id).slice(0, 20)} in ${list.name}`)
          change(entry, checked(list, input.fields))
          touched(list, entry, person)
          return { id: entry.id }
        },
      },
    },
    state: () => ({ lists: Object.fromEntries(lists.map(l => [l.name, { id: l.id, site: l.site.name, items: l.entries.map(e => ({ id: e.id, ...e.fields, changed_by: e.modifiedBy?.key ?? 'app' })) }])) }),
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

export const LISTS_FOLLOWS: readonly string[] = ['resources/list', 'resources/listitem', 'list-list', 'listitem-list', 'listitem-create', 'listitem-update', 'listitem-delete', 'listitem-delta'].map(page => `${DOCS}/api/${page}`)
export const LISTS_REFUSALS: readonly Refusal[] = [
  { what: 'A list with a right for files only, or a line written with `Sites.Read.All`', answer: '403 accessDenied', document: `${DOCS}/api/listitem-create` },
  { what: 'A filter or an order by a column without an index, without `Prefer: HonorNonIndexedQueriesWarningMayFailRandomly`', answer: '400 invalidRequest', document: `${DOCS}/api/listitem-list` },
  { what: 'A column that the list does not have (`status` is not `Status`), or a value of another kind', answer: '400 invalidRequest', document: `${DOCS}/api/resources/fieldvalueset` },
  { what: 'Several choices without the type of the list beside them, or a value for a column that calculates', answer: '400 invalidRequest', document: `${DOCS}/api/resources/fieldvalueset` },
  { what: 'A token of `delta` that is too old', answer: '410 resyncChangesApplyDifferences', document: `${DOCS}/api/listitem-delta` },
  { what: 'A change or a deletion with an `If-Match` of before', answer: '412 resourceModified', document: `${DOCS}/api/listitem-update` },
]
