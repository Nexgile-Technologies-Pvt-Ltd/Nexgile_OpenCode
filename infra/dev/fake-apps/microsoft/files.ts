/**
 * OneDrive and SharePoint of the made-up Microsoft 365 (BAS-3, #1982): what the file part of Microsoft Graph does.
 *
 * - https://learn.microsoft.com/en-us/graph/api/resources/driveitem and the pages of its methods
 * - https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession
 * - https://learn.microsoft.com/en-us/graph/api/driveitem-delta
 * - https://learn.microsoft.com/en-us/graph/permissions-selected-overview (`Sites.Selected`)
 * - https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online
 *
 * What a person may open: their own OneDrive, the sites in which they are, and what somebody shared with them. An app needs a right
 * for all of it, or `Sites.Selected` and the yes of a site. With `Sites.Selected` for a person, both have to be there: the site has said yes
 * to the app, and the person is in it ("all Selected scopes now support delegated and application modes").
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { BadCommand, isRecord, mediaType, onlyFields, PEOPLE, personOf, textIn, typeOf, uuidOf, type Answer, type Input, type Person, type Refusal } from '../core.ts'
import { DEV_ENTRA, entraId, FILE_HOSTS, GRAPH } from './entra.ts'
import { DOCS, GraphError, OWNERS, ownerOf, type Area, type GraphBase, type GraphCall, type Owner, type Route } from './graph.ts'
import type { MailArea } from './mail.ts'
import type { Subscriptions } from './subscriptions.ts'

type By = { person: Person | null }
interface Permission { id: string; roles: ('read' | 'write' | 'owner')[]; person: Person | null; address: string | null; link: { type: string; scope: string; url: string } | null }
interface Version { id: string; at: string; by: By; size: number }
export interface Item {
  id: string
  drive: Drive
  name: string
  parent: Item | null
  /** Null for a folder. */
  bytes: Uint8Array | null
  type: string
  description: string | null
  version: number
  created: string
  createdBy: By
  modified: string
  modifiedBy: By
  permissions: Permission[]
  /** Somebody has it open and nobody else can write. */
  locked: boolean
  virus: boolean
  /** What its content was after each change, the newest last. */
  versions: Version[]
  /** The number of the change that made it as it is. */
  change: number
  gone: boolean
}
export interface Drive { id: string; name: string; owner: Owner | null; site: Site | null; root: Item; items: Item[]; full: boolean }
export interface Site {
  id: string
  key: string
  name: string
  /** Who may write, and who may only read. */
  members: string[]
  visitors: string[]
  drives: Drive[]
  /** What a site gave the app that has `Sites.Selected`. */
  app: 'read' | 'write' | null
}
export interface FilesArea extends Area {
  /** The place of a call: an item to which it may do this. */
  item(c: GraphCall, need: 'read' | 'write'): Item
  /** Every address of an item, for a part such as `/workbook`. */
  itemRoutes(route: Route): Route[]
  /** For a command: a person puts a file at `path` of a drive that `in` names. */
  put(input: Input, bytes: Uint8Array): Record<string, unknown>
  /** Writes a file anew. */
  write(item: Item, bytes: Uint8Array, by: By): void
  site(c: GraphCall, need: 'read' | 'write'): Site
  sites(): readonly Site[]
  /** Where the files of a channel lie: a folder with its name in the library of the site of its team. A new team has a site of its own. */
  folderFor(team: { groupId: string; name: string }, channel: string, members: readonly string[]): Record<string, unknown>
  /** Takes resource units of SharePoint: null, or the seconds to wait. */
  pay(units: number): number | null
  who(by: By): Record<string, unknown>
}

const LARGEST = 250 * 1024 * 1024
const files = (status: number, code: string, message: string) => new GraphError(status, code, message)
const missing = () => files(404, 'itemNotFound', 'The resource could not be found.')
const refused = () => files(403, 'accessDenied', 'Access denied')
/** https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa */
const wrongName = (name: string) => name === '' || name.length > 255 || /["*:<>?/\\|]/.test(name) || /^\s|\s$|\.$/.test(name) || /^(~\$.*|\.lock|con|prn|aux|nul|com\d|lpt\d|desktop\.ini)$/i.test(name) || name.includes('_vti_')
const SITES: readonly [string, string, string[], string[]][] = [
  ['finance', 'Finance', ['olivia', 'mia', 'eddie', 'adam'], ['victor']],
  ['everybody', 'Everybody', PEOPLE.filter(p => !p.outside).map(p => p.key), []],
  ['hr', 'HR', ['olivia', 'nora'], []],
]
/** The addresses that belong to the company. */
const inside = (address: string) => [DEV_ENTRA.domain, 'acme.test', 'globex.test'].some(domain => address.toLowerCase().endsWith(`@${domain}`))

export function createFiles(base: GraphBase, mail: MailArea, subscriptions: Subscriptions): FilesArea {
  const { around } = base
  let sites: Site[] = []
  let drives: Drive[] = []
  let counter = 0
  /** Changes before this number are forgotten: a token of before is refused. */
  let forgotten = 0
  let open = { anonymous: false, outside: false }
  let searchAfter = 0
  const indexed = new Map<Item, number>()
  const nowText = () => around.now().toISOString().replace(/\.\d+Z$/, 'Z')
  const letters = (bytes: Uint8Array) => [...bytes].map(b => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b % 32]).join('')
  const newId = () => `01${letters(randomBytes(32))}`

  function driveOf(id: string, name: string, owner: Owner | null, site: Site | null): Drive {
    const drive = { id, name, owner, site, items: [], full: false } as unknown as Drive
    const by = { person: owner?.person ?? null }
    drive.root = { id: `01${letters(createHash('sha256').update(id).digest())}`, drive, name: 'root', parent: null, bytes: null, type: '', description: null, version: 1, created: '2026-01-01T00:00:00Z', createdBy: by, modified: '2026-01-01T00:00:00Z', modifiedBy: by, permissions: [], locked: false, virus: false, versions: [], change: 0, gone: false }
    drive.items.push(drive.root)
    drives.push(drive)
    return drive
  }
  function reset(): void {
    drives = []
    counter = 0
    forgotten = 0
    open = { anonymous: false, outside: false }
    searchAfter = 0
    indexed.clear()
    for (const owner of OWNERS) if (owner.kind === 'person' && !owner.person!.outside) driveOf(`b!${uuidOf(`drive/${owner.id}`)}`, 'OneDrive', owner, null)
    sites = SITES.map(([key, name, members, visitors]) => {
      const site: Site = { id: `${FILE_HOSTS[1]},${uuidOf(`site/${key}`)},${uuidOf(`web/${key}`)}`, key, name, members: [...members], visitors: [...visitors], drives: [], app: null }
      site.drives = [driveOf(`b!${uuidOf(`drive/site/${key}`)}`, 'Documents', null, site)]
      return site
    })
    const finance = sites[0]!
    finance.drives.push(driveOf(`b!${uuidOf('drive/site/finance/contracts')}`, 'Contracts', null, finance))
  }

  // ── Who may what ──────────────────────────────────────────────────────────────────────────────────────────────────

  const OF_ALL = { read: ['Files.Read.All', 'Files.ReadWrite.All', 'Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All'], write: ['Files.ReadWrite.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All'] }
  const OF_OWN = { read: ['Files.Read', 'Files.ReadWrite', ...OF_ALL.read], write: ['Files.ReadWrite', ...OF_ALL.write] }
  const PERSON = { read: [...OF_OWN.read, 'Sites.Selected'], write: [...OF_OWN.write, 'Sites.Selected'] }
  const APP = { read: [...OF_ALL.read, 'Sites.Selected'], write: [...OF_ALL.write, 'Sites.Selected'] }
  const inSite = (site: Site, person: Person, need: 'read' | 'write') => site.members.includes(person.key) || (need === 'read' && site.visitors.includes(person.key))
  const siteGave = (site: Site | null, need: 'read' | 'write') => site?.app === 'write' || (need === 'read' && site?.app === 'read')
  function shared(item: Item, person: Person, need: 'read' | 'write'): boolean {
    for (let at: Item | null = item; at; at = at.parent) if (at.permissions.some(p => p.person?.key === person.key && (need === 'read' || p.roles.includes('write')))) return true
    return false
  }
  function may(c: GraphCall, drive: Drive, item: Item | null, need: 'read' | 'write'): boolean {
    if (!c.person) return OF_ALL[need].some(p => c.permissions.includes(p)) || (c.permissions.includes('Sites.Selected') && siteGave(drive.site, need))
    if (drive.owner?.person?.key === c.person.key) return OF_OWN[need].some(p => c.permissions.includes(p))
    if (drive.site && c.permissions.includes('Sites.Selected') && siteGave(drive.site, need) && inSite(drive.site, c.person, need)) return true
    if (!OF_ALL[need].some(p => c.permissions.includes(p))) return false
    return (drive.site !== null && inSite(drive.site, c.person, need)) || (item !== null && shared(item, c.person, need))
  }

  // ── Where a call goes ─────────────────────────────────────────────────────────────────────────────────────────────

  function siteOf(text: string): Site | undefined {
    const asked = text.toLowerCase().replace(/\/$/, '')
    return sites.find(s => s.id.toLowerCase() === asked || asked === `${FILE_HOSTS[1]}:/sites/${s.key}` || asked === s.id.split(',')[1])
  }
  function site(c: GraphCall, need: 'read' | 'write'): Site {
    const found = c.at.place === undefined ? siteOf(c.at.site!) : siteOf(`${c.at.site}:/${c.at.place}`)
    if (!found) throw missing()
    const given = c.permissions.includes('Sites.Selected') && siteGave(found, need)
    const may = c.person ? (given || ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All'].some(p => c.permissions.includes(p))) && inSite(found, c.person, need) : given || OF_ALL[need].some(p => c.permissions.includes(p))
    if (!may) throw refused()
    return found
  }
  function driveIn(c: GraphCall): Drive {
    if (c.at.drive !== undefined) {
      const found = drives.find(d => d.id.toLowerCase() === c.at.drive!.toLowerCase())
      if (!found) throw missing()
      return found
    }
    if (c.at.site !== undefined) {
      const found = c.at.place === undefined ? siteOf(c.at.site) : siteOf(`${c.at.site}:/${c.at.place}`)
      if (!found) throw missing()
      return found.drives[0]!
    }
    const found = drives.find(d => d.owner === c.owner)
    // "User's mysite not found": a guest, a shared mailbox and a room have no OneDrive
    if (!found) throw files(404, 'ResourceNotFound', "User's mysite not found.")
    return found
  }
  const inFolder = (folder: Item) => folder.drive.items.filter(i => i.parent === folder && !i.gone)
  const named = (folder: Item, name: string) => inFolder(folder).find(i => i.name.toLowerCase() === name.toLowerCase())
  /** The item of a call; `rest` is what is not there yet. */
  function locate(c: GraphCall): { folder: Item; item: Item | null; rest: string[]; drive: Drive } {
    const drive = driveIn(c)
    let at = drive.root
    if (c.at.item !== undefined && c.at.item !== 'root') {
      const found = drive.items.find(i => i.id.toLowerCase() === c.at.item!.toLowerCase() && !i.gone)
      if (!found) throw missing()
      at = found
    }
    const path = (c.at.path ?? '').split('/').filter(part => part !== '')
    for (const [i, name] of path.entries()) {
      const next = named(at, name)
      if (!next) return { folder: at, item: null, rest: path.slice(i), drive }
      at = next
    }
    return { folder: at.parent ?? at, item: at, rest: [], drive }
  }
  function item(c: GraphCall, need: 'read' | 'write'): Item {
    const { item: found, folder, drive } = locate(c)
    // Who may not see a place does not hear whether something is there
    if (!may(c, drive, found ?? folder, need)) throw refused()
    if (!found) throw missing()
    return found
  }
  const DRIVES = ['~/drive', '/drives/{drive}', '/sites/{site}/drive', '/sites/{site}/drives/{drive}', '/sites/{site}:/{*place}:/drive']
  function itemRoutes(route: Route): Route[] {
    const [method, rest] = route.on.split(' ') as [string, string]
    return DRIVES.flatMap(drive => ['/items/{item}', '/root', '/root:/{*path}', '/items/{item}:/{*path}'].map(place => ({ ...route, on: `${method} ${drive}${place}${place.endsWith('path}') && rest !== '' ? ':' : ''}${rest}` })))
  }

  // ── How it looks ──────────────────────────────────────────────────────────────────────────────────────────────────

  const who = (by: By): Record<string, unknown> => (by.person ? { user: { email: by.person.email, id: entraId(by.person), displayName: by.person.name } } : { application: { id: DEV_ENTRA.connections.clientId, displayName: 'Nexgile' }, user: { displayName: 'SharePoint App' } })
  const pathOf = (i: Item): string => (i.parent ? `${pathOf(i.parent)}/${encodeURIComponent(i.name)}` : '')
  const placeOf = (drive: Drive) => (drive.site ? `/sites/${drive.site.key}/${drive.name === 'Documents' ? 'Shared%20Documents' : encodeURIComponent(drive.name)}` : `/personal/${drive.owner!.mail.replace(/[@.]/g, '_')}/Documents`)
  const siteOfDrive = (drive: Drive) => (drive.site ? `/sites/${drive.site.key}` : `/personal/${drive.owner!.mail.replace(/[@.]/g, '_')}`)
  const webUrl = (i: Item) => `https://${i.drive.site ? FILE_HOSTS[1] : FILE_HOSTS[0]}${placeOf(i.drive)}${pathOf(i)}`
  const etag = (i: Item) => `"{${uuidOf(i.id).toUpperCase()}},${i.version}"`
  const sizeOf = (i: Item): number => (i.bytes ? i.bytes.byteLength : inFolder(i).reduce((sum, inner) => sum + sizeOf(inner), 0))
  const hosted = (i: Item) => () => (i.gone || !i.bytes ? null : { name: i.name, type: i.type, bytes: i.bytes })
  function shown(i: Item, short = false): Record<string, unknown> {
    if (i.gone) return { id: i.id, name: i.name, deleted: { state: 'deleted' }, parentReference: { driveId: i.drive.id, driveType: i.drive.site ? 'documentLibrary' : 'business' }, ...(i.bytes ? { file: {} } : { folder: {} }) }
    return {
      ...(i.bytes && !short && !i.virus ? { '@microsoft.graph.downloadUrl': base.files.download(siteOfDrive(i.drive), hosted(i)) } : {}),
      createdBy: who(i.createdBy), createdDateTime: i.created, eTag: etag(i), id: i.id, lastModifiedBy: who(i.modifiedBy), lastModifiedDateTime: i.modified, name: i.name,
      parentReference: { driveType: i.drive.site ? 'documentLibrary' : 'business', driveId: i.drive.id, ...(i.parent ? { id: i.parent.id, name: i.parent.parent ? i.parent.name : i.drive.name, path: `/drives/${i.drive.id}/root:${pathOf(i.parent)}` } : {}), siteId: i.drive.site?.id ?? null },
      webUrl: webUrl(i), cTag: `"c:{${uuidOf(i.id).toUpperCase()}},${i.version}"`,
      ...(i.description === null ? {} : { description: i.description }),
      ...(i.virus ? { malware: { description: 'Malware was detected in this file.' } } : {}),
      ...(i.bytes ? { file: { mimeType: i.type } } : { folder: { childCount: inFolder(i).length } }),
      ...(i.parent ? {} : { root: {} }),
      size: sizeOf(i),
      ...(i.permissions.length > 0 ? { shared: { scope: i.permissions.some(p => p.link?.scope === 'anonymous') ? 'anonymous' : i.permissions.some(p => p.link?.scope === 'organization') ? 'organization' : 'users' } } : {}),
    }
  }
  const permissionShown = (p: Permission) => ({
    id: p.id, roles: p.roles, hasPassword: false,
    ...(p.link ? { shareId: `u!${Buffer.from(p.link.url).toString('base64url')}`, link: { type: p.link.type, scope: p.link.scope, webUrl: p.link.url, preventsDownload: false } } : {}),
    ...(p.person ? { grantedToV2: { user: { id: entraId(p.person), displayName: p.person.name, email: p.person.email } }, grantedTo: { user: { id: entraId(p.person), displayName: p.person.name, email: p.person.email } } } : p.address ? { invitation: { email: p.address, signInRequired: true } } : {}),
  })
  const driveShown = (drive: Drive) => ({ '@odata.context': `${GRAPH}/v1.0/$metadata#drives/$entity`, id: drive.id, driveType: drive.site ? 'documentLibrary' : 'business', name: drive.name, createdDateTime: '2026-01-01T00:00:00Z', lastModifiedDateTime: drive.root.modified, webUrl: webUrl(drive.root), owner: drive.owner ? { user: { id: drive.owner.id, displayName: drive.owner.name, email: drive.owner.mail } } : { group: { displayName: drive.site!.name, email: `${drive.site!.key}@${DEV_ENTRA.domain}` } }, quota: { total: 1_099_511_627_776, used: sizeOf(drive.root), remaining: drive.full ? 0 : 1_099_511_627_776 - sizeOf(drive.root), deleted: 0, state: drive.full ? 'exceeded' : 'normal' } })
  const siteShown = (s: Site) => ({ id: s.id, name: s.key, displayName: s.name, description: '', isPersonalSite: false, createdDateTime: '2026-01-01T00:00:00Z', lastModifiedDateTime: '2026-01-01T00:00:00Z', webUrl: `https://${FILE_HOSTS[1]}/sites/${s.key}`, siteCollection: { hostname: FILE_HOSTS[1] }, root: {} })

  // ── What happens ──────────────────────────────────────────────────────────────────────────────────────────────────

  function touched(i: Item, by: By): void {
    i.change = ++counter
    i.version++
    i.modified = nowText()
    i.modifiedBy = by
    indexed.set(i, around.now().getTime() + searchAfter * 1000)
    const { drive } = i
    // "Drive root item … change notifications support only the updated changeType"
    if (drive.owner) subscriptions.changed({ what: 'drive', owner: drive.owner, before: { part: drive.id, item: {} }, after: { part: drive.id, item: {} }, id: drive.root.id, resource: `users/${drive.owner.id}/drive/root` })
    else subscriptions.changed({ what: 'library', owner: ownerOf('olivia')!, before: { part: drive.id, item: {} }, after: { part: drive.id, item: {} }, id: drive.root.id, resource: `drives/${drive.id}/root` })
  }
  function kept(i: Item): void {
    if (i.bytes) i.versions.push({ id: `${i.versions.length + 1}.0`, at: i.modified, by: i.modifiedBy, size: i.bytes.byteLength })
  }
  function room(drive: Drive): void {
    if (drive.full) throw files(507, 'quotaLimitReached', 'The user has reached their quota limit.')
  }
  function add(folder: Item, name: string, bytes: Uint8Array | null, by: By, type = typeOf(name)): Item {
    room(folder.drive)
    if (wrongName(name)) throw files(400, 'invalidRequest', 'The provided name cannot contain leading, or trailing, spaces or characters such as " * : < > ? / \\ |.')
    const at = nowText()
    const made: Item = { id: newId(), drive: folder.drive, name, parent: folder, bytes, type: bytes ? type : '', description: null, version: 0, created: at, createdBy: by, modified: at, modifiedBy: by, permissions: [], locked: false, virus: false, versions: [], change: 0, gone: false }
    folder.drive.items.push(made)
    touched(made, by)
    kept(made)
    return made
  }
  function write(i: Item, bytes: Uint8Array, by: By): void {
    if (i.locked) throw files(423, 'resourceLocked', 'The resource you are attempting to access is locked.')
    if (bytes.byteLength > (i.bytes?.byteLength ?? 0)) room(i.drive)
    i.bytes = bytes
    touched(i, by)
    kept(i)
  }
  function matches(c: GraphCall, i: Item | null): void {
    const [match, none] = [c.call.headers['if-match'], c.call.headers['if-none-match']]
    if (match !== undefined && match !== '*' && (!i || match.replace(/^W\//, '') !== etag(i))) throw files(412, 'resourceModified', 'ETag does not match current item\'s value')
    if (none === '*' && i && c.call.method !== 'GET') throw files(412, 'resourceModified', 'The item exists already.')
  }
  /** `Report.docx` becomes `Report 1.docx`. */
  function another(folder: Item, name: string): string {
    const [, stem, end] = /^(.*?)(\.[^.]*)?$/.exec(name)!
    for (let i = 1; ; i++) if (!named(folder, `${stem} ${i}${end ?? ''}`)) return `${stem} ${i}${end ?? ''}`
  }
  const taken = () => files(409, 'nameAlreadyExists', 'The specified item name already exists.')
  /** Puts a file where the call says. Folders that are not there yet are made. */
  function place(c: GraphCall, bytes: Uint8Array, conflict: string, by: By): { item: Item; made: boolean } {
    const { item: there, folder, rest, drive } = locate(c)
    if (!may(c, drive, there ?? folder, 'write')) throw refused()
    if (there?.bytes === null) throw files(409, 'nameAlreadyExists', 'There is a folder with this name.')
    if (folder.bytes) throw files(400, 'invalidRequest', 'A file has no files in it.')
    matches(c, there)
    if (there && conflict === 'replace') {
      write(there, bytes, by)
      return { item: there, made: false }
    }
    if (there && conflict === 'fail') throw taken()
    let into = folder
    for (const name of rest.slice(0, -1)) into = add(into, name, null, by)
    const name = there ? another(into, there.name) : rest.at(-1)!
    const type = mediaType(c.call.headers)
    return { item: add(into, name, bytes, by, typeOf(name) === 'application/octet-stream' && type !== '' ? type : undefined), made: true }
  }
  function remove(i: Item, by: By): void {
    if (i.locked) throw files(423, 'resourceLocked', 'The resource you are attempting to access is locked.')
    for (const inner of inFolder(i)) remove(inner, by)
    i.gone = true
    touched(i, by)
  }
  const conflictIn = (value: unknown, usual: string) => {
    const text = String(value ?? usual).toLowerCase()
    if (!['fail', 'replace', 'rename'].includes(text)) throw files(400, 'invalidRequest', 'conflictBehavior is fail, replace or rename.')
    return text
  }
  const byOf = (c: GraphCall): By => ({ person: c.person })

  /** Files whose name or text begins a word with each word that is searched for. */
  function found(c: GraphCall, start: Item, text: string): Item[] {
    const words = text.toLowerCase().split(/\s+/).filter(word => word !== '')
    const under = (i: Item): boolean => i === start || (i.parent !== null && under(i.parent))
    const readable = (i: Item) => (/^(text\/|application\/json)/.test(i.type) && i.bytes ? Buffer.from(i.bytes).toString('utf8') : '')
    const now = around.now().getTime()
    return start.drive.items.filter(i => i.parent !== null && !i.gone && under(i) && (indexed.get(i) ?? 0) <= now && may(c, i.drive, i, 'read') && words.every((word) => {
      const whole = `${i.name} ${readable(i)}`.toLowerCase()
      return whole.split(/[^\p{L}\p{N}]+/u).some(part => part.startsWith(word)) || whole.includes(word) && /[^\p{L}\p{N}]/u.test(word)
    }))
  }

  /** The costs of a call: one unit for one item, two for a list or a change, five for permissions; 1,250 a minute for one app. */
  function pay(units: number): number | null {
    for (let i = 0; i < units; i++) {
      const wait = around.limits.take('sharepoint/app', 1250, 1250 / 60)
      if (wait !== null) return wait
    }
    return null
  }
  /** For a command: a person puts a file there, or changes it. */
  function put(input: Input, bytes: Uint8Array): { item: Item; id: string; drive: string; web_url: string } {
    const drive = driveNamed(input)
    const by: By = { person: input.by === undefined ? (drive.owner?.person ?? personOf('olivia')) : personOf(input.by) }
    const names = textIn(input, 'path').split('/').filter(name => name !== '')
    try {
      let folder = drive.root
      for (const name of names.slice(0, -1)) folder = named(folder, name) ?? add(folder, name, null, by)
      const there = named(folder, names.at(-1)!)
      const item = there ?? add(folder, names.at(-1)!, bytes, by)
      if (there) write(there, bytes, by)
      return { item, id: item.id, drive: drive.id, web_url: webUrl(item) }
    } catch (error) {
      if (error instanceof GraphError) throw new BadCommand(error.message)
      throw error
    }
  }

  const READ = { person: PERSON.read, app: APP.read }
  const WRITE = { person: PERSON.write, app: APP.write }
  const EVERY_SITE = ['Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All']
  const SITE = { person: [...EVERY_SITE, 'Sites.Selected'], app: APP.read }

  for (const [what, resources] of [['drive', ['~/drive/root']], ['library', ['/drives/{folder}/root', 'drives/{folder}/root']]] as const) {
    subscriptions.watch(what, { type: '#Microsoft.Graph.driveItem', resources, person: OF_ALL.read.concat('Files.Read', 'Files.ReadWrite'), app: OF_ALL.read, longest: 42_300, changes: ['updated'], part: (_owner, id) => drives.find(d => d.id.toLowerCase() === id.toLowerCase())?.id ?? null })
  }
  reset()

  return {
    speaks: 'files',
    item, itemRoutes, write, site, who, pay,
    sites: () => sites,
    folderFor(team, channel, members) {
      const key = `team-${team.groupId.slice(0, 8)}`
      let found = sites.find(s => s.name === team.name || s.key === key)
      if (!found) {
        found = { id: `${FILE_HOSTS[1]},${uuidOf(`site/${key}`)},${uuidOf(`web/${key}`)}`, key, name: team.name, members: [...members], visitors: [], drives: [], app: null }
        found.drives = [driveOf(`b!${uuidOf(`drive/site/${key}`)}`, 'Documents', null, found)]
        sites.push(found)
      }
      const { root } = found.drives[0]!
      return shown(named(root, channel) ?? add(root, channel, null, { person: null }))
    },
    put(input, bytes) {
      const { item: _item, ...where } = put(input, bytes)
      return where
    },
    limit: c => pay(/\/(permissions|invite|createLink)/i.test(c.path) ? 5 : c.call.method !== 'GET' || /\/(children|search\(.*|drives|items)$|\/sites$/i.test(c.path) ? 2 : 1),
    routes: [
      ...DRIVES.map((on): Route => ({ on: `GET ${on}`, ...READ, run(c) {
        const drive = driveIn(c)
        if (!may(c, drive, null, 'read')) throw refused()
        return base.one(c, driveShown(drive))
      } })),
      { on: 'GET ~/drives', ...READ, run: c => base.list(c, [driveShown(driveIn(c))], { context: 'drives' }) },
      { on: 'GET ~/drive/sharedWithMe', person: OF_ALL.read, app: null, run: c => base.list(c, drives.filter(d => d.owner?.person?.key !== c.person!.key).flatMap(d => d.items).filter(i => !i.gone && i.permissions.some(p => p.person?.key === c.person!.key)).map(i => ({ id: i.id, name: i.name, remoteItem: shown(i, true) }))) },
      ...itemRoutes({ on: 'GET ', ...READ, run(c) {
        const i = item(c, 'read')
        if (c.call.headers['if-none-match'] === etag(i)) return { status: 304 }
        const children = /(^|,)\s*children/i.test(c.query.get('$expand') ?? '')
        return base.one(c, { '@odata.context': `${GRAPH}/v1.0/$metadata#drives('${i.drive.id}')/items/$entity`, ...shown(i), ...(children ? { children: inFolder(i).map(inner => shown(inner)) } : {}), ...(/(^|,)\s*webDavUrl/i.test(c.query.get('$select') ?? '') ? { webDavUrl: webUrl(i) } : {}) })
      } }),
      ...itemRoutes({ on: 'GET /children', ...READ, run(c) {
        const i = item(c, 'read')
        return base.list(c, inFolder(i).sort((a, b) => a.name.localeCompare(b.name)).map(inner => shown(inner)), { usual: 200, context: `drives('${i.drive.id}')/items('${i.id}')/children` })
      } }),
      ...itemRoutes({ on: 'POST /children', ...WRITE, run(c) {
        const folder = item(c, 'write')
        if (folder.bytes) throw files(400, 'invalidRequest', 'A file has no files in it.')
        const { name } = c.body
        if (typeof name !== 'string' || !isRecord(c.body.folder)) throw files(400, 'invalidRequest', "A folder is made with { \"name\": \"…\", \"folder\": {} }.")
        const conflict = conflictIn(c.body['@microsoft.graph.conflictBehavior'], 'fail')
        const there = named(folder, name)
        // "replace" is not there for a folder that has something in it: the one that is there stays
        if (there && conflict !== 'rename') {
          if (conflict === 'replace' && !there.bytes) return { status: 200, body: shown(there) }
          throw taken()
        }
        return { status: 201, body: shown(add(folder, there ? another(folder, name) : name, null, byOf(c))) }
      } }),
      // "a 302 Found response redirecting to a preauthenticated download URL"
      ...itemRoutes({ on: 'GET /content', ...READ, run(c) {
        const i = item(c, 'read')
        if (!i.bytes) throw files(400, 'notSupported', 'A folder has no content.')
        if (i.virus) throw files(403, 'malwareDetected', 'Malware was detected in the requested item.')
        if (c.query.get('format') !== null) throw files(406, 'notSupported', 'The made-up service does not make a file of another format.')
        return { status: 302, headers: { location: base.files.download(siteOfDrive(i.drive), hosted(i)) } }
      } }),
      ...itemRoutes({ on: 'PUT /content', ...WRITE, run(c) {
        if (c.call.body.byteLength > LARGEST) throw files(413, 'invalidRequest', 'This method only supports files up to 250 MB in size.')
        const { item: i, made } = place(c, c.call.body, conflictIn(c.query.get('@microsoft.graph.conflictBehavior'), 'replace'), byOf(c))
        return { status: made ? 201 : 200, body: shown(i) }
      } }),
      ...itemRoutes({ on: 'POST /createUploadSession', ...WRITE, run(c) {
        const { item: there, folder, drive } = locate(c)
        if (!may(c, drive, there ?? folder, 'write')) throw refused()
        // An app in its own name needs Sites.ReadWrite.All for this one
        if (!c.person && !['Sites.ReadWrite.All', 'Sites.Manage.All', 'Sites.FullControl.All', 'Sites.Selected'].some(p => c.permissions.includes(p))) throw refused()
        const wanted = isRecord(c.body.item) ? c.body.item : {}
        const conflict = conflictIn(wanted['@microsoft.graph.conflictBehavior'], 'fail')
        room(drive)
        matches(c, there)
        // The name is looked at when the last part comes, and once at the start
        if (there && conflict === 'fail') throw taken()
        if (there?.locked) throw files(423, 'resourceLocked', 'The resource you are attempting to access is locked.')
        const session = base.files.upload(siteOfDrive(drive), (bytes) => {
          try {
            const { item: i, made } = place({ ...c, call: { ...c.call, headers: {} } }, bytes, conflict, byOf(c))
            return { status: made ? 201 : 200, body: shown(i) }
          } catch (error) {
            if (error instanceof GraphError) return { status: error.status, body: { error: { code: error.code, message: error.message } } }
            throw error
          }
        }, { commit: c.body.deferCommit === true })
        return { status: 200, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#microsoft.graph.uploadSession`, ...session, nextExpectedRanges: ['0-'] } }
      } }),
      ...itemRoutes({ on: 'PATCH ', ...WRITE, run(c) {
        const i = item(c, 'write')
        if (!i.parent) throw files(400, 'invalidRequest', 'The root of a drive cannot be changed.')
        matches(c, i)
        if (i.locked) throw files(423, 'resourceLocked', 'The resource you are attempting to access is locked.')
        const reference = isRecord(c.body.parentReference) ? c.body.parentReference : null
        let folder = i.parent
        if (reference?.id !== undefined) {
          const to = i.drive.items.find(one => one.id === reference.id && !one.gone && !one.bytes)
          if ((reference.driveId !== undefined && reference.driveId !== i.drive.id) || !to) throw files(400, 'invalidRequest', 'Items cannot be moved between Drives using this request.')
          for (let at: Item | null = to; at; at = at.parent) if (at === i) throw files(400, 'invalidRequest', 'A folder cannot be moved into itself.')
          folder = to
        }
        const name = c.body.name === undefined ? i.name : String(c.body.name)
        if (wrongName(name)) throw files(400, 'invalidRequest', 'The provided name cannot contain leading, or trailing, spaces or characters such as " * : < > ? / \\ |.')
        const there = named(folder, name)
        if (there && there !== i) throw taken()
        i.name = name
        i.parent = folder
        if (typeof c.body.description === 'string') i.description = c.body.description
        touched(i, byOf(c))
        return base.one(c, shown(i))
      } }),
      ...itemRoutes({ on: 'DELETE ', ...WRITE, run(c) {
        const i = item(c, 'write')
        if (!i.parent) throw files(400, 'invalidRequest', 'The root of a drive cannot be deleted.')
        matches(c, i)
        remove(i, byOf(c))
        return { status: 204 }
      } }),
      ...itemRoutes({ on: "GET /search(q='{+q}')", person: OF_OWN.read, app: OF_ALL.read, run(c) {
        const start = item(c, 'read')
        // the yes of one site is none for the search
        if (start.drive.site && !OF_ALL.read.some(p => c.permissions.includes(p))) throw refused()
        return base.list(c, found(c, start, c.at.q!.replaceAll("''", "'")).map(i => shown(i, true)), { usual: 200, context: 'Collection(driveItem)' })
      } }),
      ...itemRoutes({ on: 'GET /delta', ...READ, run(c) {
        const root = item(c, 'read')
        const link = (more: Record<string, string>) => `${base.address(c.path)}?${new URLSearchParams(more)}`
        const token = c.query.get('token')
        if (token === 'latest') return { status: 200, body: { value: [], '@odata.deltaLink': link({ token: String(counter) }) } }
        const from = token === null ? 0 : Number(token)
        // "410 Gone … a Location header that contains a new nextLink that starts a fresh delta enumeration from scratch"
        if (Number.isNaN(from) || (token !== null && from < forgotten)) throw new GraphError(410, 'resyncRequired', 'Resync required. Replace any local items with the server\'s version (including deletes).', {}, { location: base.address(c.path) })
        const changed = root.drive.items.filter(i => i.change > from && (token !== null || !i.gone)).sort((a, b) => a.change - b.change)
        const items = token === null ? [root.drive.root, ...changed.filter(i => i.parent)] : changed
        const page = items.slice(0, Math.min(200, c.call.pageSize ?? Infinity))
        const more = page.length < items.length
        return { status: 200, body: { '@odata.context': `${GRAPH}/v1.0/$metadata#Collection(driveItem)`, value: page.map(i => shown(i)), [more ? '@odata.nextLink' : '@odata.deltaLink']: link({ token: String(more ? page.at(-1)!.change : counter) }) } }
      } }),
      // the newest first, with the one of now: https://learn.microsoft.com/en-us/graph/api/driveitem-list-versions
      ...itemRoutes({ on: 'GET /versions', ...READ, run(c) {
        const i = item(c, 'read')
        if (!i.bytes) throw files(400, 'invalidRequest', 'The request is malformed or incorrect.')
        return base.list(c, i.versions.toReversed().map(one => ({ id: one.id, lastModifiedBy: who(one.by), lastModifiedDateTime: one.at, size: one.size })), { usual: 200, context: 'Collection(driveItemVersion)' })
      } }),
      ...itemRoutes({ on: 'GET /permissions', ...READ, run: c => base.list(c, item(c, 'read').permissions.map(permissionShown), { context: 'permissions' }) }),
      ...itemRoutes({ on: 'DELETE /permissions/{permission}', ...WRITE, run(c) {
        const i = item(c, 'write')
        if (!i.permissions.some(p => p.id === c.at.permission)) throw missing()
        i.permissions = i.permissions.filter(p => p.id !== c.at.permission)
        return { status: 204 }
      } }),
      ...itemRoutes({ on: 'POST /createLink', ...WRITE, run(c) {
        const i = item(c, 'write')
        const { type, scope = 'organization' } = c.body
        if (type !== 'view' && type !== 'edit') throw files(400, 'invalidRequest', "'type' is view or edit.")
        if (!['anonymous', 'organization', 'users'].includes(String(scope))) throw files(400, 'invalidRequest', "'scope' is anonymous, organization or users.")
        // "Anonymous link support may be disabled by an administrator"
        if (scope === 'anonymous' && !open.anonymous) throw files(403, 'accessDenied', 'The sharing policy of the organization does not allow a link for anyone.')
        const there = i.permissions.find(p => p.link?.type === type && p.link.scope === scope)
        const made: Permission = there ?? { id: randomUUID(), roles: [type === 'edit' ? 'write' : 'read'], person: null, address: null, link: { type, scope: String(scope), url: `https://${i.drive.site ? FILE_HOSTS[1] : FILE_HOSTS[0]}/:${i.bytes ? 'b' : 'f'}:/${i.drive.site ? 's' : 'g'}${siteOfDrive(i.drive).replace(/^\/sites/, '')}/${randomBytes(24).toString('base64url')}` } }
        if (!there) i.permissions.push(made)
        return { status: there ? 200 : 201, body: permissionShown(made) }
      } }),
      ...itemRoutes({ on: 'POST /invite', ...WRITE, run(c) {
        const i = item(c, 'write')
        const { recipients, roles, message = '', sendInvitation = false, requireSignIn = true } = c.body
        if (!Array.isArray(recipients) || recipients.length === 0 || !Array.isArray(roles) || roles.some(role => role !== 'read' && role !== 'write')) throw files(400, 'invalidRequest', "'recipients' and 'roles' (read or write) are required.")
        if (String(message).length > 2000) throw files(400, 'invalidRequest', 'The message has at most 2,000 characters.')
        const value = recipients.map((entry: unknown) => {
          const address = isRecord(entry) ? String(entry.email ?? entry.alias ?? ownerOf(entry.objectId)?.mail ?? '') : ''
          const owner = ownerOf(address)
          const failed = (code: string, text: string) => ({ invitation: { email: address, signInRequired: requireSignIn }, error: { code, message: text } })
          if (!/^\S+@\S+$/.test(address) || (inside(address) && !owner)) return failed('invalidRequest', 'The recipient was not found.')
          if (!inside(address) && !open.outside) return failed('accessDenied', 'The sharing policy of the organization does not allow sharing with people outside.')
          const made: Permission = { id: randomUUID(), roles: roles as Permission['roles'], person: owner?.person ?? null, address, link: null }
          i.permissions = [...i.permissions.filter(p => p.address !== address), made]
          if (sendInvitation === true && owner) mail.arrive(owner, { subject: `${c.person?.name ?? 'Nexgile'} shared "${i.name}" with you`, from: { name: c.person?.name ?? 'SharePoint Online', address: c.person?.email ?? `no-reply@${DEV_ENTRA.domain}` }, body: { contentType: 'text', content: `${String(message)}\r\n\r\n${webUrl(i)}` } })
          return permissionShown(made)
        })
        const wrong = value.filter(entry => 'error' in entry).length
        if (wrong === value.length) {
          const [first] = value as { error: { code: string; message: string } }[]
          throw files(first!.error.code === 'accessDenied' ? 403 : 400, first!.error.code, first!.error.message)
        }
        return { status: wrong > 0 ? 207 : 200, body: { value } }
      } }),
      // A link that somebody sent: `u!` and the address in base64url
      { on: 'GET /shares/{share}/driveItem', person: OF_ALL.read, app: OF_ALL.read, run: c => base.one(c, shown(byLink(c))) },
      { on: 'GET /shares/{share}/driveItem/content', person: OF_ALL.read, app: OF_ALL.read, run(c) {
        const i = byLink(c)
        return { status: 302, headers: { location: base.files.download(siteOfDrive(i.drive), hosted(i)) } }
      } },
      { on: 'GET /sites', person: EVERY_SITE, app: OF_ALL.read, run(c) {
        const text = (c.query.get('search') ?? c.query.get('$search') ?? '').toLowerCase()
        if (text === '') throw files(400, 'invalidRequest', "'search' is required: ?search=finance, or * for all.")
        return base.list(c, sites.filter(s => (text === '*' || `${s.name} ${s.key}`.toLowerCase().includes(text)) && (!c.person || inSite(s, c.person, 'read'))).map(siteShown), { context: 'sites', done: ['$search'] })
      } },
      ...['/sites/{site}', '/sites/{site}:/{*place}', '/sites/{site}:/{*place}:'].map((on): Route => ({ on: `GET ${on}`, ...SITE, run: c => base.one(c, siteShown(site(c, 'read'))) })),
      ...['/sites/{site}/drives', '/sites/{site}:/{*place}:/drives'].map((on): Route => ({ on: `GET ${on}`, ...SITE, run: c => base.list(c, site(c, 'read').drives.map(driveShown), { context: 'drives' }) })),
    ],
    commands: {
      file: {
        takes: '`{ in: "mia" \\| "Finance" \\| "Finance/Contracts", path: "Invoices/4711.pdf", text? or base64?, by?: "adam", virus? }` a person puts a file into a OneDrive or a site, or changes it',
        run(input) {
          onlyFields(input, 'in', 'path', 'text', 'base64', 'by', 'virus')
          const { item: made, ...where } = put(input, typeof input.base64 === 'string' ? Buffer.from(input.base64, 'base64') : Buffer.from(textIn(input, 'text', '')))
          made.virus = input.virus === true
          return where
        },
      },
      open: {
        takes: '`{ in, path, on?: false }` somebody has the file open and it is locked: a change gets 423. on: false closes it',
        run(input) {
          onlyFields(input, 'in', 'path', 'on')
          let at: Item | undefined = driveNamed(input).root
          for (const name of textIn(input, 'path').split('/')) at = at && named(at, name)
          if (!at) throw new BadCommand('there is no such file')
          at.locked = input.on !== false
          return { locked: at.locked }
        },
      },
      sharepoint: {
        takes: '`{ full?: "mia" \\| "Finance", links_for_anyone?, people_from_outside?, search_after?: 30, forget_changes?: true }` a drive without room (507), what the administrator allows for sharing, after how many seconds a new file is found by a search, and tokens of `delta` that are too old (410)',
        run(input) {
          onlyFields(input, 'full', 'links_for_anyone', 'people_from_outside', 'search_after', 'forget_changes')
          if (input.full !== undefined) driveNamed({ in: input.full }).full = true
          if (typeof input.links_for_anyone === 'boolean') open.anonymous = input.links_for_anyone
          if (typeof input.people_from_outside === 'boolean') open.outside = input.people_from_outside
          if (typeof input.search_after === 'number') searchAfter = input.search_after
          if (input.forget_changes === true) forgotten = ++counter
          return { ...open, search_after: searchAfter }
        },
      },
      site: {
        takes: '`{ site: "Finance", app?: "read" \\| "write" \\| null, members?: ["mia"], visitors?: ["victor"] }` what a site gives an app with `Sites.Selected`, and who is in it',
        run(input) {
          onlyFields(input, 'site', 'app', 'members', 'visitors')
          const found = sites.find(s => s.name === input.site || s.key === input.site)
          if (!found) throw new BadCommand(`there is no site ${JSON.stringify(input.site)}: there is ${sites.map(s => s.name).join(', ')}`)
          if (input.app !== undefined) {
            if (![null, 'read', 'write'].includes(input.app as null)) throw new BadCommand('app is read, write or null')
            found.app = input.app as Site['app']
          }
          if (Array.isArray(input.members)) found.members = input.members.map(p => personOf(p).key)
          if (Array.isArray(input.visitors)) found.visitors = input.visitors.map(p => personOf(p).key)
          return { id: found.id, app: found.app, members: found.members, visitors: found.visitors }
        },
      },
    },
    state: () => ({
      drives: Object.fromEntries(drives.filter(d => d.items.some(i => i.parent && !i.gone)).map(d => [d.owner?.person?.key ?? (d.name === 'Documents' ? d.site!.name : `${d.site!.name}/${d.name}`), { id: d.id, items: d.items.filter(i => i.parent && !i.gone).map(i => ({ id: i.id, path: decodeURIComponent(pathOf(i)).slice(1), size: i.bytes?.byteLength ?? null, version: i.version, by: i.modifiedBy.person?.key ?? 'app', ...(i.bytes ? { sha256: createHash('sha256').update(i.bytes).digest('hex') } : {}), locked: i.locked, shared: i.permissions.map(p => ({ with: p.person?.key ?? p.address ?? p.link?.scope, roles: p.roles })) })) }])),
      sites: sites.map(s => ({ name: s.name, id: s.id, members: s.members, visitors: s.visitors, app: s.app })),
    }),
    reset,
  }

  function driveNamed(input: Input): Drive {
    const [asked, library] = textIn(input, 'in').split('/') as [string, string | undefined]
    const found = sites.find(s => s.name.toLowerCase() === asked.toLowerCase())
    const drive = found ? found.drives.find(d => d.name === (library ?? 'Documents')) : drives.find(d => d.owner?.person?.key === asked)
    if (!drive) throw new BadCommand(`in is a person, or a site with its library: ${sites.flatMap(s => s.drives.map(d => (d.name === 'Documents' ? s.name : `${s.name}/${d.name}`))).join(', ')}`)
    return drive
  }
  function byLink(c: GraphCall): Item {
    const text = c.at.share!.startsWith('u!') ? Buffer.from(c.at.share!.slice(2), 'base64url').toString('utf8') : ''
    for (const drive of drives) {
      for (const i of drive.items) {
        if (i.gone) continue
        const link = i.permissions.find(p => p.link?.url === text)?.link
        if (link && (link.scope !== 'users' || may(c, drive, i, 'read'))) {
          // A guest is not somebody of the organization
          if (link.scope === 'organization' && c.person?.outside) throw refused()
          return i
        }
        if (webUrl(i) === text) {
          if (!may(c, drive, i, 'read')) throw refused()
          return i
        }
      }
    }
    throw files(404, 'itemNotFound', 'The sharing link no longer exists, or you do not have permission to access it.')
  }
}

export const FILES_FOLLOWS = [`${DOCS}/api/resources/driveitem`, `${DOCS}/api/driveitem-put-content`, `${DOCS}/api/driveitem-createuploadsession`, `${DOCS}/api/driveitem-invite`, `${DOCS}/api/driveitem-createlink`, `${DOCS}/api/driveitem-delta`, `${DOCS}/api/driveitem-list-versions`, `${DOCS}/permissions-selected-overview`, 'https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online']
export const FILES_REFUSALS: readonly Refusal[] = [
  { what: 'A file of more than 250 MB in one call', answer: '413', document: 'https://learn.microsoft.com/en-us/graph/api/driveitem-put-content' },
  { what: 'A site that did not say yes to an app with `Sites.Selected`, in its own name or for a person who is in the site; a search with that right', answer: '403 accessDenied', document: `${DOCS}/permissions-selected-overview` },
  { what: 'A file that somebody did not share, whatever right the app has in the name of a person', answer: '403 accessDenied', document: `${DOCS}/auth/auth-concepts` },
  { what: 'A name that is there already', answer: '409 nameAlreadyExists, or another name with `rename`', document: `${DOCS}/api/driveitem-createuploadsession` },
  { what: 'A change with an old ETag', answer: '412 resourceModified', document: `${DOCS}/api/driveitem-update` },
  { what: 'A file that somebody has open and locked', answer: '423 resourceLocked', document: `${DOCS}/errors` },
  { what: 'A drive without room', answer: '507 quotaLimitReached', document: `${DOCS}/errors` },
  { what: 'A link for anyone, or somebody from outside, when the administrator does not allow it', answer: '403 accessDenied', document: `${DOCS}/api/driveitem-createlink` },
  { what: 'A token of `delta` that is too old', answer: '410 resyncRequired', document: `${DOCS}/api/driveitem-delta` },
  { what: 'A part of an upload that is no multiple of 320 KiB, out of order, or with an Authorization header', answer: '400, 416, 401', document: `${DOCS}/api/driveitem-createuploadsession` },
  { what: 'More than 1,250 resource units in a minute for one app', answer: '429 with Retry-After', document: 'https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online#application-throttling' },
]
export type { Answer }
