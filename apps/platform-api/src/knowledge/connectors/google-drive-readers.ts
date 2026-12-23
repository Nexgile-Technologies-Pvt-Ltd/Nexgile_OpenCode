/**
 * SRC-12 (#915): who may read a file of a shared drive, from Drive's `permissions.list` of the file (docs/adr/0026 has the
 * documentation it rests on).
 *
 * - **One list says it all.** A permission of the drive or of a folder above comes back with each file below it, so nothing
 *   above a file is asked. A permission only ever adds readers: a folder with limited access leaves out who is not named on it.
 * - **Drive tells it to who may change the file** (Contributor and stronger). A Viewer gets a 403, and the file has no readers.
 * - **What lets nobody in:** a permission that has ended or whose account was deleted, and one for a view: of a folder with limited
 *   access that is its name, and of a document its published page.
 * - **People** are known by their address, in a permission and in a group alike. A service account is no person.
 * - **Groups:** the members, as Google Workspace's Directory API tells them to a service account with the admin role Groups Reader.
 *   It tells nothing of a group of another company. A group can have the whole company as one member.
 * - **The company** is the users of the domain that a permission names, or of the customer that a group does, for a service
 *   account that may read users: without guests, and without accounts that are suspended or archived. A target audience is written
 *   as a domain too, and nobody can be asked who is in it.
 */
import { DIRECTORY, membersAddress, permissionsAddress } from '../connections/google-drives.ts'
import type { SignedFor } from '../connections/session.ts'
import { listOf, momentOf, textOf, type ConnectionReader, type Json } from './connection-reader.ts'
import { ConnectorError } from './connector.ts'
import { GROUP_PEOPLE_MAX, type ReaderRuleId } from './reader-rules.ts'
import { COMPANY, companyNamed, isCompany, letIn, Once, readersOfEach, readGroups, UnknownKind, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePrincipal } from './readers.ts'

/** The roles that let somebody read. */
const READS = new Set(['reader', 'commenter', 'writer', 'fileorganizer', 'organizer', 'owner'])
/** Google's most in one answer. */
const [MEMBERS_PER_PAGE, USERS_PER_PAGE] = [200, 500]
/** A longer list of permissions is cut there: who is not read has no access. */
const PERMISSION_PAGES = 20
const PERMISSION = 'id,type,role,emailAddress,domain,displayName,expirationTime,deleted,view'
const AUDIENCE = /\.audience\.googledomains\.com$/i
const SERVICE_ACCOUNT = /\.gserviceaccount\.com$/i

/** The calls of the drive that is read: what went wrong with one is a `ConnectorError`. */
export interface DriveReaderCalls {
  /** An answer of Drive about one file. */
  get(path: string, signal: AbortSignal): Promise<Json>
  /** An answer of the Directory API; null when the account may not ask it, or when it is not there. */
  directory(address: string, signedFor: SignedFor, signal: AbortSignal): Promise<Json | null>
  now(): number
}

/** Those calls through a connection. `get`: the drive's own, which says what a 403 is about. */
export const driveReaderCalls = (connection: ConnectionReader, get: DriveReaderCalls['get'], now: () => number): DriveReaderCalls => ({
  get,
  directory: async (address, signedFor, signal) => (await connection.getIfAllowed(address, { signal, signedFor })) ?? null,
  now,
})

const groupOf = (address: string, name: unknown): SourceGroup => ({ kind: 'group', externalId: `group:${address.toLowerCase()}`, name: textOf(name) ?? address })

/** Whom a permission, or a member of a group, stands for, and by which rule. */
interface Named {
  kind: ReaderRuleId
  them: readonly SourcePrincipal[]
  /** Google's word for a kind that has no rule. */
  word?: string
}
const byAddress = (address: string): Named =>
  SERVICE_ACCOUNT.test(address) ? { kind: 'app', them: [] } : { kind: 'person', them: [{ kind: 'person', externalId: `address:${address.toLowerCase()}`, address, signIn: null }] }
const strange = (word: string): Named => ({ kind: 'unknown', them: [], word })

export class GoogleDriveReaders {
  private readonly groups = new Once<GroupRead>()

  constructor(private readonly calls: DriveReaderCalls) {}

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal, wide = true): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      const named = (await this.permissions(item.externalId, signal)).filter((p) => !this.hasEnded(p)).map(namedIn)
      const readers = new Map(named.flatMap(({ kind, them, word }) => letIn(kind, them, wide, word)).map((p) => [p.externalId, p]))
      const layer = [...readers.values()]
      await readGroups(layer.filter((p) => p.kind === 'group'), known, groups, (group) => this.groupOf(group, signal, wide))
      return { layers: [layer], anyoneLink: named.some(({ kind }) => kind === 'link_anyone') }
    })
  }

  private hasEnded(permission: Json): boolean {
    const until = momentOf(permission.expirationTime)
    return permission.deleted === true || (until !== null && until.getTime() <= this.calls.now())
  }

  private async permissions(fileId: string, signal: AbortSignal): Promise<Json[]> {
    const found: Json[] = []
    let next: string | null = null
    for (let page = 0; page === 0 || (next && page < PERMISSION_PAGES); page++) {
      const answer: Json = await this.calls.get(`${permissionsAddress(fileId, PERMISSION)}${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`, signal)
      if (!Array.isArray(answer.permissions)) throw new ConnectorError('unavailable')
      found.push(...listOf(answer.permissions))
      next = textOf(answer.nextPageToken)
    }
    return found
  }

  /** The members of a group, people and groups; of the company, its users. */
  private groupOf(group: SourceGroup, signal: AbortSignal, wide: boolean): Promise<GroupRead> {
    return this.groups.get(group.externalId, async () => {
      const found = await (isCompany(group.externalId) ? this.users(group.externalId.slice(COMPANY.externalId.length + 1), signal) : this.members(group.externalId.slice('group:'.length), signal, wide))
      return { name: group.name, readAt: new Date(this.calls.now()), members: [], ...found }
    })
  }

  private async members(address: string, signal: AbortSignal, wide: boolean): Promise<Found> {
    return this.pages(`${membersAddress(address, MEMBERS_PER_PAGE)}&fields=${encodeURIComponent('nextPageToken,members(id,email,type,status)')}`, 'members', signal, (member) => {
      // an account that is suspended opens nothing there
      if (textOf(member.status)?.toUpperCase() === 'SUSPENDED') return []
      const { kind, them, word } = memberIn(member)
      return letIn(kind, them, wide, word)
    })
  }

  /** `of`: a domain, or the id of a customer, which has no dot in it. */
  private async users(of: string, signal: AbortSignal): Promise<Found> {
    const fields = encodeURIComponent('nextPageToken,users(primaryEmail,suspended,archived,isGuestUser)')
    return this.pages(`${DIRECTORY}/users?${of.includes('.') ? 'domain' : 'customer'}=${encodeURIComponent(of)}&maxResults=${USERS_PER_PAGE}&projection=basic&fields=${fields}`, 'users', signal, (user) => {
      const address = textOf(user.primaryEmail)
      return address && user.suspended !== true && user.archived !== true && user.isGuestUser !== true ? byAddress(address).them : []
    })
  }

  /** Each line of a list of the Directory API as those it stands for. */
  private async pages(first: string, of: 'members' | 'users', signal: AbortSignal, read: (line: Json) => readonly SourcePrincipal[]): Promise<Found> {
    const members = new Map<string, SourcePrincipal>()
    let next: string | null = null
    do {
      const answer: Json | null = await this.calls.directory(`${first}${next ? `&pageToken=${encodeURIComponent(next)}` : ''}`, of, signal)
      if (!answer) return { problem: 'unread' }
      try {
        // a group with nobody in it has no list
        for (const line of listOf(answer[of])) for (const member of read(line)) members.set(member.externalId, member)
      } catch (err) {
        if (err instanceof UnknownKind) return { problem: 'unknown_kind', word: err.word }
        throw err
      }
      if (members.size > GROUP_PEOPLE_MAX) return { problem: 'group_too_large' }
      next = textOf(answer.nextPageToken)
    } while (next)
    return { members: [...members.values()] }
  }
}

type Found = Pick<GroupRead, 'problem' | 'word'> & { members?: SourcePrincipal[] }

/** The people and groups that a permission is for. */
function namedIn(permission: Json): Named {
  // a view is the name of a folder that is closed, or the published page of a document
  if (textOf(permission.view) !== null) return { kind: 'view', them: [] }
  const role = textOf(permission.role) ?? 'none'
  if (!READS.has(role.toLowerCase())) return strange(`role ${role}`)
  const [type, address, domain] = [textOf(permission.type) ?? 'none', textOf(permission.emailAddress), textOf(permission.domain)]
  if (type === 'user') return address ? byAddress(address) : { kind: 'person', them: [{ kind: 'person', externalId: `user:${textOf(permission.id) ?? 'none'}`, address: null, signIn: null }] }
  if (type === 'group' && address) return { kind: 'group', them: [groupOf(address, permission.displayName)] }
  if (type === 'domain' && domain) return AUDIENCE.test(domain) ? { kind: 'audience', them: [] } : { kind: 'link_company', them: [companyNamed(domain.toLowerCase())] }
  if (type === 'anyone') return { kind: 'link_anyone', them: [] }
  return strange(type === 'group' || type === 'domain' ? `${type} without an address` : `type ${type}`)
}

/** Whom a member of a group is, by Google's word for it. `EXTERNAL`: a person from outside; one that is a group matches nobody. */
function memberIn(member: Json): Named {
  const [type, id, email] = [textOf(member.type) ?? 'none', textOf(member.id), textOf(member.email)]
  if (type === 'USER' || type === 'EXTERNAL') return email ? byAddress(email) : { kind: 'person', them: [] }
  if (type === 'GROUP' && (email ?? id)) return { kind: 'nested_group', them: [groupOf((email ?? id)!, null)] }
  if (type === 'CUSTOMER' && id) return { kind: 'company_member', them: [companyNamed(id)] }
  return strange(`member ${type}`)
}
