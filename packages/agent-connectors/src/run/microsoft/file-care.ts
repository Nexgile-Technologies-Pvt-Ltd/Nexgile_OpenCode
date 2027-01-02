/**
 * What happens to a file beside its content (ACT-3, #2137): checking it out and in, its versions, moving, copying and renaming it, and the bin of a site.
 * https://learn.microsoft.com/en-us/graph/api/resources/driveitem
 *
 * SharePoint keeps every version, so going back to an old one makes a new one of it, and nothing is lost. The bin of a site is not in Graph
 * (`driveItem/restore` is for the containers of SharePoint Embedded), so it is asked at SharePoint's own interface.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, sent } from '../asking.ts'
import { inAnswer, isText } from '../common.ts'
import { fits, MOST_OF_A_FILE, sizeOf } from '../files.ts'
import type { AppFunction, FunctionParts, PrepareParts } from '../index.ts'
import type { Show, ShownVersion } from '../shown.ts'
import { afterAnOrder, listed, ORDERED, timeOf } from './common.ts'
import { type By, byNumber, changed, type DriveItem, FAIL, folderIn, inside, isOurs, itemAt, itemIn, kindOf, nameIn, nameOfWho, roomFor, shown, taken, versionOf, whyLocked, wordsOf } from './files.ts'
import { atSite, isAtHome, listedAt, pathOfSite } from './sharepoint.ts'
import { siteAt } from './sites.ts'

const FACTS = 'id,name,size,eTag,file,folder,package,remoteItem,root,webUrl,parentReference,createdBy,lastModifiedBy,lastModifiedDateTime,publication'
/** A file with what `publication` says of it, which Graph gives only when somebody asks for it. */
async function fileIn(parts: Asks, input: JsonObject): Promise<DriveItem> {
  const { id, name } = await itemIn(parts, input, input.file)
  const item = await itemAt(parts, byNumber(input, id), FACTS)
  if (item === null) throw new BadInput(`"${name}" has just been deleted.`)
  if (kindOf(item) !== 'file') throw new BadInput(`"${item.name}" is no file.`)
  return item
}
const isOut = ({ publication }: DriveItem): boolean => publication?.level === 'checkout'

// ── Out and in ────────────────────────────────────────────────────────────────────────

// What changes a file goes once in one try. When it was done and SharePoint answers with a failure of its own, the second one would hear that somebody
// else has changed it, or that nobody has it checked out. The next try reads first, and finds it done.
const HELD = { takes: [400, 423] } as const
const checkOut: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const item = await fileIn(parts, input)
  if (isOut(item)) {
    if (!(await isOurs(parts, item.publication!.checkedOutBy))) throw await whyLocked(parts, input, item)
    if (known === null) parts.note('This account had it checked out already, so nothing was changed.')
    return shown(item, input)
  }
  if (known === null) await writeDown({ begun: true })
  const place = byNumber(input, item.id)
  await changed(parts, input, item, () => sent(parts, 'POST', `${place.path}/checkout`, { values: place.values, how: { takes: [423] } }))
  return shown(item, input)
}
const notOut = (name: string): BadInput => new BadInput(`Nobody has "${name}" checked out, so there is nothing to check in. "check-out-file" does that first.`)
/** The file, when this account has it checked out. Null: the try before was heard. */
async function heldBy(parts: FunctionParts): Promise<{ item: DriveItem; isDone: boolean }> {
  const { input, known } = parts
  const item = await fileIn(parts, input)
  if (!isOut(item)) {
    if (known === null) throw notOut(item.name)
    return { item, isDone: true }
  }
  // when they have checked it in, nothing is left to check in here, so nobody waits for that
  if (!(await isOurs(parts, item.publication!.checkedOutBy))) throw new BadInput((await whyLocked(parts, input, item)).message)
  return { item, isDone: false }
}
const checkIn: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const { item, isDone } = await heldBy(parts)
  if (!isDone) {
    if (known === null) await writeDown({ begun: true })
    const place = byNumber(input, item.id)
    // without a kind it is whatever the library does by itself: https://learn.microsoft.com/en-us/graph/api/driveitem-checkin
    const body = { comment: String(input.comment ?? ''), ...(input.isDraft !== true && { checkInAs: 'published' }) }
    const { status, value } = await changed(parts, input, item, () => sent(parts, 'POST', `${place.path}/checkin`, { values: place.values, body, how: HELD }))
    if (status === 400) {
      const its = await itemAt(parts, place, FACTS)
      // somebody else has checked it in or taken the check-out away, or the library wants a column filled in first
      if (its !== null && isOut(its)) throw new BadInput(`SharePoint did not take the check-in of "${item.name}": ${wordsOf(value) || 'it does not say why'}`)
      throw notOut(item.name)
    }
  }
  const now = (await itemAt(parts, byNumber(input, item.id), FACTS)) ?? item
  if (input.isDraft === true) parts.note('It is checked in as a draft. Whoever only reads in this library sees the last version that was no draft.')
  return { ...shown(now, input), number: now.publication?.versionId ?? null }
}
/** What was changed since the check-out is gone then, and the version of before holds. */
const undoCheckOut: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const { item, isDone } = await heldBy(parts)
  if (!isDone) {
    if (known === null) await writeDown({ begun: true })
    const place = byNumber(input, item.id)
    await changed(parts, input, item, () => sent(parts, 'POST', `${place.path}/discardCheckout`, { values: place.values, how: HELD }))
  }
  return shown((await itemAt(parts, byNumber(input, item.id), FACTS)) ?? item, input)
}
const shownHeld: Show = async (parts) => {
  const item = await fileIn(parts, parts.input)
  if (!isOut(item) && parts.known === null) throw notOut(item.name)
  return { parts: [{ title: item.name }], versions: await versionsOf(parts, parts.input, item.id, 5, inWords), facts: [{ kind: 'stands_in', value: item.webUrl ?? '' }] }
}

// ── Versions ──────────────────────────────────────────────────────────────────────────

interface Version { id: string; size?: number; lastModifiedBy?: By; lastModifiedDateTime?: string; publication?: { level?: string } }
interface OfItem { id: string; fields?: JsonObject }
const COMMENT = '_CheckinComment'
/** For the person who is asked: "Mia Member", and the address where there is no name. */
const inWords: typeof nameOfWho = (by) => by?.user?.displayName ?? nameOfWho(by)
/** The newest first. What somebody wrote at the check-in stands only at the entry of the library (https://learn.microsoft.com/en-us/graph/api/listitem-list-versions). */
async function versionsOf(parts: Asks, input: JsonObject, item: string, most: number, nameOf = nameOfWho): Promise<ShownVersion[]> {
  const place = byNumber(input, item)
  const { all } = await listed<Version>(parts, `${place.path}/versions`, most, { values: place.values, page: 200, isSome: true })
  const { status, value } = await parts.ask({ method: 'GET', path: `${place.path}/listItem/versions`, query: { $expand: `fields($select=${COMMENT})` } }, place.values, { takes: [400, 403, 404] })
  const comments = new Map(status === 200 ? ((value as unknown as { value?: OfItem[] })?.value ?? []).map(({ id, fields }) => [id, fields?.[COMMENT]]) : [])
  return all.map(({ id, lastModifiedBy, lastModifiedDateTime }, at) => {
    const comment = comments.get(id)
    return { version: id, by: nameOf(lastModifiedBy), at: lastModifiedDateTime === undefined ? null : timeOf(lastModifiedDateTime), comment: isText(comment) ? comment : null, ...(at === 0 && { isNow: true as const }) }
  })
}
const listVersions: AppFunction = async (parts) => {
  const { input, limit } = parts
  const { id, name } = await itemIn(parts, input, input.file)
  const place = byNumber(input, id)
  const sizes = new Map((await listed<Version>(parts, `${place.path}/versions`, limit + 1, { values: place.values, query: { $select: 'id,size' }, page: 200, isSome: true })).all.map(({ id: version, size }) => [version, size ?? null]))
  const all = await versionsOf(parts, input, id, limit + 1)
  return { versions: all.map(({ isNow = false, ...one }) => ({ ...one, size: sizes.get(one.version) ?? null, isNow, file: id, name })) }
}
const NUMBER = /^\d{1,6}\.\d{1,6}$/
const numberIn = (value: Json | undefined): string => {
  const text = String(value).trim()
  if (!NUMBER.test(text)) throw new BadInput('"version" is the number of a version from "list-versions", such as "4.0".')
  return text
}
const noVersion = (name: string, version: string): BadInput => new BadInput(`"${name}" has no version ${version}. "list-versions" says which there are.`)

const readVersion: AppFunction = async (parts) => {
  const { input } = parts
  const version = numberIn(input.version)
  const item = await itemIn(parts, input, input.file)
  if (kindOf(item) !== 'file') throw new BadInput(`"${item.name}" is no file.`)
  const place = byNumber(input, item.id)
  const { all: versions } = await listed<Version & { '@microsoft.graph.downloadUrl'?: string }>(parts, `${place.path}/versions`, 1_000, { values: place.values, page: 200 })
  const its = versions.find(({ id }) => id === version)
  if (!its) throw noVersion(item.name, version)
  fits(its.size, `This version of "${item.name}"`)
  // the newest one is the file itself, and Graph gives no content for it here: https://learn.microsoft.com/en-us/graph/api/driveitemversion-get-contents
  const isNow = versions[0]!.id === version
  const link = isNow ? item['@microsoft.graph.downloadUrl'] : (its['@microsoft.graph.downloadUrl'] ?? (await parts.ask({ method: 'GET', path: `${place.path}/versions/{version}/content` }, { ...place.values, version }, { takes: [302] })).headerOf('location'))
  if (!isText(link ?? undefined)) throw new TypeError('Graph did not say where this version lies.')
  const { file } = await parts.ask({ method: 'GET', at: 'files', path: '/' }, {}, { link: link!, asFile: MOST_OF_A_FILE, goesOn: () => ({ name: inAnswer(item.name, 'the name of the file'), type: item.file?.mimeType ?? null }) })
  return {
    file: item.id, name: item.name, version, size: sizeOf(file!), isNow, changedAt: its.lastModifiedDateTime === undefined ? null : timeOf(its.lastModifiedDateTime), changedBy: nameOfWho(its.lastModifiedBy),
    content: parts.keep(file!),
  }
}

const goBack: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const version = numberIn(input.version)
  const item = await itemIn(parts, input, input.file)
  if (kindOf(item) !== 'file') throw new BadInput(`"${item.name}" is no file.`)
  const place = byNumber(input, item.id)
  const all = async (): Promise<Version[]> => (await listed<Version>(parts, `${place.path}/versions`, 1_000, { values: place.values, page: 200 })).all
  const before = await all()
  const newest = before[0]?.id
  if (newest === undefined) throw new TypeError('Graph says no version of this file.')
  // "version" is the one to go back to, for whoever takes this back
  const answer = (now: string, old: string): JsonObject => ({ file: item.id, name: item.name, version: old, now })
  // the try before has made a new one of it
  if (known !== null && known.newest !== newest) {
    if (!(await isOurs(parts, before[0]!.lastModifiedBy))) throw new BadInput(`Somebody has changed "${item.name}" in the meantime. Look at its versions.`)
    return answer(newest, String(known.newest))
  }
  if (!before.some(({ id }) => id === version)) throw noVersion(item.name, version)
  if (version === newest) throw new BadInput(`Version ${version} is the one that "${item.name}" has now.`)
  versionOf(parts, item)
  if (known === null) await writeDown({ newest })
  await changed(parts, input, item, () => sent(parts, 'POST', `${place.path}/versions/{version}/restoreVersion`, { values: { ...place.values, version }, how: { takes: [423] } }))
  return answer((await all())[0]!.id, newest)
}
const shownBack: Show = async (parts) => {
  const { input } = parts
  const version = numberIn(input.version)
  const item = await itemIn(parts, input, input.file)
  const { id, name, webUrl } = item
  if (kindOf(item) !== 'file') throw new BadInput(`"${name}" is no file.`)
  const all = await versionsOf(parts, input, id, 1_000, inWords)
  const [now, its] = [all[0], all.find((one) => one.version === version)]
  if (!now || !its) throw noVersion(name, version)
  return { parts: [{ title: name }], versions: now === its ? [now] : [now, its], facts: [{ kind: 'keeps', value: now.version }, { kind: 'stands_in', value: webUrl ?? '' }] }
}

// ── Another place, another name ───────────────────────────────────────────────────────

/** Where it goes: a folder of the same library, or the top of it. */
const targetIn = (input: JsonObject): JsonObject => ({ library: input.library ?? null, folder: input.toFolder ?? input.movedFrom ?? null, sameName: input.sameName ?? null })

const moveFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const item = await itemIn(parts, input, isText(known?.file) ? known.file : input.file)
  if (item.root !== undefined) throw new BadInput('This is the whole drive. It cannot be moved.')
  const folder = isText(known?.folder) ? { id: known.folder, name: '' } : await folderIn(parts, targetIn(input))
  const from = isText(known?.from) ? known.from : item.parentReference?.id
  if (!isText(from)) throw new TypeError('Graph did not say in which folder this lies.')
  const answer = (now: DriveItem): JsonObject => ({ ...shown(now, input), movedFrom: from })
  if (item.parentReference?.id === folder.id) {
    if (known === null) parts.note('It lay in this folder already, so nothing was changed.')
    return answer(item)
  }
  if (folder.id === item.id) throw new BadInput('A folder cannot lie in itself.')
  if ((await itemAt(parts, inside(input, folder.id, item.name), 'id')) !== null) throw taken(item.name)
  const version = versionOf(parts, item)
  if (known === null) await writeDown({ file: item.id, folder: folder.id, from })
  const place = byNumber(input, item.id)
  // within one drive: https://learn.microsoft.com/en-us/graph/api/driveitem-move
  const { status, value } = await changed(parts, input, item, () => sent(parts, 'PATCH', place.path, { values: place.values, query: { [FAIL]: 'fail' }, body: { parentReference: { id: folder.id } }, how: { takes: [409, 423], ifVersion: version } }))
  if (status === 409) throw taken(item.name)
  return answer(value as unknown as DriveItem)
}

/** With another ending nobody could open the file. */
function keepsEnding(item: DriveItem, name: string): void {
  const ending = (one: string): string => (kindOf(item) === 'file' ? (/\.[^.]+$/.exec(one)?.[0] ?? '').toLowerCase() : '')
  if (ending(name) !== ending(inAnswer(item.name, 'the name of the file'))) throw new BadInput(`"${item.name}" ends with "${ending(item.name)}", and "${name}" does not. With another ending nobody could open it.`)
}

/** Taking it back is the same with the name of before. */
const renameFile: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const name = nameIn(input.name ?? input.before)
  const item = await itemIn(parts, input, isText(known?.file) ? known.file : input.file)
  if (item.root !== undefined) throw new BadInput('This is the whole drive. It has no other name.')
  const before = isText(known?.before) ? known.before : item.name
  if (item.name === name) {
    if (known === null) parts.note('It had this name already, so nothing was changed.')
    return { ...shown(item, input), before }
  }
  keepsEnding(item, name)
  const [folder, version] = [item.parentReference?.id, versionOf(parts, item)]
  if (isText(folder)) {
    const there = await itemAt(parts, inside(input, folder, name), 'id')
    // the same name in other letters is the same file
    if (there !== null && there.id !== item.id) throw taken(name)
  }
  if (known === null) await writeDown({ file: item.id, before })
  const place = byNumber(input, item.id)
  const { status, value } = await changed(parts, input, item, () => sent(parts, 'PATCH', place.path, { values: place.values, query: { [FAIL]: 'fail' }, body: { name }, how: { takes: [409, 423], ifVersion: version } }))
  if (status === 409) throw taken(name)
  return { ...shown(value as unknown as DriveItem, input), before }
}

interface Progress { status?: string; percentageComplete?: number; resourceId?: string; error?: { code?: string; message?: string } }
const LOOKS = 5
const LOOK_MS = 700
const afterOrder = <Of>(question: () => Promise<Of>): Promise<Of> => afterAnOrder(question, 'SharePoint is copying it, and how far it is could not be seen.')
/** "The app can poll the monitor URL": https://learn.microsoft.com/en-us/graph/long-running-actions. The address holds the right to look. False: the name is taken. */
async function copied(parts: FunctionParts, monitor: string, name: string): Promise<boolean> {
  for (let look = 1; ; look++) {
    const { status, value } = await afterOrder(() => parts.ask({ method: 'GET', at: 'files', path: '/' }, {}, { link: monitor, takes: [303, 404] }))
    // it leads to the new file, or is forgotten, and then the folder says it
    if (status === 303 || status === 404) return true
    const { status: how, percentageComplete: done = 0, error } = (value ?? {}) as Progress
    if (how === 'completed') return true
    if (how === 'failed' && error?.code === 'nameAlreadyExists') return false
    if (how === 'failed') throw new BadInput(`SharePoint could not copy it: ${error?.message ?? 'it does not say why'}.`)
    if (look === LOOKS) throw new NotYet(`SharePoint is still copying "${name}" (${Math.round(done)} %).`)
    await afterOrder(() => parts.wait(LOOK_MS * look))
  }
}
const copyFile: AppFunction = async (parts) => {
  const { input, known } = parts
  const source = known === null || !isText(known.monitor) ? await itemIn(parts, input, input.file) : null
  if (source?.root !== undefined) throw new BadInput('This is the whole drive. It cannot be copied.')
  const toLibrary = isText(input.toLibrary) ? input.toLibrary : (input.library ?? null)
  // without a folder it lies beside the original, and in another library at the top
  const folder = isText(input.toFolder) ? input.toFolder : isText(input.toLibrary) ? null : (source?.parentReference?.id ?? null)
  const target: JsonObject = { library: toLibrary, folder, sameName: input.sameName ?? null }
  const wanted = isText(known?.name) ? known.name : nameIn(input.name, source!.name)
  if (source !== null) keepsEnding(source, wanted)
  const there = (value: JsonObject): FunctionParts => ({ ...parts, input: target, writeDown: (more, holds) => parts.writeDown({ ...value, ...more }, holds) })
  const room = await roomFor(there({}), wanted)
  const done = (item: DriveItem): JsonObject => shown(item, target)
  /** The name is taken: by the order of the try before, which nobody heard, or by somebody else. */
  const oursAt = async ({ folder: at, name }: { folder: string; name: string }): Promise<DriveItem> => {
    const item = known === null ? null : await itemAt(parts, inside(target, at, name))
    if (item === null || !(await isOurs(parts, item.createdBy))) throw taken(name)
    return item
  }
  if (room.made !== null) return done(room.made)
  let monitor = isText(known?.monitor) ? known.monitor : null
  if (monitor === null) {
    const place = byNumber(input, source!.id)
    const drive = isText(toLibrary) ? toLibrary.trim() : source!.parentReference?.driveId
    if (!isText(drive)) throw new TypeError('Graph did not say in which drive this lies.')
    // the same order twice makes it once, because the second one finds the name taken. So it goes once in one try, and the next one looks who has taken it
    const answer = await sent(parts, 'POST', `${place.path}/copy`, { values: place.values, query: { [FAIL]: 'fail' }, body: { parentReference: { driveId: drive, id: room.folder }, name: room.name }, how: { ...ORDERED, takes: [409] } })
    if (answer.status === 409) return done(await oursAt(room))
    const at = answer.headerOf('location')
    if (at === null) throw new NotYet('SharePoint did not say where it tells how far the copy is.')
    monitor = at
    await afterOrder(() => parts.writeDown({ folder: room.folder, name: room.name, monitor: at }))
  }
  if (!(await copied(parts, monitor, room.name))) return done(await oursAt(room))
  const made = await afterOrder(() => itemAt(parts, inside(target, room.folder, room.name)))
  if (made === null) throw new NotYet(`SharePoint has not shown the copy "${room.name}" yet.`)
  return done(made)
}

// ── The bin of a site ─────────────────────────────────────────────────────────────────

/** https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531433(v=office.15)#recyclebinitem-resource */
interface Thrown { Id: string; Title?: string; LeafName?: string; DirName?: string; ItemType?: number; Size?: string | number; DeletedDate?: string; DeletedByName?: string; DeletedByEmail?: string }
const KINDS: Readonly<Record<number, string>> = { 1: 'file', 3: 'entry', 4: 'list', 5: 'folder', 7: 'attachment', 10: 'site' }
const BIN = '/_api/web/RecycleBin'
/** An entry of a list is called `12_.000` there, which says nothing to anybody, and its title stands beside it. */
const nameOfThrown = ({ LeafName: leaf, Title: title }: Thrown): string => (isText(leaf) && !(isText(title) && /^\d+_\.000$/.test(leaf)) ? leaf : (title ?? ''))
async function placeOfBin(parts: Pick<PrepareParts, 'ask' | 'input' | 'settings'>): Promise<string> {
  const { webUrl } = await siteAt(parts, parts.input.site)
  isAtHome(webUrl!, parts.settings)
  return pathOfSite(webUrl)
}
const thrownIn = async (parts: Asks, place: string, most: number, words: string | null = null): Promise<Thrown[]> =>
  (await listedAt<Thrown>(parts, place, BIN, words === null ? most : 5_000, { query: { $orderby: 'DeletedDate desc' } })).all.filter((one) => words === null || nameOfThrown(one).toLowerCase().includes(words)).slice(0, most)
const listThrownAway: AppFunction = async (parts) => {
  const { input, limit } = parts
  const place = await placeOfBin(parts)
  const all = await thrownIn(parts, place, limit + 1, isText(input.words) ? input.words.trim().toLowerCase() : null)
  return {
    thrown: all.map((one) => ({
      thrown: one.Id, name: nameOfThrown(one), kind: KINDS[one.ItemType ?? 0] ?? 'other', layIn: isText(one.DirName) ? `/${one.DirName}` : null, size: Number(one.Size ?? 0) || null, thrownAt: one.DeletedDate === undefined ? null : timeOf(one.DeletedDate),
      thrownBy: isText(one.DeletedByEmail) ? one.DeletedByEmail : (one.DeletedByName ?? null),
    })),
  }
}
const GUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
/** Back to where it lay. SharePoint refuses it when something else has its name there by now. */
const bringBack: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const place = isText(known?.place) ? known.place : await placeOfBin(parts)
  let one = known as unknown as (Pick<Thrown, 'Id' | 'LeafName' | 'DirName'> & JsonObject) | null
  if (one === null) {
    const text = String(input.thrown ?? '').trim()
    const all = await thrownIn(parts, place, 5_000)
    // the newest with this name, for whoever has thrown it away and does not know its number in the bin
    const found = GUID.test(text) ? all.find(({ Id }) => Id.toLowerCase() === text.toLowerCase()) : all.find((each) => nameOfThrown(each).toLowerCase() === text.toLowerCase())
    if (!found) throw new BadInput(`The bin of this site has no "${startOf(text, 200)}" that this account may see.`)
    one = { Id: found.Id, LeafName: nameOfThrown(found), DirName: found.DirName ?? '' }
    await writeDown({ ...one, place })
  }
  const { status } = await atSite(parts, 'POST', place, `${BIN}('{thrown}')/restore()`, { values: { thrown: one.Id }, how: { takes: [404] } })
  if (status === 404 && known === null) throw new BadInput('Somebody has just taken it out of the bin.')
  return { name: one.LeafName!, layIn: isText(one.DirName) ? `/${one.DirName}` : null }
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  'check-out-file': checkOut, 'check-in-file': checkIn, 'undo-check-out': undoCheckOut, 'list-versions': listVersions, 'read-version': readVersion, 'go-back-to-version': goBack, 'move-file': moveFile, 'rename-file': renameFile, 'copy-file': copyFile,
  'list-thrown-away': listThrownAway, 'bring-back-file': bringBack,
}
export const SHOW: Readonly<Record<string, Show>> = { 'file-that-is-held': shownHeld, 'versions-of-file': shownBack }
