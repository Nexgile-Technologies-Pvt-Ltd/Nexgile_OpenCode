/** `record check`, `record export`, `record forget` and `record key`: what auditors and administrators do with the record. */
import { open, rm } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { CaseIsOpen, createRecordVerifier, deletePersonalData, exportRecords, type RecordProblem, SIGNING_KEY_BYTES, signersOf, verifyArea, verifyRecord } from '@nexgile/agent-runtime/record'
import { listAreas, openStore, type ObjectStore, type Store } from '@nexgile/agent-runtime/store'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'

export const RECORD_USAGE = `Usage: record check --area <area> [--run <run>] [--public-key <key>]…
       record export --area <area> [--run <run>] [--with-personal-data] --out <file>
       record forget --area <area> --case <case> --reason <why>
       record key
Each takes --settings <file> too.`

const text = { type: 'string' } as const
const OPTIONS = {
  check: { area: text, run: text, 'public-key': { type: 'string', multiple: true } },
  export: { area: text, run: text, out: text, 'with-personal-data': { type: 'boolean' } },
  forget: { area: text, case: text, reason: text },
  key: {},
} as const
const NEEDED: Record<What, readonly string[]> = { check: ['area'], export: ['area', 'out'], forget: ['area', 'case', 'reason'], key: [] }
type What = keyof typeof OPTIONS

export interface RecordCommand {
  what: What
  settings?: string
  area: string
  run?: string
  case?: string
  reason?: string
  out?: string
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
  if (NEEDED[what as What].some((name) => typeof values[name] !== 'string' || values[name] === '')) return null
  const { 'public-key': publicKeys = [], 'with-personal-data': withPersonalData = false, ...others } = values
  return { what: what as What, area: '', publicKeys, withPersonalData, ...others } as RecordCommand
}

const number = (value: number): string => value.toLocaleString('en')
const count = (value: number, one: string): string => `${number(value)} ${one}${value === 1 ? '' : 's'}`

/** Runs the command; the answer is the exit code. 1: the record is wrong, or there is nothing of that name. */
export async function recordCommand(command: RecordCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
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
    if (!(await store.asAdministrator(listAreas, 'record.areas')).some(({ id }) => id === command.area)) {
      output.err(`There is no area ${JSON.stringify(command.area)}`)
      return 1
    }
    switch (command.what) {
      case 'check':
        return await check(store, copies, command, publicKeys.length > 0 ? publicKeys : signers.map((signer) => signer.publicKey), output)
      case 'export':
        return await exportTo(store, command, settings, output)
      case 'forget':
        return await forget(store, command, settings, output)
    }
  } finally {
    await store.close()
  }
}

async function check(store: Store, copies: ObjectStore | null, { area: areaId, run: runId }: RecordCommand, publicKeys: Uint8Array[], output: Output): Promise<number> {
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

async function exportTo(store: Store, { area: areaId, run: runId, out, withPersonalData }: RecordCommand, { encryptionKeys }: Settings, output: Output): Promise<number> {
  // a file that is there stays as it is, and only its owner can read the new one
  const file = await open(out!, 'wx', 0o600).catch((err: NodeJS.ErrnoException) => err)
  if (file instanceof Error) {
    output.err(`${out}: ${file.code === 'EEXIST' ? 'is there already' : `cannot be written (${file.code ?? 'unknown error'})`}`)
    return 1
  }
  try {
    const done = await exportRecords({ store, ...(withPersonalData ? { keys: encryptionKeys } : {}) }, { areaId, ...(runId === undefined ? {} : { runId }) }, async (line) => void (await file.write(line)))
    await file.close()
    if (runId !== undefined && done.runs === 0) {
      await rm(out!)
      output.err(`There is no run ${JSON.stringify(runId)} in the area ${JSON.stringify(areaId)}`)
      return 1
    }
    output.out(`${out}: ${count(done.runs, 'run')} with ${count(done.events, 'event')}, ${count(done.areaEvents, 'event')} of the area, ${count(done.lists, 'signed list')}. ${withPersonalData ? 'It has personal data in it.' : 'It has no personal data in it.'}`)
    return 0
  } catch (err) {
    // half an export looks like a whole one
    await file.close().catch(() => {})
    await rm(out!, { force: true })
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'ENOSPC' && code !== 'EIO' && code !== 'EFBIG') throw err
    output.err(`${out}: the export did not come to its end (${code}), and the file is deleted again`)
    return 1
  }
}

async function forget(store: Store, { area: areaId, case: caseId, reason }: RecordCommand, settings: Settings, output: Output): Promise<number> {
  try {
    const runs = await deletePersonalData({ store, clock: systemClock, keys: settings.encryptionKeys }, areaId, caseId!, { actor: { kind: 'system' }, reason: reason! })
    if (runs === null) {
      output.err(`There is no case ${JSON.stringify(caseId)} in the area ${JSON.stringify(areaId)}`)
      return 1
    }
    output.out(`The personal data of the case is deleted, in ${count(runs.length, 'run')}. Files and what the engine kept go within a minute, by the running program.`)
    return 0
  } catch (err) {
    if (!(err instanceof CaseIsOpen)) throw err
    output.err(err.message)
    return 1
  }
}
