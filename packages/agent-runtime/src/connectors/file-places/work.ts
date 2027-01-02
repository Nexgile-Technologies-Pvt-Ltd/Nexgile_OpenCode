/**
 * What a call about files does, the same for every system (docs/agents/file-places.md). No system takes a key with a file. So a file is known again
 * by its name and its bytes: when this file is there already, it is not sent once more. That holds for a repeat of the program after a lost answer
 * as well as for a second run.
 */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CallMemory, FoundWrite, Json, JsonObject, MetFile, PlacedFile, SentFile, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import { placeOfFile, STILL_AT_WORK } from '../../contracts/index.ts'
import { type Arrived, arriving, placeOfOneFile } from '../coming-files.ts'
import { CallFailure, VERSION_CHANGED } from '../failure.ts'
import { fitted } from '../output.ts'
import { type Keeper, metAs, NameTaken, stillWritten, type There } from './keeper.ts'
import { isCalled, nameThere, numbered } from './names.ts'
import type { FileWork } from './operation.ts'

type Done = Omit<Extract<ToolOutcome, { kind: 'done' }>, 'exchange' | 'asked'>
type Put = Extract<FileWork, { do: 'put' }>
export interface AtWork {
  keeper: Keeper
  schema: DataSchema | null
  now(): Date
  lastMet?: ToolCall['lastMet']
}

const EMPTY = 'empty_file'
/** After so many names with a number, somebody has to tidy up. */
const MOST_NUMBERS = 200

const refused = (code: string, message: string) => new CallFailure('refused', code, message)

const known = (file: There, more: Record<string, Json> = {}): JsonObject => ({
  id: file.id, name: file.name,
  ...(file.mediaType !== null && { type: file.mediaType }), ...(file.size !== null && { size: file.size }), ...(file.folder !== null && { folder: file.folder }),
  ...(file.address !== null && { address: file.address }), ...(file.changedAt !== null && { changed_at: file.changedAt }), ...(file.version !== null && { version: file.version }), ...more,
})
/** The same of a file that is read. */
const seen = (file: There, more: Record<string, Json> = {}): JsonObject => known(file, { whole: file.unfinished === undefined, ...more })
/** Only what the package names: a file has more than most packages ask for. */
const only = (schema: DataSchema, value: JsonObject): JsonObject => (schema.type === 'object' ? Object.fromEntries(Object.entries(value).filter(([name]) => Object.hasOwn(schema.properties, name))) : value)

// --- Reads --------------------------------------------------------------------------------------------------------------------------------

export async function readFiles(work: Extract<FileWork, { do: 'list' | 'fetch' }>, { keeper, schema, now }: AtWork, { takeFile, mostOfAFile }: Pick<ToolCall, 'takeFile' | 'mostOfAFile'>): Promise<Done> {
  const at = now().toISOString()
  const files: Arrived['file'][] = []
  const met: MetFile[] = []
  const fetched = async (file: There, field: DataSchema | null): Promise<Json> => {
    const place = placeOfOneFile(field, mostOfAFile)
    if (!place) {
      met.push(metAs(file, null))
      return field ? only(field, seen(file)) : seen(file)
    }
    const came = await keeper.open(file, (coming) => arriving(coming, { most: place.most, system: keeper.system, ...(takeFile && { takeFile }) }))
    if (!came) throw new CallFailure('unusable', EMPTY, `The file "${file.name}" of ${keeper.system} is empty.`)
    files.push({ ...came.file, name: file.name })
    met.push(metAs(file, came.sha256))
    const here = placeOfFile(files.length - 1)
    return place.inObject ? only(field!, { ...seen(file), size: came.size, sha256: came.sha256, file: here }) : here
  }
  const done = (output: Json, { more = false, notes = [] }: { more?: boolean; notes?: string[] } = {}): Done => ({ kind: 'done', output: fitted(schema, output, keeper.system), at, version: null, more, notes, ...(files.length > 0 && { files }), met })
  const takesBytes = (field: DataSchema | null): boolean => placeOfOneFile(field, mostOfAFile) !== null
  const asksWhole = (field: DataSchema | null): boolean => field?.type === 'object' && Object.hasOwn(field.properties, 'whole')
  /** Whoever takes the file, or asks whether it is whole, waits for a second look. */
  const lookedAt = async (those: readonly There[], field: DataSchema | null): Promise<readonly There[]> => (takesBytes(field) || asksWhole(field) ? ((await keeper.lookAgain?.(those)) ?? those) : those)

  if (work.do === 'fetch') {
    const file = await keeper.one(work.file, work.from)
    if (!file) throw refused('not_found', `There is no such file in ${work.from ? keeper.say(work.from) : keeper.system}, or the account may not read it.`)
    const [now = file] = await lookedAt([file], schema)
    if (now.unfinished !== undefined && takesBytes(schema)) throw stillWritten(now.unfinished)
    return { ...done(await fetched(now, schema)), version: now.version }
  }
  const item = schema?.type === 'array' ? schema.items : null
  const all = (await keeper.list(work.place)).filter(({ name }) => work.named === null || isCalled(name, work.named)).sort(newestFirst)
  // one that is not whole is not there yet, unless the package wants to see that
  const showsAll = asksWhole(item) && !takesBytes(item)
  const left: string[] = []
  const isTaken = ({ unfinished }: There): boolean => {
    if (unfinished === undefined || showsAll) return true
    left.push(unfinished)
    return false
  }
  const there = all.filter(isTaken)
  const found: Json[] = []
  // one after the other: each can be as large as the package takes
  for (const file of (await lookedAt(there.slice(0, work.limit), item)).filter(isTaken)) {
    try {
      found.push(await fetched(file, item))
    } catch (error) {
      // one that somebody has begun and forgotten holds up none of the others
      if (!(error instanceof CallFailure) || (error.code !== STILL_AT_WORK && error.code !== EMPTY)) throw error
      left.push(error.message)
    }
  }
  return done(found, { more: there.length > work.limit, notes: notesOf(left) })
}

/** So many files that were left out are named, each with its reason. */
const MOST_NAMED = 5
const notesOf = (left: readonly string[]): string[] => [
  ...left.slice(0, MOST_NAMED).map((why) => `Left out: ${why}`),
  ...(left.length > MOST_NAMED ? [`Left out: ${(left.length - MOST_NAMED).toLocaleString('en-US')} more, which are not whole yet or empty.`] : []),
]

const newestFirst = (a: There, b: There): number => (b.changedAt ?? '').localeCompare(a.changedAt ?? '') || a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1)

// --- Actions ------------------------------------------------------------------------------------------------------------------------------

export async function changeFiles(work: Extract<FileWork, { do: 'put' | 'folder' | 'remove' }>, { keeper, schema, now, lastMet }: AtWork, memory: CallMemory | undefined): Promise<Done> {
  const said = (output: JsonObject, notes: string[] = [], version: string | null = null): Done => ({ kind: 'done', output: answered(schema, output, keeper.system, notes), at: now().toISOString(), version, more: false, notes })
  if (work.do === 'folder') {
    const { folder, isNew } = await keeper.makeFolder(work.folder)
    return said(known(folder, { is_new: isNew }))
  }
  if (work.do === 'remove') {
    const file = await beforehand(() => keeper.one(work.file, work.from))
    if (!file) return said({ id: work.file }, ['The file was not there any more.'])
    const no = (since: string, restsOn: readonly string[]) => hasChanged(keeper, file, since, 'It was not taken away.', restsOn)
    const other = await beforehand(() => otherThan({ keeper, lastMet }, file, work.file))
    if (other) throw no(other.since, other.restsOn)
    const notes = await keeper.remove(file).catch((error: unknown) => {
      throw error instanceof NameTaken ? no('it was looked at, a moment ago', []) : error
    })
    return { ...said(known(file), notes), takenAway: file.id }
  }

  const { file, place, whenThere } = work
  if (keeper.allowsTwins && whenThere === 'replace') throw refused('bad_operation', `${keeper.system} never puts one file in the place of another. Write "both", "rename" or "refuse" into "when_there".`)
  if (!keeper.allowsTwins && whenThere === 'both') throw refused('bad_operation', `Two files with one name cannot stand in a folder. Write "rename", "replace" or "refuse" into "when_there".`)
  const wanted = nameThere(work.name, keeper.names)
  const notes = wanted === work.name.normalize('NFC') ? [] : [`The file has another name there: "${wanted}". The system does not take the name as it is here.`]
  /** `isMine`: this call has put it there. `was`: another file stood there before under this name. */
  const labelled = async (there: There, { isMine, was, more = [] }: { isMine: boolean; was: boolean; more?: string[] }): Promise<Done> => {
    // last, and after a lost answer once more: whoever waits for the sign takes the file as soon as it is there
    await keeper.sign?.put(there)
    return { ...said(known(there, { sha256: file.digest, is_new: isMine }), [...notes, ...more], there.version), placed: await placedAt(keeper, work, there, isMine && !was), met: [metAs(there, file.digest)] }
  }

  let remembered = memory?.known ?? null
  const { name: leftAs, draft: left } = remembered ?? {}
  // it is of no use to anybody, and it is no reason to stop either
  if (isText(left) && isText(leftAs)) await keeper.forget?.(place, leftAs, left).catch(() => undefined)
  for (let round = 0; ; round++) {
    const target = await beforehand(() => targetOf(keeper, work, wanted, remembered))
    // what this same call has put there before is as new as if it had heard the answer
    if ('same' in target) return labelled(target.same, remembered === null ? { isMine: false, was: true, more: ['This file was there already, with the same name and the same bytes. It was not sent again.'] } : { isMine: true, was: isText(remembered['before']) })
    // whoever lets it take the place of another file means the one that the run knows, if it knows one
    const other = target.inPlaceOf && (await beforehand(() => otherThan({ keeper, lastMet }, target.inPlaceOf!)))
    if (other) throw hasChanged(keeper, target.inPlaceOf!, other.since, 'Nothing was put there.', other.restsOn)
    // a look after a lost answer has to know under which name it left
    const leaves: JsonObject = { name: target.name, before: target.inPlaceOf ? markOf(target.inPlaceOf) : null, ...(keeper.draft !== undefined && { draft: keeper.draft }) }
    if (memory) await beforehand(() => memory.write(leaves))
    remembered = leaves
    try {
      const there = await keeper.send(place, target.name, file, target.inPlaceOf)
      const hasOther = there.size !== null && there.size !== file.size
      if (hasOther && !keeper.mayWriteInto(file) && !(await keeper.hasBytesOf(there, file))) throw new CallFailure('unusable', 'changed_on_the_way', `${keeper.system} has the file, and it is not as large as the one that was sent.`)
      return labelled(there, { isMine: true, was: target.inPlaceOf !== null, more: [
        ...(whenThere === 'rename' && target.name !== wanted ? [`A file with the name "${wanted}" was there, so this one is called "${target.name}".`] : []),
        ...(hasOther ? [`${keeper.system} writes the fields of its library into a file of this kind, so it has other bytes there than here.`] : []), ...(there.note === undefined ? [] : [there.note]),
      ] })
    } catch (error) {
      // somebody was faster, or the first try of this same call has arrived after all
      if (!(error instanceof NameTaken) || round >= 3) throw error instanceof NameTaken ? refused('exists', `A file with this name is in ${keeper.say(place)} now. Nothing was put there.`) : error
    }
  }
}

/**
 * Since when this file is another one than the run knows, for whoever wants to take it away or to write over it. Null: it is still that one, also with
 * another date, or the run has met none there. `called`: how the action calls it, when it does not go by its place.
 */
async function otherThan({ keeper, lastMet }: Pick<AtWork, 'keeper' | 'lastMet'>, there: There, called?: string): Promise<{ since: string; restsOn: readonly string[] } | null> {
  const met = (await lastMet?.(called === there.id ? there.id : (there.place ?? there.id))) ?? null
  if (met === null || met.mark === there.mark) return null
  const { digest, size, observationId } = met
  if (digest !== null && size !== null && there.size === size && (await keeper.hasBytesOf(there, { digest, size }))) return null
  return observationId === null ? { since: 'this run put it there', restsOn: [] } : { since: 'this run read it', restsOn: [observationId] }
}
const hasChanged = (keeper: Keeper, { name }: There, since: string, soThat: string, restsOn: readonly string[]): CallFailure =>
  new CallFailure('refused', VERSION_CHANGED, `The file "${name}" of ${keeper.system} has changed since ${since}. ${soThat}`, false, null, restsOn)

/** For the record and the people of the case. A place without a name is still the place: its number says it. */
async function placedAt(keeper: Keeper, { file, place }: Put, there: There, isNew: boolean): Promise<PlacedFile> {
  const where = 'table' in place ? { table: place.table, record: (await keeper.labelOf(place).catch(() => null)) ?? place.record } : { folder: there.folder ?? '/' }
  return { file: file.id, ...where, name: there.name, there: there.id, address: there.address, isNew }
}

/** What stood there before, as the attempt remembers it. */
const markOf = ({ id, version, changedAt }: There): string => JSON.stringify([id, version, changedAt])
const isText = (value: Json | undefined): value is string => typeof value === 'string'

/** The name under which the file goes there, or the same file, which is there already. */
async function targetOf(keeper: Keeper, { file, place, whenThere }: Put, wanted: string, remembered: JsonObject | null): Promise<{ same: There } | { name: string; inPlaceOf: There | null }> {
  const those = await keeper.called(place, wanted)
  const same = await sameOf(keeper, those, file, remembered)
  if (same) return { same }
  const [there] = those
  if (!there || whenThere === 'both') return { name: wanted, inPlaceOf: null }
  if (whenThere === 'replace') return { name: there.name, inPlaceOf: there }
  if (whenThere === 'refuse') throw refused('exists', `Another file with the name "${wanted}" is in ${keeper.say(place)} already. Nothing was put there.`)
  for (let number = 2; number <= MOST_NUMBERS; number++) {
    const name = numbered(wanted, number, keeper.names)
    const others = await keeper.called(place, name)
    if (others.length === 0) return { name, inPlaceOf: null }
    const mine = await sameOf(keeper, others, file, remembered)
    if (mine) return { same: mine }
  }
  throw refused('exists', `There are ${MOST_NUMBERS} files with the name "${wanted}" and a number in ${keeper.say(place)}. Nothing was put there.`)
}

async function sameOf(keeper: Keeper, those: readonly There[], file: SentFile, remembered: JsonObject | null): Promise<There | null> {
  for (const there of those) {
    // this attempt has sent the file under this name, and what stands there now is not what stood there before
    const isRemembered = remembered !== null && remembered['name'] === there.name && remembered['before'] !== markOf(there)
    if ((there.size === file.size || (isRemembered && keeper.mayWriteInto(file))) && (await keeper.hasBytesOf(there, file))) return there
    if (isRemembered && keeper.mayWriteInto(file) && there.size !== null && Math.abs(there.size - file.size) <= WRITTEN_INTO_BYTES) return there
  }
  return null
}
/** So much a system adds to a file at the most when it writes the fields of its library into it. */
const WRITTEN_INTO_BYTES = 64 * 1024

/** Whether an attempt has done what it was for. Nothing is changed. Null: this is no action. */
export async function findDone(work: FileWork, { keeper, schema, lastMet }: AtWork, memory: CallMemory | undefined): Promise<FoundWrite | null> {
  const found = (output: JsonObject, about: Pick<Done, 'placed' | 'takenAway' | 'met'> = {}, ...notes: string[]): FoundWrite => {
    return { kind: 'found', times: 1, output: answered(schema, output, keeper.system, notes), notes, ...about }
  }
  // a folder and a file that is gone are the same after one time and after two, whoever did it
  if (work.do === 'folder') {
    const folder = await keeper.folder(work.folder)
    return folder ? found(known(folder, { is_new: true })) : { kind: 'not_found' }
  }
  if (work.do === 'remove') {
    const there = await keeper.one(work.file, work.from)
    if (!there) return found({ id: work.file }, { takenAway: work.file })
    // the one that it was about is not there any more, and the same call must not take away the next one
    return (await otherThan({ keeper, lastMet }, there, work.file)) ? found({ id: work.file }, { takenAway: work.file }, 'Another file has this name now. It stays there.') : { kind: 'not_found' }
  }
  if (work.do !== 'put') return null
  const remembered = memory?.known ?? null
  // it is written down before the first byte leaves
  if (memory && !remembered) return { kind: 'not_found' }
  const wanted = isText(remembered?.['name']) ? remembered['name'] : nameThere(work.name, keeper.names)
  const there = await sameOf(keeper, await keeper.called(work.place, wanted), work.file, remembered)
  // without its sign nobody takes it, so the rest of the work is still to be done
  return there && (await keeper.sign?.isThere(there)) !== false ? found(known(there, { sha256: work.file.digest, is_new: true }), { placed: await placedAt(keeper, work, there, !isText(remembered?.['before'])), met: [metAs(there, work.file.digest)] }) : { kind: 'not_found' }
}

/** That it was done must not be lost with an answer that does not fit. */
function answered(schema: DataSchema | null, output: JsonObject, system: string, notes: string[]): Json {
  if (schema === null) return output
  try {
    return fitted(schema, only(schema, output), system)
  } catch (error) {
    if (!(error instanceof CallFailure)) throw error
    notes.push(error.message)
    return null
  }
}

/** What fails before anything has left is no open question. */
export async function beforehand<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof CallFailure && (error.kind === 'not_known' || error.kind === 'unusable')) throw new CallFailure('not_sent', error.code, `${error.message} Nothing was put there.`, error.mayPass, error.waitMs)
    throw error
  }
}
