/**
 * SharePoint's own interface in the made-up Microsoft 365 (ACT-3, #2137): what Microsoft Graph does not do. It lies below the address of each site, and
 * it takes a token for that address and not one of Graph.
 *
 * - https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-to-know-the-sharepoint-rest-service
 * - https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-lists-and-list-items-with-rest
 * - https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-folders-and-files-with-rest
 * - https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface
 */
import { isRecord, jsonOf, PEOPLE, uuidOf, type Answer, type AppCall, type Around, type Person, type Refusal } from '../core.ts'
import { FILE_HOSTS, tokenOf, type Entra } from './entra.ts'
import type { Drive, FilesArea, Item, Site } from './files.ts'
import type { Entry, List, ListsArea } from './lists.ts'
import { BadQuery, filterOf, ordersOf, sorted } from './odata.ts'
import type { PagesArea } from './pages.ts'
import { COMPANY, type Need, type Place, type Principal } from './site-rights.ts'

type Json = Record<string, unknown>
class SpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
const denied = () => new SpError(403, '-2147024891, System.UnauthorizedAccessException', 'Access is denied. (Exception from HRESULT: 0x80070005 (E_ACCESSDENIED))')
const missing = (what: string) => new SpError(404, '-2146232832, Microsoft.SharePoint.SPException', what)
const wrong = (what: string) => new SpError(400, '-1, Microsoft.SharePoint.Client.InvalidClientQueryException', what)
const failed = (what: string) => new SpError(500, '-2146232832, Microsoft.SharePoint.SPException', what)

/** https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/add-in-permissions-in-sharepoint: a larger right holds the smaller ones. */
const SCOPES: readonly [Need, string][] = [['read', 'SharePoint:AllSites.Read'], ['write', 'SharePoint:AllSites.Write'], ['manage', 'SharePoint:AllSites.Manage'], ['own', 'SharePoint:AllSites.FullControl']]
const OF_APP: Record<Need, 'read' | 'write' | 'manage' | 'fullcontrol'> = { read: 'read', write: 'write', manage: 'manage', own: 'fullcontrol' }
const GAVE = ['read', 'write', 'manage', 'fullcontrol']
/** So many entries has a page when nobody says it. */
const PAGE = 100
const MOST = 5_000

interface Call { site: Site; rest: string; call: AppCall; person: Person | null; scopes: readonly string[]; body: Json; method: string }

export function createSharepoint(around: Around, entra: Entra, files: () => FilesArea, lists: () => ListsArea, pages: () => PagesArea) {
  const rights = () => files().rights

  // ── Who asks, and how an answer looks ─────────────────────────────────────────────

  function whoAsks(call: AppCall): { person: Person | null; scopes: readonly string[] } {
    const token = tokenOf(call)
    const found = token === null ? 'missing' : entra.grants.look(token)
    if (typeof found === 'string') throw new SpError(401, '', found === 'expired' ? 'The token is expired.' : 'Invalid issuer or signature.')
    if (found.grant.audience !== `https://${call.host}`) throw new SpError(401, '', 'Invalid audience URI.')
    // "app-only … Access Denied" with a secret: https://learn.microsoft.com/en-us/sharepoint/dev/solution-guidance/security-apponly-azuread
    if (found.grant.person === null && found.grant.proof !== 'certificate') throw new SpError(401, '', 'Unsupported app only token.')
    return { person: found.grant.person, scopes: found.grant.scopes }
  }
  function may({ site, person, scopes }: Call, need: Need, place: Place): boolean {
    const at = SCOPES.findIndex(([one]) => one === need)
    if (person) return SCOPES.slice(at).some(([, scope]) => scopes.includes(scope)) && rights().may(place, person.key, need)
    if (scopes.includes('SharePoint:Sites.FullControl.All') || (need !== 'own' && scopes.includes('SharePoint:Sites.Manage.All'))) return true
    const { app } = site.above ?? site
    return scopes.includes('SharePoint:Sites.Selected') && app !== null && GAVE.indexOf(app) >= GAVE.indexOf(OF_APP[need])
  }
  const must = (c: Call, need: Need, place: Place = files().placeOf(c.site)): void => {
    if (!may(c, need, place)) throw denied()
  }

  /** Only what `$select` names, and what lies behind another thing only with `$expand`: https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/use-odata-query-operations-in-sharepoint-rest-requests */
  function picked(item: Json, selects: readonly string[] | null, expands: readonly string[]): Json {
    if (item['odata.null'] === true) return item
    const unknown = selects?.find(name => name !== '*' && !(name.split('/')[0]! in item))
    if (unknown !== undefined) throw wrong(`The query to field '${unknown.slice(0, 60)}' is not valid. The field or property does not exist.`)
    const below = (all: readonly string[], key: string) => all.filter(name => name.startsWith(`${key}/`)).map(name => name.slice(key.length + 1))
    return Object.fromEntries(Object.entries(item).flatMap(([key, value]): [string, unknown][] => {
      const isNamed = selects === null || selects.some(name => name === key || name === '*' || name.startsWith(`${key}/`))
      if (typeof value !== 'object' || value === null) return isNamed ? [[key, value]] : []
      if (!isNamed || !expands.some(name => name === key || name.startsWith(`${key}/`))) return []
      const inner = below(selects ?? [], key)
      const each = (one: unknown) => (isRecord(one) ? picked(one, inner.length > 0 ? inner : null, below(expands, key)) : one)
      return [[key, Array.isArray(value) ? value.map(each) : each(value)]]
    }))
  }
  const namesIn = (c: Call, name: string): string[] => (c.call.query.get(name) ?? '').split(',').map(part => part.trim()).filter(part => part !== '')
  const one = (c: Call, item: Json): Answer => {
    const selects = namesIn(c, '$select')
    return { status: 200, body: picked(item, selects.length > 0 ? selects : null, namesIn(c, '$expand')) }
  }
  function many(c: Call, items: readonly Json[]): Answer {
    const { query } = c.call
    let left = [...items]
    if (query.get('$filter')) left = left.filter(filterOf(query.get('$filter')!))
    if (query.get('$orderby')) left = sorted(left, ordersOf(query.get('$orderby')!))
    const top = Number(query.get('$top') ?? PAGE)
    if (!Number.isInteger(top) || top < 1) throw wrong('The query option $top is a number above 0.')
    const size = Math.min(top, MOST, c.call.pageSize ?? Infinity)
    const from = Number(/^Paged=TRUE&p_ID=(\d+)$/.exec(query.get('$skiptoken') ?? '')?.[1] ?? 0)
    const page = left.slice(from, from + size)
    const next = new URLSearchParams(query)
    next.set('$skiptoken', `Paged=TRUE&p_ID=${from + size}`)
    const selects = namesIn(c, '$select')
    return {
      status: 200,
      body: {
        ...(from + size < left.length ? { 'odata.nextLink': `${around.at(c.call.host)}${c.call.path}?${next}` } : {}),
        value: page.map(item => picked(item, selects.length > 0 ? selects : null, namesIn(c, '$expand'))),
      },
    }
  }

  // ── Things ────────────────────────────────────────────────────────────────────────

  const serverPath = (site: Site) => `/sites/${site.key}`
  const user = (one: Principal): Json => ({ Id: one.Id, Title: one.Title, LoginName: one.LoginName, Email: one.Email, PrincipalType: one.PrincipalType, ...(one.PrincipalType === 8 ? {} : { UserPrincipalName: one.UserPrincipalName, IsSiteAdmin: false }) })
  const personAs = (key: string): Json => user(COMPANY.find(one => PEOPLE[one.Id - 10]?.key === key)!)
  const group = (one: Principal): Json => ({ ...user(one), OwnerTitle: '', Users: one.people().map(personAs) })
  const numberOf = (person: Person | null): number => (person ? PEOPLE.indexOf(person) + 10 : 1073741822)
  const web = (site: Site, c: Call): Json => ({
    Id: site.id.split(',')[2], Title: site.name, Description: site.about, Url: `https://${FILE_HOSTS[1]}${serverPath(site)}`, ServerRelativeUrl: serverPath(site), Language: 1033, Created: site.created, WebTemplate: 'STS', HasUniqueRoleAssignments: rights().isOwn(files().placeOf(site)),
    Author: { Id: numberOf(site.createdBy) }, CurrentUser: { Id: numberOf(c.person) },
  })
  const pathOfList = (list: List): string => (list.drive ? files().pathOf(list.drive.root) : `${serverPath(list.site)}/Lists/${list.leaf}`)
  const listAs = (list: List): Json => ({
    Id: list.id, Title: list.name, Description: list.about, ItemCount: list.entries.length, Hidden: false, BaseTemplate: list.drive ? 101 : 100, EnableVersioning: list.keepsVersions, EnableAttachments: list.takesFiles, HasUniqueRoleAssignments: rights().isOwn(lists().placeOf(list)),
    Created: list.created, RootFolder: { Name: list.leaf, ServerRelativeUrl: pathOfList(list), ItemCount: list.entries.filter(e => e.folder === '').length },
  })
  const hung = (list: List, entry: Entry) => entry.files.map(file => ({ FileName: file.name, FileNameAsPath: { DecodedUrl: file.name }, ServerRelativeUrl: `${pathOfList(list)}/Attachments/${entry.id}/${file.name}` }))
  const entryAs = (list: List, entry: Entry): Json => ({
    Id: Number(entry.id), ID: Number(entry.id), Title: entry.fields.Title ?? null, Created: entry.created, Modified: entry.modified, Attachments: entry.files.length > 0, FileSystemObjectType: entry.isFolder ? 1 : 0, HasUniqueRoleAssignments: rights().isOwn(lists().placeOf(list, entry)),
    AttachmentFiles: hung(list, entry),
  })
  function listFrom(c: Call, id: string): List {
    const found = lists().find(c.site, id)
    if (!found) throw missing('List does not exist. The page you selected contains a list that does not exist. It may have been deleted by another user.')
    return found
  }
  function entryFrom(list: List, id: string): Entry {
    const found = list.entries.find(e => e.id === id)
    if (!found) throw missing('Item does not exist. It may have been deleted by another user.')
    return found
  }

  // ── What a call does ──────────────────────────────────────────────────────────────

  /** What has rights: the site, a list, or an entry of a list. `rest` begins with "/". */
  function ofRights(c: Call, place: Place, rest: string): Answer | null {
    if (rest === '/roleassignments' && c.method === 'GET') {
      // "Enumerate Permissions" is in "Full Control" alone
      must(c, 'own', place)
      const byWhom = new Map<number, number[]>()
      for (const { principal, level } of rights().of(place)) byWhom.set(principal, [...(byWhom.get(principal) ?? []), level])
      return many(c, [...byWhom].map(([principal, levels]) => {
        const its = rights().principal(c.site, principal)!
        return { PrincipalId: principal, Member: its.PrincipalType === 8 ? group(its) : user(its), RoleDefinitionBindings: levels.map(id => ({ ...rights().levels(c.site).find(one => one.Id === id)! })) }
      }))
    }
    const change = /^\/(breakroleinheritance\(copyRoleAssignments=(true|false),clearSubscopes=(?:true|false)\)|resetroleinheritance|roleassignments\/(add|remove)roleassignment\(principalid=(-?\d+),roledefid=(\d+)\))$/i.exec(rest)
    if (!change) return null
    if (c.method !== 'POST') throw wrong('This address takes POST.')
    must(c, 'own', place)
    const [, what, copies, add, principal, level] = change
    if (copies !== undefined) rights().end(place, copies === 'true', c.person ? numberOf(c.person) : null)
    else if (/^reset/i.test(what!)) rights().inherit(place)
    else {
      if (!rights().isOwn(place)) throw failed('You cannot change the permissions of an object that inherits its permissions.')
      if (!rights().principal(c.site, Number(principal))) throw missing('Can not find the principal with id: ' + principal!)
      if (!rights().levels(c.site).some(one => one.Id === Number(level))) throw missing('Can not find the role definition.')
      if (add === 'add') rights().add(place, Number(principal), Number(level))
      else rights().remove(place, Number(principal), Number(level))
    }
    return { status: 200, body: { 'odata.null': true } }
  }

  function ofList(c: Call, list: List, rest: string): Answer {
    const place = lists().placeOf(list)
    const { site } = c
    if (rest === '' && c.method === 'GET') {
      must(c, 'read', place)
      return one(c, listAs(list))
    }
    if (rest === '' && c.method === 'MERGE') {
      if (c.call.headers['if-match'] === undefined) throw new SpError(412, '-1, Microsoft.SharePoint.Client.InvalidClientQueryException', 'The IF-MATCH header is missing.')
      must(c, 'manage', place)
      const { Title, Description, EnableVersioning, EnableAttachments, ...more } = c.body
      if (Object.keys(more).some(name => !name.startsWith('__') && !name.startsWith('odata'))) throw wrong(`The property '${Object.keys(more)[0]!.slice(0, 60)}' cannot be changed here.`)
      if (typeof Title === 'string') {
        if (lists().of(site).some(one => one.id !== list.id && one.name.toLowerCase() === Title.toLowerCase())) throw failed('A list, survey, discussion board, or document library with the specified title already exists in this Web site. Please choose another title.')
        list.name = Title
      }
      if (typeof Description === 'string') list.about = Description
      if (typeof EnableVersioning === 'boolean') list.keepsVersions = EnableVersioning
      if (typeof EnableAttachments === 'boolean') {
        list.takesFiles = EnableAttachments
        if (!EnableAttachments) for (const entry of list.entries) entry.files = []
      }
      return { status: 204 }
    }
    if (/^\/recycle(\(\))?$/i.test(rest) && c.method === 'POST') {
      must(c, 'manage', place)
      const back = lists().takeOut(list)
      return { status: 200, body: { value: files().throwAway(site, { name: list.leaf, title: list.name, folder: pathOfList(list).split('/').slice(1, -1).join('/'), type: 4, size: 0, by: c.person, back }) } }
    }
    if (rest === '/items' && c.method === 'GET') {
      must(c, 'read', place)
      return many(c, list.entries.map(entry => entryAs(list, entry)))
    }
    const [, id, more = ''] = /^\/items\((\d+)\)(\/.*)?$/.exec(rest) ?? []
    if (id !== undefined) return ofEntry(c, list, entryFrom(list, id), more)
    const answer = ofRights(c, place, rest)
    if (answer) return answer
    throw missing(`Cannot find resource for the request ${rest.slice(0, 80)}.`)
  }
  function ofEntry(c: Call, list: List, entry: Entry, rest: string): Answer {
    const place = lists().placeOf(list, entry)
    if (rest === '' && c.method === 'GET') {
      must(c, 'read', place)
      return one(c, entryAs(list, entry))
    }
    if (rest === '/AttachmentFiles' && c.method === 'GET') {
      must(c, 'read', place)
      return many(c, hung(list, entry))
    }
    const [, added] = /^\/AttachmentFiles\/addUsingPath\(decodedUrl='([\s\S]*)'\)$/i.exec(rest) ?? []
    if (added !== undefined && c.method === 'POST') {
      must(c, 'write', place)
      const name = added.replaceAll("''", "'")
      if (!list.takesFiles) throw failed('Attachments are not enabled for this list.')
      if (/["*:<>?/\\|]/.test(name) || name === '') throw failed('The file name you specified is not valid or too long. Specify a different file name.')
      if (entry.files.some(file => file.name.toLowerCase() === name.toLowerCase())) throw failed('The specified name is already in use. The document or folder name was not changed.')
      entry.files.push({ name, type: 'application/octet-stream', bytes: c.call.body })
      lists().touched(list, entry, c.person)
      return { status: 200, body: { FileName: name, ServerRelativeUrl: `${pathOfList(list)}/Attachments/${entry.id}/${name}` } }
    }
    const [, gone] = /^\/AttachmentFiles\/getByFileNameAsPath\(decodedUrl='([\s\S]*)'\)\/recycleObject\(\)$/i.exec(rest) ?? []
    if (gone !== undefined && c.method === 'POST') {
      must(c, 'write', place)
      const file = entry.files.find(one => one.name.toLowerCase() === gone.replaceAll("''", "'").toLowerCase())
      if (!file) throw missing('The attachment does not exist.')
      entry.files = entry.files.filter(one => one !== file)
      lists().touched(list, entry, c.person)
      files().throwAway(c.site, {
        name: file.name, title: file.name, folder: `${pathOfList(list)}/Attachments/${entry.id}`.slice(1), type: 7, size: file.bytes.byteLength, by: c.person,
        back() {
          if (!list.entries.includes(entry)) return 'The item to which it belongs does not exist any more.'
          if (entry.files.some(one => one.name.toLowerCase() === file.name.toLowerCase())) return `A file or folder with the name ${file.name} already exists.`
          entry.files.push(file)
          return null
        },
      })
      return { status: 200, body: { 'odata.null': true } }
    }
    const answer = ofRights(c, place, rest)
    if (answer) return answer
    throw missing(`Cannot find resource for the request ${rest.slice(0, 80)}.`)
  }

  function ofBin(c: Call, rest: string): Answer {
    const { site } = c
    must(c, 'write')
    const top = site.above ?? site
    // who looks after the site sees everything, and everybody else what they have thrown away
    const isTheirs = (by: Person | null) => c.person === null || rights().may(files().placeOf(top), c.person.key, 'own') || by?.key === c.person.key
    const all = top.bin.filter(one => isTheirs(one.by))
    if (rest === '' && c.method === 'GET') {
      return many(c, all.map(one => ({ Id: one.id, LeafName: one.name, Title: one.title, DirName: one.folder, ItemType: one.type, ItemState: 1, Size: String(one.size), DeletedDate: one.at, DeletedByName: one.by?.name ?? 'SharePoint App', DeletedByEmail: one.by?.email ?? '' })))
    }
    const [, id] = /^\('([\da-f-]+)'\)\/restore\(\)$/i.exec(rest) ?? []
    if (id === undefined || c.method !== 'POST') throw missing('Cannot find resource for the request RecycleBin.')
    const found = all.find(one => one.id === id.toLowerCase())
    if (!found) throw missing('Value does not fall within the expected range.')
    const why = found.back()
    if (why !== null) throw failed(why)
    top.bin = top.bin.filter(one => one !== found)
    return { status: 200, body: { 'odata.null': true } }
  }

  /** The folders right below this one, of a library or of a list. */
  function ofFolder(c: Call, path: string): Answer {
    const lower = path.toLowerCase().replace(/\/$/, '')
    const list = lists().of(c.site).find(one => lower === pathOfList(one).toLowerCase() || lower.startsWith(`${pathOfList(one).toLowerCase()}/`))
    if (!list) throw missing('File Not Found.')
    must(c, 'read', lists().placeOf(list))
    const inner = path.slice(pathOfList(list).length + 1).replace(/\/$/, '')
    const folder = (name: string, at: string, count: number, changed: string, id: number | null): Json => ({ Name: name, ServerRelativeUrl: at, ItemCount: count, TimeLastModified: changed, ListItemAllFields: id === null ? { 'odata.null': true } : { Id: id } })
    if (list.drive) {
      const at = inner.split('/').filter(part => part !== '').reduce<Item | undefined>((item, name) => item && files().inFolder(item, c.person).find(one => one.name.toLowerCase() === name.toLowerCase()), list.drive.root)
      if (!at || at.bytes) throw missing('File Not Found.')
      return many(c, files().inFolder(at, c.person).filter(one => !one.bytes).map(one => folder(one.name, files().pathOf(one), files().inFolder(one, c.person).length, one.modified, one.entry)))
    }
    const pathOfEntry = (e: Entry) => [e.folder, String(e.fields.Title ?? '')].filter(part => part !== '').join('/')
    if (inner !== '' && !list.entries.some(e => e.isFolder && pathOfEntry(e).toLowerCase() === inner.toLowerCase())) throw missing('File Not Found.')
    const below = list.entries.filter(e => e.isFolder && e.folder.toLowerCase() === inner.toLowerCase())
    return many(c, [
      ...(inner === '' ? [folder('Attachments', `${pathOfList(list)}/Attachments`, 0, list.created, null)] : []),
      ...below.map(e => folder(String(e.fields.Title), `${pathOfList(list)}/${pathOfEntry(e)}`, list.entries.filter(one => one.folder.toLowerCase() === pathOfEntry(e).toLowerCase()).length, e.modified, Number(e.id))),
    ])
  }

  function ofFile(c: Call, path: string, rest: string): Answer {
    const page = pages().at(path)
    if (/^\/Unpublish\(comment='[^']*'\)$/i.test(rest) && c.method === 'POST') {
      must(c, 'write')
      if (!page) throw missing('File Not Found.')
      if (page.shown === null || page.version[1] !== 0) throw failed('The file is not published.')
      if (page.isOut && page.out?.key !== c.person?.key) throw new SpError(423, '-2147018894, Microsoft.SharePoint.SPFileLockException', `The file "${path}" is checked out for editing by ${page.out?.email ?? 'SharePoint App'}.`)
      pages().unpublish(page, c.person)
      return { status: 200, body: { 'odata.null': true } }
    }
    if (rest === '/$value' && c.method === 'GET') {
      for (const list of lists().of(c.site)) {
        for (const entry of list.entries) {
          const file = entry.files.find(one => `${pathOfList(list)}/Attachments/${entry.id}/${one.name}`.toLowerCase() === path.toLowerCase())
          if (!file) continue
          must(c, 'read', lists().placeOf(list, entry))
          return { status: 200, headers: { 'content-type': file.type }, body: file.bytes }
        }
      }
      throw missing('File Not Found.')
    }
    throw missing(`Cannot find resource for the request ${rest.slice(0, 80)}.`)
  }

  const PICKER = '/SP.UI.ApplicationPages.ClientPeoplePickerWebServiceInterface.clientPeoplePickerResolveUser'
  /** https://learn.microsoft.com/en-us/previous-versions/office/sharepoint-csom/dn551453(v=office.15): the answer is a text with JSON in it. */
  function resolved(c: Call): Answer {
    must(c, 'read')
    const asked = isRecord(c.body.queryParams) ? String(c.body.queryParams.QueryString ?? '') : ''
    const found = COMPANY.find(one => [one.Email, one.UserPrincipalName, one.Title].some(name => name?.toLowerCase() === asked.toLowerCase()))
    const text = found
      ? { Key: found.LoginName, DisplayText: found.Title, IsResolved: true, Description: found.Email, EntityType: found.group ? 'FormsRole' : 'User', EntityData: { Email: found.Email, PrincipalType: found.group ? 'SecurityGroup' : 'User' }, MultipleMatches: [] }
      : { Key: asked, DisplayText: asked, IsResolved: false, Description: asked, EntityType: '', EntityData: {}, MultipleMatches: [] }
    return { status: 200, body: { value: JSON.stringify(text) } }
  }

  function ofWeb(c: Call): Answer {
    const { site, rest, method } = c
    const place = files().placeOf(site)
    if (rest === PICKER && method === 'POST') return resolved(c)
    if (!/^\/web(?=\/|$)/i.test(rest)) throw missing(`Cannot find resource for the request ${rest.slice(1, 60)}.`)
    const more = rest.slice('/web'.length)
    if (more === '' && method === 'GET') {
      must(c, 'read')
      return one(c, web(site, c))
    }
    if (/^\/ParentWeb$/i.test(more) && method === 'GET') {
      must(c, 'read')
      return site.above ? one(c, { ServerRelativeUrl: serverPath(site.above), Title: site.above.name, Id: site.above.id.split(',')[2] }) : { status: 200, body: { 'odata.null': true } }
    }
    if (/^\/webinfos\/add$/i.test(more) && method === 'POST') {
      must(c, 'own')
      const { Url, Title, Description = '', WebTemplate, UseUniquePermissions } = isRecord(c.body.parameters) ? c.body.parameters : {}
      if (typeof Url !== 'string' || typeof Title !== 'string' || typeof WebTemplate !== 'string' || typeof UseUniquePermissions !== 'boolean') throw wrong('The parameters of a new site are Url, Title, Language, WebTemplate and UseUniquePermissions.')
      if (!/^[\w-]+$/.test(Url)) throw failed('The Web site address contains invalid characters.')
      if (files().sites().some(one => one.key.toLowerCase() === `${site.key}/${Url}`.toLowerCase())) throw failed(`The Web site address "${serverPath(site)}/${Url}" is already in use.`)
      const made = files().below(site, Url, Title, String(Description), c.person)
      return { status: 200, body: { Id: made.id.split(',')[2], Title, Description, ServerRelativeUrl: serverPath(made), WebTemplate: 'STS' } }
    }
    if (/^\/deleteobject\(\)$/i.test(more) && method === 'POST') {
      must(c, 'own')
      if (!site.above) throw failed('The top-level site cannot be deleted like this.')
      if (files().sites().some(one => one.above === site)) throw failed(`Error deleting Web site "${serverPath(site)}". Sites that have subsites or certain apps cannot be deleted.`)
      const drives: Drive[] = files().drives().filter(d => d.site === site)
      const { above } = site
      files().forget(site)
      files().throwAway(above, { name: site.key.split('/').at(-1)!, title: site.name, folder: serverPath(above).slice(1), type: 10, size: 0, by: c.person, back: () => { files().bringBack(site, drives); return null } })
      return { status: 200, body: { 'odata.null': true } }
    }
    if (/^\/lists$/i.test(more) && method === 'GET') {
      must(c, 'read')
      return many(c, lists().of(site).map(listAs))
    }
    const [, id, ofIt = ''] = /^\/lists\(guid'([\da-f-]{36})'\)(\/[\s\S]*)?$/i.exec(more) ?? []
    if (id !== undefined) return ofList(c, listFrom(c, id), ofIt)
    if (/^\/roledefinitions$/i.test(more) && method === 'GET') {
      must(c, 'read')
      return many(c, rights().levels(site).map(level => ({ ...level, Description: '', Hidden: level.RoleTypeKind === 1 })))
    }
    const [, kind, number] = /^\/(siteusers|sitegroups)(?:\/getbyid\((\d+)\))?$/i.exec(more) ?? []
    if (kind !== undefined && method === 'GET') {
      must(c, 'read')
      const isGroups = kind.toLowerCase() === 'sitegroups'
      const all = isGroups ? rights().groupsOf(site).map(group) : COMPANY.filter(one => rights().knows(site, one.Id)).map(user)
      if (number === undefined) return many(c, all)
      const found = all.find(one => one.Id === Number(number))
      if (!found) throw missing(isGroups ? 'Group cannot be found.' : 'User cannot be found.')
      return one(c, found)
    }
    if (/^\/ensureuser$/i.test(more) && method === 'POST') {
      must(c, 'write')
      const found = COMPANY.find(one => one.LoginName.toLowerCase() === String(c.body.logonName ?? '').toLowerCase())
      if (!found) throw failed(`The specified user ${String(c.body.logonName).slice(0, 100)} could not be found.`)
      rights().meet(site, found.Id)
      return one(c, user(found))
    }
    if (/^\/RecycleBin/i.test(more)) return ofBin(c, more.slice('/RecycleBin'.length))
    const [, folder] = /^\/GetFolderByServerRelativePath\(decodedurl='([\s\S]*)'\)\/Folders$/i.exec(more) ?? []
    if (folder !== undefined && method === 'GET') return ofFolder(c, folder.replaceAll("''", "'"))
    const [, file, ofFileRest] = /^\/GetFileByServerRelativePath\(decodedurl='((?:[^']|'')*)'\)(\/[\s\S]*)$/i.exec(more) ?? []
    if (file !== undefined) return ofFile(c, file.replaceAll("''", "'"), ofFileRest!)
    const answer = ofRights(c, place, more)
    if (answer) return answer
    throw missing(`Cannot find resource for the request ${more.slice(1, 80)}.`)
  }

  function refuse(error: SpError): Answer {
    const shape = error.status === 401 ? { error_description: error.message } : { 'odata.error': { code: error.code, message: { lang: 'en-US', value: error.message } } }
    return { status: error.status, headers: { 'sprequestguid': uuidOf(`request/${error.message}`), ...error.headers }, body: shape }
  }
  return {
    /** The upload of a file and the progress of a copy lie below `/_api/v2.0`, and they are for the host of the files. */
    takes: ({ host, path }: Pick<AppCall, 'host' | 'path'>): boolean => host === FILE_HOSTS[1] && /\/_api\/(?!v2\.)/i.test(path),
    handle(call: AppCall): Answer {
      try {
        const asked = whoAsks(call)
        const at = call.path.search(/\/_api\//i)
        const site = files().sites().find(one => serverPath(one).toLowerCase() === decodeURIComponent(call.path.slice(0, at)).toLowerCase())
        if (!site) throw new SpError(404, '', 'File Not Found.')
        const wait = files().pay(2)
        if (wait !== null) throw new SpError(429, '', 'The request has been throttled.', { 'retry-after': String(wait) })
        const isFile = call.headers['content-type'] === 'application/octet-stream'
        const body = isFile || call.body.byteLength === 0 ? {} : jsonOf(call.body)
        if (!isRecord(body)) throw wrong('Invalid JSON. A token was not recognized in the JSON content.')
        const tunnelled = call.method === 'POST' ? call.headers['x-http-method']?.toUpperCase() : undefined
        return ofWeb({ site, rest: decodeURIComponent(call.path.slice(at + '/_api'.length)), call, ...asked, body, method: tunnelled ?? call.method })
      } catch (error) {
        if (error instanceof SpError) return refuse(error)
        if (error instanceof BadQuery) return refuse(wrong(error.message))
        throw error
      }
    },
    failure: (status: 429 | 500, retryAfter: number): Answer => refuse(new SpError(status, status === 429 ? '' : '-1, Microsoft.SharePoint.Client.UnknownError', status === 429 ? 'The request has been throttled.' : 'Unknown Error', status === 429 ? { 'retry-after': String(retryAfter) } : {})),
    refuse: (message: string): Answer => refuse(new SpError(401, '', message)),
  }
}
export type SharePoint = ReturnType<typeof createSharepoint>

const REST = 'https://learn.microsoft.com/en-us/sharepoint/dev'
export const SHAREPOINT_FOLLOWS: readonly string[] = [`${REST}/sp-add-ins/get-to-know-the-sharepoint-rest-service`, `${REST}/sp-add-ins/working-with-lists-and-list-items-with-rest`, `${REST}/sp-add-ins/working-with-folders-and-files-with-rest`, `${REST}/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface`, 'https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531433(v=office.15)']
export const SHAREPOINT_REFUSALS: readonly Refusal[] = [
  { what: "SharePoint's own interface with a token of Microsoft Graph, or in the name of an app that has signed in with a secret", answer: '401', document: `${REST}/solution-guidance/security-apponly-azuread` },
  { what: 'Rights without `AllSites.FullControl`, or of somebody who does not look after the site', answer: '403', document: 'https://learn.microsoft.com/en-us/sharepoint/understanding-permission-levels' },
  { what: 'A right on something that has the rights of what is above it', answer: '500, in the words of SharePoint', document: `${REST}/sp-add-ins/set-custom-permissions-on-a-list-by-using-the-rest-interface` },
  { what: 'A field that is not there in `$select`, or a change without `IF-MATCH`', answer: '400, 412', document: `${REST}/sp-add-ins/complete-basic-operations-using-sharepoint-rest-endpoints` },
  { what: 'Something from the bin whose place is taken', answer: '500, in the words of SharePoint', document: 'https://support.microsoft.com/en-us/office/restore-items-in-the-recycle-bin-that-were-deleted-from-sharepoint-or-teams-6df466b6-55f2-4898-8d6e-c0dff851a0be' },
]
