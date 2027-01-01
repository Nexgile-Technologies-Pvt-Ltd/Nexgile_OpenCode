/**
 * Google Drive: https://developers.google.com/workspace/drive/api/reference/rest/v3
 *
 * Drive knows no key against repeats, but it gives out numbers for files that are not there yet. Such a number is written down before the file is
 * made, and Drive never takes it twice.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { fits, inParts, MOST_OF_A_FILE } from '../files.ts'
import { type Asks, got, instant, isAddress, refusalIn, sent, timeIn } from '../asking.ts'
import { asAsked, inAnswer, isText } from '../common.ts'
import { listed } from './common.ts'

const TYPE = 'application/vnd.google-apps.'
const FOLDER = `${TYPE}folder`
const SHORTCUT = `${TYPE}shortcut`
export const KINDS: Readonly<Record<string, string>> = { folder: FOLDER, document: `${TYPE}document`, sheet: `${TYPE}spreadsheet`, slides: `${TYPE}presentation`, form: `${TYPE}form`, shortcut: SHORTCUT }
const OFFICE = 'application/vnd.openxmlformats-officedocument.'
/** What the editors of Google give a file as: https://developers.google.com/workspace/drive/api/guides/ref-export-formats */
const EXPORTS: Readonly<Record<string, { type: string; ending: string }>> = {
  [KINDS.document!]: { type: `${OFFICE}wordprocessingml.document`, ending: '.docx' }, [KINDS.sheet!]: { type: `${OFFICE}spreadsheetml.sheet`, ending: '.xlsx' }, [KINDS.slides!]: { type: `${OFFICE}presentationml.presentation`, ending: '.pptx' },
}
const MB = 1024 * 1024

export interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  parents?: string[]
  driveId?: string
  webViewLink?: string
  modifiedTime?: string
  owners?: Array<{ emailAddress?: string; displayName?: string }>
  lastModifyingUser?: { emailAddress?: string; displayName?: string }
  trashed?: boolean
  shortcutDetails?: { targetId?: string; targetMimeType?: string }
  permissions?: Permission[]
}
interface Permission { id: string; type: string; role: string; emailAddress?: string; domain?: string; deleted?: boolean }

const FIELDS = 'id,name,mimeType,size,parents,driveId,webViewLink,modifiedTime,owners(emailAddress,displayName),lastModifyingUser(emailAddress,displayName),trashed,shortcutDetails(targetId,targetMimeType)'
/** Without it, Drive says of everything in a shared drive that it is not there. */
export const EVERYWHERE = { supportsAllDrives: true }

const kindOf = (type: string): string => Object.entries(KINDS).find(([, one]) => one === type)?.[0] ?? (type.startsWith(TYPE) ? 'other' : 'file')
const shown = ({ id, name, mimeType, size, parents = [], driveId, webViewLink, modifiedTime, owners: [owner] = [], lastModifyingUser, trashed, shortcutDetails }: DriveFile): JsonObject => ({
  file: id, name, kind: kindOf(mimeType), type: mimeType, size: size === undefined ? null : Number(size), folder: parents[0] ?? null, drive: driveId ?? null, owner: owner?.emailAddress ?? null, ownerName: owner?.displayName ?? null,
  changedAt: modifiedTime === undefined ? null : instant(modifiedTime), changedBy: lastModifyingUser?.emailAddress ?? lastModifyingUser?.displayName ?? null, link: webViewLink ?? null, isTrashed: trashed === true, leadsTo: shortcutDetails?.targetId ?? null,
})

/** Null: it is not there, or this account may not see it. */
export async function fileWith({ ask }: Asks, file: string, fields = FIELDS): Promise<DriveFile | null> {
  const { status, value } = await ask({ method: 'GET', at: 'drive', path: '/files/{file}', query: { ...EVERYWHERE, fields } }, { file }, { takes: [404] })
  return status === 404 ? null : asAsked(value as unknown as DriveFile, file)
}
/** What a shortcut leads to, and else the file itself. */
export async function realFile(parts: Asks, file: string, fields = FIELDS): Promise<DriveFile> {
  const first = await fileWith(parts, file, fields)
  if (first === null) throw new BadInput(`Drive has no file "${startOf(file, 80)}" that this account may see.`)
  if (first.mimeType !== SHORTCUT) return first
  const target = isText(first.shortcutDetails?.targetId) ? await fileWith(parts, first.shortcutDetails.targetId, fields) : null
  if (target === null) throw new BadInput(`"${first.name}" is a shortcut, and what it leads to is gone, or this account may not see it.`)
  return target
}

// ── Finding ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A text in a question to Drive: https://developers.google.com/workspace/drive/api/guides/search-files */
export const quoted = (text: string): string => `'${text.replace(/[\\']/g, '\\$&').replace(/[\r\n]+/g, ' ')}'`

async function searched(parts: Asks, query: readonly string[], most: number, { drive, orderBy, fields = FIELDS }: { drive?: string; orderBy?: string; fields?: string } = {}): Promise<{ all: DriveFile[]; isWhole: boolean }> {
  const where = drive === undefined ? { corpora: 'allDrives' } : { corpora: 'drive', driveId: drive }
  const { all, last } = await listed<DriveFile>(parts, '/files', 'files', most, { at: 'drive', query: { ...EVERYWHERE, includeItemsFromAllDrives: true, ...where, q: [...query, 'trashed = false'].join(' and '), orderBy, fields: `nextPageToken,incompleteSearch,files(${fields})` }, page: 1000 })
  return { all, isWhole: last.incompleteSearch !== true }
}

const findFiles: AppFunction = async (parts) => {
  const { words, name, folder, drive, kind, since } = parts.input
  const query = [
    isText(words) && `fullText contains ${quoted(words)}`, isText(name) && `name contains ${quoted(name)}`, isText(folder) && `${quoted(folder)} in parents`,
    isText(kind) && (kind === 'file' ? `not mimeType contains ${quoted(TYPE)}` : `mimeType = ${quoted(KINDS[kind]!)}`), isText(since) && `modifiedTime > ${quoted(instant(timeIn(since, 'since')))}`,
  ].filter((one) => one !== false)
  // what fits the words best comes first by itself, and Drive takes no other order with them
  const { all, isWhole } = await searched(parts, query, parts.limit + 1, { ...(isText(drive) && { drive }), ...(!isText(words) && { orderBy: 'modifiedTime desc' }) })
  if (!isWhole) parts.note('Drive did not look into all shared drives. Name one of them in "drive" to be sure.')
  return { files: all.map(shown) }
}
const findDrives: AppFunction = async (parts) => {
  const { words } = parts.input
  const { all } = await listed<{ id: string; name: string }>(parts, '/drives', 'drives', parts.limit + 1, { at: 'drive', query: { q: isText(words) ? `name contains ${quoted(words)}` : undefined }, page: 100 })
  return { drives: all.map(({ id, name }) => ({ drive: id, name })) }
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────────────────────────

async function permissionsOf(parts: Asks, file: string): Promise<Permission[] | null> {
  const all: Permission[] = []
  for (let pageToken: string | undefined; ; ) {
    const { status, value } = await parts.ask({ method: 'GET', at: 'drive', path: '/files/{file}/permissions', query: { ...EVERYWHERE, pageSize: 100, fields: 'nextPageToken,permissions(id,type,role,emailAddress,domain,deleted)', ...(pageToken !== undefined && { pageToken: '${input.pageToken}' }) } }, { file, ...(pageToken !== undefined && { pageToken }) }, { takes: [403] })
    // only whoever may change a file may see who else has it
    if (status === 403) return null
    const { permissions = [], nextPageToken } = value as unknown as { permissions?: Permission[]; nextPageToken?: string }
    all.push(...permissions.filter(({ deleted }) => deleted !== true))
    if (nextPageToken === undefined) return all
    pageToken = nextPageToken
  }
}
const readFacts: AppFunction = async (parts) => {
  const file = await fileWith(parts, String(parts.input.file))
  if (file === null) throw new BadInput('Drive has no such file, or this account may not see it.')
  const all = await permissionsOf(parts, file.id)
  const has = (type: string): boolean => all!.some((one) => one.type === type)
  return {
    ...shown(file), reach: all === null ? 'unknown' : has('anyone') ? 'everybody_with_the_link' : has('domain') ? 'a_company' : 'people',
    people: (all ?? []).map(({ id, type, role, emailAddress, domain }) => ({ permission: id, who: type === 'anyone' ? 'everybody with the link' : (emailAddress ?? domain ?? 'somebody'), may: MAY[role] ?? role })),
  }
}
const MAY: Readonly<Record<string, string>> = { reader: 'read', commenter: 'comment', writer: 'change', fileOrganizer: 'change', organizer: 'manage', owner: 'own' }

const readFile: AppFunction = async (parts) => {
  const file = await realFile(parts, String(parts.input.file))
  inAnswer(file.name, 'the name of the file')
  const office = EXPORTS[file.mimeType]
  if (file.mimeType === FOLDER) throw new BadInput(`"${file.name}" is a folder. Find the files in it, and read those.`)
  if (office === undefined && file.mimeType.startsWith(TYPE)) throw new BadInput(`"${file.name}" is a ${kindOf(file.mimeType) === 'form' ? 'form' : 'page'} of Google that cannot be read as a file.`)
  fits(Number(file.size ?? 0), `"${file.name}"`, ' Its link leads to it.')
  const wanted = office === undefined ? null : parts.input.as === 'pdf' ? { type: 'application/pdf', ending: '.pdf' } : office
  const name = wanted !== null && !file.name.toLowerCase().endsWith(wanted.ending) ? `${file.name}${wanted.ending}` : file.name
  const how = { asFile: MOST_OF_A_FILE, goesOn: () => ({ name, type: wanted?.type ?? file.mimeType }) }
  const { file: came } = wanted === null
    ? await parts.ask({ method: 'GET', at: 'drive', path: '/files/{file}', query: { ...EVERYWHERE, alt: 'media' } }, { file: file.id }, how)
    : await parts.ask({ method: 'GET', at: 'drive', path: '/files/{file}/export', query: { mimeType: wanted.type } }, { file: file.id }, how)
  return { ...shown(file), content: parts.keep(came!) }
}

// ── Making ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A person who finds two files with the same name does not know which one counts. */
export async function nameIsFree(parts: FunctionParts, name: string, folder: string, except?: string): Promise<void> {
  if (parts.input.sameName === 'keep_both') return
  const { all } = await searched(parts, [`name = ${quoted(name)}`, `${quoted(folder)} in parents`], 5, { fields: 'id,name' })
  // Drive does not mind whether letters are large or small
  if (all.some((one) => one.id !== except && one.name === name)) throw new BadInput(`This folder has something with the name "${name}" already. Take another name, or say in "sameName" that both can be there.`)
}
export const folderIn = ({ folder }: JsonObject): string => (isText(folder) ? folder.trim() : 'root')
export function nameIn(name: Json | undefined, usual?: string): string {
  const wanted = (isText(name) ? name : (usual ?? '')).replace(/[\r\n]+/g, ' ').trim()
  if (wanted === '') throw new BadInput('It needs a name.')
  return wanted
}

/** The number of the new file, and the file when the try before this one has made it. */
async function numberFor(parts: FunctionParts, name: string, folder: string): Promise<{ id: string; made: DriveFile | null }> {
  if (isText(parts.known?.file)) return { id: parts.known.file, made: await fileWith(parts, parts.known.file) }
  await nameIsFree(parts, name, folder)
  const { ids } = (await got(parts, '/files/generateIds', { at: 'drive', query: { count: 1, space: 'drive', type: 'files' } })) as { ids: string[] }
  await parts.writeDown({ file: ids[0]! })
  return { id: ids[0]!, made: null }
}
async function madeBefore(parts: Asks, id: string): Promise<DriveFile> {
  const made = await fileWith(parts, id)
  if (made === null) throw new TypeError('Drive says that the file is there, and does not show it.')
  return made
}
export const NEW = { ...EVERYWHERE, fields: FIELDS }

const makeFolder: AppFunction = async (parts) => {
  const [name, folder] = [nameIn(parts.input.name), folderIn(parts.input)]
  const { id, made } = await numberFor(parts, name, folder)
  if (made) return shown(made)
  const { status, value } = await sent(parts, 'POST', '/files', { at: 'drive', query: NEW, body: { id, name, mimeType: FOLDER, parents: [folder] }, how: { mayRepeat: true, takes: [409] } })
  return shown(status === 409 ? await madeBefore(parts, id) : (value as unknown as DriveFile))
}

/** Each part but the last has a multiple of 256 KB: https://developers.google.com/workspace/drive/api/guides/manage-uploads#resumable */
const PART = 8 * MB
/** So often Drive can say that nothing more of a part has arrived. */
const MOST_STANDS = 5
const putFile: AppFunction = async (parts) => {
  const content = parts.file(parts.input.content)
  const [name, folder] = [nameIn(parts.input.name, content.name), folderIn(parts.input)]
  const { id, made } = await numberFor(parts, name, folder)
  if (made) return shown(made)
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(content.type) ? content.type : 'application/octet-stream'
  // nobody sees the file before its last byte is there
  const begun = await parts.ask({ method: 'POST', at: 'drive-upload', path: '/files', query: { ...NEW, uploadType: 'resumable' }, body: '${input.about}', headers: { 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(content.size) } }, { about: { id, name, mimeType: type, parents: [folder] } }, { prepares: true, mayRepeat: true, takes: [409] })
  if (begun.status === 409) return shown(await madeBefore(parts, id))
  const link = begun.headerOf('location')
  if (link === null) throw new TypeError('Drive did not say where the file goes.')
  let [at, stands] = [0, 0]
  for await (const { from, data } of inParts(content, PART)) {
    const end = from + data.length
    const isLast = end === content.size
    do {
      const range = content.size === 0 ? 'bytes */0' : `bytes ${at}-${end - 1}/${content.size}`
      const { status, value, headerOf } = await parts.ask({ method: 'PUT', at: 'drive-upload', path: '/files', headers: { 'Content-Range': range } }, {}, { link, bytes: { data: data.subarray(at - from), type }, mayRepeat: true, takes: [308, 409], ...(!isLast && { prepares: true }) })
      if (status === 409) return shown(await madeBefore(parts, id))
      if (status !== 308) return shown(value as unknown as DriveFile)
      // it says how much of it has arrived, which can be less than what was sent
      const arrived = /-(\d+)$/.exec(headerOf('range') ?? '')
      const next = arrived ? Number(arrived[1]) + 1 : 0
      if (next <= at) stands++
      if (next < from || next > end || stands > MOST_STANDS) throw new TypeError('Drive does not take the file.')
      at = next
    } while (at < end)
  }
  throw new TypeError('Drive has all of the file, and does not say so.')
}

// ── Sharing ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const ROLES: Readonly<Record<string, string>> = { read: 'reader', comment: 'commenter', change: 'writer' }
const RANK = ['reader', 'commenter', 'writer', 'fileOrganizer', 'organizer', 'owner']

/** `is`: the permission that is about them. Whoever has it already keeps what they have. */
async function share(parts: FunctionParts, what: { type: string; emailAddress?: string; domain?: string; allowFileDiscovery?: boolean }, is: (one: Permission) => boolean, query: Record<string, string | boolean>): Promise<Json> {
  const { input, known, writeDown } = parts
  const file = String(input.file)
  const role = ROLES[String(input.may)]!
  const before = (await permissionsOf(parts, file))?.find(is)
  const said = (permission: Permission): JsonObject => ({ file, permission: permission.id })
  if (before) {
    const isEnough = RANK.indexOf(before.role) >= RANK.indexOf(role)
    // the try before this one has done it
    if (known !== null && isEnough) return said(before)
    if (isEnough) parts.note('They had this right before, so nothing was changed.')
    // taking it back would take away what they had before too, so it names no permission
    if (isEnough) return { file }
    throw new BadInput(`They may only ${MAY[before.role] ?? inAnswer(before.role, 'what they may do so far')} it so far. Take that right away first, so somebody can see later what was given here.`)
  }
  if (known === null) await writeDown({ begun: true })
  const give = (type: string, takes: readonly number[]) => sent(parts, 'POST', '/files/{file}/permissions', { at: 'drive', values: { file }, query: { ...EVERYWHERE, ...query, fields: 'id' }, body: { ...what, type, role }, how: { takes } })
  try {
    let answer = await give(what.type, what.type === 'user' ? [400] : [])
    // an address of several people is no "user"
    if (answer.status === 400) answer = await give('group', [])
    return said(answer.value as unknown as Permission)
  } catch (error) {
    // Drive can say no because its mail did not go out, and has given the right all the same
    const now = refusalIn(error) === 'server_refused' ? (await permissionsOf(parts, file))?.find(is) : undefined
    if (!now) throw error
    parts.note('The right is given, but Drive could not send its mail about it.')
    return said(now)
  }
}
const shareFile: AppFunction = (parts) => {
  const mail = String(parts.input.mail).trim()
  if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
  const { message } = parts.input
  return share(parts, { type: 'user', emailAddress: mail }, ({ emailAddress }) => emailAddress?.toLowerCase() === mail.toLowerCase(), { sendNotificationEmail: true, ...(isText(message) && { emailMessage: message }) })
}
const shareWithCompany: AppFunction = (parts) => {
  const domain = String(parts.input.domain).trim().toLowerCase()
  return share(parts, { type: 'domain', domain, allowFileDiscovery: parts.input.isFound === true }, (one) => one.type === 'domain' && one.domain?.toLowerCase() === domain, {})
}

const unshareFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const file = String(input.file)
  let permission = isText(input.permission) ? input.permission : isText(known?.permission) ? known.permission : null
  if (permission === null) {
    if (!isText(input.mail)) throw new BadInput('Say from whom: with "permission" or with "mail".')
    const found = (await permissionsOf(parts, file))?.find(({ emailAddress }) => emailAddress?.toLowerCase() === (input.mail as string).trim().toLowerCase())
    if (!found) throw new BadInput('This person has no right of their own on this file. They may see it through a folder, a group or the company.')
    permission = inAnswer(found.id, 'the number of this right')
  }
  if (known === null) await writeDown({ permission })
  const { status } = await sent(parts, 'DELETE', '/files/{file}/permissions/{permission}', { at: 'drive', values: { file, permission }, query: EVERYWHERE, how: { mayRepeat: true, takes: [404] } })
  if (status === 404 && known === null) parts.note('This right was not there any more.')
  return { file }
}

const trash = (trashed: boolean): AppFunction => async (parts) => {
  const { value } = await sent(parts, 'PATCH', '/files/{file}', { at: 'drive', values: { file: parts.input.file! }, query: { ...EVERYWHERE, fields: 'id,name' }, body: { trashed }, how: { mayRepeat: true } })
  return { file: (value as unknown as DriveFile).id, name: (value as unknown as DriveFile).name }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-files': findFiles, 'find-drives': findDrives, 'read-file-facts': readFacts, 'read-file': readFile, 'make-folder': makeFolder, 'put-file': putFile, 'share-file': shareFile, 'share-file-with-company': shareWithCompany, 'unshare-file': unshareFile,
  'trash-file': trash(true), 'restore-file': trash(false),
}
