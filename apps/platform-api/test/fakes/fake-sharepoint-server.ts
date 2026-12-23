/**
 * A SharePoint Server for tests (SRC-10, #913): one site of a farm in a company's own network, by its REST interface below `/_api`, which is
 * another one than Microsoft Graph (`fake-graph.ts`). Answers are those of `Accept: application/json;odata=nometadata`.
 *
 * - **Signing in** is Basic authentication; anything else answers 401.
 * - **A library** has folders and files, each an item with a number that is never used again. A file is known by its
 *   `UniqueId`, which it keeps when it is renamed or moved. A list of more than 5,000 items that is asked for without a
 *   condition on an indexed field answers 500 with `SPQueryThrottledException`, as the list view threshold does.
 * - **Who may read**: role assignments of the library, which a file has too unless it has its own. An account that does not manage
 *   the site's permissions gets 403 for them.
 *
 * Documented at https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/working-with-folders-and-files-with-rest and
 * https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531432(v=office.15). It was not
 * compared with a real farm (#1104).
 */
import { bytesOf, guidOf, type FileContent } from './fake-graph.ts'
import type { SourceAnswer, SourceFake, SourceRequest } from './source-server.ts'

/** `type`: 1 a person, 4 a group of the directory, 8 a group of the site. */
export interface Member {
  id: number
  login: string
  title: string
  type: 1 | 4 | 8
}
export interface Assignment {
  member: Member
  /** `BasePermissions.Low` of each role: Read is 0x1 (view items) and 0x4 (open), Limited Access has only 0x4. */
  roles: number[]
}
export const READ = 0x3 | 0x4
export const VIEW_ONLY = 0x1
export const LIMITED = 0x4

interface Item {
  number: number
  id: string
  /** From the library's folder. */
  path: string
  folder: boolean
  content: FileContent
  level: 1 | 2
  major: number
  minor: number
  at: number
  by: string
  own: Assignment[] | null
}
export interface SharePointLibrary {
  id: string
  title: string
  /** 1: a library; 0: a list. */
  baseType: 0 | 1
  root: string
  items: Item[]
  assignments: Assignment[]
}

export interface FakeSharePointServer extends SourceFake {
  readonly address: string
  /** `managesPermissions` false: it may read, and not see who else may. */
  account(name: string, password: string, options?: { managesPermissions?: boolean }): void
  library(title: string, options?: { baseType?: 0 | 1; folder?: string; assignments?: Assignment[] }): SharePointLibrary
  add(library: SharePointLibrary, path: string, content: FileContent, options?: { level?: 1 | 2; major?: number; at?: number; by?: string; own?: Assignment[] | null }): Item
  /** A new version of what is in it. */
  change(item: Item, content: FileContent, at?: number): void
  move(item: Item, path: string): void
  remove(item: Item): void
  /** A person or a group of the directory. */
  member(login: string, title: string, type?: 1 | 4): Member
  /** A group of the site; `hidden`: only its members see who is in it. */
  group(title: string, members: Member[], options?: { hidden?: boolean }): Member
}

const THRESHOLD = 5000
const json = (body: object, status = 200): SourceAnswer => ({ status, headers: { 'content-type': 'application/json;odata=nometadata;streaming=true;charset=utf-8' }, body })
const problem = (status: number, type: string, message: string) => json({ 'odata.error': { code: `-1, ${type}`, message: { lang: 'en-US', value: message } } }, status)
const notFound = () => problem(404, 'System.IO.FileNotFoundException', 'File Not Found.')

export function createFakeSharePointServer(options: { address?: string; now?: () => number } = {}): FakeSharePointServer {
  const address = options.address ?? 'http://sharepoint.example.test/sites/plant'
  const now = options.now ?? Date.now
  const site = new URL(address).pathname.replace(/\/$/, '')
  const accounts = new Map<string, { password: string; managesPermissions: boolean }>()
  const libraries: SharePointLibrary[] = []
  const groups = new Map<number, { members: Member[]; hidden: boolean }>()
  let nextMember = 1
  const time = (at: number) => new Date(at).toISOString().replace(/\.\d+Z$/, 'Z')

  function fileJson(library: SharePointLibrary, item: Item): Record<string, unknown> {
    return { UniqueId: item.id, Length: String(bytesOf(item.content).length), UIVersionLabel: `${item.major}.${item.minor}`, TimeLastModified: time(item.at), Level: item.level, MajorVersion: item.major, MinorVersion: item.minor, ServerRelativeUrl: `${library.root}/${item.path}`, Name: item.path.split('/').at(-1) }
  }
  const assignmentsJson = (assignments: readonly Assignment[]) => ({
    value: assignments.map(({ member, roles }) => ({ PrincipalId: member.id, Member: memberJson(member), RoleDefinitionBindings: roles.map((low) => ({ BasePermissions: { High: '0', Low: String(low) }, Name: 'Role' })) })),
  })
  const memberJson = (m: Member) => ({ Id: m.id, LoginName: m.login, Title: m.title, PrincipalType: m.type })

  function handle(request: SourceRequest): SourceAnswer {
    const [name, password] = Buffer.from(/^basic (.+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '', 'base64').toString().split(/:(.*)/s)
    const account = accounts.get(name ?? '')
    if (!account || account.password !== password) return { status: 401, headers: { 'www-authenticate': 'Basic realm="sharepoint.example.test"' }, body: '401 UNAUTHORIZED' }
    const path = decodeURIComponent(request.url.pathname)
    if (!path.startsWith(`${site}/_api/web/`)) return { status: 404, body: '404 NOT FOUND' }
    const asked = path.slice(`${site}/_api/web/`.length)
    const query = request.url.searchParams

    const byTitle = /^lists\/getbytitle\('(.*)'\)$/i.exec(asked)?.[1]
    if (byTitle !== undefined) {
      const library = libraries.find((l) => l.title.toLowerCase() === byTitle.replaceAll("''", "'").toLowerCase())
      return library ? json({ RootFolder: { ServerRelativeUrl: library.root }, Id: library.id, BaseType: library.baseType }) : problem(404, 'System.ArgumentException', `List '${byTitle}' does not exist at site with URL '${address}'.`)
    }
    const [, listId, below] = /^lists\(guid'([0-9a-f-]+)'\)\/(items|roleassignments)$/i.exec(asked) ?? []
    if (listId) {
      const library = libraries.find((l) => l.id === listId.toLowerCase())
      if (!library) return problem(404, 'System.ArgumentException', 'List does not exist.')
      if (below === 'roleassignments') return account.managesPermissions ? json(assignmentsJson(library.assignments.slice(0, Number(query.get('$top') ?? 100)))) : problem(403, 'System.UnauthorizedAccessException', 'Access denied.')
      const after = /^Id gt (\d+)$/i.exec(query.get('$filter') ?? '')?.[1]
      if (after === undefined && library.items.length > THRESHOLD) return problem(500, 'Microsoft.SharePoint.SPQueryThrottledException', 'The attempted operation is prohibited because it exceeds the list view threshold.')
      const rows = library.items.filter((i) => i.number > Number(after ?? 0)).toSorted((a, b) => a.number - b.number).slice(0, Number(query.get('$top') ?? 100))
      return json({ value: rows.map((i) => ({ FileSystemObjectType: i.folder ? 1 : 0, Id: i.number, FileRef: `${library.root}/${i.path}`, FileLeafRef: i.path.split('/').at(-1), Editor: { Title: i.by }, ...(i.folder ? {} : { File: fileJson(library, i) }) })) })
    }
    const [, fileId, part = ''] = /^getfilebyid\(guid'([0-9a-f-]+)'\)(?:\/(.*))?$/i.exec(asked) ?? []
    if (fileId) {
      for (const library of libraries) {
        const item = library.items.find((i) => i.id === fileId.toLowerCase() && !i.folder)
        if (!item) continue
        if (part === '') return json(fileJson(library, item))
        if (part === '$value') return { status: 200, headers: { 'content-type': 'application/octet-stream' }, body: bytesOf(item.content) }
        if (part.toLowerCase() === 'listitemallfields/roleassignments') return account.managesPermissions ? json(assignmentsJson(item.own ?? library.assignments)) : problem(403, 'System.UnauthorizedAccessException', 'Access denied.')
      }
      return notFound()
    }
    const groupId = /^sitegroups\((\d+)\)\/users$/i.exec(asked)?.[1]
    if (groupId) {
      const group = groups.get(Number(groupId))
      if (!group) return problem(404, 'Microsoft.SharePoint.SPException', 'Group cannot be found.')
      return group.hidden ? problem(403, 'System.UnauthorizedAccessException', 'Access denied.') : json({ value: group.members.slice(0, Number(query.get('$top') ?? 100)).map(memberJson) })
    }
    return problem(404, 'Microsoft.SharePoint.Client.ResourceNotFoundException', `Cannot find resource for the request ${asked}.`)
  }

  const fake: FakeSharePointServer = {
    address,
    answersFor: (host) => host === new URL(address).host,
    handle,
    failure: (status) => problem(status, 'Microsoft.SharePoint.SPException', 'The made-up server was told to answer this.'),
    account: (name, password, { managesPermissions = true } = {}) => void accounts.set(name, { password, managesPermissions }),
    library(title, { baseType = 1, folder = title, assignments = [] } = {}) {
      const library: SharePointLibrary = { id: guidOf(`library ${title}`), title, baseType, root: `${site}/${folder}`, items: [], assignments }
      libraries.push(library)
      return library
    },
    add(library, path, content, { level = 1, major = 1, at = now(), by = 'Ada Example', own = null } = {}) {
      const put = (where: string, folder: boolean, own: Assignment[] | null): Item => {
        const number = (library.items.at(-1)?.number ?? 0) + 1
        const item: Item = { number, id: guidOf(`${library.id} ${number}`), path: where, folder, content: folder ? '' : content, level, major, minor: level === 2 ? 1 : 0, at, by, own }
        library.items.push(item)
        return item
      }
      const parts = path.split('/')
      for (let n = 1; n < parts.length; n++) {
        const folder = parts.slice(0, n).join('/')
        if (!library.items.some((i) => i.folder && i.path === folder)) put(folder, true, null)
      }
      return put(path, false, own)
    },
    change(item, content, at = now()) {
      Object.assign(item, { content, at, major: item.major + 1 })
    },
    move(item, path) {
      item.path = path
    },
    remove(item) {
      for (const library of libraries) library.items = library.items.filter((i) => i !== item)
    },
    member: (login, title, type = 1) => ({ id: nextMember++, login, title, type }),
    group(title, members, { hidden = false } = {}) {
      const group: Member = { id: nextMember++, login: title, title, type: 8 }
      groups.set(group.id, { members, hidden })
      return group
    },
  }
  return fake
}
