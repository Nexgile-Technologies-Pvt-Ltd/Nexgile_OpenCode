/**
 * Google Drive v3 of the made-up Google Workspace (BAS-3, #1982).
 *
 * - https://developers.google.com/workspace/drive/api/reference/rest/v3
 * - https://developers.google.com/workspace/drive/api/guides/handle-errors
 * - https://developers.google.com/workspace/drive/api/guides/limits
 * - https://developers.google.com/workspace/drive/api/guides/manage-sharing
 * - https://developers.google.com/workspace/drive/api/guides/enable-shareddrives
 */
import { createHash } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, textIn, typeOf, type Answer, type Command, type Input, type Refusal } from '../core.ts'
import { accountIn, accountOf, DOMAINS, inCompany, ofCompany, type Account } from './accounts.ts'
import { API_HOST, GOOGLE_DOCS, GoogleError, invalid, maskOf, notFound, rateLimit, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { CHANNEL_BODY, createChannels } from './channels.ts'
import { searchOf, sortOf, wrong, type Seen, type SortKey } from './drive-search.ts'
import { createStore, DOCUMENT, FOLDER, noBytes, permission, rank, ROLES, SHEET, SHORTCUT, SLIDES, type Drive as SharedDrive, type Item, type Permission, type Role, type Store } from './drive-store.ts'
import type { Gmail } from './gmail.ts'
import { scopesOf } from './scopes.ts'

const DOCS = `${GOOGLE_DOCS}/drive/api`
const DAY = 86_400_000
const MB = 1024 * 1024

/** An editor of Google: what is in a document of its kind, and as what it comes in and goes out. */
export interface Editor<T = unknown> {
  mime: string
  empty(name: string): T
  /** The types that it makes a document of. Null: it cannot read these bytes. */
  imports: readonly string[]
  read(type: string, bytes: Uint8Array, name: string): T | null
  /** Type → the ending of the file. */
  exports: Readonly<Record<string, string>>
  write(content: T, type: string, now: Date, name: string): Uint8Array
  /** For the search. */
  text(content: T): string
  copy(content: T): T
}
export interface Drive extends Api {
  store: Store
  /** For Docs, Sheets and Slides: the document, if the person and the app may. `wide`: the scopes that reach every file. */
  open(c: GoogleCall, id: string, need: Role, mime: string, wide: readonly string[]): Item
  /** A new one at the top of the own drive, as `documents.create` makes it. */
  create(c: GoogleCall, mime: string, name: string): Item
  /** The content changed. */
  touch(item: Item, by: Account): void
}

const EVERY = scopesOf('drive', 'drive.appdata', 'drive.file', 'drive.meet.readonly', 'drive.metadata', 'drive.metadata.readonly', 'drive.photos.readonly', 'drive.readonly')
const CONTENT = scopesOf('drive', 'drive.file', 'drive.meet.readonly', 'drive.readonly')
const CHANGE = scopesOf('drive', 'drive.appdata', 'drive.file')
const SHARE = scopesOf('drive', 'drive.file')
/** Those that reach files which the app did not make itself. */
const WIDE = scopesOf('drive', 'drive.readonly', 'drive.metadata', 'drive.metadata.readonly')

const USER = 'kind,displayName,photoLink,me,permissionId,emailAddress'
const PERMISSION = `kind,id,type,role,emailAddress,domain,displayName,photoLink,allowFileDiscovery,expirationTime,deleted,view,pendingOwner,inheritedPermissionsDisabled,permissionDetails(permissionType,role,inheritedFrom,inherited),teamDrivePermissionDetails`
const CAN = ['canAcceptOwnership', 'canAccessViaGenAi', 'canAddChildren', 'canAddMyDriveParent', 'canChangeCopyRequiresWriterPermission', 'canChangeItemDownloadRestriction', 'canChangeSecurityUpdateEnabled', 'canChangeViewersCanCopyContent', 'canComment', 'canCopy', 'canDelete', 'canDeleteChildren', 'canDisableInheritedPermissions', 'canDownload', 'canEdit', 'canEnableInheritedPermissions', 'canListChildren', 'canModifyContent', 'canModifyContentRestriction', 'canModifyEditorContentRestriction', 'canModifyLabels', 'canModifyOwnerContentRestriction', 'canMoveChildrenOutOfDrive', 'canMoveChildrenWithinDrive', 'canMoveItemIntoTeamDrive', 'canMoveItemOutOfDrive', 'canMoveItemWithinDrive', 'canReadDrive', 'canReadLabels', 'canReadRevisions', 'canRemoveChildren', 'canRemoveContentRestriction', 'canRemoveMyDriveParent', 'canRename', 'canShare', 'canStartApproval', 'canTrash', 'canTrashChildren', 'canUntrash']
/** Those that nobody may write, and `any`: what a map may hold is not named. */
const READ_ONLY = ['kind', 'driveId', 'teamDriveId', 'version', 'createdBy', 'webViewLink', 'webContentLink', 'iconLink', 'thumbnailLink', 'hasThumbnail', 'thumbnailVersion', 'viewedByMe', 'owners', 'lastModifyingUser', 'sharingUser', 'shared', 'ownedByMe', 'capabilities', 'permissions', 'permissionIds', 'hasAugmentedPermissions', 'fullFileExtension', 'fileExtension', 'md5Checksum', 'sha1Checksum', 'sha256Checksum', 'size', 'quotaBytesUsed', 'headRevisionId', 'exportLinks', 'isAppAuthorized', 'spaces', 'explicitlyTrashed', 'trashingUser', 'trashedTime', 'modifiedByMe', 'modifiedByMeTime', 'sharedWithMeTime', 'imageMediaMetadata', 'videoMediaMetadata', 'resourceKey', 'labelInfo']
const WRITTEN = ['id', 'name', 'mimeType', 'description', 'parents', 'properties', 'appProperties', 'shortcutDetails', 'starred', 'createdTime', 'modifiedTime', 'viewedByMeTime', 'writersCanShare', 'copyRequiresWriterPermission', 'contentHints', 'originalFilename', 'trashed', 'folderColorRgb', 'viewersCanCopyContent', 'contentRestrictions', 'downloadRestrictions', 'inheritedPermissionsDisabled', 'linkShareMetadata']
const FILE = [...READ_ONLY, ...WRITTEN]
  .filter(name => !['createdBy', 'owners', 'lastModifyingUser', 'sharingUser', 'trashingUser', 'capabilities', 'permissions', 'shortcutDetails'].includes(name))
  .concat(['owners', 'lastModifyingUser', 'sharingUser', 'trashingUser'].map(name => `${name}(${USER})`), `capabilities(${CAN.join(',')})`, `permissions(${PERMISSION})`, 'shortcutDetails(targetId,targetMimeType,targetResourceKey,targetUrl)')
  .join(',')
const RESTRICTIONS = 'adminManagedRestrictions,copyRequiresWriterPermission,domainUsersOnly,driveMembersOnly,sharingFoldersRequiresOrganizerPermission,downloadRestriction'
const DRIVE = `kind,id,name,colorRgb,themeId,createdTime,hidden,orgUnitId,backgroundImageLink,backgroundImageFile,capabilities,restrictions(${RESTRICTIONS})`
/** What `fields` may name for the answer of a route. */
const KNOWN: Record<string, string> = {
  '/about': `kind,user(${USER}),storageQuota(limit,usage,usageInDrive,usageInDriveTrash),importFormats,exportFormats,maxImportSizes,maxUploadSize,appInstalled,folderColorPalette,driveThemes,teamDriveThemes,canCreateDrives,canCreateTeamDrives`,
  '/files': `kind,nextPageToken,incompleteSearch,files(${FILE})`,
  '/files/generateIds': 'kind,space,ids',
  '/files/{file}': FILE,
  '/files/{file}/copy': FILE,
  '/files/{file}/revisions': `kind,nextPageToken,revisions(kind,id,mimeType,modifiedTime,keepForever,published,lastModifyingUser(${USER}),originalFilename,md5Checksum,size)`,
  '/files/{file}/permissions': `kind,nextPageToken,permissions(${PERMISSION})`,
  '/files/{file}/permissions/{permission}': PERMISSION,
  '/drives': `kind,nextPageToken,drives(${DRIVE})`,
  '/drives/{drive}': DRIVE,
  '/changes': `kind,nextPageToken,newStartPageToken,changes(kind,type,changeType,time,removed,fileId,file(${FILE}),driveId,teamDriveId,drive(${DRIVE}))`,
  '/changes/startPageToken': 'kind,startPageToken',
}
const TREES = new Map(Object.entries(KNOWN).map(([route, names]) => [route, maskOf(names)]))
/** Maps whose names are the app's own. */
const FREE = ['properties', 'appProperties', 'exportLinks', 'importFormats', 'exportFormats', 'maxImportSizes', 'capabilities']

/** A quota: "read 5, list 100, edit 50, download 200". */
const UNITS = { project: 1_000_000, person: 325_000 }

/** Refusals of the documents that need more than a test can do, such as 500 million files: a command orders them. */
const ORDERED: Readonly<Record<string, { status: number; message: string; domain?: string; on: 'any' | 'make' | 'share' | 'move' | 'export' }>> = {
  domainPolicy: { status: 403, message: 'The domain administrators have disabled Drive apps.', on: 'any' },
  dailyLimitExceeded: { status: 403, message: 'Daily Limit Exceeded', domain: 'usageLimits', on: 'any' },
  rateLimitExceeded: { status: 429, message: 'Rate Limit Exceeded', domain: 'usageLimits', on: 'any' },
  storageQuotaExceeded: { status: 403, message: 'The user\'s Drive storage quota has been exceeded.', on: 'make' },
  activeItemCreationLimitExceeded: { status: 403, message: 'This account has exceeded the creation limit of 500 million items. To create more items, permanently delete some items.', on: 'make' },
  numChildrenInNonRootLimitExceeded: { status: 403, message: 'The limit for this folder\'s number of children (files and folders) has been exceeded.', on: 'make' },
  teamDriveFileLimitExceeded: { status: 403, message: 'The file limit for this shared drive has been exceeded.', on: 'make' },
  sharingRateLimitExceeded: { status: 403, message: 'Rate limit exceeded. User message: "These item(s) could not be shared because a rate limit was exceeded"', on: 'share' },
  fileWriterTeamDriveMoveInDisabled: { status: 403, message: 'The domain administrator has not allowed writers to move items into a shared drive.', on: 'move' },
  exportSizeLimitExceeded: { status: 403, message: 'This file is too large to be exported.', on: 'export' },
}

const missing = (id: string, what = 'File', location = 'fileId') => new GoogleError(404, 'notFound', `${what} not found: ${id.slice(0, 200)}.`, { location, locationType: 'parameter' })
const refused = (reason: string, message: string, status = 403) => new GoogleError(status, reason, message)
const noRight = (id: string) => refused('insufficientFilePermissions', `The user does not have sufficient permissions for file ${id}.`)
const forbidden = () => new GoogleError(403, 'forbidden', 'The caller does not have permission')
const aclChange = () => refused('invalidSharingRequest', 'Bad Request. User message: "ACL change not allowed."', 400)
const flagIn = (c: GoogleCall, name: string): boolean => {
  const value = c.query.get(name)
  if (value !== null && value !== 'true' && value !== 'false') throw wrong(name)
  return value === 'true'
}
const iso = (at: number) => new Date(at).toISOString()

export function createDrive(base: Base, gmail: Gmail, editors: readonly Editor[]): Drive {
  const { around } = base
  const channels = createChannels(base, 'drive')
  const time = () => around.now().getTime()
  let generated = new Set<string>()
  let used = new Set<string>()
  let asked = new Map<string, string>()
  let mails: { to: string; about: string; at: string }[] = []
  let left = new Set<string>()
  let orders: { reason: string; times: number }[] = []
  let policy = { outside: true, links: true, mails: true, incomplete: false }

  const store = createStore(around, ({ item, what, parts, who, driveId }) => {
    if (item) channels.tell(`file/${item.id}`, what, parts.length > 0 ? { 'x-goog-changed': parts.join(',') } : {})
    for (const one of [...who, ...(driveId === null ? [] : [driveId])]) channels.tell(`changes/${one}`, 'change')
  })
  const editorOf = (mime: string) => editors.find(e => e.mime === mime)

  // ── Who may what ──────────────────────────────────────────────────────────────────────

  /** The app reaches only its own files. */
  const narrow = (c: GoogleCall, wide: readonly string[] = WIDE) => !c.scopes.some(s => wide.includes(s))
  function find(c: GoogleCall, id: string, need: Role = 'reader', { wide = WIDE, anyDrive = flagIn(c, 'supportsAllDrives') || flagIn(c, 'supportsTeamDrives') } = {}): Item {
    const item = id === 'root' ? store.root(c.account) : store.items.get(id)
    if (!item || (item.driveId !== null && !anyDrive)) throw missing(id)
    const { role } = store.access(c.account, item)
    if (role === null) throw missing(id)
    if (narrow(c, wide) && !item.byApp && id !== 'root') {
      if (need === 'reader') throw missing(id)
      throw refused('appNotAuthorizedToFile', `The user has not granted the app ${c.service ? 'service' : 'made-up'} write access to the file ${id}.`)
    }
    if (rank(role) < rank(need)) throw noRight(id)
    return item
  }
  const roleOf = (c: GoogleCall, item: Item) => store.access(c.account, item).role
  function mayShare(c: GoogleCall, item: Item): boolean {
    const role = roleOf(c, item)
    if (item.driveId === null) return role === 'owner' || (role === 'writer' && item.writersCanShare)
    if (item.id === item.driveId) return role === 'organizer'
    if (item.mime !== FOLDER) return rank(role) >= rank('writer')
    return role === 'organizer' || (role === 'fileOrganizer' && !store.drives.get(item.driveId)!.restrictions.sharingFoldersRequiresOrganizerPermission)
  }
  const mayDownload = (c: GoogleCall, item: Item) => (!item.copyNeedsWriter && !(item.driveId !== null && store.drives.get(item.driveId)!.restrictions.copyRequiresWriterPermission)) || rank(roleOf(c, item)) >= rank('writer')

  // ── What an answer shows ──────────────────────────────────────────────────────────────────

  const userOf = (c: GoogleCall, a: Account) => ({ kind: 'drive#user', displayName: left.has(a.id) ? a.mail : a.name, me: a === c.account, permissionId: a.id, ...(left.has(a.id) ? {} : { emailAddress: a.mail }) })
  function permissionOf(item: Item, { permission: p, own, from }: ReturnType<Store['grants']>[number]) {
    const account = p.mail === null ? undefined : accountOf(p.mail)
    const gone = account !== undefined && left.has(account.id)
    return {
      kind: 'drive#permission', id: p.id, type: p.type, role: p.role, ...(p.mail !== null && !gone ? { emailAddress: p.mail } : {}), ...(p.domain !== null ? { domain: p.domain } : {}),
      displayName: p.type === 'domain' ? 'Fabrikam' : p.type === 'anyone' ? undefined : gone ? '' : (account?.name ?? p.mail), ...(p.type === 'domain' || p.type === 'anyone' ? { allowFileDiscovery: p.found } : { deleted: gone }), ...(p.type === 'user' ? { pendingOwner: false } : {}),
      ...(p.until !== null ? { expirationTime: iso(p.until) } : {}),
      ...(item.driveId === null ? {} : {
        permissionDetails: [...(own ? [{ permissionType: item.id === item.driveId ? 'member' : 'file', role: own.role, inherited: false }] : []), ...(from ? [{ permissionType: from.id === item.driveId ? 'member' : 'file', role: p.role, inherited: true, inheritedFrom: from.id }] : [])],
      }),
    }
  }
  const linkOf = (item: Item) => {
    const kind = { [DOCUMENT]: 'document', [SHEET]: 'spreadsheets', [SLIDES]: 'presentation' }[item.mime]
    return kind ? `https://docs.google.com/${kind}/d/${item.id}/edit?usp=drivesdk` : item.mime === FOLDER ? `https://drive.google.com/drive/folders/${item.id}` : `https://drive.google.com/file/d/${item.id}/view?usp=drivesdk`
  }
  const visibilityOf = (item: Item): Seen['visibility'] => {
    const all = store.grants(item).map(g => g.permission)
    const [anyone, domain] = [all.filter(p => p.type === 'anyone'), all.filter(p => p.type === 'domain')]
    return anyone.some(p => p.found) ? 'anyoneCanFind' : anyone.length > 0 ? 'anyoneWithLink' : domain.some(p => p.found) ? 'domainCanFind' : domain.length > 0 ? 'domainWithLink' : 'limited'
  }
  function fileOf(c: GoogleCall, item: Item): Record<string, unknown> {
    const role = roleOf(c, item)
    const [writes, owns, shared] = [rank(role) >= rank('writer'), role === 'owner', item.driveId !== null]
    const folder = item.mime === FOLDER
    const top = item.parent === null && (item.id === item.driveId || item.id === store.root(item.owner ?? c.account).id)
    const parent = item.parent === null ? undefined : store.items.get(item.parent)
    const grants = store.grants(item)
    const extension = /\.([A-Za-z0-9]+)$/.exec(item.name)?.[1]
    const hash = (name: string) => createHash(name).update(item.bytes ?? '').digest('hex')
    const can = {
      canAddChildren: folder && writes, canChangeCopyRequiresWriterPermission: writes, canComment: rank(role) >= rank('commenter'), canCopy: !folder && mayDownload(c, item), canDelete: !top && (shared ? role === 'organizer' : owns),
      canDownload: !folder && mayDownload(c, item), canEdit: writes, canListChildren: folder, canModifyContent: writes, canMoveItemOutOfDrive: !top && (shared ? role === 'organizer' : owns), canMoveItemWithinDrive: !top && (shared ? rank(role) >= rank('fileOrganizer') : writes), canReadRevisions: writes,
      canRename: writes && !top, canShare: mayShare(c, item), canTrash: !top && (shared ? rank(role) >= rank('fileOrganizer') : owns), canUntrash: !top && (shared ? rank(role) >= rank('fileOrganizer') : owns), ...(shared ? { canReadDrive: store.member(c.account, item.driveId!) !== null } : {}),
    }
    return {
      kind: 'drive#file', id: item.id, name: item.name, mimeType: item.mime, ...(item.description ? { description: item.description } : {}), starred: item.starred.has(c.account.id), trashed: store.inTrash(item), explicitlyTrashed: item.trashed !== null,
      // A folder that the person does not see is not named
      ...(parent && store.access(c.account, parent).role !== null && !(narrow(c) && !parent.byApp) ? { parents: [parent.id] } : {}),
      ...(Object.keys(item.properties).length > 0 ? { properties: item.properties } : {}), ...(Object.keys(item.appProperties).length > 0 ? { appProperties: item.appProperties } : {}),
      spaces: ['drive'], version: String(item.version), webViewLink: linkOf(item), createdTime: iso(item.made), modifiedTime: iso(item.changed), modifiedByMe: item.changedBy === c.account, ...(item.changedBy ? { lastModifyingUser: userOf(c, item.changedBy) } : {}),
      viewedByMe: item.opened.has(c.account.id), ...(item.opened.has(c.account.id) ? { viewedByMeTime: iso(item.opened.get(c.account.id)!) } : {}), copyRequiresWriterPermission: item.copyNeedsWriter, isAppAuthorized: item.byApp, permissionIds: grants.map(g => g.permission.id), capabilities: can,
      // "Not populated for items in shared drives"
      ...(shared
        ? { driveId: item.driveId, teamDriveId: item.driveId, hasAugmentedPermissions: item.permissions.length > 0 && item.id !== item.driveId, ...(item.trashed !== null ? { trashedTime: iso(item.trashed), ...(item.trashedBy ? { trashingUser: userOf(c, item.trashedBy) } : {}) } : {}) }
        : { owners: item.owner ? [userOf(c, item.owner)] : [], ownedByMe: owns, shared: grants.length > 1, writersCanShare: item.writersCanShare, ...(can.canShare ? { permissions: grants.map(g => permissionOf(item, g)) } : {}) }),
      ...(item.target ? { shortcutDetails: { targetId: item.target.id, targetMimeType: item.target.mime } } : {}),
      ...(noBytes(item.mime)
        ? editorOf(item.mime) ? { size: '1024', quotaBytesUsed: '1024', exportLinks: Object.fromEntries(Object.entries(editorOf(item.mime)!.exports).map(([type, ending]) => [type, `https://docs.google.com/feeds/download/export?id=${item.id}&exportFormat=${ending}`])) } : { quotaBytesUsed: '0' }
        : {
            size: String(item.bytes!.byteLength), quotaBytesUsed: String(item.bytes!.byteLength), md5Checksum: hash('md5'), sha1Checksum: hash('sha1'), sha256Checksum: hash('sha256'), headRevisionId: `0B${Buffer.from(`${item.id}/${item.revision}`).toString('base64url')}`, originalFilename: item.name,
            ...(extension ? { fileExtension: extension, fullFileExtension: extension } : {}), webContentLink: `https://drive.google.com/uc?id=${item.id}&export=download`,
          }),
    }
  }
  const driveOf = (c: GoogleCall, drive: SharedDrive) => {
    const role = store.member(c.account, drive.id)
    return {
      kind: 'drive#drive', id: drive.id, name: drive.name, createdTime: iso(drive.made), hidden: drive.hidden.has(c.account.id), restrictions: { adminManagedRestrictions: false, ...drive.restrictions },
      capabilities: { canAddChildren: rank(role) >= rank('writer'), canListChildren: true, canManageMembers: role === 'organizer', canRenameDrive: role === 'organizer', canDeleteDrive: role === 'organizer', canEdit: rank(role) >= rank('writer'), canShare: role === 'organizer', canTrashChildren: rank(role) >= rank('fileOrganizer'), canDeleteChildren: role === 'organizer', canDownload: true, canCopy: true, canComment: rank(role) >= rank('commenter') },
    }
  }
  /** Without `fields` an answer has only a few of them. */
  const short = <T extends Record<string, unknown>>(c: GoogleCall, full: T, ...names: string[]): Record<string, unknown> => (c.query.get('fields') ? full : Object.fromEntries(names.filter(name => name in full).map(name => [name, full[name]])))
  const shortFile = (c: GoogleCall, item: Item) => short(c, fileOf(c, item), 'kind', 'id', 'name', 'mimeType', 'driveId', 'teamDriveId')
  const shortPermission = (c: GoogleCall, item: Item, id: string) => short(c, permissionOf(item, store.grants(item).find(g => g.permission.id === id)!), 'kind', 'id', 'type', 'role')

  // ── Making and changing ─────────────────────────────────────────────────────────────────

  /** What a body says about a file; `making`: a new one, whose folder may be named here. */
  function about(c: GoogleCall, making: boolean) {
    const { body } = c
    const odd = Object.keys(body).find(name => !FILE_NAMES.has(name))
    if (odd) throw invalid(`Invalid JSON payload received. Unknown name "${odd.slice(0, 80)}": Cannot find field.`)
    if (!making && body.parents !== undefined) throw refused('fieldNotWritable', 'The parents field is not directly writable in update requests. Use the addParents and removeParents parameters instead.')
    if (Object.keys(body).some(name => READ_ONLY.includes(name)) || (!making && body.id !== undefined)) throw refused('fieldNotWritable', 'The resource body includes fields which are not directly writable.')
    const text = (name: string) => {
      const value = body[name]
      if (value !== undefined && typeof value !== 'string') throw invalid(`Invalid value at 'file.${name}' (TYPE_STRING)`)
      return value
    }
    const flag = (name: string) => {
      const value = body[name]
      if (value !== undefined && typeof value !== 'boolean') throw invalid(`Invalid value at 'file.${name}' (TYPE_BOOL)`)
      return value
    }
    const map = (name: 'properties' | 'appProperties') => {
      const value = body[name]
      if (value === undefined) return undefined
      if (!isRecord(value)) throw invalid(`Invalid value at 'file.${name}'`)
      for (const [key, held] of Object.entries(value)) {
        if (held !== null && typeof held !== 'string') throw invalid(`Invalid value at 'file.${name}' (TYPE_STRING)`)
        // "Maximum of 124 bytes per property string (including both key and value)"
        if (Buffer.byteLength(key + (held ?? '')) > 124) throw refused('propertyTooLong', 'The property key and value together have at most 124 bytes.', 400)
      }
      return value as Record<string, string | null>
    }
    const moment = (name: string) => {
      const value = text(name)
      if (value === undefined) return undefined
      const at = Date.parse(value)
      if (Number.isNaN(at)) throw invalid(`Invalid value at 'file.${name}' (TYPE_DATETIME), "${value.slice(0, 40)}"`)
      return at
    }
    return { name: text('name'), mime: text('mimeType'), description: text('description'), starred: flag('starred'), trashed: flag('trashed'), writersCanShare: flag('writersCanShare'), copyNeedsWriter: flag('copyRequiresWriterPermission'), properties: map('properties'), appProperties: map('appProperties'), made: moment('createdTime'), changed: moment('modifiedTime'), viewed: moment('viewedByMeTime'), indexable: isRecord(body.contentHints) && typeof body.contentHints.indexableText === 'string' ? body.contentHints.indexableText : undefined }
  }
  const merged = (before: Record<string, string>, fresh: Record<string, string | null> | undefined) => Object.fromEntries(Object.entries({ ...before, ...fresh }).filter((entry): entry is [string, string] => entry[1] !== null))

  /** The folder that something goes into. */
  function folderFor(c: GoogleCall, given: unknown): Item {
    if (given !== undefined && (!Array.isArray(given) || given.some(id => typeof id !== 'string'))) throw invalid('Invalid value at \'file.parents\'')
    const ids = (given as string[] | undefined) ?? []
    if (ids.length > 1) throw refused('teamDrivesParentLimit', 'A shared drive item must have exactly one parent.')
    if (ids.length === 0) return store.root(c.account)
    const folder = find(c, ids[0]!, 'reader', { wide: CHANGE })
    if (folder.mime !== FOLDER) throw refused('parentNotAFolder', 'The specified parent is not a folder.')
    if (rank(roleOf(c, folder)) < rank('writer')) throw refused('insufficientParentPermissions', 'Insufficient permissions for the specified parent.')
    deep(folder, 1)
    return folder
  }
  function deep(folder: Item, more: number): void {
    if (store.above(folder).length + more <= 100) return
    if (folder.driveId !== null) throw refused('teamDriveHierarchyTooDeep', 'The shared drive hierarchy depth will exceed the limit.')
    throw refused('myDriveHierarchyDepthLimitExceeded', `Your My Drive can't contain more than 100 levels of folders. For details, see ${DOCS}/guides/handle-errors#nested-folder-levels.`)
  }
  /** "Service accounts don't have storage quota and can't own files" */
  function ownable(c: GoogleCall, folder: Item): void {
    if (folder.driveId === null && c.account.kind === 'service') throw refused('storageQuotaExceeded', `Service Accounts do not have storage quota. Leverage shared drives (${DOCS}/guides/about-shareddrives), or use OAuth delegation (http://support.google.com/a/answer/7281227) instead.`)
  }
  function idFor(given: unknown, mime: string): string | undefined {
    if (given === undefined) return undefined
    if (typeof given !== 'string') throw invalid('Invalid value at \'file.id\' (TYPE_STRING)')
    if (used.has(given) || store.items.has(given)) throw refused('fileIdInUse', 'A file already exists with the provided ID.', 409)
    if (noBytes(mime) && mime !== FOLDER && mime !== SHORTCUT) throw invalid('Generated IDs are not supported for Docs Editors formats.')
    if (!generated.has(given)) throw invalid('The provided file ID is not usable.')
    return given
  }
  /** What the bytes become in a file of this type. */
  function contentFor(mime: string, media: { type: string; bytes: Uint8Array } | null, name: string): Pick<Item, 'bytes' | 'content'> {
    const editor = editorOf(mime)
    if (editor) {
      const content = media === null ? editor.empty(name) : editor.imports.includes(media.type) ? editor.read(media.type, media.bytes, name) : null
      if (content === null) throw refused('conversionUnsupportedConversionPath', 'The requested conversion is not supported.', 400)
      return { bytes: null, content }
    }
    if (noBytes(mime)) {
      if (media !== null) throw refused('badRequest', `A ${mime} has no content.`, 400)
      if (mime !== FOLDER && mime !== SHORTCUT) throw refused('badRequest', `The made-up Drive does not make a ${mime}.`, 400)
      return { bytes: null, content: null }
    }
    return { bytes: media?.bytes ?? new Uint8Array(0), content: null }
  }
  function create(c: GoogleCall): Item {
    const given = about(c, true)
    const mime = given.mime ?? c.media?.type ?? 'application/octet-stream'
    let target: Item | null = null
    if (mime === SHORTCUT) {
      const id = isRecord(c.body.shortcutDetails) ? c.body.shortcutDetails.targetId : undefined
      if (typeof id !== 'string') throw refused('shortcutTargetInvalid', 'The shortcut target is invalid.', 400)
      target = find(c, id)
      if (target.mime === SHORTCUT) throw refused('shortcutTargetInvalid', 'The shortcut target is invalid.', 400)
    }
    const folder = folderFor(c, c.body.parents)
    ownable(c, folder)
    const name = given.name ?? target?.name ?? 'Untitled'
    const id = idFor(c.body.id, mime)
    const content = contentFor(mime, c.media, name)
    if (id) used.add(id)
    const now = time()
    return store.add({
      ...(id ? { id } : {}), name, mime, ...content, parent: folder.id, owner: c.account, target: target && { id: target.id, mime: target.mime }, description: given.description ?? '', properties: merged({}, given.properties), appProperties: merged({}, given.appProperties),
      made: given.made ?? now, changed: given.changed ?? now, starred: new Set(given.starred ? [c.account.id] : []), writersCanShare: given.writersCanShare ?? true, copyNeedsWriter: given.copyNeedsWriter ?? false, indexable: given.indexable ?? '', byApp: true,
    }, c.account)
  }
  const list = (c: GoogleCall, name: string) => (c.query.get(name) ?? '').split(',').map(id => id.trim()).filter(id => id !== '').map(id => (id === 'root' ? store.root(c.account).id : id))
  /** To another folder: what a move asks for, and where it goes. */
  function move(c: GoogleCall, item: Item): (() => void) | null {
    const [add, take] = [list(c, 'addParents'), list(c, 'removeParents')]
    if (add.length === 0 && take.length === 0) return null
    for (const id of take) if (id !== item.parent) throw missing(id)
    const target = add.length === 0 ? null : folderFor(c, add)
    if (!target || (item.parent !== null && target.id !== item.parent && !take.includes(item.parent))) {
      if (item.driveId !== null || target?.driveId) throw refused('teamDrivesParentLimit', 'A shared drive item must have exactly one parent.')
      throw refused('cannotAddParent', target ? 'Increasing the number of parents is not allowed' : 'A file needs a folder: name the new one with addParents.')
    }
    if (target.id === item.id || store.above(target).includes(item)) throw invalid('A folder cannot be moved into itself.')
    deep(target, 1 + Math.max(0, ...store.below(item).map(child => store.above(child).length - store.above(item).length)))
    const role = roleOf(c, item)
    if (item.driveId !== target.driveId) {
      if (item.driveId !== null && role !== 'organizer') throw noRight(item.id)
      if (target.driveId !== null && item.mime === FOLDER) throw refused('teamDrivesFolderMoveInNotSupported', 'Moving folders into shared drives is not supported.')
      if (item.driveId === null && role !== 'owner' && item.owner && store.member(item.owner, target.driveId!) === null) throw refused('fileOwnerNotMemberOfTeamDrive', 'Cannot move a file into a shared drive as a writer when the owner of the file is not a member of that shared drive.')
      ownable(c, target)
    } else if (item.driveId !== null && rank(role) < rank('fileOrganizer')) throw noRight(item.id)
    return () => {
      const owner = target.driveId === null ? (item.owner ?? c.account) : null
      for (const one of [item, ...store.below(item)]) {
        if (one.driveId === target.driveId) continue
        one.driveId = target.driveId
        one.owner = owner
        one.permissions = one.permissions.filter(p => p.role !== 'owner')
        if (owner) one.permissions = [permission('user', 'owner', owner.mail), ...one.permissions.filter(p => p.mail !== owner.mail)]
      }
      item.parent = target.id
    }
  }
  function update(c: GoogleCall): Item {
    const given = about(c, false)
    const personal = ['starred', 'viewedByMeTime']
    const item = find(c, c.at.file!, c.media || list(c, 'addParents').length > 0 || list(c, 'removeParents').length > 0 || Object.keys(c.body).some(name => !personal.includes(name)) ? 'writer' : 'reader')
    if (item.id === item.driveId || (item.parent === null && item.owner && item.id === store.root(item.owner).id)) throw noRight(item.id)
    const role = roleOf(c, item)
    if (given.trashed !== undefined && given.trashed !== (item.trashed !== null) && (item.driveId === null ? role !== 'owner' : rank(role) < rank('fileOrganizer'))) throw noRight(item.id)
    if (given.mime !== undefined && given.mime !== item.mime && (c.media === null || noBytes(given.mime) || noBytes(item.mime))) throw refused('fieldNotWritable', 'The resource body includes fields which are not directly writable.')
    const content = c.media ? contentFor(noBytes(item.mime) ? item.mime : (given.mime ?? c.media.type), c.media, item.name) : null
    const moves = move(c, item)
    const trash = given.trashed !== undefined && given.trashed !== (item.trashed !== null)
    const parts = [...(content ? ['content'] : []), ...(moves ? ['parents'] : []), ...(Object.keys(c.body).length > 0 ? ['properties'] : [])]
    store.change(item, c.account, trash ? (given.trashed ? 'trash' : 'untrash') : 'update', () => {
      if (given.name !== undefined) item.name = given.name
      if (given.description !== undefined) item.description = given.description
      if (given.starred !== undefined) item.starred[given.starred ? 'add' : 'delete'](c.account.id)
      if (given.viewed !== undefined) item.opened.set(c.account.id, given.viewed)
      if (given.writersCanShare !== undefined) item.writersCanShare = given.writersCanShare
      if (given.copyNeedsWriter !== undefined) item.copyNeedsWriter = given.copyNeedsWriter
      if (given.indexable !== undefined) item.indexable = given.indexable
      item.properties = merged(item.properties, given.properties)
      item.appProperties = merged(item.appProperties, given.appProperties)
      if (trash) [item.trashed, item.trashedBy] = given.trashed ? [time(), c.account] : [null, null]
      if (content) {
        Object.assign(item, content)
        item.revision++
        if (!noBytes(item.mime)) item.mime = given.mime ?? c.media!.type
      }
      moves?.()
      if (parts.some(part => part !== 'parents') && Object.keys(c.body).some(name => !personal.includes(name) && name !== 'trashed') || content) item.changed = given.changed ?? time()
    }, parts)
    return item
  }
  function copy(c: GoogleCall): Item {
    const given = about(c, true)
    const from = find(c, c.at.file!)
    if (from.mime === FOLDER || !mayDownload(c, from)) throw refused('cannotCopyFile', 'This file cannot be copied by the user.')
    const near = from.parent === null ? undefined : store.items.get(from.parent)
    // "The file inherits any discoverable parent of the source file"
    const folder = c.body.parents !== undefined || !near || rank(roleOf(c, near)) < rank('writer') || narrow(c) ? folderFor(c, c.body.parents) : near
    ownable(c, folder)
    const mime = given.mime ?? from.mime
    const name = given.name ?? `Copy of ${from.name}`
    const id = idFor(c.body.id, mime)
    // A document of Google does not become one of another kind
    if (mime !== from.mime && from.bytes === null) throw refused('conversionUnsupportedConversionPath', 'The requested conversion is not supported.', 400)
    const content = mime !== from.mime ? contentFor(mime, from.bytes && { type: from.mime, bytes: from.bytes }, name) : { bytes: from.bytes, content: editorOf(mime)?.copy(from.content) ?? null }
    if (id) used.add(id)
    return store.add({ ...(id ? { id } : {}), name, mime, ...content, parent: folder.id, owner: c.account, target: from.target, description: given.description ?? from.description, properties: merged(from.properties, given.properties), appProperties: merged(from.appProperties, given.appProperties), byApp: true }, c.account)
  }

  // ── Reading ────────────────────────────────────────────────────────────────────────

  const contentRight = (c: GoogleCall) => {
    if (!c.scopes.some(s => CONTENT.includes(s))) throw refused('insufficientPermissions', 'Request had insufficient authentication scopes.')
  }
  function download(c: GoogleCall, item: Item): Answer {
    contentRight(c)
    if (item.bytes === null) throw refused('fileNotDownloadable', 'Only files with binary content can be downloaded. Use Export with Docs Editors files.')
    if (!mayDownload(c, item)) throw refused('cannotDownloadFile', 'This file cannot be downloaded by the user.')
    // "The user is either the file owner or an organizer of the shared drive in which the file resides"
    if (item.abusive && !(flagIn(c, 'acknowledgeAbuse') && ['owner', 'organizer'].includes(roleOf(c, item) ?? ''))) throw refused('cannotDownloadAbusiveFile', 'This file has been identified as malware or spam and cannot be downloaded.')
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.call.headers.range ?? '')
    const size = item.bytes.byteLength
    if (!range || (range[1] === '' && range[2] === '')) return { status: 200, headers: { 'content-type': item.mime, 'accept-ranges': 'bytes' }, body: item.bytes }
    const [first, last] = range[1] === '' ? [Math.max(0, size - Number(range[2])), size - 1] : [Number(range[1]), Math.min(range[2] === '' ? size - 1 : Number(range[2]), size - 1)]
    if (first >= size || first > last) throw new GoogleError(416, 'requestedRangeNotSatisfiable', 'Request range not satisfiable', { headers: { 'content-range': `bytes */${size}` } })
    return { status: 206, headers: { 'content-type': item.mime, 'content-range': `bytes ${first}-${last}/${size}` }, body: item.bytes.subarray(first, last + 1) }
  }
  function exported(c: GoogleCall): Answer {
    // This method alone does not ask whether the app knows shared drives
    const item = find(c, c.at.file!, 'reader', { anyDrive: true })
    contentRight(c)
    const type = c.query.get('mimeType')
    if (!type) throw new GoogleError(400, 'required', 'Required parameter: mimeType', { location: 'mimeType', locationType: 'parameter' })
    const editor = editorOf(item.mime)
    if (!editor) throw refused('fileNotExportable', 'Export only supports Docs Editors files.')
    if (!mayDownload(c, item)) throw refused('cannotExportFile', 'This file cannot be exported by the user.')
    if (editor.exports[type] === undefined) throw refused('badRequest', 'The requested conversion is not supported.', 400)
    const bytes = editor.write(item.content, type, around.now(), item.name)
    if (bytes.byteLength > 10 * MB) throw refused('exportSizeLimitExceeded', 'This file is too large to be exported.')
    return { status: 200, headers: { 'content-type': type }, body: bytes }
  }
  const mailsOf = (item: Item, least: Role) => store.grants(item).filter(g => rank(g.permission.role) >= rank(least)).flatMap(g => g.permission.mail ?? [])
  const sharedWith = (account: Account, item: Item) => item.driveId === null && item.owner !== account && item.permissions.some(p => p.mail !== null && (p.mail === account.mail || accountOf(p.mail)?.members.includes(account.mail)))
  function seenBy(c: GoogleCall, item: Item): Seen {
    const parent = item.parent === null ? undefined : store.items.get(item.parent)
    return {
      name: item.name, mime: item.mime, changed: item.changed, made: item.made, viewed: item.opened.get(c.account.id) ?? null, trashed: store.inTrash(item), starred: item.starred.has(c.account.id), parents: parent && store.access(c.account, parent).role !== null ? [parent.id] : [],
      get text() {
        return [item.name, item.description, item.indexable, item.bytes && item.mime.startsWith('text/') ? new TextDecoder().decode(item.bytes) : '', editorOf(item.mime)?.text(item.content) ?? ''].join('\n')
      },
      owners: item.owner ? [item.owner.mail] : [], writers: mailsOf(item, 'writer'), readers: mailsOf(item, 'reader'), sharedWithMe: sharedWith(c.account, item), properties: item.properties, appProperties: item.appProperties, get visibility() {
        return visibilityOf(item)
      },
      target: item.target?.id ?? null, targetMime: item.target?.mime ?? null,
    }
  }
  const memberOf = (c: GoogleCall, id: string): SharedDrive => {
    const drive = store.drives.get(id)
    if (!drive || store.member(c.account, id) === null) throw missing(id, 'Shared drive', 'driveId')
    return drive
  }
  function listed(c: GoogleCall): Answer {
    const corpora = c.query.get('corpora') ?? 'user'
    const driveId = c.query.get('driveId')
    const all = flagIn(c, 'includeItemsFromAllDrives')
    if (!['user', 'domain', 'drive', 'allDrives'].includes(corpora)) throw wrong('corpora')
    if ((c.query.get('spaces') ?? 'drive') !== 'drive') throw wrong('spaces', 'The made-up Drive has the space drive only.')
    if (all && !flagIn(c, 'supportsAllDrives')) throw wrong('supportsAllDrives', 'The supportsAllDrives parameter must be true when includeItemsFromAllDrives is true.')
    if ((driveId !== null) !== (corpora === 'drive')) throw wrong('driveId', 'The driveId parameter must be specified if and only if corpora is set to drive.')
    if (corpora === 'drive' || corpora === 'allDrives') if (!all) throw wrong('includeItemsFromAllDrives', `The includeItemsFromAllDrives parameter must be true when corpora is ${corpora}.`)
    if (driveId !== null) memberOf(c, driveId)
    const { test, fullText } = searchOf(c.query.get('q') ?? '', c.account.mail, store.root(c.account).id)
    const sort = sortOf(c.query.get('orderBy'), fullText)
    const own = narrow(c)
    const found = [...store.items.values()].filter(item => {
      if ((item.parent === null && (item.id === item.driveId || item.id === store.root(item.owner ?? c.account).id)) || (item.driveId !== null && !all) || (own && !item.byApp)) return false
      const { role, linked } = store.access(c.account, item)
      if (role === null) return false
      const mine = item.driveId === null ? !linked || item.opened.has(c.account.id) : item.opened.has(c.account.id) || item.changedBy === c.account || item.permissions.some(p => p.mail === c.account.mail)
      switch (corpora) {
        case 'user': if (!mine) return false; break
        case 'domain': if (!store.grants(item).some(g => g.permission.type === 'domain')) return false; break
        case 'drive': if (item.driveId !== driveId) return false; break
        default: if (!mine && (item.driveId === null || store.member(c.account, item.driveId) === null)) return false
      }
      return test(seenBy(c, item))
    })
    const value = (item: Item, key: SortKey): string | number => ({
      createdTime: () => item.made, folder: () => (item.mime === FOLDER ? 0 : 1), modifiedByMeTime: () => (item.changedBy === c.account ? item.changed : 0), modifiedTime: () => item.changed, name: () => item.name.toLowerCase(), name_natural: () => item.name.toLowerCase(),
      quotaBytesUsed: () => item.bytes?.byteLength ?? 0, recency: () => Math.max(item.changed, item.opened.get(c.account.id) ?? 0), sharedWithMeTime: () => (sharedWith(c.account, item) ? item.made : 0), starred: () => (item.starred.has(c.account.id) ? 0 : 1), viewedByMeTime: () => item.opened.get(c.account.id) ?? 0,
    })[key]()
    const order = sort.length > 0 ? sort : [{ key: 'modifiedTime' as const, down: true }]
    found.sort((a, b) => {
      for (const { key, down } of order) {
        const [x, y] = [value(a, key), value(b, key)]
        const diff = typeof x === 'string' ? x.localeCompare(y as string, 'en', { numeric: key === 'name_natural' }) : x - (y as number)
        if (diff !== 0) return down ? -diff : diff
      }
      return 0
    })
    const page = base.page(c, found, { usual: 100, most: 1000, name: 'pageSize' })
    return { status: 200, body: { kind: 'drive#fileList', ...page.next, incompleteSearch: corpora === 'allDrives' && policy.incomplete, files: page.items.map(item => shortFile(c, item)) } }
  }

  // ── Sharing ────────────────────────────────────────────────────────────────────────

  function until(c: GoogleCall, type: string): number | null {
    const given = c.body.expirationTime
    if (given === undefined) return null
    const at = typeof given === 'string' ? Date.parse(given) : Number.NaN
    if (Number.isNaN(at)) throw invalid('Invalid value at \'permission.expirationTime\' (TYPE_DATETIME)')
    // "They can only be set on user and group permissions", "in the future", "not more than a year in the future"
    if (!['user', 'group'].includes(type) || at <= time() || at > time() + 366 * DAY) throw refused('invalidExpirationTime', 'An expiration date is only for users and groups, in the future, and at most a year ahead.')
    return at
  }
  const roleIn = (c: GoogleCall): Role => {
    if (!ROLES.includes(c.body.role as Role)) throw new GoogleError(400, c.body.role === undefined ? 'required' : 'invalid', c.body.role === undefined ? 'The permission role field is required.' : 'The specified role is invalid or not supported.')
    return c.body.role as Role
  }
  function shareable(c: GoogleCall): Item {
    const item = find(c, c.at.file!, 'reader', { wide: CHANGE })
    if (item.mime === SHORTCUT) throw aclChange()
    if (!mayShare(c, item)) throw noRight(item.id)
    return item
  }
  function fits(item: Item, role: Role): void {
    if (item.driveId !== null && role === 'owner') throw refused('ownerOnTeamDriveItemNotSupported', 'The owner role is not allowed in shared drives.')
    if (item.driveId === null && (role === 'organizer' || role === 'fileOrganizer')) throw refused('invalidRole', `The role ${role} is only for shared drives.`, 400)
  }
  function share(c: GoogleCall): Answer {
    const item = shareable(c)
    const { type, emailAddress, domain, allowFileDiscovery } = c.body
    if (typeof type !== 'string' || !['user', 'group', 'domain', 'anyone'].includes(type)) throw new GoogleError(400, type === undefined ? 'required' : 'invalid', type === undefined ? 'The permission type field is required.' : 'The specified type is invalid or not supported.')
    const role = roleIn(c)
    fits(item, role)
    const named = type === 'user' || type === 'group'
    if (named && (typeof emailAddress !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailAddress))) throw new GoogleError(400, 'invalid', 'The specified emailAddress is invalid or not applicable for the given permission type.')
    if (type === 'domain' && (typeof domain !== 'string' || domain === '')) throw new GoogleError(400, 'invalid', 'The specified domain is invalid or not applicable for the given permission type.')
    const mail = named ? (emailAddress as string).toLowerCase() : null
    const [says, message] = [c.query.get('sendNotificationEmail'), c.query.get('emailMessage')]
    flagIn(c, 'sendNotificationEmail')
    if (says !== null && (!named || (role === 'owner' && says === 'false'))) throw refused('sendNotificationEmail', 'The sendNotificationEmail parameter is only applicable for permissions of type \'user\' or \'group\', and must not be disabled for ownership transfers.')
    if (message !== null && (!named || says === 'false')) throw refused('emailMessage', 'The emailMessage parameter is only applicable when sendNotificationEmail=true and the permission type is \'user\' or \'group\'.')
    const account = mail === null ? undefined : accountOf(mail)
    if (role === 'owner') {
      if (!flagIn(c, 'transferOwnership')) throw refused('forbidden', 'The transferOwnership parameter must be enabled when the permission role is \'owner\'.')
      if (roleOf(c, item) !== 'owner' || !account?.person || !inCompany(account)) throw refused('invalidSharingRequest', 'Bad Request. User message: "You can\'t yet change the owner of this item."', 400)
    }
    const outside = type === 'anyone' || (mail !== null && !ofCompany(mail) && account?.kind !== 'service') || (type === 'domain' && !DOMAINS.includes(domain as (typeof DOMAINS)[number]))
    if (outside && (!policy.outside || (type === 'anyone' && !policy.links))) throw aclChange()
    if (item.driveId !== null) {
      const { domainUsersOnly, driveMembersOnly } = store.drives.get(item.driveId)!.restrictions
      if (outside && domainUsersOnly) throw refused('teamDriveDomainUsersOnlyRestriction', 'The shared drive only allows sharing with people of the domain.')
      if (item.id === item.driveId && !named) throw refused('invalidSharingRequest', 'Bad Request. User message: "ACL change not allowed."', 400)
      if (driveMembersOnly && item.id !== item.driveId && (!account || store.member(account, item.driveId) === null)) throw refused('teamDriveTeamMembersOnlyRestriction', 'The shared drive only allows sharing with its members.')
    }
    if (named && !account && says === 'false') throw refused('invalidSharingRequest', `Bad Request. User message: "You are trying to invite ${mail}. Since there is no Google account associated with this email address, you must check the "Notify people" box to invite this recipient."`, 400)
    if (named && account && (account.kind === 'group') !== (type === 'group')) throw new GoogleError(400, 'invalid', 'The specified emailAddress is invalid or not applicable for the given permission type.')
    const ends = until(c, type)
    const fresh = permission(type as Permission['type'], role, mail ?? (type === 'domain' ? (domain as string) : null), { found: allowFileDiscovery === true, until: ends })
    const before = item.permissions.find(p => p.id === fresh.id)
    store.change(item, null, 'update', () => {
      if (role === 'owner') {
        for (const p of item.permissions) if (p.role === 'owner') p.role = 'writer'
        item.owner = account!
        if (flagIn(c, 'moveToNewOwnersRoot')) item.parent = store.root(account!).id
      }
      // Somebody who has more already keeps it
      if (before) Object.assign(before, { role: rank(before.role) > rank(role) ? before.role : role, until: ends })
      else item.permissions.push(fresh)
    }, ['permissions'])
    if (named && says !== 'false') {
      if (!policy.mails) throw refused('invalidSharingRequest', `Bad Request. User message: "Sorry, the items were successfully shared but emails could not be sent to ${mail}."`, 400)
      mails.push({ to: mail!, about: item.name, at: iso(time()) })
      const what = item.id === item.driveId ? store.drives.get(item.driveId)!.name : item.name
      for (const to of account?.kind === 'group' ? account.members : [mail!]) {
        if (accountOf(to) && ofCompany(to)) gmail.arrive(to, { from: { name: `${c.account.name} (via Google Drive)`, mail: 'drive-shares-dm-noreply@google.com' }, subject: `Item shared with you: "${what}"`, text: `${c.account.name} (${c.account.mail}) shared an item with you.\n${message ? `\n${message}\n` : ''}\n${what}\n${linkOf(item)}` })
      }
    }
    return { status: 200, body: shortPermission(c, item, fresh.id) }
  }
  /** One right, to change it or to take it away. */
  function grantFor(c: GoogleCall, item: Item) {
    const found = store.grants(item).find(g => g.permission.id === c.at.permission)
    if (!found) throw missing(c.at.permission!, 'Permission', 'permissionId')
    return found
  }
  const inherited = (item: Item) => (item.driveId !== null ? refused('cannotModifyInheritedTeamDrivePermission', 'Cannot update or delete an inherited permission on a shared drive item.') : refused('cannotModifyInheritedPermission', 'Cannot update or delete an inherited permission: change it on the folder that it comes from.'))
  function reshare(c: GoogleCall): Answer {
    const item = shareable(c)
    const { own, from, permission: whole } = grantFor(c, item)
    const role = roleIn(c)
    fits(item, role)
    // "You cannot remove or reduce an inherited permission on a child item"
    if (from && rank(role) < rank(from.permissions.find(p => p.id === whole.id)?.role ?? null)) throw inherited(item)
    if (role === 'owner' || own?.role === 'owner') throw refused('forbidden', 'The transferOwnership parameter must be enabled when the permission role is \'owner\'.')
    const ends = until(c, whole.type)
    store.change(item, null, 'update', () => {
      if (own) Object.assign(own, { role, ...(c.body.expirationTime !== undefined ? { until: ends } : {}), ...(flagIn(c, 'removeExpiration') ? { until: null } : {}) })
      else item.permissions.push({ ...whole, role })
    }, ['permissions'])
    return { status: 200, body: shortPermission(c, item, whole.id) }
  }
  function unshare(c: GoogleCall): Answer {
    const item = find(c, c.at.file!, 'reader', { wide: CHANGE })
    const { own, permission: whole } = grantFor(c, item)
    // Everybody may give away their own right
    if (!mayShare(c, item) && whole.mail !== c.account.mail) throw noRight(item.id)
    if (!own) throw inherited(item)
    if (own.role === 'owner') throw noRight(item.id)
    store.change(item, null, 'update', () => (item.permissions = item.permissions.filter(p => p !== own)), ['permissions'])
    return { status: 204 }
  }

  // ── What changed ───────────────────────────────────────────────────────────────────────

  /** The list of a person, or of a shared drive. */
  function newsFor(c: GoogleCall): { driveId: string | null; from: number } {
    const driveId = c.query.get('driveId')
    if (driveId !== null) {
      if (!flagIn(c, 'supportsAllDrives') || !flagIn(c, 'includeItemsFromAllDrives')) throw wrong('driveId', 'The driveId parameter needs supportsAllDrives=true and includeItemsFromAllDrives=true.')
      memberOf(c, driveId)
    }
    const from = Number(c.query.get('pageToken') || Number.NaN)
    if (!Number.isInteger(from) || from < 1 || from > store.last() + 1) throw c.query.get('pageToken') ? wrong('pageToken') : new GoogleError(400, 'required', 'Required parameter: pageToken', { location: 'pageToken', locationType: 'parameter' })
    return { driveId, from }
  }
  function changes(c: GoogleCall): Answer {
    const { driveId, from } = newsFor(c)
    const [all, removals] = [flagIn(c, 'includeItemsFromAllDrives') && flagIn(c, 'supportsAllDrives'), c.query.get('includeRemoved') !== 'false']
    const latest = new Map<string, (typeof store.news)[number]>()
    for (const entry of store.news) {
      if (entry.n < from || (driveId === null ? !entry.who.has(c.account.id) : entry.driveId !== driveId)) continue
      latest.delete(entry.id)
      latest.set(entry.id, entry)
    }
    const shown = [...latest.values()].flatMap((entry): { n: number; change: Record<string, unknown> }[] => {
      const common = { kind: 'drive#change', type: entry.kind, changeType: entry.kind, time: iso(entry.at) }
      if (entry.kind === 'drive') {
        const drive = store.drives.get(entry.id)
        const removed = !drive || store.member(c.account, entry.id) === null
        return all && (removals || !removed) ? [{ n: entry.n, change: { ...common, removed, driveId: entry.id, ...(removed ? {} : { drive: short(c, driveOf(c, drive), 'kind', 'id', 'name') }) } }] : []
      }
      const item = store.items.get(entry.id)
      const removed = !item || (driveId === null ? !store.follows(c.account, item) : item.driveId !== driveId)
      if ((!removals && removed) || (!removed && item.driveId !== null && !all) || (narrow(c) && !(item?.byApp ?? true))) return []
      return [{ n: entry.n, change: { ...common, removed, fileId: entry.id, ...(removed ? {} : { file: shortFile(c, item) }) } }]
    })
    const size = Math.min(Number(c.query.get('pageSize') ?? 100), 1000, c.call.pageSize ?? Infinity)
    if (!Number.isInteger(size) || size < 1) throw wrong('pageSize')
    const page = shown.slice(0, size)
    return { status: 200, body: { kind: 'drive#changeList', ...(page.length < shown.length ? { nextPageToken: String(page.at(-1)!.n + 1) } : { newStartPageToken: String(store.last() + 1) }), changes: page.map(entry => entry.change) } }
  }

  // ── Shared drives ──────────────────────────────────────────────────────────────────────

  const manages = (c: GoogleCall): SharedDrive => {
    const drive = memberOf(c, c.at.drive!)
    if (store.member(c.account, drive.id) !== 'organizer') throw noRight(drive.id)
    return drive
  }
  function restrict(drive: SharedDrive, given: unknown): void {
    if (given === undefined) return
    if (!isRecord(given) || Object.entries(given).some(([name, on]) => !(name in drive.restrictions) || typeof on !== 'boolean')) throw invalid('Invalid value at \'drive.restrictions\'')
    Object.assign(drive.restrictions, given)
  }

  // ── The routes ──────────────────────────────────────────────────────────────────────

  const ALL = ['supportsAllDrives', 'supportsTeamDrives', 'includePermissionsForView', 'includeLabels', 'enforceSingleParent']
  const LISTS = ['pageSize', 'pageToken', 'includeItemsFromAllDrives', 'includeTeamDriveItems', 'spaces', 'driveId', 'teamDriveId']
  const CHANGES = ['includeRemoved', 'includeCorpusRemovals', 'restrictToMyDrive']
  const PERMISSION_BODY = ['kind', 'type', 'role', 'emailAddress', 'domain', 'allowFileDiscovery', 'expirationTime', 'view', 'pendingOwner']
  const UPLOAD = 5120 * 1024 * MB
  const ok = (body: unknown): Answer => ({ status: 200, body })
  /** "Transfer a small media file (5 MB or less)" with one request; larger ones with a resumable upload. */
  const whole = (c: GoogleCall) => {
    if (c.media && c.call.query.get('uploadType') !== 'resumable' && !c.call.query.has('upload_id') && c.media.bytes.byteLength > 5 * MB) throw new GoogleError(413, 'uploadTooLarge', 'A simple or multipart upload has at most 5 MB: use a resumable upload.')
    return c
  }
  const routes: Route[] = [
    { on: 'GET /drive/v3/about', scopes: EVERY, run: c => {
      if (!c.query.get('fields')) throw new GoogleError(400, 'required', 'The \'fields\' parameter is required for this method.', { location: 'fields', locationType: 'parameter' })
      const mine = [...store.items.values()].filter(item => item.owner === c.account).reduce((sum, item) => sum + (item.bytes?.byteLength ?? 0), 0)
      const formats = (pick: (e: Editor) => [string, string][]) => Object.fromEntries([...Map.groupBy(editors.flatMap(pick), ([from]) => from)].map(([from, pairs]) => [from, pairs.map(([, to]) => to)]))
      return ok({
        kind: 'drive#about', user: userOf(c, c.account), storageQuota: c.account.kind === 'service' ? { limit: '0', usage: '0', usageInDrive: '0', usageInDriveTrash: '0' } : { limit: String(30 * 1024 * MB), usage: String(mine), usageInDrive: String(mine), usageInDriveTrash: '0' },
        importFormats: formats(e => e.imports.map(type => [type, e.mime])), exportFormats: formats(e => Object.keys(e.exports).map(type => [e.mime, type])), maxImportSizes: { [DOCUMENT]: '10485760', [SHEET]: '104857600', [SLIDES]: '104857600' }, maxUploadSize: String(UPLOAD), appInstalled: true,
        folderColorPalette: ['#ac725e', '#d06b64'], driveThemes: [], canCreateDrives: inCompany(c.account),
      })
    } },
    { on: 'GET /drive/v3/files/generateIds', scopes: CHANGE, query: ['count', 'space', 'type'], run: c => {
      const count = Number(c.query.get('count') ?? 10)
      if (!Number.isInteger(count) || count < 1 || count > 1000) throw wrong('count')
      const ids = Array.from({ length: count }, () => store.freshId())
      for (const id of ids) generated.add(id)
      return ok({ kind: 'drive#generatedIds', space: 'drive', ids })
    } },
    { on: 'GET /drive/v3/files', scopes: EVERY, query: [...ALL, ...LISTS, 'q', 'corpora', 'corpus', 'orderBy'], run: listed },
    { on: 'POST /drive/v3/files', scopes: CHANGE, query: [...ALL, 'ignoreDefaultVisibility', 'keepRevisionForever', 'ocrLanguage', 'useContentAsIndexableText'], upload: UPLOAD, run: c => ok(shortFile(c, create(whole(c)))) },
    { on: 'DELETE /drive/v3/files/trash', scopes: scopesOf('drive'), query: [...ALL, 'driveId'], run: c => {
      const driveId = c.query.get('driveId')
      if (driveId !== null && store.member(c.account, memberOf(c, driveId).id) !== 'organizer') throw noRight(driveId)
      for (const item of [...store.items.values()]) if (item.trashed !== null && store.items.has(item.id) && (driveId === null ? item.owner === c.account : item.driveId === driveId)) store.remove(item, c.account)
      return { status: 204 }
    } },
    { on: 'GET /drive/v3/files/{file}', scopes: EVERY, query: [...ALL, 'acknowledgeAbuse'], run: c => {
      const item = find(c, c.at.file!)
      return c.query.get('alt') === 'media' ? download(c, item) : ok(shortFile(c, item))
    } },
    { on: 'PATCH /drive/v3/files/{file}', scopes: scopesOf('drive', 'drive.appdata', 'drive.file', 'drive.metadata', 'drive.scripts'), query: [...ALL, 'addParents', 'removeParents', 'keepRevisionForever', 'ocrLanguage', 'useContentAsIndexableText'], upload: UPLOAD, run: c => {
      if (c.media) contentRight(c)
      return ok(shortFile(c, update(whole(c))))
    } },
    { on: 'DELETE /drive/v3/files/{file}', scopes: CHANGE, query: ALL, run: c => {
      const item = find(c, c.at.file!, 'writer')
      if (item.id === item.driveId || item === store.root(c.account) || (item.driveId === null ? item.owner !== c.account : roleOf(c, item) !== 'organizer')) throw noRight(item.id)
      store.remove(item, c.account)
      return { status: 204 }
    } },
    { on: 'POST /drive/v3/files/{file}/copy', scopes: scopesOf('drive', 'drive.appdata', 'drive.file', 'drive.photos.readonly'), query: [...ALL, 'ignoreDefaultVisibility', 'keepRevisionForever', 'ocrLanguage', 'copyComments'], run: c => ok(shortFile(c, copy(c))) },
    { on: 'GET /drive/v3/files/{file}/export', scopes: CONTENT, query: ['mimeType'], run: exported },
    { on: 'POST /drive/v3/files/{file}/watch', scopes: EVERY, query: [...ALL, 'acknowledgeAbuse'], body: CHANNEL_BODY, run: c => {
      const item = find(c, c.at.file!)
      return ok(channels.open(c, `file/${item.id}`, `https://${API_HOST}/drive/v3/files/${item.id}?alt=json`, { usual: 3_600_000, longest: DAY }))
    } },
    // the oldest first, and only for those who may write
    { on: 'GET /drive/v3/files/{file}/revisions', scopes: EVERY, query: ['pageSize', 'pageToken'], run: c => {
      const item = find(c, c.at.file!, 'reader', { anyDrive: true })
      if (item.mime === FOLDER) throw refused('revisionsNotSupported', 'The file does not support revisions.')
      if (rank(roleOf(c, item)) < rank('writer')) throw refused('insufficientFilePermissions', `The user does not have sufficient permissions for file ${item.id}.`)
      const page = base.page(c, item.versions, { usual: 200, most: 1000, name: 'pageSize' })
      return ok({ kind: 'drive#revisionList', ...page.next, revisions: page.items.map(({ id, at, by }) => ({ kind: 'drive#revision', id: String(id), mimeType: item.mime, modifiedTime: iso(at), ...(by ? { lastModifyingUser: userOf(c, by) } : {}) })) })
    } },
    { on: 'GET /drive/v3/files/{file}/permissions', scopes: EVERY, query: [...ALL, 'pageSize', 'pageToken', 'useDomainAdminAccess'], run: c => {
      const item = find(c, c.at.file!)
      if (rank(roleOf(c, item)) < rank('writer')) throw refused('insufficientFilePermissions', `The user does not have sufficient permissions for file ${item.id}.`)
      const page = base.page(c, store.grants(item), { usual: item.driveId === null ? 10_000 : 100, most: item.driveId === null && !c.query.has('pageSize') ? 10_000 : 100, name: 'pageSize' })
      return ok({ kind: 'drive#permissionList', ...page.next, permissions: page.items.map(g => shortPermission(c, item, g.permission.id)) })
    } },
    { on: 'POST /drive/v3/files/{file}/permissions', scopes: SHARE, query: [...ALL, 'emailMessage', 'moveToNewOwnersRoot', 'sendNotificationEmail', 'transferOwnership', 'useDomainAdminAccess', 'enforceExpansiveAccess'], body: PERMISSION_BODY, run: share },
    { on: 'GET /drive/v3/files/{file}/permissions/{permission}', scopes: EVERY, query: [...ALL, 'useDomainAdminAccess'], run: c => {
      const item = find(c, c.at.file!)
      return ok(shortPermission(c, item, grantFor(c, item).permission.id))
    } },
    { on: 'PATCH /drive/v3/files/{file}/permissions/{permission}', scopes: SHARE, query: [...ALL, 'removeExpiration', 'transferOwnership', 'useDomainAdminAccess', 'enforceExpansiveAccess'], body: ['role', 'expirationTime', 'pendingOwner'], run: reshare },
    { on: 'DELETE /drive/v3/files/{file}/permissions/{permission}', scopes: SHARE, query: [...ALL, 'useDomainAdminAccess', 'enforceExpansiveAccess'], run: unshare },
    { on: 'GET /drive/v3/drives', scopes: scopesOf('drive', 'drive.readonly'), query: ['pageSize', 'pageToken', 'q', 'useDomainAdminAccess'], run: c => {
      const q = /^\s*(?:name\s+(contains|=)\s+'((?:[^'\\]|\\.)*)'|hidden\s*=\s*(true|false))?\s*$/.exec(c.query.get('q') ?? '')
      if (!q) throw wrong('q')
      const name = q[2]?.replace(/\\(.)/g, '$1').toLowerCase()
      const mine = [...store.drives.values()].filter(d => store.member(c.account, d.id) !== null && (name === undefined || (q[1] === '=' ? d.name.toLowerCase() === name : d.name.toLowerCase().includes(name))) && (q[3] === undefined || String(d.hidden.has(c.account.id)) === q[3]))
      const page = base.page(c, mine, { usual: 10, most: 100, name: 'pageSize' })
      return ok({ kind: 'drive#driveList', ...page.next, drives: page.items.map(d => short(c, driveOf(c, d), 'kind', 'id', 'name')) })
    } },
    { on: 'POST /drive/v3/drives', scopes: scopesOf('drive'), query: ['requestId'], body: ['name', 'themeId', 'colorRgb', 'hidden', 'restrictions'], run: c => {
      const requestId = c.query.get('requestId')
      if (!requestId) throw new GoogleError(400, 'required', 'Required parameter: requestId', { location: 'requestId', locationType: 'parameter' })
      if (typeof c.body.name !== 'string' || c.body.name === '') throw new GoogleError(400, 'required', 'The shared drive needs a name.')
      if (!inCompany(c.account) && c.account.kind !== 'service') throw refused('userCannotCreateTeamDrives', 'The user cannot create a shared drive.')
      // "If the shared drive already exists a 409 error will be returned"
      if (asked.has(`${c.account.id}/${requestId}`)) throw refused('duplicate', 'A shared drive already exists with the provided request ID.', 409)
      const drive = store.addDrive(c.body.name, c.account)
      restrict(drive, c.body.restrictions)
      asked.set(`${c.account.id}/${requestId}`, drive.id)
      return ok(short(c, driveOf(c, drive), 'kind', 'id', 'name'))
    } },
    { on: 'GET /drive/v3/drives/{drive}', scopes: scopesOf('drive', 'drive.readonly'), query: ['useDomainAdminAccess'], run: c => ok(short(c, driveOf(c, memberOf(c, c.at.drive!)), 'kind', 'id', 'name')) },
    { on: 'PATCH /drive/v3/drives/{drive}', scopes: scopesOf('drive'), query: ['useDomainAdminAccess'], body: ['name', 'themeId', 'colorRgb', 'restrictions'], run: c => {
      const drive = manages(c)
      store.changeDrive(drive, () => {
        if (typeof c.body.name === 'string' && c.body.name !== '') drive.name = c.body.name
        restrict(drive, c.body.restrictions)
      })
      return ok(short(c, driveOf(c, drive), 'kind', 'id', 'name'))
    } },
    { on: 'DELETE /drive/v3/drives/{drive}', scopes: scopesOf('drive'), query: ['useDomainAdminAccess', 'allowItemDeletion'], run: c => {
      const drive = manages(c)
      if (store.below(store.items.get(drive.id)!).some(item => !store.inTrash(item))) throw refused('forbidden', 'The shared drive cannot contain any untrashed items.')
      store.removeDrive(drive)
      return { status: 204 }
    } },
    { on: 'GET /drive/v3/changes/startPageToken', scopes: EVERY, query: [...ALL, 'driveId', 'teamDriveId'], run: c => {
      const driveId = c.query.get('driveId')
      if (driveId !== null) {
        if (!flagIn(c, 'supportsAllDrives')) throw missing(driveId, 'Shared drive', 'driveId')
        memberOf(c, driveId)
      }
      return ok({ kind: 'drive#startPageToken', startPageToken: String(store.last() + 1) })
    } },
    { on: 'GET /drive/v3/changes', scopes: EVERY, query: [...ALL, ...LISTS, ...CHANGES], run: changes },
    { on: 'POST /drive/v3/changes/watch', scopes: EVERY, query: [...ALL, ...LISTS, ...CHANGES], body: CHANNEL_BODY, run: c => {
      const { driveId } = newsFor(c)
      return ok(channels.open(c, `changes/${driveId ?? c.account.id}`, `https://${API_HOST}/drive/v3/changes?alt=json&pageToken=${c.query.get('pageToken')}`, { usual: 3_600_000, longest: 7 * DAY }))
    } },
    { on: 'POST /drive/v3/channels/stop', scopes: EVERY, body: CHANNEL_BODY, run: c => {
      channels.stop(c)
      return { status: 204 }
    } },
  ]
  /** What a route may be refused for, and what it costs. */
  function kindOf(c: GoogleCall, route: Route): { units: number; on: string } {
    const [method, path] = route.on.split(' ') as [string, string]
    const download = path.endsWith('/export') || c.query.get('alt') === 'media'
    const list = /\/(files|permissions|drives|changes|watch)$/.test(path) && (method === 'GET' || path.endsWith('/watch'))
    const units = download ? 200 : list ? 100 : method === 'GET' || path.endsWith('/stop') ? 5 : 50
    return { units, on: path.endsWith('/export') ? 'export' : path.includes('/permissions') && method !== 'GET' ? 'share' : method === 'POST' && /\/(files|copy)$/.test(path) ? 'make' : c.query.has('addParents') ? 'move' : '' }
  }

  // ── What a test orders ───────────────────────────────────────────────────────────────────

  /** `mia`, `mia/Invoices/2026`, or the name of a shared drive with folders below it. Folders that are not there are made. */
  function placeOf(input: Input, by: Account | null): { folder: Item; owner: Account | null } {
    const [first = '', ...rest] = textIn(input, 'in').split('/')
    const drive = [...store.drives.values()].find(d => d.name === first)
    const owner = drive ? null : accountIn(first)
    let folder = drive ? store.items.get(drive.id)! : store.root(owner!)
    for (const name of rest) folder = store.children(folder.id).find(item => item.name === name && item.mime === FOLDER) ?? store.add({ name, mime: FOLDER, owner, parent: folder.id }, by ?? owner)
    return { folder, owner }
  }
  const itemIn = (input: Input): Item => {
    const id = textIn(input, 'file')
    const item = store.items.get(id) ?? [...store.items.values()].find(one => one.name === id)
    if (!item) throw new BadCommand(`there is no file ${JSON.stringify(id.slice(0, 80))}: give its id or its name`)
    return item
  }
  const KINDS: Record<string, { mime: string; type: string }> = { document: { mime: DOCUMENT, type: 'text/markdown' }, spreadsheet: { mime: SHEET, type: 'text/csv' }, presentation: { mime: SLIDES, type: 'text/markdown' } }
  function contentIn(input: Input, name: string, kind: string): Pick<Item, 'mime' | 'bytes' | 'content'> {
    const bytes = typeof input.base64 === 'string' ? Buffer.from(input.base64, 'base64') : Buffer.from(textIn(input, 'text', ''))
    if (kind === 'folder') return { mime: FOLDER, bytes: null, content: null }
    const made = KINDS[kind]
    const editor = made && editorOf(made.mime)
    if (!made) return { mime: kind || typeOf(name), bytes, content: null }
    if (!editor) throw new BadCommand(`there is no ${kind} yet`)
    const content = editor.read(typeof input.base64 === 'string' ? typeOf(name) : made.type, bytes, name)
    if (content === null) throw new BadCommand(`these bytes are no ${kind}`)
    return { mime: made.mime, bytes: null, content }
  }
  /** `mia`, an address, `domain`, `anyone`. */
  function rightFor(input: Input): Permission {
    const [who, role] = [textIn(input, 'with'), textIn(input, 'role', 'reader') as Role]
    if (!ROLES.includes(role)) throw new BadCommand(`role is one of ${ROLES.join(', ')}, or none`)
    if (who === 'anyone') return permission('anyone', role, null, { found: input.found === true })
    if (who === 'domain') return permission('domain', role, 'acme.test', { found: input.found === true })
    const account = accountOf(who)
    return permission(account?.kind === 'group' ? 'group' : 'user', role, account?.mail ?? who)
  }
  const commands: Record<string, Command> = {
    file: {
      takes: '{ "in": "mia" | "mia/Invoices/2026" | "Finance", "name": "4711.pdf", "text"? or "base64"?, "type"?: "folder" | "document" | "spreadsheet" | "presentation" | "application/pdf", "by"?: "adam", "nowhere"?: true, "abusive"?: true, "leads_to"?: "<id of a file>", "id"?: "1Contract_of_the_test_0123456789abcd" }: a person puts a file into their drive or into a shared drive, a second one of the same name too. id: its number, for a test that has to know it before. text of a document is Markdown, of a spreadsheet CSV. nowhere: it lies in no folder any more; leads_to: a shortcut',
      run(input) {
        onlyFields(input, 'in', 'name', 'text', 'base64', 'type', 'by', 'nowhere', 'abusive', 'leads_to', 'id')
        const by = input.by === undefined ? null : accountIn(input.by)
        const id = input.id === undefined ? {} : { id: textIn(input, 'id') }
        if (id.id !== undefined && (!/^[\w-]{25,60}$/.test(id.id) || store.items.has(id.id))) throw new BadCommand('id is a new number of 25 to 60 letters, digits, "-" and "_"')
        const { folder, owner } = placeOf(input, by)
        const name = textIn(input, 'name')
        const target = input.leads_to === undefined ? null : itemIn({ file: input.leads_to })
        const content = target ? { mime: SHORTCUT, bytes: null, content: null } : contentIn(input, name, textIn(input, 'type', ''))
        const item = store.add({ ...id, name, ...content, owner: by && folder.driveId === null ? by : owner, parent: folder.id, abusive: input.abusive === true, target: target && { id: target.id, mime: target.mime } }, by ?? owner)
        if (input.nowhere === true) store.change(item, null, 'update', () => (item.parent = null), ['parents'])
        return { id: item.id, name: item.name, link: linkOf(item) }
      },
    },
    change_file: {
      takes: '{ "file": "<id or name>", "by"?: "eddie", "name"?, "text"? or "base64"?, "into"?: "mia/Archive", "trash"?: true | false, "delete"?: true, "opened"?: true, "for_the_app"?: true }: a person changes, renames, moves, trashes or deletes a file, opens it, or opens it with the app (then the scope drive.file reaches it)',
      run(input) {
        onlyFields(input, 'file', 'by', 'name', 'text', 'base64', 'into', 'trash', 'delete', 'opened', 'for_the_app')
        const item = itemIn(input)
        const by = input.by === undefined ? item.owner : accountIn(input.by)
        if (input.delete === true) {
          store.remove(item, by)
          return { id: item.id, deleted: true }
        }
        const content = input.text === undefined && input.base64 === undefined ? null : contentIn(input, item.name, Object.keys(KINDS).find(kind => KINDS[kind]!.mime === item.mime) ?? item.mime)
        const place = input.into === undefined ? null : placeOf({ in: input.into }, by)
        if (place && place.folder.driveId !== item.driveId) throw new BadCommand('a person moves a file within one drive here; the app moves it to another one')
        if (input.for_the_app === true) item.byApp = true
        if (input.opened === true && by) item.opened.set(by.id, time())
        if (content || place || input.name !== undefined || input.trash !== undefined) {
          store.change(item, by, input.trash === true ? 'trash' : input.trash === false ? 'untrash' : 'update', () => {
            if (input.name !== undefined) item.name = textIn(input, 'name')
            if (content) [item.bytes, item.content, item.revision] = [content.bytes, content.content, item.revision + 1]
            if (place) item.parent = place.folder.id
            if (input.trash !== undefined) [item.trashed, item.trashedBy] = input.trash === true ? [time(), by] : [null, null]
            item.changed = time()
          }, [...(content ? ['content'] : []), ...(place ? ['parents'] : []), ...(input.name !== undefined ? ['properties'] : [])])
        }
        return { id: item.id, version: item.version }
      },
    },
    share_file: {
      takes: '{ "file": "<id or name, or the name of a shared drive>", "with": "mia" | "accounting@fabrikam.test" | "domain" | "anyone", "role"?: "reader" | "commenter" | "writer" | "fileOrganizer" | "organizer" | "none", "found"?: true }: a person shares a file or a folder, or takes the right away; found: a search finds it, and not only the link',
      run(input) {
        onlyFields(input, 'file', 'with', 'role', 'found')
        const drive = [...store.drives.values()].find(d => d.name === input.file)
        const item = drive ? store.items.get(drive.id)! : itemIn(input)
        const none = input.role === 'none'
        const right = rightFor(none ? { ...input, role: 'reader' } : input)
        const act = () => {
          item.permissions = item.permissions.filter(p => p.id !== right.id)
          if (!none) item.permissions.push(right)
        }
        if (drive) store.changeDrive(drive, act)
        else store.change(item, null, 'update', act, ['permissions'])
        return { id: item.id, rights: store.grants(item).map(g => ({ who: g.permission.mail ?? g.permission.domain ?? 'anyone', role: g.permission.role })) }
      },
    },
    shared_drive: {
      takes: '{ "name": "Finance", "by"?: "mia", "members"?: { "eddie": "writer", "accounting@fabrikam.test": "reader" }, "restrictions"?: { "domainUsersOnly": true } }: a shared drive. Whoever made it is its organizer. The service account is no member unless it is named here with its address',
      run(input) {
        onlyFields(input, 'name', 'by', 'members', 'restrictions')
        const name = textIn(input, 'name')
        if ([...store.drives.values()].some(d => d.name === name)) throw new BadCommand(`there is a shared drive ${JSON.stringify(name)} already`)
        const members = input.members ?? {}
        if (!isRecord(members)) throw new BadCommand('members is { "eddie": "writer" }')
        const rights = Object.entries(members).map(([who, role]) => rightFor({ with: who, role }))
        const drive = store.addDrive(name, accountIn(input.by ?? 'mia'))
        store.changeDrive(drive, () => {
          store.items.get(drive.id)!.permissions.push(...rights)
          try {
            restrict(drive, input.restrictions)
          } catch {
            throw new BadCommand(`restrictions has ${Object.keys(drive.restrictions).join(', ')}, each true or false`)
          }
        })
        return { id: drive.id, name }
      },
    },
    drive_policy: {
      takes: '{ "outside"?: false, "links"?: false, "mails"?: false, "incomplete"?: true }: what the administrator allows: sharing with somebody outside, links for everybody. mails: false: a file is shared, and the answer is a 400 because the mail could not be sent. incomplete: a search over all drives did not reach every one',
      run(input) {
        onlyFields(input, 'outside', 'links', 'mails', 'incomplete')
        for (const [name, on] of Object.entries(input)) if (typeof on !== 'boolean') throw new BadCommand(`${name} is true or false`)
        policy = { ...policy, ...(input as Partial<typeof policy>) }
        return policy
      },
    },
    drive_refuses: {
      takes: `{ "reason": ${Object.keys(ORDERED).map(name => `"${name}"`).join(' | ')}, "times"?: 1 }: the next calls that Google could refuse for this reason are refused: limits that a test cannot reach by itself`,
      run(input) {
        onlyFields(input, 'reason', 'times')
        const reason = textIn(input, 'reason')
        if (!ORDERED[reason]) throw new BadCommand(`reason is one of ${Object.keys(ORDERED).join(', ')}`)
        const times = input.times ?? 1
        if (typeof times !== 'number' || !Number.isInteger(times) || times < 1) throw new BadCommand('times is a number from 1')
        orders.push({ reason, times })
        return { reason, times, on: ORDERED[reason].on }
      },
    },
  }

  const pathOf = (item: Item): string => [...store.above(item)].reverse().concat(item).map(one => (one.id === one.driveId ? store.drives.get(one.id)!.name : one.parent === null && one.owner && one.id === store.root(one.owner).id ? (one.owner.person?.key ?? one.owner.mail) : one.name)).join('/')
  return {
    name: 'drive',
    hosts: [API_HOST],
    errors: 'reasons',
    store,
    routes,
    commands,
    limit(c, route) {
      const { units, on } = kindOf(c, route)
      const order = orders.find(o => ORDERED[o.reason]!.on === 'any' || ORDERED[o.reason]!.on === on)
      if (order) {
        if (--order.times === 0) orders = orders.filter(o => o !== order)
        const { status, message, domain } = ORDERED[order.reason]!
        return new GoogleError(status, order.reason, message, domain ? { domain } : {})
      }
      const who = base.pay('drive', c, units, UNITS)
      return who === null ? null : rateLimit(who)
    },
    knowsField(path, c) {
      const route = c.call.path.replace(/^\/(?:resumable\/)?upload(?=\/)/, '').replace('/drive/v3', '')
      let tree = TREES.get(route) ?? TREES.get(route.replace(/^\/(files|drives)\/[^/]+/, (_, kind: string) => `/${kind}/{${kind.slice(0, -1)}}`).replace(/\/permissions\/[^/]+$/, '/permissions/{permission}'))
      if (route === '/files' && c.call.method === 'POST') tree = TREES.get('/files/{file}')
      if (route === '/drives' && c.call.method === 'POST') tree = TREES.get('/drives/{drive}')
      if (/^\/files\/[^/]+\/permissions$/.test(route) && c.call.method === 'POST') tree = TREES.get('/files/{file}/permissions/{permission}')
      for (const [i, name] of path.entries()) {
        if (!tree) return true
        if (!tree.has(name)) return i > 0 && FREE.includes(path[i - 1]!)
        const below = tree.get(name)!
        if (below === null) return i === path.length - 1 || FREE.includes(name)
        tree = below
      }
      return true
    },
    open(c, id, need, mime, wide) {
      // Unlike Drive, the editors say of a document that the person does not see: it is there
      if (!store.items.has(id)) throw notFound()
      let item: Item
      try {
        item = find(c, id, need, { wide, anyDrive: true })
      } catch {
        throw forbidden()
      }
      if (item.mime !== mime) throw invalid('This operation is not supported for this document', { state: 'FAILED_PRECONDITION' })
      return item
    },
    create(c, mime, name) {
      const folder = store.root(c.account)
      if (c.account.kind === 'service') throw forbidden()
      return store.add({ name, mime, ...contentFor(mime, null, name), parent: folder.id, owner: c.account, byApp: true }, c.account)
    },
    touch(item, by) {
      store.change(item, by, 'update', () => {
        item.changed = time()
        item.revision++
      }, ['content'])
    },
    gone(account) {
      left.add(account.id)
    },
    state: () => ({
      files: [...store.items.values()].filter(item => item.parent !== null || (item.id !== item.driveId && !(item.owner && item.id === store.root(item.owner).id))).map(item => ({
        id: item.id, path: pathOf(item), type: item.mime, ...(item.owner ? { owner: item.owner.mail } : {}), rights: store.grants(item).map(g => `${g.permission.mail ?? g.permission.domain ?? g.permission.id}: ${g.permission.role}`), version: item.version, trashed: store.inTrash(item), ...(item.target ? { leads_to: item.target.id } : {}),
        ...(item.bytes ? { size: item.bytes.byteLength } : {}), ...(Object.keys(item.appProperties).length > 0 ? { app_properties: item.appProperties } : {}),
      })),
      shared_drives: [...store.drives.values()].map(d => ({ id: d.id, name: d.name, members: store.items.get(d.id)!.permissions.map(p => `${p.mail}: ${p.role}`) })),
      drive_mails: mails,
      drive_channels: channels.state(),
    }),
    reset() {
      store.reset()
      channels.reset()
      generated = new Set()
      used = new Set()
      asked = new Map()
      mails = []
      left = new Set()
      orders = []
      policy = { outside: true, links: true, mails: true, incomplete: false }
    },
  }
}
const FILE_NAMES = new Set([...READ_ONLY, ...WRITTEN])
export const DRIVE_FOLLOWS = ['reference/rest/v3', 'guides/handle-errors', 'guides/limits', 'guides/ref-search-terms', 'guides/manage-uploads', 'guides/manage-downloads', 'guides/manage-sharing', 'guides/ref-roles', 'guides/about-shareddrives', 'guides/about-changes', 'guides/shortcuts'].map(page => `${DOCS}/${page}`)
const page = (anchor: string) => `${DOCS}/guides/handle-errors#${anchor}`
export const DRIVE_REFUSALS: readonly Refusal[] = [
  { what: 'A file that is not there, that the person does not see, or that is in a shared drive while the call has no `supportsAllDrives=true`', answer: '404 notFound', document: `${DOCS}/guides/enable-shareddrives` },
  { what: 'A list without `includeItemsFromAllDrives=true`: nothing of the shared drives. With `corpora=user`: only what the person opened, changed or was given', answer: '200, and the files are missing', document: `${DOCS}/guides/enable-shareddrives` },
  { what: 'Changing, trashing, deleting or sharing with too small a role. Only the owner puts a file into the trash', answer: '403 insufficientFilePermissions', document: page('insufficient-file-permissions') },
  { what: 'With `drive.file` a file that the app did not make and nobody opened with it', answer: '404 notFound to read it, 403 appNotAuthorizedToFile to change it', document: page('app-not-authorized') },
  { what: 'Downloading a document, a spreadsheet, slides, a folder or a shortcut', answer: '403 fileNotDownloadable', document: page('file-not-downloadable') },
  { what: 'Exporting a file that has bytes, into a type that is not there, or more than 10 MB', answer: '403 fileNotExportable, 400 badRequest, 403 exportSizeLimitExceeded', document: `${DOCS}/guides/manage-downloads#export-content` },
  { what: 'Downloading a file that was found to be harmful, or one that readers may not copy', answer: '403 cannotDownloadAbusiveFile and cannotDownloadFile', document: `${DOCS}/guides/manage-downloads` },
  { what: 'A new file of the service account in its own name outside a shared drive', answer: '403 storageQuotaExceeded', document: `${DOCS}/guides/about-shareddrives` },
  { what: 'An id from `generateIds` a second time, and one for a document, a spreadsheet or slides', answer: '409 fileIdInUse and 400 invalidArgument', document: `${DOCS}/guides/create-file#generate-ids` },
  { what: 'More than 5 MB with a simple or multipart upload', answer: '413 uploadTooLarge', document: `${DOCS}/guides/manage-uploads` },
  { what: '`parents` in a change, and fields that only Google writes', answer: '403 fieldNotWritable', document: `${DOCS}/guides/folder#move-files` },
  { what: 'A second folder for a file, or none', answer: '403 cannotAddParent, in a shared drive teamDrivesParentLimit', document: page('shared-drive-parent-limit') },
  { what: 'A folder that is moved into a shared drive, a file of somebody who is no member, more than 100 folders in each other', answer: '403 teamDrivesFolderMoveInNotSupported, fileOwnerNotMemberOfTeamDrive, myDriveHierarchyDepthLimitExceeded, teamDriveHierarchyTooDeep', document: page('move-folders-into-shared-drive') },
  { what: 'Sharing that the administrator forbids, a mail that could not be sent although the file is shared, an address without an account while `sendNotificationEmail=false`', answer: '400 invalidSharingRequest', document: page('invalid-request') },
  { what: '`emailMessage` without a mail, `sendNotificationEmail` for a domain or for everybody', answer: '403 emailMessage and sendNotificationEmail', document: page('email-message') },
  { what: 'Changing a right that comes from the shared drive or from a folder', answer: '403 cannotModifyInheritedTeamDrivePermission', document: page('modify-permissions-shared-drive') },
  { what: 'A mistake in `q`; `orderBy` together with fullText', answer: '400 invalid and 400 badRequest', document: page('bad-request') },
  { what: 'A name in `fields` that is not there, such as those of v2; `about.get` without `fields`', answer: '400 invalidParameter and 400 required', document: `${DOCS}/guides/fields-parameter` },
  { what: 'More than 325,000 units a minute for one person (5 to read, 100 for a list, 50 to change, 200 for a download)', answer: '403 userRateLimitExceeded', document: `${DOCS}/guides/limits` },
  { what: 'Limits that a test cannot reach: the command `drive_refuses` orders them', answer: `${Object.entries(ORDERED).map(([reason, { status }]) => `${status} ${reason}`).join(', ')}`, document: `${DOCS}/guides/handle-errors` },
]
