/**
 * Box: https://developer.box.com/reference
 *
 * Files and folders have numbers of their own kind: a file and a folder can have the same one, so `kind` stands beside a number. Box knows no key
 * against repeats, but it never has two things with the same name in one folder. So the name is written down before something is made, and what has
 * it in the next try is ours when this account has made it since then, with the same content.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotYet } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import type { AppFile, AppFunction, AskedAnswer, FunctionParts } from './index.ts'
import { type Asks, got, instant, isAddress, refusalIn, sent, timeIn } from './asking.ts'
import { CLOCKS_MS, filled, inAnswer, isText, squeezed } from './common.ts'
import { base64Of, fits, goingOut, inParts, MOST_OF_A_FILE } from './files.ts'

type Kind = 'file' | 'folder'
interface User { id?: string; name?: string; login?: string }
interface Item {
  type: string
  id: string
  etag?: string | null
  name?: string
  size?: number
  sha1?: string
  parent?: { id: string } | null
  path_collection?: { entries?: Array<{ id: string; name: string }> }
  created_at?: string | null
  created_by?: User | null
  modified_at?: string | null
  modified_by?: User | null
  shared_link?: Link | null
  owned_by?: User | null
}
interface Link { url: string; access: string; effective_access?: string }
interface Share { id: string; role: string; status?: string; accessible_by?: (User & { type?: string }) | null; invite_email?: string | null; item?: { id: string; type: string } | null }

const MB = 1024 * 1024
/** As much as Box takes in one request. A larger one goes there in parts: https://developer.box.com/guides/uploads */
const MOST_AT_ONCE = 50 * MB
/** Without them, the entries of a list are only a name and a number. */
const FIELDS = 'name,etag,size,sha1,parent,path_collection,created_at,created_by,modified_at,modified_by'
/** Folders and files are numbered by themselves. Everything that a person signs in to lies below this one. */
const ALL_FILES = '0'

// ── What the input names ──────────────────────────────────────────────────────────────

const kindIn = ({ kind }: JsonObject): Kind => (kind === 'folder' ? 'folder' : 'file')
/** By its number, or by the address that the browser shows: https://app.box.com/file/12345 */
function numberIn(value: Json | undefined, kind: Kind): string {
  const text = String(value ?? '').trim()
  const [, there, number = text] = /^https:\/\/(?:[\w-]+\.)*box\.com\/(?:.*\/)?(file|folder)\/(\d+)(?:[/?#].*)?$/i.exec(text) ?? []
  if (there !== undefined && there.toLowerCase() !== kind) throw new BadInput(`This is the address of a ${there.toLowerCase()} and not of a ${kind}.`)
  if (!/^\d{1,30}$/.test(number)) throw new BadInput(`"${startOf(text, 100)}" is no number of a ${kind} at Box. It stands at the end of the address that the browser shows, such as https://app.box.com/${kind}/12345.`)
  return number
}
const folderIn = ({ folder }: JsonObject): string => (isText(folder) ? numberIn(folder, 'folder') : ALL_FILES)

/** Null: it is not there, or this account may not see it. */
async function itemAt(parts: Asks, kind: Kind, id: string, fields = FIELDS): Promise<Item | null> {
  const { status, value } = await parts.ask({ method: 'GET', path: `/${kind}s/{id}`, query: { fields } }, { id }, { takes: [404] })
  if (status === 404) return null
  const item = value as unknown as Item
  if (!isText(item?.id)) throw new TypeError('This is nothing of Box.')
  return item
}
async function itemIn(parts: Asks, kind: Kind, id: string, fields = FIELDS): Promise<Item> {
  const item = await itemAt(parts, kind, id, fields)
  if (item === null) throw new BadInput(`Box has no ${kind} with the number ${id} that this account may see. It can lie in the bin, or nobody has shared it with this account.`)
  return item
}

// ── How it looks ──────────────────────────────────────────────────────────────────────

const nameOfWho = (who: User | null | undefined): string | null => who?.login || who?.name || null
const SHOWN: Readonly<Record<string, string>> = { file: 'file', folder: 'folder', web_link: 'link' }
function shown({ type, id, name = '', size, parent, path_collection: way, modified_at: at, modified_by: by }: Item): JsonObject {
  const above = (way?.entries ?? []).filter((one) => one.id !== ALL_FILES).map((one) => one.name)
  return {
    file: id, name, kind: SHOWN[type] ?? 'link', size: type === 'file' && size !== undefined ? size : null, path: way === undefined ? null : [...above, name].join('/'), folder: parent?.id ?? null, changedAt: isText(at ?? undefined) ? instant(at!) : null, changedBy: nameOfWho(by),
    link: filled`https://app.box.com/${type}/${id}`,
  }
}

// ── Finding ───────────────────────────────────────────────────────────────────────────

/**
 * All the words have to be there. For Box one of them is enough, when no AND stands between them. AND, OR and NOT are its signs only in capitals, so
 * a word of the case never becomes one: https://developer.box.com/reference/get-search
 */
function wordsFor(words: string): string {
  const all = [...squeezed(words).matchAll(/"([^"]*)"|[^\s"]+/g)].map(([one, exact]) => (exact === undefined ? one.toLowerCase() : exact.trim() === '' ? '' : `"${exact.trim()}"`))
  return all.filter((one) => one !== '').join(' AND ')
}
const MOST_IN_SEARCH = 200
const MOST_IN_LIST = 1_000
/** Nobody waits longer than for so many pages of a folder. */
const MOST_PAGES = 25

const findFiles: AppFunction = async (parts) => {
  const { input, limit } = parts
  const since = isText(input.since) ? timeIn(input.since, 'since') : null
  const folder = isText(input.folder) ? folderIn(input) : null
  const found: Item[] = []
  if (isText(input.words)) {
    const words = wordsFor(input.words)
    if (words === '') throw new BadInput('"words" has nothing in it that can be looked for.')
    // the search goes no further than to its entry 10,000
    for (let offset = 0, all = 1; found.length <= limit && offset < all && offset <= 10_000; ) {
      const { entries = [], total_count: total = 0 } = (await got(parts, '/search', { query: { query: words, ancestor_folder_ids: folder, type: isText(input.kind) ? input.kind : null, updated_at_range: since === null ? null : `${instant(since)},`, fields: FIELDS, limit: MOST_IN_SEARCH, offset } })) as unknown as { entries?: Item[]; total_count?: number }
      found.push(...entries)
      all = entries.length === 0 ? 0 : total
      offset += entries.length
    }
    return { files: found.map(shown) }
  }
  const id = folder ?? ALL_FILES
  for (let marker: string | null = '', pages = 0; marker !== null && found.length <= limit; pages++) {
    if (pages === MOST_PAGES) {
      parts.note(`This folder has more than ${MOST_PAGES * MOST_IN_LIST} things in it, and not all were looked through. Say in "words" what it is about.`)
      break
    }
    const { status, value } = await parts.ask({ method: 'GET', path: '/folders/{id}/items', query: { fields: FIELDS, limit: MOST_IN_LIST, usemarker: true, ...(marker !== '' && { marker: '${input.marker}' }) } }, { id, ...(marker !== '' && { marker }) }, { takes: [404] })
    if (status === 404) await itemIn(parts, 'folder', id)
    const page = value as unknown as { entries?: Item[]; next_marker?: string | null }
    found.push(...(page.entries ?? []).filter((one) => (!isText(input.kind) || one.type === input.kind) && (since === null || Date.parse(one.modified_at ?? '') >= since)))
    marker = isText(page.next_marker ?? undefined) ? page.next_marker! : null
  }
  return { files: found.map(shown) }
}

// ── Reading ───────────────────────────────────────────────────────────────────────────

/** What was given for this one, and for a folder also what was given for those above it. Null: only whoever may change it sees who else can open it. */
async function sharesOf(parts: Asks, kind: Kind, id: string): Promise<Share[] | null> {
  const all: Share[] = []
  for (let marker: string | null = ''; marker !== null; ) {
    const { status, value } = await parts.ask({ method: 'GET', path: `/${kind}s/{id}/collaborations`, query: { fields: 'role,status,accessible_by,invite_email,item', limit: MOST_IN_LIST, ...(marker !== '' && { marker: '${input.marker}' }) } }, { id, ...(marker !== '' && { marker }) }, { takes: [403, 404] })
    if (status >= 400) return null
    const page = value as unknown as { entries?: Share[]; next_marker?: string | null }
    all.push(...(page.entries ?? []))
    marker = isText(page.next_marker ?? undefined) ? page.next_marker! : null
  }
  return all
}
/** Who can open it. Of a file, Box lists only what was given for the file itself, and its folder has the others: https://developer.box.com/guides/collaborations */
async function rightsOf(parts: Asks, kind: Kind, item: Item): Promise<Share[] | null> {
  const own = await sharesOf(parts, kind, item.id)
  const above = own === null || kind === 'folder' ? [] : await aboveOf(parts, item)
  return own && above && [...own, ...above]
}
const aboveOf = async (parts: Asks, { parent }: Item): Promise<Share[] | null> => (isText(parent?.id) && parent.id !== ALL_FILES ? sharesOf(parts, 'folder', parent.id) : [])
/** https://support.box.com/hc/en-us/articles/360044196413-Understanding-Collaborator-Permission-Levels */
const MAY: Readonly<Record<string, string>> = { viewer: 'read', editor: 'change', 'co-owner': 'own', owner: 'own', previewer: 'look', uploader: 'add', 'previewer uploader': 'look, add', 'viewer uploader': 'read, add' }
const mailOf = ({ accessible_by: who, invite_email: invited }: Share): string | null => who?.login?.toLowerCase() ?? invited?.toLowerCase() ?? null
const isOwn = ({ item }: Share, kind: Kind, id: string): boolean => item?.id === id && item.type === kind
const accessOf = (link: Link | null | undefined): string | null => (link ? (link.effective_access ?? link.access) : null)
const REACH: Readonly<Record<string, string>> = { open: 'everybody_with_the_link', company: 'a_company' }

const readFacts: AppFunction = async (parts) => {
  const { input } = parts
  const kind = kindIn(input)
  const item = await itemIn(parts, kind, numberIn(input.file, kind), `${FIELDS},owned_by,shared_link`)
  const all = await rightsOf(parts, kind, item)
  if (all === null) parts.note('This account may not see who else can open it.')
  // somebody has shared this one alone with the account, so it does not see in which folder it lies
  else if ((item.parent?.id ?? ALL_FILES) === ALL_FILES && item.owned_by?.id !== (await parts.me())) parts.note('It can lie in a folder that this account does not see, and then others can open it too.')
  const access = accessOf(item.shared_link)
  const owner = nameOfWho(item.owned_by)
  return {
    ...shown(item), version: item.etag ?? null, reach: REACH[access ?? ''] ?? (all === null ? 'unknown' : 'people'),
    people: [
      ...(owner === null ? [] : [{ permission: OWNER, who: owner, may: 'own', isFromAbove: false }]), ...(access === null || REACH[access] === undefined ? [] : [{ permission: LINK, who: access === 'open' ? 'everybody with the link' : 'everybody in the company with the link', may: 'read', isFromAbove: false }]),
      ...(all ?? []).map((one) => ({ permission: one.id, who: nameOfWho(one.accessible_by) ?? one.invite_email ?? 'somebody', may: MAY[one.role] ?? one.role, isFromAbove: !isOwn(one, kind, item.id) })),
    ],
  }
}

const readFile: AppFunction = async (parts) => {
  const item = await itemIn(parts, 'file', numberIn(parts.input.file, 'file'))
  const name = item.name ?? ''
  fits(item.size, `"${name}"`, ' Its link leads to it.')
  const { status, headerOf } = await parts.ask({ method: 'GET', path: '/files/{id}/content' }, { id: item.id }, { takes: [302] })
  if (status === 202) throw new BadInput(`Box has just got "${name}" and is still working on it. Try it again in a minute.`)
  // the address holds the right to this one file, and it ends soon
  const link = headerOf('location')
  if (link === null) throw new TypeError('Box did not say where the file lies.')
  const { file } = await parts.ask({ method: 'GET', at: 'files', path: '/' }, {}, { link, asFile: MOST_OF_A_FILE, goesOn: () => ({ name, type: null }) })
  return { ...shown(item), version: item.etag ?? null, content: parts.keep(file!) }
}

// ── Making ────────────────────────────────────────────────────────────────────────────

/** https://support.box.com/hc/en-us/articles/360044196773-Upload-Download-FAQs */
function nameIn(name: Json | undefined, usual = ''): string {
  const wanted = (isText(name) ? name : usual).replace(/[\r\n\t]+/g, ' ').trim()
  if (wanted === '') throw new BadInput('It needs a name.')
  if (wanted.length > 255) throw new BadInput('A name has at most 255 signs at Box.')
  if (/[/\\\u0000-\u001f]/.test(wanted) || /^\.{1,2}$/.test(wanted)) throw new BadInput(`"${wanted}" is no name for Box. It cannot have / or \\ in it. Say another one in "name".`)
  return wanted
}
/** `Report.docx` is `Report 1.docx` then. */
function another(name: string, count: number): string {
  const [, stem = name, ending = ''] = /^(.+?)(\.[^.]+)?$/.exec(name) ?? []
  return `${stem.slice(0, 245 - ending.length)} ${count}${ending}`
}
const MOST_NAMES = 50

/** What is written down before something gets a name: where, which one, and what time it was at Box before that. */
type Place = { folder: string; name: string; count: number; since: string }
const placeOf = ({ known }: FunctionParts): Place | null => (isText(known?.folder) && isText(known.name) && isText(known.since) ? { folder: known.folder, name: known.name, count: Number(known.count ?? 0), since: known.since } : null)

/**
 * Makes something with a name that nothing in the folder has. Box itself says when there is one: `post` is asked with the name and gives its answer.
 * What the try before this one has made is found by its name. It counts when this account has made it since then, and `isSame`.
 */
async function made(parts: FunctionParts, name: string, post: (name: string, folder: string) => Promise<AskedAnswer>, isSame: (item: Item) => boolean): Promise<Item> {
  let before = placeOf(parts)
  let place = before ?? { ...(await folderNow(parts, folderIn(parts.input))), name, count: 0 }
  for (;;) {
    if (before === null) await parts.writeDown(place)
    const { status, value } = await post(place.name, place.folder)
    if (status < 400) return value as unknown as Item
    const other = await conflictIn(parts, value)
    if (before !== null && other !== null && isSame(other) && other.created_by?.id === (await parts.me()) && Date.parse(other.created_at ?? '') >= Date.parse(before.since)) return other
    if (parts.input.sameName !== 'keep_both' || place.count >= MOST_NAMES) throw new BadInput(`This folder has something with the name "${place.name}" already. Take another name, or say in "sameName" that both can be there.`)
    before = null
    place = { ...place, name: another(name, place.count + 1), count: place.count + 1 }
  }
}
/** The folder, and what time it is at Box: its clock says later what is new there. */
async function folderNow(parts: FunctionParts, id: string): Promise<{ folder: string; since: string }> {
  const { status, headerOf } = await parts.ask({ method: 'GET', path: '/folders/{id}', query: { fields: 'name' } }, { id }, { takes: [404] })
  if (status === 404) throw new BadInput(`Box has no folder with the number ${id} that this account may see. Somebody has to share it with the account of the connection.`)
  const there = Date.parse(headerOf('date') ?? '')
  return { folder: id, since: new Date(Number.isNaN(there) ? parts.now().getTime() - CLOCKS_MS : there).toISOString() }
}
/** The one that has the name. For a file it stands there alone, for a folder in a list. */
async function conflictIn(parts: Asks, refusal: Json | undefined): Promise<Item | null> {
  const { conflicts } = ((refusal as JsonObject | undefined)?.context_info ?? {}) as { conflicts?: Json }
  const other = (Array.isArray(conflicts) ? conflicts[0] : conflicts) as unknown as Item | undefined
  return other !== undefined && isText(other.id) && (other.type === 'file' || other.type === 'folder') ? itemAt(parts, other.type, other.id) : null
}

const makeFolder: AppFunction = async (parts) => shown(await made(parts, nameIn(parts.input.name), (name, folder) => sent(parts, 'POST', '/folders', { query: { fields: FIELDS }, body: { name, parent: { id: folder } }, how: { takes: [409] } }), ({ type }) => type === 'folder'))

const sumOf = async (bytes: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-1', bytes as Uint8Array<ArrayBuffer>))
const hexOf = (bytes: Uint8Array): string => [...bytes].map((one) => one.toString(16).padStart(2, '0')).join('')
interface About { name: string; parent?: { id: string } }
interface Session { id: string; part_size: number }
/** So often Box is asked whether it has put the parts together. */
const LOOKS = 60
/**
 * A larger file goes there in parts of the size that Box says, each with its sum. Nobody sees anything of it before the last request, which makes the file, or its new version, out of
 * them: https://developer.box.com/guides/uploads/chunked
 */
async function sentInParts(parts: Asks & Pick<FunctionParts, 'wait'>, path: string, { name, parent }: About, content: AppFile, digest: Uint8Array, { id, ifVersion, takes = [] }: { id?: string; ifVersion?: string; takes?: number[] } = {}): Promise<AskedAnswer> {
  const place: JsonObject = id === undefined ? {} : { id }
  const begun = await parts.ask(
    { method: 'POST', at: 'upload', path: path.replace(/content$/, 'upload_sessions'), body: '${input.about}' }, { ...place, about: { file_name: name, file_size: content.size, ...(parent && { folder_id: parent.id }) } }, { prepares: true, mayRepeat: true, takes },
  )
  if (begun.status >= 400) return begun
  const { id: session, part_size: size } = (begun.value ?? {}) as unknown as Partial<Session>
  if (!isText(session) || typeof size !== 'number' || size < 1) throw new TypeError('Box does not say how the parts of the file have to be.')
  const there: Json[] = []
  for await (const { from, data } of inParts(content, size)) {
    const { value } = await parts.ask(
      { method: 'PUT', at: 'upload', path: '/files/upload_sessions/{session}', headers: { Digest: `sha=${base64Of(await sumOf(data))}`, 'Content-Range': `bytes ${from}-${from + data.length - 1}/${content.size}` } },
      { session }, { bytes: { data, type: 'application/octet-stream' }, prepares: true, mayRepeat: true },
    )
    const { part } = (value ?? {}) as { part?: JsonObject }
    if (!isText(part?.part_id)) throw new TypeError('Box does not say which part it has.')
    there.push(part)
  }
  for (let looks = 1; ; looks++) {
    const answer = await parts.ask(
      { method: 'POST', at: 'upload', path: '/files/upload_sessions/{session}/commit', query: { fields: FIELDS }, headers: { Digest: `sha=${base64Of(digest)}` }, body: '${input.about}' }, { session, about: { parts: there } },
      { takes, ...(ifVersion !== undefined && { ifVersion }) },
    )
    if (answer.status >= 400) return answer
    // 202: "all chunks have been uploaded but not yet processed". The file comes by itself, and only the same request again says which one it is
    if (answer.status !== 202) return { ...answer, value: firstOf(answer.value) as unknown as Json }
    if (looks === LOOKS) throw new NotYet('Box is still putting the parts of the file together.', 60_000)
    await parts.wait(Math.max(1, Number(answer.headerOf('retry-after')) || 1) * 1_000)
  }
}
/** The file that an upload has made. */
function firstOf(value: Json | undefined): Item {
  const [file] = (value as unknown as { entries?: Item[] } | undefined)?.entries ?? []
  if (!isText(file?.id)) throw new TypeError('Box does not say which file it has made.')
  return file
}
/**
 * An upload has two parts, and the one about the file stands in front of its bytes. The sum of the bytes lets Box see that they came whole, and it says
 * later whether a file there is this one.
 */
async function uploadOf(content: AppFile): Promise<{ sum: string; send(parts: Asks & Pick<FunctionParts, 'wait'>, path: string, about: Json, more?: { id?: string; ifVersion?: string; takes?: number[] }): Promise<AskedAnswer> }> {
  const digest = await goingOut(content, MOST_OF_A_FILE).sha1()
  const sum = hexOf(digest)
  if (content.size > MOST_AT_ONCE) return { sum, send: (parts, path, about, more) => sentInParts(parts, path, about as unknown as About, content, digest, more) }
  const border = `nexgile-${sum}`
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(content.type) ? content.type : 'application/octet-stream'
  return {
    sum,
    async send(parts, path, about, { id, ifVersion, takes = [] } = {}) {
      const text = new TextEncoder()
      const data = [text.encode(`--${border}\r\nContent-Disposition: form-data; name="attributes"\r\n\r\n${JSON.stringify(about)}\r\n--${border}\r\nContent-Disposition: form-data; name="file"; filename="file"\r\nContent-Type: ${type}\r\n\r\n`), content, text.encode(`\r\n--${border}--\r\n`)]
      const answer = await parts.ask({ method: 'POST', at: 'upload', path, query: { fields: FIELDS }, headers: { 'Content-MD5': sum } }, { ...(id !== undefined && { id }) }, { bytes: { data, type: `multipart/form-data; boundary=${border}` }, takes, ...(ifVersion !== undefined && { ifVersion }) })
      if (answer.status >= 400) return answer
      return { ...answer, value: firstOf(answer.value) as unknown as Json }
    },
  }
}

const putFile: AppFunction = async (parts) => {
  const content = parts.file(parts.input.content)
  const wanted = nameIn(parts.input.name, content.name)
  const { sum, send } = await uploadOf(content)
  return shown(await made(parts, wanted, (name, folder) => send(parts, '/files/content', { name, parent: { id: folder } }, { takes: [409] }), ({ type, sha1 }) => type === 'file' && sha1 === sum))
}

/** Holds the version against the one that the agent has read, and gives the one that is there now. */
function versionOf({ run }: Pick<FunctionParts, 'run'>, { etag }: Item): string {
  if (!isText(etag ?? undefined)) throw new TypeError('Box does not say which version this is.')
  if (isText(run.version ?? undefined) && run.version !== etag) throw new ChangedThere()
  return etag!
}

const replaceFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const content = parts.file(input.content)
  const { sum, send } = await uploadOf(content)
  const id = numberIn(input.file, 'file')
  /** The try before this one has done it: it is another version than then, with our content and from this account. */
  const isDone = async (item: Item): Promise<boolean> => isText(known?.version) && item.etag !== known.version && item.sha1 === sum && item.modified_by?.id === (await parts.me())
  const item = await itemIn(parts, 'file', id)
  if (await isDone(item)) return { ...shown(item), version: item.etag ?? null }
  if (isText(known?.version) && item.etag !== known.version) throw new ChangedThere()
  const version = versionOf(parts, item)
  if (known === null) await writeDown({ version })
  const { status, value } = await send(parts, '/files/{id}/content', { name: item.name ?? '' }, { id, ifVersion: version, takes: [412] })
  const now = status === 412 ? await itemIn(parts, 'file', id) : (value as unknown as Item)
  if (status === 412 && !(await isDone(now))) throw new ChangedThere()
  return { ...shown(now), version: now.etag ?? null }
}

// ── The bin ───────────────────────────────────────────────────────────────────────────

const trash: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const kind = kindIn(input)
  const id = numberIn(input.file, kind)
  if (kind === 'folder' && id === ALL_FILES) throw new BadInput('This is everything that the account has. It cannot be deleted.')
  const item = await itemAt(parts, kind, id)
  const gone = (name: string): JsonObject => ({ file: id, kind, name })
  if (item === null && known !== null) return gone(String(known.name ?? ''))
  const { name = '', etag } = item ?? (await itemIn(parts, kind, id))
  const version = versionOf(parts, { type: kind, id, etag: etag ?? null })
  if (known === null) await writeDown({ name })
  // a folder with something in it stays: https://developer.box.com/reference/delete-folders-id
  await sent(parts, 'DELETE', `/${kind}s/{id}`, { values: { id }, how: { mayRepeat: true, takes: [404], ifVersion: version } })
  return gone(name)
}
const restore: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const kind = kindIn(input)
  const id = numberIn(input.file, kind)
  if (known === null) await writeDown({ begun: true })
  const { status, value } = await sent(parts, 'POST', `/${kind}s/{id}`, { values: { id }, query: { fields: FIELDS }, body: {}, how: { mayRepeat: true, takes: [404, 409] } })
  if (status < 400) return shown(value as unknown as Item)
  if (status === 409) throw new BadInput('In its folder, something else has this name by now. Give that another name first.')
  // it is no longer in the bin, and that is what was wanted when it is there again
  const item = await itemAt(parts, kind, id)
  if (item === null) throw new BadInput(`The bin of this account has no ${kind} with the number ${id}. The company can have set that nothing stays in it, or for how long.`)
  if (known === null) parts.note('It was not in the bin.')
  return shown(item)
}

// ── Sharing ───────────────────────────────────────────────────────────────────────────

const ROLES: Readonly<Record<string, string>> = { read: 'viewer', change: 'editor' }
/** What has all that the other one has. */
const ENOUGH: Readonly<Record<string, readonly string[]>> = { viewer: ['viewer', 'viewer uploader', 'editor', 'co-owner', 'owner'], editor: ['editor', 'co-owner', 'owner'] }
const [OWNER, LINK, LINK_TO_INVITED] = ['owner', 'link', 'link-to-invited']

const shareFile: AppFunction = async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const kind = kindIn(input)
  const mail = String(input.mail).trim()
  if (!isAddress(mail)) throw new BadInput(`"${startOf(mail, 100)}" is no mail address.`)
  const role = ROLES[String(input.may)]!
  const item = await itemIn(parts, kind, numberIn(input.file, kind), 'name,owned_by,parent')
  const { id, owned_by: owner } = item
  if (kind === 'folder' && id === ALL_FILES) throw new BadInput('This is everything that the account has. Only a folder or a file in it can be shared.')
  const theirs = async (): Promise<Share[]> => ((await rightsOf(parts, kind, item)) ?? []).filter((one) => mailOf(one) === mail.toLowerCase())
  const isEnough = (one: Share): boolean => ENOUGH[role]!.includes(one.role)
  const isMine = (one: Share): boolean => isEnough(one) && isOwn(one, kind, id)
  const there = await theirs()
  const had = there.find(isMine) ?? there.find(isEnough)
  if (had && known !== null && isMine(had)) return { file: id, kind, permission: had.id }
  if (had || owner?.login?.toLowerCase() === mail.toLowerCase()) {
    parts.note('They had this right before, so nothing was changed.')
    // taking it back would take away what they had before too, so it names no permission
    return { file: id, kind }
  }
  const less = there.find((one) => isOwn(one, kind, id))
  if (less) throw new BadInput(`They may only ${MAY[less.role] ?? less.role} it so far. Take that right away first, so somebody can see later what was given here.`)
  if (known === null) await writeDown({ begun: true })
  try {
    const { value } = await sent(parts, 'POST', '/collaborations', { query: { notify: true, fields: 'status' }, body: { item: { type: kind, id }, accessible_by: { type: 'user', login: mail }, role } })
    const { id: permission, status } = value as unknown as Share
    if (!isText(permission)) throw new TypeError('Box does not say what was given.')
    if (status === 'pending') parts.note('Nobody at Box has this address yet, or they have not agreed. The right waits for them.')
    return { file: id, kind, permission }
  } catch (error) {
    // the try before this one was still on its way when we looked
    const now = known !== null && refusalIn(error) === 'server_refused' ? (await theirs()).find(isMine) : undefined
    if (!now) throw error
    return { file: id, kind, permission: now.id }
  }
}

const linkOf = async (parts: FunctionParts, kind: Kind, id: string, link: JsonObject | null): Promise<Link | null> => {
  const { value } = await sent(parts, 'PUT', `/${kind}s/{id}`, { values: { id }, query: { fields: 'shared_link' }, body: { shared_link: link }, how: { mayRepeat: true } })
  return (value as unknown as Item).shared_link ?? null
}
const shareWithCompany: AppFunction = async (parts): Promise<JsonObject> => {
  const { input, known, writeDown } = parts
  const kind = kindIn(input)
  const { id, shared_link: there } = await itemIn(parts, kind, numberIn(input.file, kind), 'name,shared_link')
  if (kind === 'folder' && id === ALL_FILES) throw new BadInput('This is everything that the account has. Only a folder or a file in it can be shared.')
  if (known === null && (there?.access === 'company' || there?.access === 'open')) {
    parts.note(there.access === 'open' ? 'Everybody who has its link can open it already, also outside the company. Nothing was changed.' : 'It has such a link already, so nothing was changed.')
    return { file: id, kind, link: there.url }
  }
  // a link for those who are invited is there already: taking ours back gives them theirs again
  const permission = isText(known?.permission) ? known.permission : there ? LINK_TO_INVITED : LINK
  if (known === null) await writeDown({ permission })
  const link = await linkOf(parts, kind, id, { access: 'company', permissions: { can_download: true } })
  if (link === null) throw new TypeError('Box gave no link.')
  if (accessOf(link) !== 'company') parts.note('The settings of the company at Box hold this link to those who are invited.')
  return { file: id, kind, permission, link: link.url }
}

const unshareFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const kind = kindIn(input)
  const id = numberIn(input.file, kind)
  const done = { file: id, kind }
  let permission = isText(known?.permission) ? known.permission : isText(input.permission) ? input.permission.trim() : null
  if (permission === null && !isText(input.mail)) throw new BadInput('Say from whom: with "permission" or with "mail".')
  if (permission === OWNER) throw new BadInput('This is the right of the owner. Only a person takes it away.')
  if (permission === LINK || permission === LINK_TO_INVITED) {
    await itemIn(parts, kind, id, 'name')
    await linkOf(parts, kind, id, permission === LINK ? null : { access: 'collaborators' })
    return done
  }
  if (known === null) {
    const item = await itemIn(parts, kind, id, 'name,parent')
    const all = await sharesOf(parts, kind, id)
    if (all === null) throw new BadInput('This account may not see who else can open it, so it cannot take a right away either.')
    const mail = isText(input.mail) ? input.mail.trim().toLowerCase() : null
    const isTheirs = (one: Share): boolean => (permission !== null ? one.id === permission : mailOf(one) === mail)
    const found = all.find((one) => isTheirs(one) && isOwn(one, kind, id))
    if (!found && (kind === 'folder' ? all : ((await aboveOf(parts, item)) ?? [])).some(isTheirs)) throw new BadInput('They have this right through a folder above. Take it away there.')
    if (!found && permission !== null) {
      parts.note('This right was not there any more.')
      return done
    }
    if (!found) throw new BadInput('This person has no right of their own here. They may see it through a folder above, a group or a link.')
    permission = inAnswer(found.id, 'the number of this right')
    await writeDown({ permission })
  }
  await sent(parts, 'DELETE', '/collaborations/{permission}', { values: { permission }, how: { mayRepeat: true, takes: [404] } })
  return done
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'find-files': findFiles, 'read-file-facts': readFacts, 'read-file': readFile, 'make-folder': makeFolder, 'put-file': putFile, 'replace-file': replaceFile, 'trash-file': trash, 'restore-file': restore, 'share-file': shareFile, 'share-file-with-company': shareWithCompany,
  'unshare-file': unshareFile,
}
