/** `record check`, `record export`, `record find`, `record forget` and `record key`: what auditors and administrators do with the record. */
import { lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { useKeyOfPrograms } from '@nexgile/agent-runtime/keys'
import { dayAfter, startOfDay } from '@nexgile/agent-runtime/ledger'
import {
  CannotDecrypt, type CaseCopy, CaseHasDocuments, CaseIsHeld, CaseIsOpen, createRecordVerifier, deletePersonalData, exportCase, exportRecords, type ExportCount, fileNameFor, findCases, type FoundCase, type FoundPlace, type PersonText, personText, type RecordProblem,
  SIGNING_KEY_BYTES, signersOf, TextTooShort, verifyArea, verifyRecord,
} from '@nexgile/agent-runtime/record'
import { listAreas, openStore, type ObjectStore, type Store } from '@nexgile/agent-runtime/store'
import { written } from '@nexgile/agent-spec/signs'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { newFile, type NewFile, Stopped, unfinished } from './new-file.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'

export const RECORD_USAGE = `Usage: record check --area <area> [--run <run>] [--public-key <key>]…
       record export --area <area> [--run <run> | --case <case>] [--with-personal-data] --out <file>
       record export --area <area> --from <first day> --to <last day> [--with-personal-data] --out <file>
       record export --area <area> --case <case> --with-personal-data --files <new folder> --out <file>
       record find [--area <area>]… [--text <name, address or number>]…
       record forget --area <area> --case <case>… --reason <why> [--documents <keep or delete>]
       record key
A day is written as 2026-12-31. Each takes --settings <file> too. Without --text, find reads the texts from the standard input, one on each line.`

const text = { type: 'string' } as const
const texts = { type: 'string', multiple: true } as const
const OPTIONS = {
  check: { area: text, run: text, 'public-key': texts },
  export: { area: text, run: text, case: text, from: text, to: text, out: text, files: text, 'with-personal-data': { type: 'boolean' } },
  find: { area: texts, text: texts },
  forget: { area: text, case: texts, reason: text, documents: text },
  key: {},
} as const
const NEEDED: Record<What, readonly string[]> = { check: ['area'], export: ['area', 'out'], find: [], forget: ['area', 'case', 'reason'], key: [] }
type What = keyof typeof OPTIONS

export interface RecordCommand {
  what: What
  settings?: string
  /** Of `find` none: all of them. */
  areas: string[]
  run?: string
  cases: string[]
  /** The first and the last day of the runs of an export: `2026-12-31`, in the time zone of the area. */
  from?: string
  to?: string
  texts: string[]
  reason?: string
  /** What becomes of those that the cases have put into knowledge bases. Left out: the command asks when there are some. */
  documents?: 'keep' | 'delete'
  out?: string
  files?: string
  withPersonalData: boolean
  publicKeys: string[]
}

/** Null: this is no such command. */
export function readRecordCommand(args: string[]): RecordCommand | null {
  const [what, ...rest] = args
  if (what === undefined || !Object.hasOwn(OPTIONS, what)) return null
  let values: Record<string, unknown>
  try {
    values = parseArgs({ args: rest, options: { ...OPTIONS[what as What], settings: text }, allowPositionals: false }).values
  } catch {
    return null
  }
  if (Object.values(values).flat().includes('') || NEEDED[what as What].some((name) => values[name] === undefined)) return null
  const { 'public-key': publicKeys = [], 'with-personal-data': withPersonalData = false, area = [], case: cases = [], text: given = [], ...others } = values
  const isCase = [cases].flat().length > 0
  // the files belong to one case, and their names are personal data
  if (what === 'export' && ((others.run !== undefined && isCase) || (others.files !== undefined && !(isCase && withPersonalData)))) return null
  const days = [others.from, others.to].filter((day) => day !== undefined) as string[]
  if (others.documents !== undefined && others.documents !== 'keep' && others.documents !== 'delete') return null
  if (days.length === 1 || !days.every(isDay) || (days.length > 0 && (days[0]! > days[1]! || others.run !== undefined || isCase))) return null
  return { what: what as What, areas: [area].flat(), cases: [cases].flat(), texts: given, publicKeys, withPersonalData, ...others } as RecordCommand
}

const isDay = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)
const startOf = (day: string, timeZone: string): Date => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number]
  return startOfDay(year, month, date, timeZone)
}

const number = (value: number): string => value.toLocaleString('en')
const count = (value: number, one: string): string => `${number(value)} ${one}${value === 1 ? '' : 's'}`
/** A name that somebody outside gave: in one line, and with the signs that nobody sees written out. */
const shown = (text: string): string => written(JSON.stringify(text))

/** Runs the command; the answer is the exit code. 1: the record is wrong, or there is nothing of that name. */
/** `untilStopped`: aborted when the program is told to stop. Only what cleans up after itself asks for it, and everything else ends at once then. */
export async function recordCommand(command: RecordCommand, settings: Settings, output: Output, env: Environment, untilStopped: () => AbortSignal = () => new AbortController().signal): Promise<number> {
  const signers = signersOf(settings.encryptionKeys)
  if (command.what === 'key') {
    output.out(Buffer.from(signers[0].publicKey).toString('base64'))
    return 0
  }
  const publicKeys = command.publicKeys.map((key) => new Uint8Array(Buffer.from(key, 'base64')))
  if (publicKeys.some((key) => key.length !== SIGNING_KEY_BYTES)) {
    output.err(`--public-key: is not a key as "record key" prints it`)
    return 2
  }
  const { values, copies } = await objectsForCommand(settings, env)
  const store = await openStore({ url: settings.database.url, objects: values, connections: Math.min(settings.database.connections, 6) })
  try {
    const areas = (await store.asAdministrator(listAreas, 'record.areas')).map(({ id }) => id)
    const unknown = command.areas.find((area) => !areas.includes(area))
    if (unknown !== undefined) {
      output.err(`There is no area ${JSON.stringify(unknown)}`)
      return 1
    }
    switch (command.what) {
      case 'check':
        return await check(store, copies, command, publicKeys.length > 0 ? publicKeys : signers.map((signer) => signer.publicKey), output)
      case 'export':
        return await exportTo(store, command, settings, output, untilStopped())
      case 'find':
        return await find(store, { ...command, areas: command.areas.length > 0 ? command.areas : areas }, settings, output)
      case 'forget':
        return await forget(store, command, settings, output)
    }
  } finally {
    await store.close()
  }
}

async function check(store: Store, copies: ObjectStore | null, { areas: [areaId = ''], run: runId }: RecordCommand, publicKeys: Uint8Array[], output: Output): Promise<number> {
  const options = { store, verifier: createRecordVerifier(publicKeys), ...(copies ? { copies } : {}) }
  const say = (problems: RecordProblem[]): number => {
    for (const { message } of problems) output.err(message)
    if (problems.length === 0) output.out('Nothing was changed, added or taken away.')
    return problems.length === 0 ? 0 : 1
  }
  if (runId !== undefined) {
    const { events, notListed, isDeleted, problem } = await verifyRecord(options, { areaId, runId })
    if (isDeleted) output.out('The record of this run was deleted after its time.')
    else output.out(`Events: ${number(events)}. On no signed list yet: ${number(notListed)}.`)
    return say(problem ? [problem] : [])
  }
  const found = await verifyArea(options, areaId)
  output.out(`Runs: ${number(found.runs)}. Records deleted after their time: ${number(found.deletedRuns)}.`)
  output.out(`Events: ${number(found.events)} of runs, ${number(found.areaEvents)} of the area. Signed lists: ${number(found.lists)}. On no list yet: ${number(found.notListed)}.`)
  for (const { from, to, at } of found.lostLists) output.out(`${from === to ? `List ${number(from)} is` : `The lists ${number(from)} to ${number(to)} are`} not here: the database came back from a backup, which was found on ${at.toISOString()}. The other place has ${from === to ? 'its copy' : 'their copies'}.`)
  if (!copies) output.out('There are no copies of the lists in another place, so a list that was taken away with everything after it is not found.')
  return say(found.problems)
}

async function exportTo(store: Store, { areas: [areaId = ''], run: runId, cases: [caseId], from, to, out, files, withPersonalData }: RecordCommand, { encryptionKeys: keys, areas }: Settings, output: Output, stopped: AbortSignal): Promise<number> {
  const cannot = (path: string, { code }: NodeJS.ErrnoException): number => {
    output.err(`${path}: ${code === 'EEXIST' ? 'is there already' : `cannot be written (${code ?? 'unknown error'})`}`)
    return 1
  }
  // what is there stays as it is, only its owner can read the new one, and half an export looks like a whole one: it gets its name at the end
  const file: NewFile | NodeJS.ErrnoException = await newFile(out!).catch((err: NodeJS.ErrnoException) => err)
  if (file instanceof Error) return cannot(out!, file)
  const filesBeside = files === undefined ? undefined : unfinished(files)
  if (files !== undefined) {
    const isThere = await lstat(files).then(() => true, () => false)
    const folder = isThere ? Object.assign(new Error(), { code: 'EEXIST' }) : await mkdir(filesBeside!, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => err)
    if (folder instanceof Error) {
      await file.undo()
      return cannot(files, folder)
    }
  }
  const undo = async () => {
    await file.undo()
    if (filesBeside !== undefined) await rm(filesBeside, { recursive: true, force: true })
  }
  const saveFile = filesBeside === undefined ? undefined : async (one: Parameters<typeof fileNameFor>[0], bytes: Uint8Array) => {
    if (stopped.aborted) throw new Stopped()
    const name = fileNameFor(one)
    await writeFile(join(filesBeside, name), bytes, { flag: 'wx', mode: 0o600 })
    return name
  }
  const write = async (line: string) => {
    if (stopped.aborted) throw new Stopped()
    await file.write(line)
  }
  try {
    const { timeZone } = areas.find(({ id }) => id === areaId) ?? { timeZone: 'UTC' }
    const time = from === undefined || to === undefined ? null : { from: startOf(from, timeZone), to: startOf(dayAfter(to, 1), timeZone) }
    // the file says that it is not everything, and what it is
    if (time) await write(`${JSON.stringify({ areaId, from, kind: 'days', timeZone, to })}\n`)
    const scope = { areaId, ...(runId === undefined ? {} : { runId }), ...(caseId === undefined ? {} : { caseId }), ...(time && { time }) }
    const copy = caseId !== undefined && withPersonalData ? await exportCase({ store, keys }, { areaId, caseId }, write, saveFile) : null
    const done: ExportCount = copy ?? (caseId !== undefined && withPersonalData ? { runs: 0, events: 0, areaEvents: 0, lists: 0, lostEvents: 0 } : await exportRecords({ store, ...(withPersonalData ? { keys } : {}) }, scope, write))
    if ((runId ?? caseId) !== undefined && done.runs === 0) {
      await undo()
      output.err(`There is no ${runId === undefined ? 'case' : 'run'} ${JSON.stringify(runId ?? caseId)} in the area ${JSON.stringify(areaId)}`)
      return 1
    }
    if (files !== undefined) await rename(filesBeside!, files)
    try {
      await file.finish()
    } catch (err) {
      if (files !== undefined) await rm(files, { recursive: true, force: true })
      throw err
    }
    if (time) output.out(`The runs that began from ${from} to ${to} (${timeZone}), what happened in the area on these days, and each signed list of these days and of these runs.`)
    output.out(`${out}: ${count(done.runs, 'run')} with ${count(done.events, 'event')}, ${count(done.areaEvents, 'event')} of the area, ${count(done.lists, 'signed list')}. ${withPersonalData ? 'It has personal data in it.' : 'It has no personal data in it.'}`)
    // the file is whole but for these, and a program that runs this every night has to hear of it
    if (done.lostEvents > 0) output.err(`The object store does not have the values of ${count(done.lostEvents, 'event')} any more, or they were changed there. The lines of these events say so. \`record check\` names them.`)
    return Math.max(copy ? sayFiles(copy, files, output) : 0, done.lostEvents > 0 ? 1 : 0)
  } catch (err) {
    await undo()
    if (err instanceof Stopped) {
      output.err(`Stopped. ${out} was not written.`)
      return 1
    }
    if (err instanceof CannotDecrypt) {
      output.err(`${out}: the export did not come to its end, and the file is deleted again. ${err.message}`)
      return 1
    }
    const code = (err as NodeJS.ErrnoException).code
    // somebody else has taken the name while this was at work
    if (code === 'EEXIST') return cannot(out!, err as NodeJS.ErrnoException)
    if (code !== 'ENOSPC' && code !== 'EDQUOT' && code !== 'EIO' && code !== 'EFBIG') throw err
    output.err(`${out}: the export did not come to its end (${code}), and the file is deleted again`)
    return 1
  }
}

function sayFiles({ files, hiddenValues, lostFiles }: CaseCopy, folder: string | undefined, output: Output): number {
  if (hiddenValues > 0) output.out(`It says what ${count(hiddenValues, 'sign')} of hidden values stand for. Keys and passwords are named and not given out.`)
  if (files > 0) output.out(folder === undefined ? `People gave ${count(files, 'file')} with their answers. For their contents, give the command once more with --files <new folder>.` : `${folder}: ${count(files - lostFiles.length, 'file')} that people gave with their answers.`)
  for (const name of lostFiles) output.err(`The object store does not have the file ${shown(name)} any more, or it was changed there.`)
  return lostFiles.length === 0 ? 0 : 1
}

async function find(store: Store, { areas, texts: given }: RecordCommand, { encryptionKeys: keys }: Settings, output: Output): Promise<number> {
  if (given.length === 0 && process.stdin.isTTY) output.err('Write what you look for, one text on each line, and end with Ctrl+D.')
  const wanted = given.length > 0 ? given : (await Bun.stdin.text()).split(/\r?\n/).filter((line) => line.trim() !== '')
  const looked: PersonText[] = []
  for (const [i, one] of wanted.entries()) {
    try {
      looked.push(personText(one))
    } catch (err) {
      if (!(err instanceof TextTooShort)) throw err
      output.err(`Text ${i + 1}: ${err.message}.`)
      return 2
    }
  }
  if (looked.length === 0) {
    output.err('There is nothing to look for: give a name, an address or a number with --text, or on the standard input.')
    return 2
  }

  const found: FoundCase[] = []
  let [runs, notRead, said] = [0, 0, performance.now()]
  for (const area of areas) {
    const seen = await findCases({ store, keys }, area, looked, {
      found: (one) => {
        found.push({ ...one, places: [] })
        for (const line of linesOf(one, looked.length > 1)) output.out(line)
      },
      notRead: ({ caseId, runId, what, message }) => {
        // each of a thousand says the same
        if (++notRead <= 20) output.err(`Not read: ${what} of the run ${runId}, case ${caseId}. ${message}`)
      },
      progress: ({ runs: read, ofRuns }) => {
        if (performance.now() - said < 10_000) return
        said = performance.now()
        output.err(`${area}: ${number(read)} of ${number(ofRuns)} runs`)
      },
    })
    runs += seen.runs
    if (seen.areaEvents.length > 0) output.out(`The record of the area ${area} has it too, in ${named('event', seen.areaEvents)}. Nobody can take it from there.`)
  }
  const [open, gone] = [found.filter(({ openRuns }) => openRuns > 0).length, found.filter(({ isForgotten }) => isForgotten).length]
  output.out(`${count(found.length, 'case')} in ${count(areas.length, 'area')}, out of ${count(runs, 'run')}.${open > 0 ? ` Not over yet: ${number(open)}.` : ''}${gone > 0 ? ` Deleted already: ${number(gone)}.` : ''}`)
  if (notRead > 0) output.err(`${count(notRead, 'place')} could not be read, so nobody knows whether there is more.`)
  return notRead === 0 ? 0 : 1
}

const MOST_NUMBERS = 10
const named = (one: string, numbers: readonly number[]): string => `${one}${numbers.length === 1 ? '' : 's'} ${numbers.slice(0, MOST_NUMBERS).map(number).join(', ')}${numbers.length > MOST_NUMBERS ? ' and more' : ''}`
const dayOf = (time: Date): string => time.toISOString().slice(0, 10)

/** The case first, so that a script can take the ids, and then where it stands. */
function linesOf(one: FoundCase, isOneOfSeveral: boolean): string[] {
  const { areaId, caseId, key, package: name, workflow, runs, openRuns, from, to } = one
  const state = one.isForgotten ? 'its personal data was deleted' : openRuns > 0 ? `${number(openRuns)} not over yet` : 'over'
  const days = dayOf(from) === dayOf(to) ? dayOf(from) : `${dayOf(from)} to ${dayOf(to)}`
  return [
    `${caseId}  ${areaId}  ${name}/${workflow}${one.isTry ? ' (a try)' : ''}  ${shown(key)}`,
    `    ${count(runs, 'run')}, ${days}, ${state}${isOneOfSeveral ? `. Has ${named('text', one.texts.map((at) => at + 1))}` : ''}`,
    ...placesOf(one.places).map((place) => `    ${place}`),
    ...(one.morePlaces > 0 ? [`    and ${count(one.morePlaces, 'more place')}`] : []),
  ]
}

const ROWS: Record<Extract<FoundPlace, { in: 'row' }>['what'], string> = {
  run: 'what the run was given or gave', step: 'the step', action: 'the action', approval: 'the approval', question: 'the question', answer: 'the answer of a person', file: 'the name of the file', read: 'the question of the read', wait: 'what this step waits for',
  tag: 'the tag that a person gave, number',
  document: 'the name of what a step has put into a knowledge base,',
  sender: 'the event or request that a sender named so', note: 'a note about two sources, for',
  title: 'the title of the conversation', message: 'the message of the person, number', reply: 'the answer of the agent to the message',
  scan: 'the text that was read from a picture, in the file', judge: 'what a judge wrote about the run:', mark: 'the line beside the thumb of', recheck: 'what somebody wrote who looked at the run again:', test: 'the test for Studio that somebody made of it,',
  summary: 'the summary of older messages, number', sheet: 'what stands beside the conversation, number',
}

function placesOf(places: readonly FoundPlace[]): string[] {
  const events = new Map<string, number[]>()
  const lines: string[] = []
  for (const place of places) {
    if (place.in === 'event') {
      const numbers = events.get(place.runId)
      if (numbers) numbers.push(place.number)
      else {
        events.set(place.runId, [place.number])
        lines.push(place.runId)
      }
    } else if (place.in === 'key') lines.push('the key of the case')
    else if (place.in === 'hidden') lines.push(`the hidden value ${place.sign}`)
    else if (place.in === 'name') lines.push(`the name of the run ${place.runId}`)
    else lines.push(`${ROWS[place.what]}${place.what === 'run' ? '' : ` ${place.name}`}, run ${place.runId}`)
  }
  return lines.map((line) => (events.has(line) ? `${named('event', events.get(line)!)} of the run ${line}` : line))
}

async function forget(store: Store, { areas: [areaId = ''], cases, reason, documents }: RecordCommand, settings: Settings, output: Output): Promise<number> {
  let failed = 0
  await useKeyOfPrograms(store, settings.encryptionKeys)
  for (const caseId of new Set(cases)) {
    try {
      const runs = await deletePersonalData({ store, clock: systemClock, keys: settings.encryptionKeys }, areaId, caseId, { actor: { kind: 'system' }, reason: reason!, documents: documents === 'delete' ? 'erase' : (documents ?? 'ask') })
      if (runs !== null) {
        output.out(`${caseId}: the personal data of the case is deleted, in ${count(runs.length, 'run')}. Files and what the engine kept go within a minute, by the running program.`)
        continue
      }
      output.err(`There is no case ${JSON.stringify(caseId)} in the area ${JSON.stringify(areaId)}`)
    } catch (err) {
      if (err instanceof CaseHasDocuments) for (const line of askAbout(err)) output.err(line)
      else if (err instanceof CaseIsOpen || err instanceof CaseIsHeld) output.err(err.message)
      else throw err
    }
    failed++
  }
  return failed === 0 ? 0 : 1
}

const NAMED = 20
/** Only the person who gives the command knows whether what a case has left for others may stay there. */
function askAbout({ caseId, documents }: CaseHasDocuments): string[] {
  const it = documents.length === 1 ? 'it' : 'them'
  return [
    `${caseId}: nothing was deleted. This case has put ${count(documents.length, 'document')} into knowledge bases, where others find ${it}:`,
    ...documents.slice(0, NAMED).map(({ title, baseTitle, base, isNow }) => `    ${shown(title)} in ${shown(baseTitle)} (${base})${isNow ? '' : ', only in versions of before'}`),
    ...(documents.length > NAMED ? [`    and ${count(documents.length - NAMED, 'more document')}`] : []),
    `Say what becomes of ${it}. With --documents keep, ${it === 'it' ? 'it stays' : 'they stay'} there, and nothing leads from ${it} to this case any more. With --documents delete, ${it === 'it' ? 'it goes' : 'they go'} out of every version, and that cannot be undone. Read first what stands in ${it}: personal data can be there too.`,
  ]
}
