/**
 * What happens in SharePoint and starts work: a file came into a library or was changed there, and the same for an entry of a list (ACT-3, #2137).
 *
 * Graph keeps a list of changes for a drive and for a list, and gives a mark for the place where it ends now
 * (https://learn.microsoft.com/en-us/graph/api/driveitem-delta, https://learn.microsoft.com/en-us/graph/api/listitem-delta). A look asks for what came
 * after the mark of the look before, so a library with 100,000 files costs one request a minute.
 *
 * - An office program saves again and again while somebody works. So something waits until nobody has changed it for some minutes.
 * - A mark can become too old. Then Graph begins at the first file again, and what has not changed since the last look is left out here.
 * - The list of changes says nothing about where something was before. For one folder, the look keeps a mark of each file in it, so a file that
 *   somebody moves into this folder is new there.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { type Asks, each, instant, timeIn } from '../asking.ts'
import { MINUTE } from '../clock.ts'
import { inAnswer, isText, versionOf } from '../common.ts'
import type { RecordField } from '../fields.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import { listed } from './common.ts'
import { byOthers } from './excel-starts.ts'
import { byNumber, type DriveItem, folderIn, isOurs, itemAt, shown } from './files.ts'
import { type Item, LISTS, listIn, opened, shownItem, valueIn } from './lists.ts'

/** What a look keeps. `waits`: what somebody still works on, and what had no room in the last answer. `marks`: of the files in the folder, one after the other. */
interface Memory extends JsonObject { token: string; at: string; waits: Json }
/** `last`: when it was changed last, in seconds. Until it has rested long enough, nobody asks for it. */
interface Waits { id: string; isNew: boolean; last: number }
interface Changes<One> { value: One[]; '@odata.nextLink'?: string; '@odata.deltaLink'?: string }
interface Changed { id: string; deleted?: JsonObject; createdDateTime?: string; lastModifiedDateTime?: string }

const PAGE = 200
/** Of one look. The next one goes on where this one has stopped. */
const MOST_PAGES = 20
const MOST_WAITING = 5_000
/** So many of those that wait are looked at in one look. */
const MOST_READ = 200
/** The clocks of two servers are not the same. */
const APART = MINUTE
const USUAL_QUIET = 2
const quietIn = ({ quiet }: JsonObject): number => Number(quiet ?? USUAL_QUIET) * MINUTE

const tokenIn = (link: string | null | undefined): string | null => (isText(link) && URL.canParse(link) ? new URL(link).searchParams.get('token') : null) || null
/** `nothing`: what somebody reads when it is not there, or not any more. */
interface Asked { path: string; values: JsonObject; query?: Record<string, string>; nothing: string }
async function changesAfter<One extends Changed>(parts: Asks, { path, values, query = {}, nothing }: Asked, token: string, hasRoom: (count: number) => boolean): Promise<{ all: Map<string, One>; token: string; isEnd: boolean }> {
  const all = new Map<string, One>()
  /** Null: from the first one on. */
  let at: string | null = token
  for (let page = 0; page < MOST_PAGES && hasRoom(all.size); page++) {
    const { status, value, headerOf } = await parts.ask({ method: 'GET', path, query: { ...query, ...(at !== null && { token: '${input.token}' }), $top: String(PAGE) } }, { ...values, ...(at !== null && { token: at }) }, { takes: [404, 410] })
    if (status === 404) throw new BadInput(nothing)
    if (status === 410) {
      // it says where the whole list begins
      at = tokenIn(headerOf('location'))
      continue
    }
    const { value: its, '@odata.nextLink': next, '@odata.deltaLink': end } = value as unknown as Changes<One>
    if (!Array.isArray(its)) throw new TypeError('These are no changes.')
    // the last word about something counts
    for (const one of its) all.set(one.id, one)
    at = tokenIn(end ?? next)
    if (at === null) throw new TypeError('Graph did not say where the changes go on.')
    if (end !== undefined) return { all, token: at, isEnd: true }
  }
  // the whole list begins again, and this look did not come to its first page
  return { all, token: at ?? token, isEnd: false }
}

interface Look<One extends Changed> {
  asked: Asked
  /** Null: it does not count. Else whether it is new here. */
  judge(one: One, before: Memory): Promise<boolean | null> | boolean | null
  /** What a run gets. Null: it is gone, or nobody wants it. `later`: somebody still works on it. */
  read(one: Waits, since: number): Promise<JsonObject | null | 'later'>
  /** What the next look has to know beside the usual. */
  more?(): JsonObject
}
async function looked<One extends Changed>(parts: FunctionParts, { asked, judge, read, more = () => ({}) }: Look<One>): Promise<Json> {
  const { input, now, limit } = parts
  const before = (parts.remembered ?? null) as Memory | null
  const at = instant(now().getTime())
  if (before === null) return { told: [], remember: { token: (await changesAfter(parts, asked, 'latest', () => true)).token, at, waits: [], ...more() } }
  const waits = new Map((before.waits as unknown as Waits[]).map((one) => [one.id, one]))
  const { all, token, isEnd } = await changesAfter<One>(parts, asked, before.token, (count) => waits.size + count < MOST_WAITING)
  for (const one of all.values()) {
    const isNew = one.deleted === undefined ? await judge(one, before) : null
    if (isNew === null || (!isNew && input.changes !== true && waits.get(one.id)?.isNew !== true)) waits.delete(one.id)
    // what was new and waits is still new, also when somebody has changed it since
    else waits.set(one.id, { id: inAnswer(one.id, 'the number of something that has changed'), isNew: isNew || waits.get(one.id)?.isNew === true, last: Math.floor(Date.parse(one.lastModifiedDateTime ?? '') / 1000) || 0 })
  }
  const since = Date.parse(before.at)
  const those = [...waits.values()].filter(({ last }) => last * 1000 <= now().getTime() - quietIn(input))
  const told: JsonObject[] = []
  let seen = 0
  // never more than there is room for, so nothing is read that the next look has to read again
  while (seen < Math.min(those.length, MOST_READ) && told.length < limit) {
    const some = those.slice(seen, Math.min(seen + limit - told.length, MOST_READ))
    const answers = await each(some, (one) => read(one, since), 4)
    answers.forEach((answer, place) => {
      if (answer === 'later') return
      if (answer !== null) told.push(answer)
      waits.delete(some[place]!.id)
    })
    seen += some.length
  }
  // those that were not looked at stand first the next time
  const next = new Set(those.slice(seen))
  const left = [...next, ...[...waits.values()].filter((one) => !next.has(one))]
  return { told, remember: { token, at: isEnd ? at : before.at, waits: left as unknown as Json, ...more() }, ...((!isEnd || seen < those.length) && { more: true }) }
}
const isAfter = (time: string | undefined, { at }: Memory): boolean => Date.parse(time ?? '') >= Date.parse(at) - APART
/** The same thing has the same name in each look: once when it is new, and once for each version after that. */
const entryOf = ({ id, isNew }: Waits, version: string): string => (isNew ? id : `${id}/${version}`)

// ── Files ─────────────────────────────────────────────────────────────────────────────

const SIGNS = 10
const MOST_IN_FOLDER = 20_000
const markOf = async (id: string): Promise<string> => (await versionOf(id)).slice(0, SIGNS)
const FACTS = 'id,name,size,eTag,cTag,file,folder,package,webUrl,parentReference,createdBy,lastModifiedBy,createdDateTime,lastModifiedDateTime'
type Came = DriveItem & Changed & { cTag?: string }
/** What an office program puts beside a file while somebody works on it. */
const isPassing = (name: string): boolean => /^~\$|^~.*\.tmp$|\.tmp$|^\.~lock\./i.test(name)

const fileCame: AppFunction = async (parts) => {
  const { input, run, now } = parts
  const ending = isText(input.ending) ? `.${input.ending.trim().toLowerCase().replace(/^\*?\./, '')}` : ''
  const folder = isText(input.folder) ? (await folderIn(parts, input)).id : null
  const before = (parts.remembered ?? null) as Memory | null
  const marks = new Set(String(before?.marks ?? '').match(new RegExp(`.{${SIGNS}}`, 'g')) ?? [])
  if (folder !== null && before === null) {
    const place = byNumber(input, folder)
    const { all } = await listed<DriveItem>(parts, `${place.path}/children`, MOST_IN_FOLDER + 1, { values: place.values, query: { $select: 'id' }, page: PAGE })
    if (all.length > MOST_IN_FOLDER) throw new BadInput(`More than ${MOST_IN_FOLDER.toLocaleString('en')} files lie in this folder. Leave "folder" out, and the start looks at the whole library.`)
    for (const { id } of all) marks.add(await markOf(id))
  }
  const drive = byNumber(input, '')
  return looked<Came>(parts, {
    asked: { path: drive.path.replace('/items/{item}', '/root/delta'), values: drive.values, nothing: 'There is no library with this number, or this connection does not see it. "find-libraries" gives the number.' },
    async judge(one, last) {
      const isHere = one.file !== undefined && (folder === null || one.parentReference?.id === folder)
      const mark = folder === null ? '' : await markOf(one.id)
      const wasHere = marks.has(mark)
      if (folder !== null) marks[isHere ? 'add' : 'delete'](mark)
      if (!isHere || isPassing(one.name) || !one.name.toLowerCase().endsWith(ending)) return null
      const isNew = folder === null ? isAfter(one.createdDateTime, last) : !wasHere
      return isNew || isAfter(one.lastModifiedDateTime, last) ? isNew : null
    },
    async read(one, since) {
      const item = (await itemAt(parts, byNumber(input, one.id), FACTS)) as Came | null
      if (item === null || item.file === undefined) return null
      const at = Date.parse(item.lastModifiedDateTime ?? '')
      if (at > now().getTime() - quietIn(input)) return 'later'
      const its = input.own === true || !(await isOurs(parts, item.lastModifiedBy)) ? item : one.isNew ? null : await byOthers(parts, item, since, now().getTime())
      if (its === null) return null
      return { entry: entryOf(one, item.cTag ?? item.eTag ?? ''), at: instant(Math.max(at, timeIn(run.since, 'since'))), isNew: one.isNew, ...shown({ ...item, lastModifiedBy: its.lastModifiedBy }, input) }
    },
    more: (): JsonObject => (folder === null ? {} : { marks: [...marks].join('') }),
  })
}

// ── Entries of a list ─────────────────────────────────────────────────────────────────

const words = (value: Json): string => (Array.isArray(value) ? value.join(', ') : String(value))
const entryCame: AppFunction = async (parts) => {
  const { input, run, now } = parts
  const { there, at: place } = await listIn(parts)
  // SharePoint gives twelve columns with a name at most in one question
  const looks = there.fields.filter(({ wordsOf }) => wordsOf !== undefined).slice(0, 12)
  const fields = there.fields.filter(({ wordsOf, name }) => wordsOf === undefined ? !there.fields.some((one) => one.wordsOf === name) : looks.some((one) => one.name === name))
  const own = fields.map(({ name }) => name)
  return looked<Item & Changed & { contentType?: { id?: string } }>(parts, {
    asked: { path: `${LISTS}/items/delta`, values: place, nothing: 'This list is not there any more, or this connection does not see it.' },
    judge: (one, last) => {
      // a folder of the list is an entry too: https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-2010/aa543822(v=office.14)
      if ((one.contentType?.id ?? '').startsWith('0x0120')) return null
      const isNew = isAfter(one.createdDateTime, last)
      return isNew || isAfter(one.lastModifiedDateTime, last) ? isNew : null
    },
    async read(one) {
      const { status, value } = await parts.ask({ method: 'GET', path: `${LISTS}/items/{item}`, query: { $expand: '${input.open}' } }, { ...place, item: one.id, open: opened(there, own) }, { takes: [404] })
      if (status === 404) return null
      const item = value as unknown as Item
      const at = Date.parse(item.lastModifiedDateTime ?? '')
      if (at > now().getTime() - quietIn(input)) return 'later'
      if (input.own !== true && (await isOurs(parts, item.lastModifiedBy))) return null
      const { own: _own, version, ...facts } = shownItem(item, there, [])
      return {
        entry: entryOf(one, String(version ?? '').replaceAll('"', '').split(',').at(-1)!), at: instant(Math.max(at, timeIn(run.since, 'since'))), isNew: one.isNew, ...facts, list: `${String(place.site)}/${String(place.list)}`,
        fields: fields.flatMap((field): JsonObject[] => { const its = valueIn(there, field, item.fields ?? {}); return its === undefined || its === null || its === '' || (Array.isArray(its) && its.length === 0) ? [] : [{ field: field.name, name: field.title, value: words(its) }] }),
      }
    },
  })
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'file-came': fileCame, 'list-item-came': entryCame }
