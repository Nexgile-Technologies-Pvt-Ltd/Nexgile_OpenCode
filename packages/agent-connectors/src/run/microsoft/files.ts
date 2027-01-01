/**
 * OneDrive and the libraries of SharePoint: https://learn.microsoft.com/en-us/graph/api/resources/driveitem
 *
 * A person has a OneDrive of their own (`Files.Read`, `Files.ReadWrite`). A library belongs to a site, and there `Sites.Selected` is enough: it opens
 * no site by itself, and whoever looks after one site says yes to it (https://learn.microsoft.com/en-us/graph/permissions-selected-overview).
 *
 * Graph knows no key against repeats, but nothing gets a name that is there already (`fail`). So the name is looked for first and written down, and
 * what has it in the next try is ours when we have made it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotAllowed } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFile, AppFunction, AskedAnswer, AskHow, FileThere, FunctionParts } from '../index.ts'
import { type Asks, got, isAddress, refusalIn, sent, timeIn } from '../asking.ts'
import { filled, inAnswer, isText, squeezed } from '../common.ts'
import { base64Of, fits, MOST_OF_A_FILE, wholeOf } from '../files.ts'
import { listed, sentInParts, timeOf } from './common.ts'
import { siteAt } from './sites.ts'

export interface Who { id?: string | null; displayName?: string; email?: string }
export interface By { user?: Who; application?: Who; group?: Who; siteGroup?: Who; siteUser?: Who }
export interface DriveItem {
  id: string
  name: string
  size?: number
  eTag?: string
  webUrl?: string
  file?: { mimeType?: string }
  folder?: { childCount?: number }
  /** A notebook of OneNote: a folder that looks like one file. */
  package?: { type?: string }
  /** It lies in somebody else's drive, and this is only a way to it. */
  remoteItem?: JsonObject
  root?: JsonObject
  malware?: JsonObject
  deleted?: JsonObject
  parentReference?: { id?: string; driveId?: string; driveType?: string; path?: string }
  createdBy?: By
  lastModifiedBy?: By
  lastModifiedDateTime?: string
  '@microsoft.graph.downloadUrl'?: string
  /** Only when somebody asks for it: https://learn.microsoft.com/en-us/graph/api/resources/publicationfacet */
  publication?: { level?: string; versionId?: string; checkedOutBy?: By }
}
export interface Permission {
  id: string
  roles?: string[]
  link?: { type?: string; scope?: string; webUrl?: string }
  invitation?: { email?: string }
  grantedToV2?: By
  grantedToIdentitiesV2?: By[]
  inheritedFrom?: JsonObject
  error?: { code?: string }
}

const MB = 1024 * 1024
/** Up to here a file goes in one request: https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession */
const MOST_AT_ONCE = 4 * MB
export const LISTED = 'id,name,size,file,folder,package,remoteItem,webUrl,parentReference,lastModifiedBy,lastModifiedDateTime'

// ── Where something lies ──────────────────────────────────────────────────────────────

/** `isPath`: it is named by its path, and then what belongs to it stands behind ":". */
export interface Place { path: string; values: JsonObject; isPath?: true }
const driveOf = ({ library }: JsonObject): Place => (isText(library) ? { path: '/drives/{library}', values: { library: library.trim() } } : { path: '/me/drive', values: {} })
/** The number of something in OneDrive for work or in SharePoint. Everything else is a path. */
const NUMBER = /^01[A-Z2-7]{32}$/
/** Something by its number or by its path in the drive, such as "Invoices/2026/4711.pdf". Without either, the drive itself. */
export function placeIn(input: JsonObject, what: Json | undefined): Place {
  const drive = driveOf(input)
  const text = isText(what) ? what.trim() : ''
  if (NUMBER.test(text)) return { path: `${drive.path}/items/{item}`, values: { ...drive.values, item: text } }
  if (/^https?:/i.test(text)) throw new BadInput('This is an address and no path. "find-libraries" finds the library behind the address of a site. The path begins below it, such as "Invoices/2026".')
  const steps = text.split('/').map((step) => step.trim()).filter((step) => step !== '')
  if (steps.length === 0) return { path: `${drive.path}/root`, values: drive.values }
  return { path: `${drive.path}/root:/${steps.map((_, at) => `{step_${at}}`).join('/')}`, values: { ...drive.values, ...Object.fromEntries(steps.map((step, at) => [`step_${at}`, step])) }, isPath: true }
}
/** What belongs to it: https://learn.microsoft.com/en-us/graph/onedrive-addressing-driveitems */
export const below = ({ path, isPath }: Place, rest: string): string => `${path}${isPath ? ':' : ''}${rest}`
export const byNumber = (input: JsonObject, item: string): Place => {
  const { path, values } = driveOf(input)
  return { path: `${path}/items/{item}`, values: { ...values, item } }
}

/** Null: it is not there. */
export async function itemAt(parts: Asks, place: Place, query: string | null = null): Promise<DriveItem | null> {
  const { status, value } = await parts.ask({ method: 'GET', path: place.path, ...(query !== null && { query: { $select: query } }) }, place.values, { takes: [404] })
  if (status === 404) return null
  const item = value as unknown as DriveItem
  if (!isText(item?.id)) throw new TypeError('This is no file.')
  return item
}
const isLibrary = (input: JsonObject): boolean => isText(input.library)
const whereOf = (input: JsonObject): string => (isLibrary(input) ? 'This library' : 'The OneDrive of this account')
export async function itemIn(parts: Asks, input: JsonObject, what: Json | undefined): Promise<DriveItem> {
  const item = await itemAt(parts, placeIn(input, what))
  if (item === null) throw new BadInput(`${whereOf(input)} has nothing at "${startOf(String(what), 200)}". It can lie in a library, and then "library" says in which one.`)
  return item
}
export async function folderIn(parts: Asks, input: JsonObject): Promise<DriveItem> {
  const folder = await itemIn(parts, input, input.folder)
  if (folder.folder === undefined) throw new BadInput(`"${folder.name}" is no folder.`)
  return folder
}

// ── How it looks ──────────────────────────────────────────────────────────────────────

export const kindOf = ({ file, folder, package: bundle, remoteItem }: DriveItem): string => (remoteItem !== undefined ? 'shortcut' : bundle !== undefined ? 'other' : folder !== undefined ? 'folder' : file !== undefined ? 'file' : 'other')
export const nameOfWho = ({ user, application, group, siteGroup, siteUser }: By = {}): string | null => user?.email ?? siteUser?.email ?? group?.email ?? user?.displayName ?? group?.displayName ?? siteGroup?.displayName ?? siteUser?.displayName ?? application?.displayName ?? null
/** `/drives/b!x/root:/Invoices/2026` is "Invoices/2026". Null: Graph does not say it, as in the answer to a search. */
function pathIn(path: string | undefined): string | null {
  const [, inside] = /\/root:\/?(.*)$/.exec(path ?? '') ?? []
  if (inside === undefined) return null
  try {
    return decodeURIComponent(inside)
  } catch {
    return inside
  }
}
export function shown(item: DriveItem, input: JsonObject, folder = pathIn(item.parentReference?.path)): JsonObject {
  const isFolder = item.folder !== undefined
  return {
    file: item.id, name: item.root === undefined ? item.name : '', kind: kindOf(item), type: item.file?.mimeType ?? null, size: isFolder || item.size === undefined ? null : item.size,
    path: item.root !== undefined ? '' : folder === null ? null : folder === '' ? item.name : filled`${folder}/${item.name}`, folder: item.parentReference?.id ?? null, library: isLibrary(input) ? String(input.library).trim() : null,
    changedAt: item.lastModifiedDateTime === undefined ? null : timeOf(item.lastModifiedDateTime), changedBy: nameOfWho(item.lastModifiedBy), link: item.webUrl ?? null,
  }
}

// ── Finding ───────────────────────────────────────────────────────────────────────────

const findLibraries: AppFunction = async (parts) => {
  const site = await siteAt(parts, parts.input.site)
  const { all } = await listed<{ id: string; name?: string; webUrl?: string }>(parts, '/sites/{site}/drives', parts.limit + 1, { values: { site: site.id }, query: { $select: 'id,name,webUrl' }, page: null })
  return { libraries: all.map(({ id, name: title, webUrl }) => ({ library: id, name: title ?? '', site: site.displayName ?? '', link: webUrl ?? null })) }
}
/** A page of a library has 200 entries, and nobody waits longer than for so many pages. */
const MOST_PAGES = 25
const findFiles: AppFunction = async (parts) => {
  const { input, limit } = parts
  const since = isText(input.since) ? timeIn(input.since, 'since') : null
  const isMeant = (item: DriveItem): boolean => (!isText(input.kind) || kindOf(item) === input.kind) && (since === null || Date.parse(item.lastModifiedDateTime ?? '') >= since)
  const words = isText(input.words) ? squeezed(input.words) : null
  const isSome = isText(input.kind) || since !== null
  if (words === null) {
    const place = placeIn(input, input.folder)
    const { all } = await listed<DriveItem>(parts, below(place, '/children'), limit + 1, { values: place.values, query: { $select: LISTED }, page: 200, isSome }, (page) => page.filter(isMeant))
    return { files: all.map((item) => shown(item, input)) }
  }
  if (!isLibrary(input)) {
    const place = placeIn(input, input.folder)
    const { all } = await listed<DriveItem>(parts, below(place, "/search(q='{words}')"), limit + 1, { values: { ...place.values, words: words.replaceAll("'", "''") }, query: { $select: LISTED }, page: 200, isSome }, (page) => page.filter((item) => item.root === undefined && isMeant(item)))
    return { files: all.map((item) => shown(item, input)) }
  }
  // the search of Graph does not work with the yes of a single site, so the names in the library are looked through: https://learn.microsoft.com/en-us/graph/api/driveitem-search#permissions
  const start = isText(input.folder) ? await folderIn(parts, input) : null
  const drive = driveOf(input)
  const { all, more } = await listed<DriveItem>(parts, `${drive.path}/root/delta`, Number.POSITIVE_INFINITY, { values: drive.values, query: { $select: `${LISTED},root,deleted` }, page: 200, isSome: true, stop: (pages) => pages >= MOST_PAGES })
  if (more) parts.note(`This library has more than ${MOST_PAGES * 200} things, and not all were looked through. Say the folder and leave "words" out to see what lies in it, or look with "find-in-site", which finds a file in a library of any size.`)
  // something can come twice, and then the last one counts
  const there = new Map(all.map((item) => [item.id, item]))
  const wanted = words.toLowerCase().split(' ')
  const found = [...there.values()].filter((item) => item.root === undefined && item.deleted === undefined && isMeant(item) && wanted.every((word) => item.name.toLowerCase().includes(word)))
    .flatMap((item) => {
      const way = wayTo(item, there)
      return start !== null && start.root === undefined && !way.some(({ id }) => id === start.id) ? [] : [shown(item, input, way.map(({ name }) => name).join('/'))]
    })
  return { files: found.sort((one, other) => String(other.changedAt).localeCompare(String(one.changedAt))) }
}
/** The folders above it, the outermost first. */
function wayTo(item: DriveItem, there: ReadonlyMap<string, DriveItem>): DriveItem[] {
  const way: DriveItem[] = []
  for (let at = there.get(item.parentReference?.id ?? ''); at !== undefined && at.root === undefined && !way.includes(at); at = there.get(at.parentReference?.id ?? '')) way.unshift(at)
  return way
}

// ── Reading ───────────────────────────────────────────────────────────────────────────

export const permissionsOf = async (parts: Asks, input: JsonObject, item: string): Promise<Permission[]> => {
  const place = byNumber(input, item)
  return (await listed<Permission>(parts, `${place.path}/permissions`, 1_000, { values: place.values, page: null })).all
}
export const isForAll = ({ link }: Permission, scope: string): boolean => link?.scope === scope
export const whoOf = (one: Permission): string => {
  if (isForAll(one, 'anonymous')) return 'everybody with the link'
  if (isForAll(one, 'organization')) return 'everybody in the company with the link'
  const names = [one.grantedToV2, ...(one.grantedToIdentitiesV2 ?? [])].flatMap((by) => nameOfWho(by) ?? [])
  return names.length > 0 ? names.join(', ') : (one.invitation?.email ?? 'somebody')
}
const RANK = ['read', 'write', 'owner']
export const roleOf = ({ roles = [] }: Permission): string => RANK.filter((role) => roles.includes(role)).at(-1) ?? roles[0] ?? 'read'
const MAY: Readonly<Record<string, string>> = { read: 'read', write: 'change', owner: 'own' }

const readFacts: AppFunction = async (parts) => {
  const { input } = parts
  const item = await itemIn(parts, input, input.file)
  const all = await permissionsOf(parts, input, item.id)
  return {
    ...shown(item, input), version: item.eTag ?? null, reach: all.some((one) => isForAll(one, 'anonymous')) ? 'everybody_with_the_link' : all.some((one) => isForAll(one, 'organization')) ? 'a_company' : 'people',
    people: all.map((one) => ({ permission: one.id, who: whoOf(one), may: MAY[roleOf(one)] ?? roleOf(one), isFromAbove: one.inheritedFrom !== undefined && one.inheritedFrom !== null })),
  }
}

/** The bytes of a file as they are there now, and what Graph says about it. */
export async function fetched(parts: Asks, input: JsonObject, what: Json | undefined): Promise<{ item: DriveItem; bytes: Uint8Array }> {
  const item = await itemIn(parts, input, what)
  return { item, bytes: (await cameFrom(parts, item)).bytes }
}
/** `goesOn`: nobody here looks into it. */
async function cameFrom(parts: Asks, item: DriveItem, goesOn?: AskHow['goesOn']): Promise<FileThere> {
  const kind = kindOf(item)
  if (kind === 'folder') throw new BadInput(`"${item.name}" is a folder. Find the files in it, and read those.`)
  if (kind === 'shortcut') throw new BadInput(`"${item.name}" only leads to a place in another drive. Its link opens it.`)
  if (kind !== 'file') throw new BadInput(`"${item.name}" is a notebook, and cannot be read as a file. Its link opens it.`)
  if (item.malware !== undefined && item.malware !== null) throw new BadInput(`Microsoft has found a virus in "${item.name}", so it is not opened.`)
  fits(item.size, `"${item.name}"`, ' Its link leads to it.')
  // the address holds the right to this one file, and it ends within the hour
  const link = item['@microsoft.graph.downloadUrl']
  if (!isText(link)) throw new TypeError('Graph did not say where the file lies.')
  const { file } = await parts.ask({ method: 'GET', at: 'files', path: '/' }, {}, { link, asFile: MOST_OF_A_FILE, ...(goesOn && { goesOn }) })
  return file!
}
const asItIs = ({ name, file }: DriveItem) => () => ({ name: inAnswer(name, 'the name of the file'), type: file?.mimeType ?? null })
const readFile: AppFunction = async (parts) => {
  const item = await itemIn(parts, parts.input, parts.input.file)
  return { ...shown(item, parts.input), version: item.eTag ?? null, content: parts.keep(await cameFrom(parts, item, asItIs(item))) }
}
/** https://learn.microsoft.com/en-us/graph/api/shares-get#encoding-sharing-urls */
const sharedAt = (address: string): string => `u!${base64Of(new TextEncoder().encode(address)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')}`
/** By its path or number in the OneDrive or a library, or by its address, as a message gives it. */
const readFileAnywhere: AppFunction = async (parts) => {
  const { file, library, address } = parts.input
  if (isText(file) === isText(address)) throw new BadInput('Say either in "file" which file, or in "address" where it lies.')
  if (!isText(address)) return readFile(parts)
  if (isText(library)) throw new BadInput('An address says by itself in which library it is. Leave "library" out.')
  const text = address.trim()
  if (!/^https:\/\//i.test(text) || !URL.canParse(text) || !/\.sharepoint\.(?:com|us|cn)$/i.test(new URL(text).hostname)) throw new BadInput('This is no address of a file in OneDrive or SharePoint. It begins such as https://acme.sharepoint.com/.')
  const { value } = await parts.ask({ method: 'GET', path: '/shares/{share}/driveItem' }, { share: sharedAt(text) }).catch((error: unknown) => {
    if (refusalIn(error) === 'not_allowed') throw new NotAllowed('The account cannot open this file. Either it is not there any more, or nobody has let the account read it.')
    throw error
  })
  const item = value as unknown as DriveItem
  if (!isText(item?.id)) throw new TypeError('This is no file.')
  const drive = item.parentReference?.driveId
  return { ...shown(item, isText(drive) ? { library: drive } : {}), version: item.eTag ?? null, content: parts.keep(await cameFrom(parts, item, asItIs(item))) }
}

// ── Making ────────────────────────────────────────────────────────────────────────────

/** https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa */
const FORBIDDEN = /["*:<>?/\\|]/
export function nameIn(name: Json | undefined, usual = ''): string {
  const wanted = (isText(name) ? name : usual).replace(/[\r\n\t]+/g, ' ').trim()
  if (wanted === '') throw new BadInput('It needs a name.')
  if (wanted.length > 255) throw new BadInput('A name has at most 255 signs here.')
  if (FORBIDDEN.test(wanted) || wanted.endsWith('.') || /[\u0000-\u001f]/.test(wanted)) throw new BadInput(`"${wanted}" is no name for OneDrive and SharePoint. It cannot have " * : < > ? / \\ | in it, nor end with a point. Say another one in "name".`)
  if (/^(~\$.*|\.lock|con|prn|aux|nul|com\d|lpt\d|desktop\.ini)$/i.test(wanted) || wanted.toLowerCase().includes('_vti_')) throw new BadInput(`"${wanted}" is a name that OneDrive and SharePoint keep for themselves. Say another one in "name".`)
  return wanted
}
/** Behind the folder: `/items/{item}:/{name}`. */
export const inside = (input: JsonObject, folder: string, name: string): Place => {
  const { path, values } = byNumber(input, folder)
  return { path: `${path}:/{name}`, values: { ...values, name: inAnswer(name, 'the name of the file') }, isPath: true }
}
/** `Report.docx` is `Report 1.docx` then. */
function another(name: string, count: number): string {
  const [, stem = name, ending = ''] = /^(.+?)(\.[^.]+)?$/.exec(name) ?? []
  return `${stem} ${count}${ending}`
}
const MOST_NAMES = 50

/** Whether this account has made or changed it. A program has no number of a person there. */
export async function isOurs(parts: Pick<FunctionParts, 'isProgram' | 'me'>, by: By | undefined): Promise<boolean> {
  const id = by?.user?.id ?? null
  return parts.isProgram ? id === null : id === (await parts.me())
}
/** Where the new thing goes, and what the try before this one has made there. It is written down when nothing has this name yet. */
export async function roomFor(parts: FunctionParts, name: string): Promise<{ folder: string; name: string; made: DriveItem | null }> {
  const { input, known } = parts
  if (isText(known?.folder) && isText(known.name)) {
    const made = await itemAt(parts, inside(input, known.folder, known.name))
    if (made !== null && !(await isOurs(parts, made.createdBy))) throw taken(known.name)
    return { folder: known.folder, name: known.name, made }
  }
  const folder = await folderIn(parts, input)
  let free = name
  for (let count = 1; (await itemAt(parts, inside(input, folder.id, free), 'id')) !== null; count++) {
    if (input.sameName !== 'keep_both' || count > MOST_NAMES) throw taken(name)
    free = another(name, count)
  }
  await parts.writeDown({ folder: folder.id, name: free })
  return { folder: folder.id, name: free, made: null }
}
export const taken = (name: string): BadInput => new BadInput(`This folder has something with the name "${name}" already. Take another name, or say in "sameName" that both can be there.`)
export const FAIL = '@microsoft.graph.conflictBehavior'
/** Somebody was faster, between our look and our request. */
function madeOf({ status, value }: AskedAnswer, name: string): DriveItem {
  if (status === 409) throw taken(name)
  if (!isText((value as unknown as DriveItem | undefined)?.id)) throw new TypeError('Graph does not say what was made.')
  return value as unknown as DriveItem
}

const makeFolder: AppFunction = async (parts) => {
  const { input } = parts
  const { folder, name, made } = await roomFor(parts, nameIn(input.name))
  if (made !== null) return shown(made, input)
  const place = byNumber(input, folder)
  return shown(madeOf(await sent(parts, 'POST', `${place.path}/children`, { values: place.values, body: { name, folder: {}, [FAIL]: 'fail' }, how: { takes: [409] } }), name), input)
}

type FileToPut = Pick<AppFile, 'name' | 'type' | 'size' | 'read'>
const typeFor = ({ type }: Pick<AppFile, 'type'>): string => (/^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : 'application/octet-stream')
/**
 * The bytes of a file. A small one goes in one request, and a larger one in parts to an address that Graph gives: nobody sees it before its last byte is
 * there. `ifVersion`: it takes the place of what is there, while that still has this version.
 */
async function uploaded(parts: FunctionParts, place: Place, content: FileToPut, ifVersion?: string): Promise<AskedAnswer> {
  if (content.size > MOST_OF_A_FILE) throw new BadInput(`"${content.name}" has ${Math.ceil(content.size / MB)} MB, and at most ${MOST_OF_A_FILE / MB} MB go there from here.`)
  const conflict = ifVersion === undefined ? 'fail' : 'replace'
  // a new file that is locked means a site that is: Microsoft says so itself
  const how: AskHow = { takes: [ifVersion === undefined ? 409 : 423] }
  if (content.size <= MOST_AT_ONCE) {
    const data = await wholeOf(content, MOST_AT_ONCE)
    return parts.ask({ method: 'PUT', path: below(place, '/content'), query: { [FAIL]: conflict } }, place.values, { ...how, bytes: { data, type: typeFor(content) }, ...(ifVersion !== undefined && { ifVersion }) })
  }
  const begun = await sent(parts, 'POST', below(place, '/createUploadSession'), { values: place.values, body: { item: { [FAIL]: conflict } }, how: { ...how, prepares: true, mayRepeat: true, ...(ifVersion !== undefined && { ifVersion }) } })
  if (begun.status === 409 || begun.status === 423) return begun
  const { uploadUrl } = begun.value as { uploadUrl?: string }
  if (!isText(uploadUrl)) throw new TypeError('Graph did not say where the file goes.')
  return sentInParts(parts, 'files', uploadUrl, content, how)
}
/** The label with which the company keeps a file as it is: https://learn.microsoft.com/en-us/graph/api/driveitem-get-retentionlabel */
async function keptBy(parts: Asks, input: JsonObject, { id, name }: Named): Promise<BadInput | null> {
  const place = byNumber(input, id)
  const { status, value } = await parts.ask({ method: 'GET', path: `${place.path}/retentionLabel` }, place.values, { takes: [400, 403, 404, 501] })
  const label = status === 200 ? (value as unknown as { name?: string; retentionSettings?: { isContentUpdateAllowed?: boolean; isDeleteAllowed?: boolean } } | undefined) : undefined
  if (!isText(label?.name) || (label.retentionSettings?.isContentUpdateAllowed !== false && label.retentionSettings?.isDeleteAllowed !== false)) return null
  return new BadInput(`The company keeps "${name}" as it is, with the label "${label.name}". Nobody can change it as long as it has this label.`)
}
type Named = Pick<DriveItem, 'id' | 'name'>
type Asker = Asks & Pick<FunctionParts, 'isProgram' | 'me'>
/** Why nobody can change it now: somebody has it checked out, the library asks for a check-out, the company keeps it as it is, or somebody has it open. Graph says 423 to all of them. */
export async function whyLocked(parts: Asker, input: JsonObject, item: Named, answer?: Json): Promise<BadInput> {
  const { id, name } = item
  const its = await itemAt(parts, byNumber(input, id), 'id,name,publication')
  if (its?.publication?.level === 'checkout') {
    const by = its.publication.checkedOutBy
    if (await isOurs(parts, by)) return new BadInput(`This account has "${name}" checked out. Check it in first with "check-in-file".`)
    return new BadInput(`"${name}" is checked out by ${nameOfWho(by) ?? 'somebody'}, and nobody else can change it as long. Ask them to check it in.`)
  }
  const kept = await keptBy(parts, input, item)
  if (kept) return kept
  // no field says it, only these words of SharePoint: https://support.microsoft.com/en-us/office/set-up-a-library-to-require-check-out-of-files-0c73792b-f727-4e19-a1f9-3173899e695b
  if (/not checked out|first check out/i.test(wordsOf(answer))) return new BadInput(`This library asks that "${name}" is checked out before somebody changes it. Do that with "check-out-file", then the change, then "check-in-file".`)
  return new BadInput(`Somebody has "${name}" open, and nobody else can change it as long. Try it again later.`)
}
export const wordsOf = (answer: Json | undefined): string => String((answer as { error?: { message?: Json } } | null | undefined)?.error?.message ?? '')
/** A change of a file, which says in words why it is refused when something holds the file. */
export async function changed(parts: Asker, input: JsonObject, item: Named, change: () => Promise<AskedAnswer>): Promise<AskedAnswer> {
  const answer = await change().catch(async (error: unknown) => {
    // Microsoft does not write which status a label gives
    throw (refusalIn(error) === 'not_allowed' ? await keptBy(parts, input, item) : null) ?? error
  })
  if (answer.status === 423) throw await whyLocked(parts, input, item, answer.value)
  return answer
}

/** Puts a new file where the input says it: `folder`, `library`, `sameName`. `contentOf` is only asked when it is not there from the try before. */
export async function placed(parts: FunctionParts, wanted: string, contentOf: () => FileToPut | Promise<FileToPut>): Promise<JsonObject> {
  const { input } = parts
  const { folder, name, made } = await roomFor(parts, wanted)
  const item = made ?? madeOf(await uploaded(parts, inside(input, folder, name), await contentOf()), name)
  if (isLibrary(input)) await letSee(parts, item)
  return shown(item, input)
}
/** In a library that asks for a check-out, a new file is checked out to whoever puts it there, and nobody else sees it before it is checked in. */
async function letSee(parts: FunctionParts, { id, name }: DriveItem): Promise<void> {
  const place = byNumber(parts.input, id)
  const its = await itemAt(parts, place, 'id,name,publication')
  if (its?.publication?.level !== 'checkout' || !(await isOurs(parts, its.publication.checkedOutBy))) return
  const { status, value } = await sent(parts, 'POST', `${place.path}/checkin`, { values: place.values, body: { comment: '', checkInAs: 'published' }, how: { takes: [400, 423] } })
  if (status === 400 || status === 423) parts.note(`"${name}" lies there, but it is still checked out to this account, and nobody else sees it. SharePoint did not take the check-in: ${wordsOf(value) || 'it does not say why'}`)
}
const putFile: AppFunction = async (parts) => {
  const content = parts.file(parts.input.content)
  return placed(parts, nameIn(parts.input.name, content.name), () => content)
}

/** Holds the version against the one that the agent has read, and gives the one that is there now. */
export function versionOf({ run }: Pick<FunctionParts, 'run'>, { eTag }: DriveItem): string {
  if (!isText(eTag)) throw new TypeError('Graph does not say which version this is.')
  if (isText(run.version ?? undefined) && run.version !== eTag) throw new ChangedThere()
  return eTag
}

const replaceFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const content = parts.file(input.content)
  const item = await itemIn(parts, input, input.file)
  if (kindOf(item) !== 'file') throw new BadInput(`"${item.name}" is no file.`)
  if (isText(known?.version) && item.eTag !== known.version) {
    if (await isOurs(parts, item.lastModifiedBy)) return { ...shown(item, input), version: item.eTag ?? null }
    throw new ChangedThere()
  }
  const version = versionOf(parts, item)
  if (known === null) await writeDown({ version })
  const now = madeOf(await changed(parts, input, item, () => uploaded(parts, byNumber(input, item.id), content, version)), item.name)
  return { ...shown(now, input), version: now.eTag ?? null }
}

/** What is deleted lies in the bin of the drive, where a person can take it out again. Graph lets no person's account do it. */
const deleteFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const item = await itemAt(parts, isText(known?.file) ? byNumber(input, known.file) : placeIn(input, input.file))
  if (item === null) {
    if (known !== null) return { name: String(known.name ?? '') }
    await itemIn(parts, input, input.file)
  }
  const { id, name, folder, root } = item!
  if (root !== undefined) throw new BadInput('This is the whole drive. It cannot be deleted.')
  if ((folder?.childCount ?? 0) > 0) throw new BadInput(`The folder "${name}" has ${folder!.childCount} things in it. Delete those first.`)
  const version = versionOf(parts, item!)
  if (known === null) await writeDown({ file: id, name })
  const place = byNumber(input, id)
  await changed(parts, input, { id, name }, () => sent(parts, 'DELETE', place.path, { values: place.values, how: { mayRepeat: true, takes: [404, 423], ifVersion: version } }))
  return { name }
}

// ── Sharing ───────────────────────────────────────────────────────────────────────────

const ROLES: Readonly<Record<string, string>> = { read: 'read', change: 'write' }
const isEnough = (one: Permission, role: string): boolean => RANK.indexOf(roleOf(one)) >= RANK.indexOf(role)
const hasIt = (parts: Pick<FunctionParts, 'note'>, file: string): JsonObject => {
  parts.note('They had this right before, so nothing was changed.')
  // taking it back would take away what they had before too, so it names no permission
  return { file }
}
const addressesOf = ({ grantedToV2: { user, siteUser, group } = {}, invitation }: Permission): string[] => [user?.email, siteUser?.email, group?.email, invitation?.email].filter(isText).map((one) => one.toLowerCase())

const shareFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const mail = String(input.mail).trim()
  if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
  const role = ROLES[String(input.may)]!
  const item = await itemIn(parts, input, input.file)
  const theirs = (await permissionsOf(parts, input, item.id)).filter((one) => one.link === undefined && addressesOf(one).includes(mail.toLowerCase()))
  const had = theirs.find((one) => isEnough(one, role))
  if (had) return known === null ? hasIt(parts, item.id) : { file: item.id, permission: had.id }
  const less = theirs.find((one) => !isFromAbove(one))
  if (less) throw new BadInput(`They may only ${MAY[roleOf(less)]} it so far. Take that right away first, so somebody can see later what was given here.`)
  if (known === null) await writeDown({ begun: true })
  const place = byNumber(input, item.id)
  const { value } = await sent(parts, 'POST', `${place.path}/invite`, {
    values: place.values, body: { recipients: [{ email: mail }], roles: [role], requireSignIn: true, sendInvitation: true, ...(isText(input.message) && { message: input.message }) },
  })
  const [given] = (value as unknown as { value?: Permission[] })?.value ?? []
  if (!isText(given?.id)) throw new TypeError('Graph does not say what was given.')
  // https://learn.microsoft.com/en-us/graph/api/driveitem-invite#partial-success-response
  if (given.error !== undefined) parts.note('The right is given, but Microsoft could not send its mail about it.')
  return { file: item.id, permission: given.id }
}
const isFromAbove = ({ inheritedFrom }: Permission): boolean => inheritedFrom !== undefined && inheritedFrom !== null

const LINKS: Readonly<Record<string, string>> = { read: 'view', change: 'edit' }
const shareWithCompany: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const type = LINKS[String(input.may)]!
  const item = await itemIn(parts, input, input.file)
  if (known === null) {
    const there = (await permissionsOf(parts, input, item.id)).find((one) => isForAll(one, 'organization') && one.link!.type === type && !isFromAbove(one))
    if (there) return Object.assign(hasIt(parts, item.id), { link: there.link!.webUrl ?? null })
    await writeDown({ begun: true })
  }
  const place = byNumber(input, item.id)
  // the same question gives the same link: https://learn.microsoft.com/en-us/graph/api/driveitem-createlink
  const { value } = await sent(parts, 'POST', `${place.path}/createLink`, { values: place.values, body: { type, scope: 'organization' }, how: { mayRepeat: true } })
  const { id, link } = value as unknown as Permission
  if (!isText(link?.webUrl)) throw new TypeError('Graph gave no link.')
  if (link.scope !== undefined && link.scope !== 'organization') parts.note(`The settings of the company made this a link for ${link.scope === 'users' ? 'some people only' : link.scope}.`)
  return { file: item.id, permission: id, link: link.webUrl }
}

const unshareFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const item = await itemIn(parts, input, input.file)
  let permission = isText(known?.permission) ? known.permission : null
  if (permission === null) {
    if (!isText(input.permission) && !isText(input.mail)) throw new BadInput('Say from whom: with "permission" or with "mail".')
    const mail = isText(input.mail) ? input.mail.trim().toLowerCase() : null
    const all = (await permissionsOf(parts, input, item.id)).filter((one) => (isText(input.permission) ? one.id === input.permission : one.link === undefined && addressesOf(one).includes(mail!)))
    const found = all.find((one) => !isFromAbove(one))
    if (!found && all.length > 0) throw new BadInput('They have this right through a folder above. Take it away there.')
    if (!found && isText(input.permission)) {
      parts.note('This right was not there any more.')
      return { file: item.id }
    }
    if (!found) throw new BadInput('This person has no right of their own on this file. They may see it through a folder, a group, a link or the site.')
    if (roleOf(found) === 'owner') throw new BadInput('This is the right of an owner. Only a person takes it away.')
    permission = inAnswer(found.id, 'the number of this right')
    await writeDown({ permission })
  }
  const place = byNumber(input, item.id)
  await sent(parts, 'DELETE', `${place.path}/permissions/{permission}`, { values: { ...place.values, permission }, how: { mayRepeat: true, takes: [404] } })
  return { file: item.id }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-libraries': findLibraries, 'find-files': findFiles, 'read-file-facts': readFacts, 'read-file': readFile, 'read-file-anywhere': readFileAnywhere, 'make-folder': makeFolder, 'put-file': putFile, 'replace-file': replaceFile, 'delete-file': deleteFile, 'share-file': shareFile,
  'share-file-with-company': shareWithCompany, 'unshare-file': unshareFile,
}
