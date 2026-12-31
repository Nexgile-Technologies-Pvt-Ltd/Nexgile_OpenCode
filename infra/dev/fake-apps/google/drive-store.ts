/**
 * What is in the made-up Google Drive (BAS-3, #1982): files and folders of the people, shared drives, who may see and change what,
 * and what changed since when.
 *
 * - https://developers.google.com/workspace/drive/api/guides/about-files
 * - https://developers.google.com/workspace/drive/api/guides/about-shareddrives
 * - https://developers.google.com/workspace/drive/api/guides/ref-roles
 * - https://developers.google.com/workspace/drive/api/guides/about-changes
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Around } from '../core.ts'
import { ACCOUNTS, accountOf, googleId, type Account } from './accounts.ts'

const APPS = 'application/vnd.google-apps'
export const FOLDER = `${APPS}.folder`
export const SHORTCUT = `${APPS}.shortcut`
export const DOCUMENT = `${APPS}.document`
export const SHEET = `${APPS}.spreadsheet`
export const SLIDES = `${APPS}.presentation`
/** Folders, shortcuts and what the editors of Google hold: no bytes to download. */
export const noBytes = (mime: string): boolean => mime.startsWith(`${APPS}.`)

/** From the least to the most. In a shared drive nobody is `owner`. */
export const ROLES = ['reader', 'commenter', 'writer', 'fileOrganizer', 'organizer', 'owner'] as const
export type Role = (typeof ROLES)[number]
export const rank = (role: Role | null): number => (role === null ? -1 : ROLES.indexOf(role))

export interface Permission {
  id: string
  type: 'user' | 'group' | 'domain' | 'anyone'
  role: Role
  mail: string | null
  domain: string | null
  /** Found by a search, and not only by whoever has the link. */
  found: boolean
  until: number | null
}
export interface Item {
  id: string
  name: string
  mime: string
  description: string
  /** Null: the top of a drive, or a file that lies in no folder any more. */
  parent: string | null
  /** The shared drive it is in. */
  driveId: string | null
  owner: Account | null
  made: number
  changed: number
  changedBy: Account | null
  permissions: Permission[]
  /** What was uploaded. Null for what has no bytes. */
  bytes: Uint8Array | null
  /** What an editor of Google holds: the document, the sheets, the slides. */
  content: unknown
  /** The shortcut leads there. */
  target: { id: string; mime: string } | null
  trashed: number | null
  trashedBy: Account | null
  properties: Record<string, string>
  appProperties: Record<string, string>
  starred: Set<string>
  /** Account → when they opened it. */
  opened: Map<string, number>
  version: number
  revision: number
  /** Who has changed what is in it, and when: one for each `revision`. */
  versions: { id: number; at: number; by: Account | null }[]
  writersCanShare: boolean
  copyNeedsWriter: boolean
  /** The app made it, or a person opened it with the app: only then `drive.file` reaches it. */
  byApp: boolean
  abusive: boolean
  indexable: string
}
export interface Drive {
  id: string
  name: string
  made: number
  hidden: Set<string>
  restrictions: { domainUsersOnly: boolean; driveMembersOnly: boolean; copyRequiresWriterPermission: boolean; sharingFoldersRequiresOrganizerPermission: boolean }
}
/** The state of a thing that is new. `who`: the people whose own list says so; a shared drive has a list of its own. */
interface News { n: number; id: string; kind: 'file' | 'drive'; at: number; who: ReadonlySet<string>; driveId: string | null }

export type Changed = 'add' | 'remove' | 'update' | 'trash' | 'untrash'
export interface Store {
  readonly items: ReadonlyMap<string, Item>
  readonly drives: ReadonlyMap<string, Drive>
  readonly news: readonly News[]
  /** The number of the last thing that is new. */
  last(): number
  root(account: Account): Item
  /** In a folder or at the top of a drive; null: it lies nowhere. */
  add(item: Partial<Item> & Pick<Item, 'name' | 'mime' | 'owner' | 'parent'>, by: Account | null): Item
  addDrive(name: string, by: Account): Drive
  /** `act` changes the item; afterwards everybody who saw it before or sees it now has something new. */
  change(item: Item, by: Account | null, what: Changed, act: () => void, parts?: readonly string[]): void
  changeDrive(drive: Drive, act: () => void): void
  remove(item: Item, by: Account | null): void
  removeDrive(drive: Drive): void
  children(id: string): Item[]
  /** From the folder that it is in to the top. */
  above(item: Item): Item[]
  below(item: Item): Item[]
  /** All rights on an item: its own and those of the folders and the drive above, the highest for each. */
  grants(item: Item): { permission: Permission; own: Permission | null; from: Item | null }[]
  /** `linked`: only because they have the link. */
  access(account: Account, item: Item): { role: Role | null; linked: boolean }
  /** Whether their own list of changes says something about it. Members of a shared drive read the list of the drive. */
  follows(account: Account, item: Item): boolean
  inTrash(item: Item): boolean
  /** Who has a role in a shared drive itself. */
  member(account: Account, driveId: string): Role | null
  freshId(): string
  reset(): void
}
export const permissionIdOf = (type: Permission['type'], of: string, found: boolean): string => (type === 'anyone' ? (found ? 'anyone' : 'anyoneWithLink') : type === 'domain' ? `${googleId(of).slice(0, 19)}k` : (accountOf(of)?.id ?? googleId(of)))
export const permission = (type: Permission['type'], role: Role, of: string | null, more: Partial<Permission> = {}): Permission => {
  const found = more.found ?? false
  return { id: permissionIdOf(type, of ?? '', found), type, role, mail: type === 'user' || type === 'group' ? of : null, domain: type === 'domain' ? of : null, until: null, ...more, found }
}
const holds = (p: Permission, account: Account): boolean => {
  switch (p.type) {
    case 'user': return p.mail === account.mail
    case 'group': return accountOf(p.mail)?.members.includes(account.mail) ?? false
    // The service account belongs to no domain, although it is the company's
    case 'domain': return account.kind !== 'service' && account.mail.endsWith(`@${p.domain}`)
    case 'anyone': return true
  }
}

/** `told`: a person, or a shared drive, has something new; `item`: what it was. */
export function createStore(around: Around, told: (about: { item: Item | null; what: Changed; parts: readonly string[]; who: ReadonlySet<string>; driveId: string | null }) => void): Store {
  const items = new Map<string, Item>()
  const drives = new Map<string, Drive>()
  let news: News[] = []
  let count = 100
  const time = () => around.now().getTime()
  const freshId = () => `1${randomBytes(24).toString('base64url')}`
  const rootId = (account: Account) => `0A${createHash('sha256').update(`drive/${account.mail}`).digest('base64url').replace(/[-_]/g, 'x').slice(0, 14)}Uk9PVA`

  const above: Store['above'] = item => {
    const out: Item[] = []
    for (let at = item.parent === null ? undefined : items.get(item.parent); at; at = at.parent === null ? undefined : items.get(at.parent)) out.push(at)
    return out
  }
  const children: Store['children'] = id => [...items.values()].filter(item => item.parent === id)
  const below: Store['below'] = item => children(item.id).flatMap(child => [child, ...below(child)])
  const grants: Store['grants'] = item => {
    const out = new Map<string, { permission: Permission; own: Permission | null; from: Item | null }>()
    for (const [i, holder] of [item, ...above(item)].entries()) {
      for (const p of holder.permissions) {
        if (p.until !== null && p.until <= time()) continue
        // Whoever owns the folder may change what somebody else put into it, and does not own it
        const role = i > 0 && p.role === 'owner' ? 'writer' : p.role
        const before = out.get(p.id)
        if (!before) out.set(p.id, { permission: { ...p, role }, own: i === 0 ? p : null, from: i === 0 ? null : holder })
        else if (rank(role) > rank(before.permission.role)) out.set(p.id, { ...before, permission: { ...before.permission, role }, from: holder })
      }
    }
    return [...out.values()]
  }
  const access: Store['access'] = (account, item) => {
    let role: Role | null = null
    let linked = true
    for (const { permission: p } of grants(item)) {
      if (!holds(p, account)) continue
      if (p.found || p.type === 'user' || p.type === 'group') linked = false
      if (rank(p.role) > rank(role)) role = p.role
    }
    return { role, linked: role !== null && linked }
  }
  const member: Store['member'] = (account, driveId) => {
    const top = items.get(driveId)
    return top ? access(account, top).role : null
  }
  const follows: Store['follows'] = (a, item) => {
    const { role, linked } = access(a, item)
    return role !== null && (!linked || item.opened.has(a.id)) && (item.driveId === null || member(a, item.driveId) === null)
  }
  const readers = (item: Item): Set<string> => new Set(ACCOUNTS.filter(a => follows(a, item)).map(a => a.id))
  function tell(id: string, kind: News['kind'], who: ReadonlySet<string>, driveId: string | null): void {
    // "Change entries may be invalidated and replaced with a newer change entry for the corresponding item"
    news = news.filter(entry => entry.id !== id || entry.driveId !== driveId || [...entry.who].some(w => !who.has(w)))
    news.push({ n: ++count, id, kind, at: time(), who, driveId })
  }
  const store: Store = {
    items,
    drives,
    get news() {
      return news
    },
    last: () => count,
    freshId,
    above,
    below,
    children,
    grants,
    access,
    member,
    follows,
    root(account) {
      const id = rootId(account)
      const there = items.get(id)
      if (there) return there
      const made: Item = { ...blank(), id, name: 'My Drive', mime: FOLDER, owner: account, permissions: [permission('user', 'owner', account.mail)] }
      items.set(id, made)
      return made
    },
    add(given, by) {
      const parent = given.parent === null ? undefined : items.get(given.parent)
      const item: Item = { ...blank(), ...given, id: given.id ?? freshId(), driveId: parent?.driveId ?? null, changedBy: by }
      if (item.driveId !== null) item.owner = null
      if (item.owner) item.permissions = [permission('user', 'owner', item.owner.mail), ...item.permissions]
      item.versions = [{ id: item.revision, at: item.changed, by }]
      items.set(item.id, item)
      const who = readers(item)
      tell(item.id, 'file', who, item.driveId)
      told({ item, what: 'add', parts: [], who, driveId: item.driveId })
      if (parent) told({ item: parent, what: 'update', parts: ['children'], who: new Set(), driveId: null })
      return item
    },
    change(item, by, what, act, parts = []) {
      const all = [item, ...(parts.includes('permissions') || parts.includes('parents') ? below(item) : [])]
      const before = all.map(one => ({ one, who: readers(one), driveId: one.driveId }))
      const was = item.revision
      act()
      item.version++
      if (item.revision !== was) item.versions = [...item.versions, { id: item.revision, at: item.changed, by }].slice(-1000)
      if (by) item.changedBy = by
      for (const { one, who, driveId } of before) {
        const seen = new Set([...who, ...readers(one)])
        tell(one.id, 'file', seen, one.driveId)
        if (driveId !== one.driveId) tell(one.id, 'file', new Set(), driveId)
        told({ item: one, what: one === item ? what : 'update', parts: one === item ? parts : ['permissions'], who: seen, driveId: one.driveId ?? driveId })
      }
    },
    remove(item, by) {
      for (const child of children(item.id)) {
        // What belongs to somebody else does not go along with the folder: it lies nowhere then
        if (item.driveId === null && child.owner !== item.owner) store.change(child, by, 'update', () => (child.parent = null), ['parents'])
        else store.remove(child, by)
      }
      const who = readers(item)
      items.delete(item.id)
      tell(item.id, 'file', who, item.driveId)
      told({ item, what: 'remove', parts: [], who, driveId: item.driveId })
    },
    addDrive(name, by) {
      const id = `0A${randomBytes(12).toString('base64url').replace(/[-_]/g, 'x')}Uk9PVA`
      const drive: Drive = { id, name, made: time(), hidden: new Set(), restrictions: { domainUsersOnly: false, driveMembersOnly: false, copyRequiresWriterPermission: false, sharingFoldersRequiresOrganizerPermission: false } }
      drives.set(id, drive)
      items.set(id, { ...blank(), id, name: 'Drive', mime: FOLDER, driveId: id, permissions: [permission('user', 'organizer', by.mail)] })
      tellDrive(drive, members(drive))
      return drive
    },
    changeDrive(drive, act) {
      const before = members(drive)
      act()
      tellDrive(drive, new Set([...before, ...members(drive)]))
    },
    removeDrive(drive) {
      const before = members(drive)
      const top = items.get(drive.id)!
      for (const item of [top, ...below(top)]) items.delete(item.id)
      drives.delete(drive.id)
      tellDrive(drive, before)
    },
    inTrash: item => item.trashed !== null || above(item).some(folder => folder.trashed !== null),
    reset() {
      items.clear()
      drives.clear()
      news = []
      count = 100
    },
  }
  const members = (drive: Drive) => new Set(ACCOUNTS.filter(a => member(a, drive.id) !== null).map(a => a.id))
  function tellDrive(drive: Drive, who: ReadonlySet<string>): void {
    tell(drive.id, 'drive', who, null)
    tell(drive.id, 'drive', new Set(), drive.id)
    told({ item: null, what: 'update', parts: [], who, driveId: drive.id })
  }
  const blank = (): Item => ({
    id: '', name: '', mime: '', description: '', parent: null, driveId: null, owner: null, made: time(), changed: time(), changedBy: null, permissions: [], bytes: null, content: null, target: null, trashed: null, trashedBy: null,
    properties: {}, appProperties: {}, starred: new Set(), opened: new Map(), version: 1, revision: 1, versions: [], writersCanShare: true, copyNeedsWriter: false, byApp: false, abusive: false, indexable: '',
  })
  return store
}
