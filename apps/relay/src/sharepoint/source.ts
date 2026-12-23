/**
 * SRC-10 (#913): a library of a SharePoint Server (2016, 2019 or Subscription Edition), by its own REST interface (`/_api`). Microsoft Graph,
 * which platform-api reads SharePoint Online with, does not exist there.
 *
 * - **Signing in** is Basic authentication over TLS, which an administrator turns on for the web application. NTLM and Kerberos
 *   sign in a connection and not a request, which this program does not do.
 * - **Listing** goes through the items of the library by their number, all of them each time, 500 an answer: that way a library may
 *   have more items than the list view threshold. A file is known by its `UniqueId`, which it keeps when it is renamed or moved.
 * - **An order names a file by its id.** It is read when it lies in this library, and else it is not there: the account may read more.
 * - **Who may read a file**: the assignments that hold for its item, its own or the ones it inherits, with a role that lets people
 *   open files. The groups of the site are read here, the ones of Active Directory in the directory. People are told by
 *   the address that the directory has: the one in SharePoint can be changed by the person.
 */
import { ConnectionProblem } from '../../../platform-api/src/knowledge/connections/kinds.ts'
import { connectionReader, listOf, momentOf, namedFile, recordOf, textOf, type ConnectionReader, type Json } from '../../../platform-api/src/knowledge/connectors/calls.ts'
import { ConnectorError, type ItemErrorCode } from '../../../platform-api/src/knowledge/connectors/connector.ts'
import { GROUP_PEOPLE_MAX } from '../../../platform-api/src/knowledge/connectors/reader-rules.ts'
import { letIn, Once, readersOfEach, type GroupRead, type SourceGroup, type SourcePrincipal } from '../../../platform-api/src/knowledge/connectors/readers.ts'
import { secretOf, type SourceOf } from '../config.ts'
import type { Directory } from '../directory.ts'
import { namedBy } from '../files/access.ts'
import { itemJson } from '../items.ts'
import type { Network } from '../network.ts'
import { sessionOf } from '../session.ts'
import { readersJson, type Source, type SourceState } from '../sources.ts'

const PER_ANSWER = 500
const HEADERS = { accept: 'application/json;odata=nometadata' }
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** Of a role's `BasePermissions.Low`: see the items, and open the files. */
const VIEW_ITEMS = 0x1
const OPEN_FILES = 0x4
/** `PrincipalType` of a group that the site has itself. */
const SITE_GROUP = 8

const quoted = (text: string) => encodeURIComponent(text.replaceAll("'", "''"))
const pathOf = (url: string) => url.split('/').map(encodeURIComponent).join('/')

export interface Library {
  id: string
  /** The path of its folder on the server, without a `/` at the end. */
  root: string
}

/** What a sign-in name of SharePoint Server is. */
type Login = { is: 'everyone' } | { is: 'app' } | { is: 'sid'; sid: string } | { is: 'account'; name: string } | { is: 'unknown'; word: string }

export function loginOf(login: string): Login {
  if (/^(?:c:0\(\.s\|true|c:0!\.s\|windows|nt authority\\authenticated users)$/i.test(login)) return { is: 'everyone' }
  const sid = /^c:0\+\.w\|(s-1-[0-9-]+)$/i.exec(login)?.[1]
  if (sid) return { is: 'sid', sid: sid.toUpperCase() }
  if (/^i:0i\.t\|/i.test(login)) return { is: 'app' }
  const account = /^(?:i:0#\.w\|)?([^|\\]+\\[^|\\]+)$/i.exec(login)?.[1]
  if (account) return /^(?:sharepoint|nt authority|nt service|builtin|iis apppool)\\/i.test(account) ? { is: 'app' } : { is: 'account', name: account }
  // people of a trusted provider, such as AD FS, are named by their address
  const address = /^i:0[^|]*\|[^|]+\|([^|@\s]+@[^|@\s]+)$/i.exec(login)?.[1]
  return address ? { is: 'account', name: address } : { is: 'unknown', word: `claim ${login.split('|')[0]!.slice(0, 40)}` }
}

export function sharePointSource(config: SourceOf<'sharepoint'>, network: Network, directory: Directory | null, opts: { links: boolean; now(): number }): Source {
  const session = sessionOf(network, 'sharepoint', config.address, () => `Basic ${Buffer.from(`${config.account}:${secretOf(config.password)}`).toString('base64')}`)
  let refused: SourceState['problem'] = null
  const connection = (): Promise<ConnectionReader> => connectionReader(async () => session, async (problem) => void (refused = problem), 'sharepoint')
  const origin = new URL(config.address).origin
  let library: Library | null = null

  async function libraryOf(from: ConnectionReader, signal: AbortSignal): Promise<Library> {
    if (library) return library
    const found = await from.get(`/_api/web/lists/getbytitle('${quoted(config.library)}')?$select=Id,BaseType,RootFolder/ServerRelativeUrl&$expand=RootFolder`, { signal, headers: HEADERS })
    const [id, root] = [textOf(found?.Id), textOf(recordOf(found?.RootFolder).ServerRelativeUrl)]
    // `BaseType` 1: a library, and not a list
    if (!found || !id || !GUID.test(id) || !root || found.BaseType !== 1) throw new ConnectorError('place_gone')
    return (library = { id, root: root.replace(/\/+$/, '') })
  }

  /** The file with this id in this library. */
  async function fileOf(from: ConnectionReader, id: string, signal: AbortSignal): Promise<Json> {
    const { root } = await libraryOf(from, signal)
    const file = GUID.test(id) ? await from.get(`/_api/web/getfilebyid(guid'${id}')?$select=ServerRelativeUrl,Length,UIVersionLabel,TimeLastModified`, { signal, headers: HEADERS }) : null
    if (!file || !textOf(file.ServerRelativeUrl)?.toLowerCase().startsWith(`${root.toLowerCase()}/`)) throw new ConnectorError('not_found')
    return file
  }

  /** A library that keeps no versions calls each one 1.0, so the time belongs to it. */
  const versionOf = (file: Json) => `${textOf(file.UIVersionLabel) ?? ''}-${textOf(file.TimeLastModified) ?? ''}`

  /** `Level`: 1 is published, 2 a draft; a file that somebody checked out is a draft of theirs. */
  function leftOutOf(file: Json): ItemErrorCode | undefined {
    if (Number(file.Level) !== 1) return Number(file.MajorVersion) > 0 ? 'being_edited' : 'not_published'
    return Number(file.Length) === 0 ? 'empty_file' : undefined
  }

  // ── readers ────────────────────────────────────────────────────────────────

  async function principalsOf(member: Json, asking: Pick<Directory, 'find' | 'named'>, wide: boolean): Promise<readonly SourcePrincipal[]> {
    const id = textOf(member.Id)
    if (Number(member.PrincipalType) === SITE_GROUP) return id ? letIn('group', [{ kind: 'group', externalId: `site:${id}`, name: textOf(member.Title) }], wide) : []
    const login = loginOf(textOf(member.LoginName) ?? '')
    if (login.is === 'everyone') return letIn('windows_everyone', [], wide)
    if (login.is === 'app') return letIn('app', [], wide)
    if (login.is === 'unknown') return letIn('unknown', [], wide, login.word)
    if (login.is === 'account') return person(await asking.named(login.name), wide)
    const named = namedBy(login.sid)
    if (named.is !== 'directory') return letIn(named.is === 'company' ? 'windows_everyone' : 'machine_group', [], wide)
    return person(await asking.find(named.sid), wide)
  }
  /** Nobody when the directory does not know them (any more). */
  const person = (found: SourcePrincipal | null, wide: boolean) => (found ? letIn(found.kind === 'group' ? 'group' : 'person', [found], wide) : [])

  async function siteGroup(from: ConnectionReader, group: SourceGroup, id: string, asking: Pick<Directory, 'find' | 'named'>, wide: boolean, signal: AbortSignal): Promise<GroupRead> {
    const at = { name: group.name, readAt: new Date(opts.now()) }
    const answer = await from.get(`/_api/web/sitegroups(${id})/users?$select=Id,LoginName,Title,PrincipalType&$top=${GROUP_PEOPLE_MAX + 1}`, { signal, headers: HEADERS })
    // a group can hide its members from everybody who is not in it
    if (!answer) return { ...at, members: [], problem: 'unread' }
    const rows = listOf(answer.value)
    if (rows.length > GROUP_PEOPLE_MAX) return { ...at, members: [], problem: 'group_too_large' }
    const members = new Map<string, SourcePrincipal>()
    for (const row of rows) for (const p of await principalsOf(row, asking, wide)) members.set(p.kind === 'everyone' ? 'everyone' : p.externalId, p)
    return { ...at, members: [...members.values()] }
  }

  const opensFiles = (assignment: Json) =>
    listOf(assignment.RoleDefinitionBindings).some((role) => {
      const low = Number(recordOf(role.BasePermissions).Low ?? 0)
      return (low & VIEW_ITEMS) !== 0 && (low & OPEN_FILES) !== 0
    })

  return {
    async check(signal): Promise<SourceState> {
      library = null
      const problem = (word: SourceState['problem']): SourceState => ({ problem: word, readers: 'none' })
      try {
        const from = await connection()
        const { id } = await libraryOf(from, signal)
        const assigned = await session.request(`/_api/web/lists(guid'${id}')/roleassignments?$top=1`, { signal, headers: HEADERS })
        const people = directory !== null && assigned.status === 200 && (await directory.check().then(() => true, () => false))
        return { problem: null, readers: people ? 'all' : 'none' }
      } catch (err) {
        if (err instanceof ConnectionProblem) return problem(err.code)
        if (err instanceof ConnectorError && err.code === 'unauthorized') return problem(refused ?? 'credential_refused')
        if (err instanceof ConnectorError) return problem(err.code === 'place_gone' ? 'places_closed' : 'unreachable')
        throw err
      }
    },

    async list(marker, _runId, signal) {
      const after = marker === null ? 0 : Number((JSON.parse(marker) as { after: unknown }).after)
      const from = await connection()
      if (marker === null) library = null
      const { id, root } = await libraryOf(from, signal)
      const fields = 'Id,FileSystemObjectType,FileRef,FileLeafRef,Editor/Title,File/UniqueId,File/Length,File/UIVersionLabel,File/TimeLastModified,File/Level,File/MajorVersion'
      const answer = await from.get(`/_api/web/lists(guid'${id}')/items?$select=${fields}&$expand=Editor,File&$filter=Id gt ${after}&$orderby=Id&$top=${PER_ANSWER}`.replaceAll(' ', '%20'), { signal, headers: HEADERS })
      if (!answer || !Array.isArray(answer.value)) throw new ConnectorError('unavailable')
      const rows = listOf(answer.value)
      const items = rows.flatMap((row) => {
        const file = recordOf(row.File)
        const [fileId, ref] = [textOf(file.UniqueId), textOf(row.FileRef)]
        // a folder is an item, too
        if (Number(row.FileSystemObjectType) !== 0 || !fileId || !ref) return []
        const parts = ref.slice(root.length).split('/').filter((p) => p !== '')
        const { name, contentType } = namedFile(textOf(row.FileLeafRef) ?? parts.at(-1) ?? fileId, null)
        const leftOut = leftOutOf(file)
        return [
          itemJson(
            {
              externalId: fileId.toLowerCase(), name, folderPath: parts.slice(0, -1), url: `${origin}${pathOf(ref)}`, version: versionOf(file), modifiedAt: momentOf(file.TimeLastModified), contentType,
              sizeBytes: Number(file.Length), modifiedBy: textOf(recordOf(row.Editor).Title), ...(leftOut ? { leftOut } : {}),
            },
            opts.links,
          ),
        ]
      })
      const last = Number(rows.at(-1)?.Id)
      const more = rows.length === PER_ANSWER && last > after
      return { items, marker: more ? JSON.stringify({ after: last }) : null, more }
    },

    async read({ externalId }, signal) {
      const from = await connection()
      const file = await fileOf(from, externalId, signal)
      const body = await from.download(`/_api/web/getfilebyid(guid'${externalId}')/$value`, { signal })
      return { body, version: versionOf(file), modifiedAt: momentOf(file.TimeLastModified)?.toISOString() ?? null }
    },

    async readers({ items, groups, wide }, signal) {
      if (!directory) return readersJson({ files: new Map(items.map((i) => [i.externalId, { reason: 'no_right' }])), unknownKinds: new Set(), stopped: null }, new Map())
      const from = await connection()
      const [sids, names] = [new Once<SourcePrincipal | null>(), new Once<SourcePrincipal | null>()]
      const asking = { find: (sid: string) => sids.get(sid, () => directory.find(sid)), named: (name: string) => names.get(name.toLowerCase(), () => directory.named(name)) }
      const found = await readersOfEach(items, signal, async ({ externalId }) => {
        await fileOf(from, externalId, signal)
        const answer = await from.get(`/_api/web/getfilebyid(guid'${externalId}')/listitemallfields/roleassignments?$expand=Member,RoleDefinitionBindings&$top=5000`, { signal, headers: HEADERS })
        if (!answer) return { reason: 'no_right' }
        if (!Array.isArray(answer.value)) throw new ConnectorError('unavailable')
        const readers: SourcePrincipal[] = []
        for (const assignment of listOf(answer.value).filter(opensFiles)) readers.push(...(await principalsOf(recordOf(assignment.Member), asking, wide)))
        return { layers: [readers] }
      })
      const read = new Map<string, GroupRead>()
      for (const group of groups) {
        const id = /^site:(\d{1,10})$/.exec(group.externalId)?.[1]
        read.set(group.externalId, id ? await siteGroup(from, { kind: 'group', ...group }, id, asking, wide, signal) : await directory.members({ kind: 'group', ...group }))
      }
      return readersJson(found, read)
    },
  }
}
