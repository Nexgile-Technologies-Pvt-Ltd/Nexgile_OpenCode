/**
 * Dropbox: https://docs.dropboxapi.com/dropbox-api
 *
 * A path is where something lies for this account, and it changes when somebody moves it. The id stays, so the answers name things by their id. In the
 * space of a team, an account sees the folders of the team only when it asks from the root of the team, and that root stands in its account.
 *
 * Dropbox knows no key against repeats and does not say who has made a folder. So we look first whether something has the name, write down that nothing
 * has it, and only then make it. What stands there in the next try is ours: a folder, or a file with the same content.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotDone, NotYet } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import type { AppFile, AppFunction, AskedAnswer, AskHow, FunctionParts } from './index.ts'
import { type Asks, instant, isAddress, timeIn } from './asking.ts'
import { isText, squeezed } from './common.ts'
import { fits, goingOut, inParts, MOST_OF_A_FILE } from './files.ts'

type Kind = 'file' | 'folder'
type Tag = { '.tag'?: string } | undefined
/** What Dropbox says of a file or a folder. */
interface Item {
  '.tag'?: string
  id: string
  name?: string
  path_display?: string | null
  preview_url?: string | null
  rev?: string
  size?: number
  server_modified?: string
  content_hash?: string
  is_downloadable?: boolean
  export_info?: { export_as?: string | null } | null
  sharing_info?: { shared_folder_id?: string | null; parent_shared_folder_id?: string | null; modified_by?: string | null } | null
}
interface Account { account_id?: string; email?: string; team?: JsonObject | null; root_info?: { root_namespace_id?: string; home_namespace_id?: string; home_path?: string | null } }
interface Member { access_type?: Tag; is_inherited?: boolean; user?: { account_id?: string; email?: string; display_name?: string }; group?: { group_id?: string; group_name?: string }; invitee?: { email?: string } }
interface Link { url: string; id?: string; link_permissions?: { effective_audience?: Tag; resolved_visibility?: Tag; require_password?: boolean } }

const MB = 1024 * 1024
/** It changes nothing, although every question to Dropbox is a POST. */
const QUESTION = { prepares: true, mayRepeat: true } as const satisfies AskHow

// ── Asking ────────────────────────────────────────────────────────────────────────────

/** Dropbox as this account sees it. */
interface Dropbox {
  me: string
  isInTeam: boolean
  /** The folder of the account itself: "" when it is the root too. */
  home: string
  /** The numbers of the root and of the own folder. They stand where a shared folder can, and are none. */
  spaces: readonly string[]
  /** `only`: these refusals are an answer, and the answer has them in `says`. */
  ask(route: string, arg: Json, how?: AskHow): Promise<AskedAnswer>
  /** A file goes there or comes from there, and what it is about stands in the address. */
  move(method: 'GET' | 'POST', route: string, arg: Json, how: AskHow): Promise<AskedAnswer>
}
async function dropboxOf(parts: Asks): Promise<Dropbox> {
  const account = (await parts.ask({ method: 'POST', path: '/users/get_current_account' }, {}, QUESTION)).value as Account | undefined
  const { root_namespace_id: root = '', home_namespace_id: home = '', home_path: path } = account?.root_info ?? {}
  if (!isText(account?.account_id) || !/^\d{1,30}$/.test(root)) throw new TypeError('This is no account of Dropbox.')
  // an app that sees only a folder of its own has no other root, so it is named only where there is one
  const headers = root === home ? undefined : { 'Dropbox-API-Path-Root': JSON.stringify({ '.tag': 'root', root }) }
  return {
    me: account.account_id,
    isInTeam: Boolean(account.team),
    home: root === home ? '' : (path ?? ''),
    spaces: [root, home],
    ask: (route, arg, how) => parts.ask({ method: 'POST', path: `/${route}`, body: '${input.arg}', ...(headers && { headers }) }, { arg }, how),
    // in a header, only some signs could stand as they are
    move: (method, route, arg, how) => parts.ask({ method, at: 'content', path: `/${route}`, query: { arg: '${input.arg}' }, ...(headers && { headers }) }, { arg: JSON.stringify(arg) }, how),
  }
}
/** The words of a refusal: `path/conflict/file/..` */
const says = ({ status, value }: AskedAnswer, word: string): boolean => status >= 400 && String((value as JsonObject | undefined)?.error_summary ?? '').split('/').includes(word)
const refusals = (...only: string[]): AskHow => ({ takes: [409], only })
const tagIn = (value: Tag): string => value?.['.tag'] ?? ''

// ── What the input names ──────────────────────────────────────────────────────────────

/** By its id, by its path, or by the address that the browser shows: https://www.dropbox.com/home/Invoices?preview=4711.pdf */
function placeIn(value: Json | undefined): string {
  const text = String(value ?? '').trim()
  if (/^id:[\w-]{1,100}$/.test(text)) return text
  const [, folder, more] = /^https:\/\/(?:www\.)?dropbox\.com\/home(\/[^?#]*)?(?:\?([^#]*))?/i.exec(text) ?? []
  const isHome = /^https:\/\/(?:www\.)?dropbox\.com\/home(?:[/?#]|$)/i.test(text)
  if (!isHome && /^https?:/i.test(text)) throw new BadInput('This address does not say where it lies in Dropbox. Open its folder on dropbox.com and take the address that the browser shows then: https://www.dropbox.com/home/…')
  const path = isHome ? [decoded(folder ?? ''), new URLSearchParams(more).get('preview') ?? ''].map((one) => one.replace(/\/+$/, '')).filter((one) => one !== '').join('/') : text.replace(/\/+$/, '')
  if (path !== '' && !/^\/[^/]/.test(path)) throw new BadInput(`"${startOf(text, 100)}" is no path in Dropbox. It begins with a slash, such as /Invoices/2026/4711.pdf.`)
  if (path.split('/').slice(1).some((one) => one.trim() === '' || one === '.' || one === '..' || one !== one.trimEnd())) throw new BadInput(`"${startOf(text, 100)}" is no path in Dropbox.`)
  return path
}
function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    throw new BadInput('This address is not whole.')
  }
}
const kindOf = (item: Item): Kind => ((item['.tag'] ?? (item.rev === undefined ? 'folder' : 'file')) === 'folder' ? 'folder' : 'file')
const itemOf = (value: Json | undefined): Item => {
  const item = value as unknown as Item | undefined
  if (!isText(item?.id)) throw new TypeError('This is nothing of Dropbox.')
  return item
}

/** Null: it is not there, or this account may not see it. */
async function itemAt(box: Dropbox, place: string): Promise<Item | null> {
  const answer = await box.ask('files/get_metadata', { path: place }, { ...QUESTION, ...refusals('not_found') })
  return says(answer, 'not_found') ? null : itemOf(answer.value)
}
async function itemIn(box: Dropbox, value: Json | undefined, wanted?: Kind): Promise<Item> {
  const place = placeIn(value)
  if (place === '') throw new BadInput('This is everything that the account sees. Name a file or a folder in it.')
  const item = await itemAt(box, place)
  if (item === null) throw new BadInput(`Dropbox has nothing at "${startOf(place, 200)}" that this account may see. It can have been moved or deleted, or nobody has shared it with this account.`)
  if (wanted !== undefined && kindOf(item) !== wanted) throw new BadInput(`"${item.name ?? ''}" is a ${kindOf(item)} and not a ${wanted}.`)
  return item
}

// ── How it looks ──────────────────────────────────────────────────────────────────────

/** As the browser shows it to whoever may see it. */
function linkTo(kind: Kind, { path_display: path, preview_url: preview }: Item): string | null {
  if (isText(preview ?? undefined)) return preview!
  if (!isText(path ?? undefined)) return null
  const names = path!.split('/').slice(1).map(encodeURIComponent)
  return kind === 'folder' ? `https://www.dropbox.com/home/${names.join('/')}` : `https://www.dropbox.com/home${names.slice(0, -1).map((one) => `/${one}`).join('')}?preview=${names.at(-1)}`
}
function shown(item: Item, kind = kindOf(item)): JsonObject {
  const { id, name = '', size, path_display: path, server_modified: at } = item
  return { file: id, name, kind, size: size ?? null, path: path ?? null, changedAt: isText(at) ? instant(at) : null, link: linkTo(kind, item) }
}

// ── Finding ───────────────────────────────────────────────────────────────────────────

const MOST_IN_SEARCH = 200
const MOST_IN_LIST = 1_000
/** Nobody waits longer than for so many pages. */
const MOST_PAGES = 25
/** What stands there are words, and none of the signs with which people look for something on dropbox.com. */
const wordsFor = (words: string): string => squeezed(words.replaceAll('"', ' ')).split(' ').map((one) => one.replace(/^-+/, '').toLowerCase()).filter((one) => one !== '').join(' ')

const findFiles: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const since = isText(input.since) ? timeIn(input.since, 'since') : null
  const words = isText(input.words) ? wordsFor(input.words) : null
  if (words === '') throw new BadInput('"words" has nothing in it that can be looked for.')
  const box = await dropboxOf(parts)
  const folder = isText(input.folder) ? placeIn(input.folder) : ''
  // the same one can come on two pages of a search
  const found = new Map<string, Item>()
  const [route, further] = words === null ? ['files/list_folder', 'files/list_folder/continue'] : ['files/search_v2', 'files/search/continue_v2']
  const arg: JsonObject = words === null ? { path: folder, limit: MOST_IN_LIST } : { query: words, options: { ...(folder !== '' && { path: folder }), max_results: MOST_IN_SEARCH, ...(since !== null && { order_by: 'last_modified_time' }) } }
  let answer = await box.ask(route!, arg, { ...QUESTION, ...refusals('not_found', 'not_folder') })
  if (answer.status >= 400) throw new BadInput(`Dropbox has no folder at "${startOf(folder, 200)}" that this account may see.`)
  for (let page = 1; ; page++) {
    const { entries, matches, has_more: hasMore, cursor } = answer.value as unknown as { entries?: Item[]; matches?: Array<{ metadata?: { metadata?: Item } }>; has_more?: boolean; cursor?: string }
    const all = words === null ? entries : matches?.map((one) => one.metadata?.metadata)
    if (!Array.isArray(all)) throw new TypeError('This is no list of Dropbox.')
    for (const one of all) if (isText(one?.id) && (!isText(input.kind) || kindOf(one) === input.kind) && (since === null || Date.parse(one.server_modified ?? '') >= since)) found.set(one.id, one)
    if (hasMore !== true || !isText(cursor) || found.size > limit) break
    if (page === MOST_PAGES) {
      note(`There is more, and only the first ${MOST_PAGES} pages of it were looked through. Say in "words" what it is about, or name a folder.`)
      break
    }
    answer = await box.ask(further!, { cursor }, QUESTION)
  }
  return { files: [...found.values()].map((one) => shown(one)) }
}

// ── Reading ───────────────────────────────────────────────────────────────────────────

interface Right { permission: string; who: string; mail: string | null; level: string; isFromAbove: boolean }
const OWNER = 'owner'
/** Page by page. Null: this account may not see who else has it. */
async function membersOf(box: Dropbox, route: string, arg: JsonObject): Promise<Member[] | null> {
  const all: Member[] = []
  for (let cursor: string | null = ''; cursor !== null; ) {
    // an app without the right to see who has it is told so with 401
    const answer: AskedAnswer = await box.ask(cursor === '' ? route : `${route}/continue`, cursor === '' ? arg : { cursor }, { ...QUESTION, takes: [401, 403, 409], only: ['access_error', 'missing_scope', 'no_permission', 'user_error'] })
    if (answer.status >= 400) return null
    const { users = [], groups = [], invitees = [], cursor: next } = answer.value as unknown as { users?: Member[]; groups?: Member[]; invitees?: Member[]; cursor?: string | null }
    all.push(...users, ...groups, ...invitees)
    cursor = isText(next ?? undefined) ? next! : null
  }
  return all
}
/** Who can open it: what was given for this one, and what comes from a folder above. */
async function rightsOf(box: Dropbox, kind: Kind, { id, sharing_info: shared }: Item): Promise<Right[] | null> {
  const [own, above] = [shared?.shared_folder_id, shared?.parent_shared_folder_id].map((one) => (isText(one ?? undefined) && !box.spaces.includes(one!) ? one! : null))
  const all = kind === 'file' ? await membersOf(box, 'sharing/list_file_members', { file: id, include_inherited: true, limit: 300 }) : own ? await membersOf(box, 'sharing/list_folder_members', { shared_folder_id: own }) : []
  const higher = kind === 'folder' && above ? await membersOf(box, 'sharing/list_folder_members', { shared_folder_id: above }) : []
  if (all === null || higher === null) return null
  const rights = [...all.map((one) => ({ one, isFromAbove: one.is_inherited === true })), ...higher.map((one) => ({ one, isFromAbove: true }))].map(({ one, isFromAbove }): Right => {
    const mail = (one.user?.email ?? one.invitee?.email)?.toLowerCase() ?? null
    const level = tagIn(one.access_type)
    return { permission: level === OWNER ? OWNER : (mail ?? `group:${one.group?.group_id ?? ''}`), who: mail ?? one.group?.group_name ?? 'somebody', mail, level, isFromAbove }
  })
  // whoever has it here and through a folder above too stands in both lists
  return rights.filter(({ level, permission, isFromAbove }, index) => level !== 'no_access' && !(isFromAbove && rights.findIndex((one) => one.permission === permission) < index))
}
const MAY: Readonly<Record<string, string>> = { owner: 'own', editor: 'change', viewer: 'read', viewer_no_comment: 'read', traverse: 'pass through' }

/** Those that this account has made. Dropbox shows nobody the links of others. With those to the folders above, unless `isDirect`. */
async function linksOf(box: Dropbox, id: string, isDirect: boolean): Promise<Link[]> {
  const { links } = (await box.ask('sharing/list_shared_links', { path: id, direct_only: isDirect }, QUESTION)).value as unknown as { links?: Link[] }
  if (!Array.isArray(links)) throw new TypeError('This is no list of links.')
  return links
}
/** For whom a link is, after what the team has set. */
const AUDIENCES: Readonly<Record<string, string>> = { team_only: 'team', team_and_password: 'team', password: 'public', only_you: 'no_one', shared_folder_only: 'members' }
function audienceOf({ link_permissions: about }: Link): string {
  const said = tagIn(about?.effective_audience) || tagIn(about?.resolved_visibility)
  return AUDIENCES[said] ?? said
}
const hasPassword = ({ link_permissions: about }: Link): boolean => about?.require_password === true || /password/.test(tagIn(about?.resolved_visibility))

const readFacts: AppFunction = async (parts) => {
  const box = await dropboxOf(parts)
  const item = await itemIn(box, parts.input.file)
  const kind = kindOf(item)
  const rights = await rightsOf(box, kind, item)
  if (rights === null) parts.note('This account may not see who else can open it.')
  const links = (await linksOf(box, item.id, false)).map((one) => ({ one, audience: audienceOf(one) })).filter(({ audience }) => audience === 'public' || audience === 'team')
  const isOpenTo = (audience: string): boolean => links.some((one) => one.audience === audience)
  return {
    ...shown(item, kind), version: item.rev ?? null, reach: isOpenTo('public') ? 'everybody_with_the_link' : isOpenTo('team') ? 'a_company' : rights === null ? 'unknown' : 'people',
    people: [
      ...links.map(({ one, audience }) => ({ permission: one.url, who: `everybody${audience === 'team' ? ' in the company' : ''} with the link${hasPassword(one) ? ' and its password' : ''}`, may: 'read', isFromAbove: one.id !== item.id })),
      ...(rights ?? []).map(({ permission, who, level, isFromAbove }) => ({ permission, who, may: MAY[level] ?? level, isFromAbove })),
    ],
  }
}

/** What Dropbox says of the bytes that it gives stands in a header beside them. */
function besideFile({ headerOf }: Pick<AskedAnswer, 'headerOf'>): JsonObject {
  try {
    return JSON.parse(headerOf('dropbox-api-result') ?? '') as JsonObject
  } catch {
    throw new TypeError('Dropbox does not say what this file is.')
  }
}
function exportedIn(answer: Pick<AskedAnswer, 'headerOf'>): { name: string; now: Json | undefined } {
  const { export_metadata: as, file_metadata: now } = besideFile(answer) as unknown as { export_metadata?: { name?: string }; file_metadata?: Json }
  if (!isText(as?.name)) throw new TypeError('Dropbox does not say what this file is.')
  return { name: as.name, now }
}
const readFile: AppFunction = async (parts) => {
  const box = await dropboxOf(parts)
  const item = await itemIn(box, parts.input.file, 'file')
  const name = item.name ?? ''
  fits(item.size, `"${name}"`, ' Its link leads to it.')
  const arg = { path: item.id }
  if (item.is_downloadable === false) {
    // a document that lives only in Dropbox leaves it in the form that Dropbox names
    if (!isText(item.export_info?.export_as ?? undefined)) throw new BadInput(`"${name}" is no file that Dropbox gives out. Its link leads to it.`)
    const answer = await box.move('GET', 'files/export', arg, { asFile: MOST_OF_A_FILE, goesOn: (said) => ({ name: exportedIn(said).name, type: null }) })
    const { now } = exportedIn(answer)
    return { ...shown(itemOf(now), 'file'), version: itemOf(now).rev ?? null, content: parts.keep(answer.file!) }
  }
  // it can be a newer one than a moment ago
  const answer = await box.move('GET', 'files/download', arg, { asFile: MOST_OF_A_FILE, goesOn: (said) => ({ name: itemOf(besideFile(said)).name ?? name, type: null }) })
  const now = itemOf(besideFile(answer))
  return { ...shown(now, 'file'), version: now.rev ?? null, content: parts.keep(answer.file!) }
}

// ── Making ────────────────────────────────────────────────────────────────────────────

/** https://help.dropbox.com/organize/file-names */
function nameIn(name: Json | undefined, usual = ''): string {
  const wanted = (isText(name) ? name : usual).replace(/[\r\n\t]+/g, ' ').trim()
  if (wanted === '') throw new BadInput('It needs a name.')
  if (wanted.length > 255) throw new BadInput('A name has at most 255 signs at Dropbox.')
  if (/[/\\\u0000-\u001f\u007f]/.test(wanted) || /^\.{1,2}$/.test(wanted)) throw new BadInput(`"${wanted}" is no name for Dropbox. It cannot have / or \\ in it. Say another one in "name".`)
  return wanted
}
/** `Report.docx` is `Report (1).docx` then, as Dropbox itself does it. */
function another(name: string, count: number): string {
  const [, stem = name, ending = ''] = /^(.+?)(\.[^.]+)?$/.exec(name) ?? []
  return `${stem.slice(0, 245 - ending.length)} (${count})${ending}`
}
const MOST_NAMES = 50

/** What is written down before something gets a name: in which folder, and which one. Nothing had it then. */
type Place = { folder: string; name: string; count: number }
const placeOf = ({ known }: FunctionParts): Place | null => (typeof known?.folder === 'string' && isText(known.name) ? { folder: known.folder, name: known.name, count: Number(known.count ?? 0) } : null)

/** The path of a folder for a name in it. It is asked for each time, because Dropbox makes a folder anew when a path leads to none. */
async function pathOf(box: Dropbox, folder: string): Promise<string> {
  if (folder === '') return box.home
  const { path_display: path } = await itemIn(box, folder, 'folder')
  if (!isText(path ?? undefined)) throw new BadInput('This folder does not lie in the Dropbox of the account yet. Somebody has to add it there first.')
  return path!
}
/** Makes something with a name that nothing in the folder has. `post` gives null when something had it after all. */
async function made(parts: FunctionParts, box: Dropbox, name: string, post: (path: string) => Promise<Item | null>, isOurs: (item: Item) => boolean): Promise<Item> {
  let before = placeOf(parts)
  let place = before ?? { folder: isText(parts.input.folder) ? placeIn(parts.input.folder) : '', name, count: 0 }
  const folder = await pathOf(box, place.folder)
  for (;;) {
    const path = `${folder}/${place.name}`
    if (before !== null || (await itemAt(box, path)) === null) {
      if (before === null) await parts.writeDown(place)
      const item = await post(path)
      if (item !== null) return item
      const other = before === null ? null : await itemAt(box, path)
      if (other !== null && isOurs(other)) return other
    }
    if (parts.input.sameName !== 'keep_both' || place.count >= MOST_NAMES) throw new BadInput(`This folder has something with the name "${place.name}" already. Take another name, or say in "sameName" that both can be there.`)
    before = null
    place = { ...place, name: another(name, place.count + 1), count: place.count + 1 }
  }
}
async function newFolder(box: Dropbox, path: string): Promise<Item | null> {
  const answer = await box.ask('files/create_folder_v2', { path, autorename: false }, refusals('conflict'))
  return answer.status >= 400 ? null : itemOf((answer.value as JsonObject).metadata)
}
const makeFolder: AppFunction = async (parts) => {
  const name = nameIn(parts.input.name)
  const box = await dropboxOf(parts)
  return shown(await made(parts, box, name, (path) => newFolder(box, path), (item) => kindOf(item) === 'folder'), 'folder')
}

const sha256 = async (bytes: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
const SUMMED = 4 * MB
/** The sum over the sums of each 4 MB: https://docs.dropboxapi.com/dropbox-api/docs/technical-reference/content-hash */
async function contentHash(file: AppFile): Promise<string> {
  const sums = new Uint8Array(Math.ceil(file.size / SUMMED) * 32)
  for await (const { from, data } of inParts(file, SUMMED)) if (data.length > 0) sums.set(await sha256(data), (from / SUMMED) * 32)
  return [...(await sha256(sums))].map((one) => one.toString(16).padStart(2, '0')).join('')
}
/** Dropbox holds the sum against what has come. Null: another file is there, or another version of this one. */
async function uploadOf(content: AppFile): Promise<{ hash: string; send(box: Dropbox, path: string, mode: Json): Promise<Item | null> }> {
  // in one request, of which Dropbox takes 150 MB
  const data = goingOut(content, MOST_OF_A_FILE)
  const hash = await contentHash(content)
  return {
    hash,
    async send(box, path, mode) {
      // without "strict_conflict", a file with the same content that somebody else has put there would look like ours
      const answer = await box.move('POST', 'files/upload', { path, mode, autorename: false, strict_conflict: true, content_hash: hash }, { bytes: { data, type: 'application/octet-stream' }, ...refusals('conflict') })
      return answer.status >= 400 ? null : itemOf(answer.value)
    },
  }
}
/** In a shared folder, Dropbox says who has changed a file last. */
const isFromMe = ({ me }: Dropbox, { sharing_info: about }: Item): boolean => !isText(about?.modified_by ?? undefined) || about!.modified_by === me

const putFile: AppFunction = async (parts) => {
  const content = parts.file(parts.input.content)
  const name = nameIn(parts.input.name, content.name)
  const { hash, send } = await uploadOf(content)
  const box = await dropboxOf(parts)
  return shown(await made(parts, box, name, (path) => send(box, path, 'add'), (item) => item.content_hash === hash && isFromMe(box, item)), 'file')
}

/** Holds the version against the one that the agent has read, and gives the one that is there now. */
function versionOf({ run }: Pick<FunctionParts, 'run'>, { rev }: Item): string {
  if (!isText(rev)) throw new TypeError('Dropbox does not say which version this is.')
  if (isText(run.version ?? undefined) && run.version !== rev) throw new ChangedThere()
  return rev
}

const replaceFile: AppFunction = async (parts) => {
  const { input, known, writeDown, note } = parts
  const { hash, send } = await uploadOf(parts.file(input.content))
  const box = await dropboxOf(parts)
  const item = await itemIn(box, input.file, 'file')
  if (item.is_downloadable === false) throw new BadInput(`"${item.name ?? ''}" is a document that lives only in Dropbox. No file can take its place.`)
  /** The try before this one has done it: it is another version than then, with our content and from this account. */
  const isDone = (now: Item): boolean => isText(known?.version) && now.rev !== known.version && now.content_hash === hash && isFromMe(box, now)
  const done = (now: Item): JsonObject => ({ ...shown(now, 'file'), version: now.rev ?? null })
  if (isDone(item)) return done(item)
  if (isText(known?.version) && item.rev !== known.version) throw new ChangedThere()
  const version = versionOf(parts, item)
  if (item.content_hash === hash) {
    note('It has this content already, so nothing was changed.')
    return done(item)
  }
  if (known === null) await writeDown({ version })
  const sent = await send(box, item.id, { '.tag': 'update', update: version })
  if (sent !== null) return done(sent)
  const now = await itemIn(box, item.id, 'file')
  if (!isDone(now)) throw new ChangedThere()
  return done(now)
}

// ── What was deleted ──────────────────────────────────────────────────────────────────

const trash: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const box = await dropboxOf(parts)
  if (known !== null && (await itemAt(box, String(known.file))) === null) return known
  const item = await itemIn(box, known?.file ?? input.file)
  const [kind, { id, name = '', path_display: path }] = [kindOf(item), item]
  if (!isText(path ?? undefined)) throw new BadInput('It does not lie in the Dropbox of this account. Only whoever has it there can delete it.')
  // a folder has no version, and Dropbox deletes it with all that is in it
  if (kind === 'folder') await isEmpty(parts, box, item)
  const version = kind === 'file' ? versionOf(parts, item) : null
  const gone: JsonObject = { file: id, kind, name, path: path! }
  if (known === null) await writeDown(gone)
  const answer = await box.ask('files/delete_v2', { path: id, ...(version !== null && { parent_rev: version }) }, { mayRepeat: true, ...refusals('not_found', 'conflict') })
  if (says(answer, 'conflict')) throw new ChangedThere()
  return gone
}
async function isEmpty(parts: FunctionParts, box: Dropbox, item: Item): Promise<void> {
  if (isText(parts.run.version ?? undefined)) throw new ChangedThere()
  const { entries } = (await box.ask('files/list_folder', { path: item.id, limit: 1 }, QUESTION)).value as unknown as { entries?: Json[] }
  if (!Array.isArray(entries)) throw new TypeError('This is no list of Dropbox.')
  if (entries.length > 0) throw new BadInput(`"${item.name ?? ''}" has something in it. Only an empty folder is deleted, because Dropbox would delete all of it.`)
  if (!isText(item.sharing_info?.shared_folder_id ?? undefined)) return
  const rights = await rightsOf(box, 'folder', item)
  if (rights === null || rights.some(({ level }) => level !== OWNER)) throw new BadInput(`Others have the folder "${item.name ?? ''}" too, or this account may not see whether they do. Take their rights away first.`)
}

/** Dropbox keeps the versions of a file at its path. A folder it does not bring back, but only an empty one was deleted here, so a new one is the same. */
const restore: AppFunction = async (parts) => {
  const { input, known, writeDown, note } = parts
  const path = placeIn(input.path)
  if (!path.startsWith('/')) throw new BadInput('Say with "path" where it was, such as /Invoices/2026/4711.pdf. What was deleted has no other name any more.')
  const box = await dropboxOf(parts)
  const kind: Kind = input.kind === 'folder' ? 'folder' : 'file'
  const id = isText(input.file) ? input.file.trim() : null
  const there = await itemAt(box, path)
  if (there !== null) {
    const isIt = kindOf(there) === kind && (kind === 'folder' || there.id === (id ?? there.id) || (isText(known?.hash) && there.content_hash === known.hash))
    if (!isIt) throw new BadInput('Something else has this name there by now. Give that another name first.')
    if (known === null) note('It was not deleted, or it is there again.')
    return shown(there, kind)
  }
  if (kind === 'folder') {
    if (known === null) await writeDown({ begun: true })
    const item = (await newFolder(box, path)) ?? (await itemAt(box, path))
    if (item === null) throw new BadInput('Something else has this name there by now. Give that another name first.')
    return shown(item, kind)
  }
  const answer = await box.ask('files/list_revisions', { path, mode: 'path', limit: 100 }, { ...QUESTION, ...refusals('not_found', 'not_file') })
  const { entries = [] } = (answer.status >= 400 ? {} : answer.value) as unknown as { entries?: Item[] }
  const last = entries.find((one) => id === null || one.id === id)
  if (!isText(last?.rev)) throw new BadInput(`Dropbox knows no deleted file at "${startOf(path, 200)}"${id === null ? '' : ' with this number'}.`)
  if (known === null) await writeDown({ hash: last.content_hash ?? '' })
  const back = await box.ask('files/restore', { path, rev: last.rev }, refusals('invalid_revision'))
  if (back.status >= 400) throw new BadInput('Dropbox does not keep this file any more. How long it keeps what was deleted depends on the plan of the account.')
  return shown(itemOf(back.value), kind)
}

// ── Sharing ───────────────────────────────────────────────────────────────────────────

const LEVELS: Readonly<Record<string, string>> = { read: 'viewer', change: 'editor' }
/** What has all that the other one has. */
const ENOUGH: Readonly<Record<string, readonly string[]>> = { viewer: ['viewer', 'viewer_no_comment', 'editor', 'owner'], editor: ['editor', 'owner'] }

/** Dropbox does some things later and gives the number of the job. It is asked for some seconds, and then the next try goes on. */
async function jobDone(parts: FunctionParts, box: Dropbox, route: string, value: Json | undefined): Promise<JsonObject> {
  const { '.tag': tag, async_job_id: id } = value as { '.tag'?: string; async_job_id?: string }
  if (tag === 'complete') return value as JsonObject
  if (tag !== 'async_job_id' || !isText(id)) throw new TypeError('Dropbox does not say which job this is.')
  for (const ms of [0, 250, 500, 1_000, 2_000, 4_000]) {
    if (ms > 0) await parts.wait(ms)
    const now = (await box.ask(route, { async_job_id: id }, QUESTION)).value as JsonObject
    if (now['.tag'] === 'complete') return now
    if (now['.tag'] === 'failed') throw new NotDone(`Dropbox did not do this (${tagIn(now.failed as Tag) || 'failed'}).`)
    if (now['.tag'] !== 'in_progress') throw new TypeError('Dropbox does not say how far this job is.')
  }
  throw new NotYet('Dropbox is still at it: the folder is large.')
}
/** Before somebody can get a folder, it becomes a shared one. Nobody gets it by that, so it changes nothing for anybody. */
async function sharedFolder(parts: FunctionParts, box: Dropbox, { id, sharing_info: shared }: Item): Promise<string> {
  if (isText(shared?.shared_folder_id ?? undefined)) return shared!.shared_folder_id!
  const answer = await box.ask('sharing/share_folder', { path: id, force_async: false }, { ...QUESTION, ...refusals('already_shared') })
  const about = answer.status >= 400 ? ((answer.value as unknown as { error?: { bad_path?: JsonObject } }).error?.bad_path ?? {}) : await jobDone(parts, box, 'sharing/check_share_job_status', answer.value)
  if (!isText(about.shared_folder_id)) throw new TypeError('Dropbox does not say which folder this is now.')
  return about.shared_folder_id
}

const shareFile: AppFunction = async (parts): Promise<JsonObject> => {
  const { input, known, writeDown, note } = parts
  const mail = String(input.mail).trim().toLowerCase()
  if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
  const level = LEVELS[String(input.may)]!
  const box = await dropboxOf(parts)
  const item = await itemIn(box, input.file)
  const [kind, { id: file }] = [kindOf(item), item]
  const theirs = ((await rightsOf(box, kind, item)) ?? []).filter((one) => one.mail === mail)
  const own = theirs.find((one) => !one.isFromAbove)
  const isEnough = (one: Right | undefined): boolean => one !== undefined && ENOUGH[level]!.includes(one.level)
  if (known !== null && isEnough(own)) return { file, kind, permission: mail }
  if (theirs.some(isEnough)) {
    note('They had this right before, so nothing was changed.')
    // taking it back would take away what they had before too, so it names no permission
    return { file, kind }
  }
  if (own) throw new BadInput(`They may only ${MAY[own.level] ?? own.level} it so far. Take that right away first, so somebody can see later what was given here.`)
  if (known === null) await writeDown({ begun: true })
  const member = { '.tag': 'email', email: mail }
  if (kind === 'folder') {
    await box.ask('sharing/add_folder_member', { shared_folder_id: await sharedFolder(parts, box, item), members: [{ member, access_level: level }], quiet: false })
    return { file, kind, permission: mail }
  }
  const { value } = await box.ask('sharing/add_file_member', { file, members: [member], access_level: level, quiet: false })
  const result = wasDone((value as unknown as Array<{ result?: Json }> | undefined)?.[0]?.result)
  if (result !== null) throw new NotDone(`Dropbox did not give this right (${result}). The team can have set that nobody outside gets a file, or this account may not share it.`)
  return { file, kind, permission: mail }
}

/** What Dropbox says beside a good status of one person. Null: it was done. Otherwise the word for why it was not. */
function wasDone(value: Json | undefined): string | null {
  const result = value as { '.tag'?: string; member_error?: Tag } | undefined
  if (result?.['.tag'] !== 'success' && result?.['.tag'] !== 'member_error') throw new TypeError('Dropbox does not say whether this was done.')
  return result['.tag'] === 'success' ? null : tagIn(result.member_error) || 'member_error'
}

/** For whom a link was before, and the link: `no_one https://…`. Alone, it is one that was made here. */
const LINK = /^(?:(no_one|members) )?(https:\/\/\S+)$/
const shareWithCompany: AppFunction = async (parts): Promise<JsonObject> => {
  const { input, known, writeDown, note } = parts
  const box = await dropboxOf(parts)
  const item = await itemIn(box, input.file)
  const [kind, { id: file }] = [kindOf(item), item]
  if (!box.isInTeam) throw new BadInput('The account of the connection belongs to no team at Dropbox, so there is no company to share it with.')
  const [there] = await linksOf(box, file, true)
  const before = there && audienceOf(there)
  if (known === null && there && (before === 'team' || before === 'public')) {
    note(before === 'public' ? 'Everybody who has its link can open it already, also outside the company. Nothing was changed.' : 'It has such a link already, so nothing was changed.')
    return { file, kind, link: there.url }
  }
  if (there && hasPassword(there)) throw new BadInput('There is a link with a password already. Only a person changes that one.')
  // one for fewer people is there already: taking ours back gives them theirs again
  const had = known === null ? (there ? (before === 'members' ? 'members' : 'no_one') : null) : isText(known.had) ? known.had : null
  if (known === null) await writeDown({ had })
  const settings = { audience: 'team' }
  const link = there
    ? had === null ? there : ((await box.ask('sharing/modify_shared_link_settings', { url: there.url, settings }, { mayRepeat: true })).value as unknown as Link)
    : await newLink(box, file, { ...settings, access: 'viewer', allow_download: true }, known !== null)
  if (!isText(link?.url)) throw new TypeError('Dropbox gave no link.')
  if (audienceOf(link) !== 'team') note('The settings of the team at Dropbox hold this link to those who have a right already.')
  return { file, kind, permission: had === null ? link.url : `${had} ${link.url}`, link: link.url }
}
/** An account has one link for each file. When there is one by now, the try before this one can have made it. */
async function newLink(box: Dropbox, file: string, settings: JsonObject, isAnotherTry: boolean): Promise<Link | undefined> {
  const answer = await box.ask('sharing/create_shared_link_with_settings', { path: file, settings }, refusals('shared_link_already_exists'))
  if (answer.status < 400) return answer.value as unknown as Link
  if (!isAnotherTry) throw new BadInput('Somebody has made a link to it in this moment. Look first for whom it is.')
  return (await linksOf(box, file, true))[0]
}

const unshareFile: AppFunction = async (parts) => {
  const { input, known, writeDown, note } = parts
  const permission = isText(input.permission) ? input.permission.trim() : isText(input.mail) ? input.mail.trim().toLowerCase() : null
  if (permission === null) throw new BadInput('Say from whom: with "permission" or with "mail".')
  if (permission === OWNER) throw new BadInput('This is the right of the owner. Only a person takes it away.')
  const box = await dropboxOf(parts)
  const item = await itemIn(box, input.file)
  const [kind, { id: file, sharing_info: shared }] = [kindOf(item), item]
  const done = { file, kind }
  const notThere = (): JsonObject => {
    if (known === null) note('This right was not there any more.')
    return done
  }
  const [, before, url] = LINK.exec(permission) ?? []
  if (url !== undefined) {
    const there = (await linksOf(box, file, true)).find((one) => one.url === url)
    if (!there || audienceOf(there) === before) return notThere()
    if (known === null) await writeDown({ begun: true })
    if (before !== undefined) await box.ask('sharing/modify_shared_link_settings', { url, settings: { audience: before } }, { mayRepeat: true })
    else await box.ask('sharing/revoke_shared_link', { url }, { mayRepeat: true, ...refusals('shared_link_not_found') })
    return done
  }
  const all = await rightsOf(box, kind, item)
  if (all === null) throw new BadInput('This account may not see who else can open it, so it cannot take a right away either.')
  const theirs = all.filter((one) => one.permission === permission.toLowerCase() || one.mail === permission.toLowerCase() || one.permission === permission)
  const own = theirs.find((one) => !one.isFromAbove)
  if (!own) {
    if (theirs.length > 0) throw new BadInput('They have this right through a folder above. Take it away there.')
    if (isText(input.permission) || known !== null) return notThere()
    throw new BadInput('This person has no right of their own here. They may see it through a folder above, a group or a link.')
  }
  if (own.level === OWNER) throw new BadInput('This is the owner. Only a person takes that right away.')
  if (own.mail === null) throw new BadInput('This is a group of the team. Only a person takes its right away.')
  if (known === null) await writeDown({ begun: true })
  const member = { '.tag': 'email', email: own.mail }
  if (kind === 'file') {
    const answer = await box.ask('sharing/remove_file_member_2', { file, member }, { mayRepeat: true, ...refusals('no_explicit_access') })
    const result = answer.status < 400 ? wasDone(answer.value) : null
    if (result !== null) throw new NotDone(`Dropbox did not take this right away (${result}). The account may not do it here.`)
    return done
  }
  const answer = await box.ask('sharing/remove_folder_member', { shared_folder_id: shared?.shared_folder_id ?? '', member, leave_a_copy: false }, { mayRepeat: true, ...refusals('member_error') })
  if (answer.status < 400) await jobDone(parts, box, 'sharing/check_remove_member_job_status', answer.value)
  return done
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-files': findFiles, 'read-file-facts': readFacts, 'read-file': readFile, 'make-folder': makeFolder, 'put-file': putFile, 'replace-file': replaceFile, 'trash-file': trash, 'restore-file': restore, 'share-file': shareFile, 'share-file-with-company': shareWithCompany,
  'unshare-file': unshareFile,
}
