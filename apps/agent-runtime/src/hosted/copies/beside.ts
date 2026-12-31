/**
 * What is done with a database that came back from the copies (RDY-7), before a Runtime begins with it.
 *
 * - **To try** (`tryOut`): is everything there, and does the Runtime work with it? Nobody but the platform hears the answer, as numbers. The area of the small run works; every other one is stopped.
 * - **To look** (`LOOK_PARTS`): people read in it. No part works that does anything by itself.
 * - **To go on with it** (`takeUp`): the files that were deleted since come back, and the Runtime is told what it is.
 *
 * In each case no action of any area leaves before an operator of the customer has opened the area again (docs/agents/restore.md).
 */
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { createRecordVerifier, signersOf } from '@nexgile/agent-runtime/record'
import { checkRestored, Installation, isWhole } from '@nexgile/agent-runtime/recovery'
import { StopSwitches } from '@nexgile/agent-runtime/stops'
import { listAreas, type ObjectStore, openStore, type Store } from '@nexgile/agent-runtime/store'
import { errorWords, type Log } from '../../log.ts'
import type { Part } from '../../parts.ts'
import { migrateDatabase, type PartsBase, type Program } from '../../program.ts'
import type { Settings } from '../../settings.ts'
import type { CheckAnswer } from '../check.ts'
import type { StoredFiles } from '../export.ts'
import { type Counts, countRows, differences, rowsOf } from './counts.ts'
import type { CopiedFiles } from './files.ts'

/** What stands on the volume about a database that was brought back. */
export interface Restored {
  /** Of the restore. */
  id: string
  /** The moment that it has. */
  at: string
  /** Where the Runtime was told that it is an older copy: with the files of its own volume, or with those of the bucket. */
  marked: 'beside' | 'ours' | null
  /** Files that came back into the bucket of the Runtime. Null: nobody looked yet. */
  files: number | null
}
const restoredFile = (folder: string): string => join(folder, 'restored.json')
export const readRestored = async (folder: string): Promise<Restored | null> => JSON.parse(await readFile(restoredFile(folder), 'utf8').catch(() => 'null')) as Restored | null
export async function noteRestored(folder: string, restored: Restored): Promise<Restored> {
  await writeFile(`${restoredFile(folder)}.half`, JSON.stringify(restored), { mode: 0o600 })
  await rename(`${restoredFile(folder)}.half`, restoredFile(folder))
  return restored
}

export const TRY_STEPS = ['copy', 'counts', 'tables', 'record', 'start', 'run'] as const
export type TryStep = (typeof TRY_STEPS)[number]

/** What the platform hears: numbers, and the names of our own tables. */
export interface Tried {
  state: 'working' | 'done'
  step: TryStep
  /** The step that found something wrong. Null: none did. */
  failed: TryStep | null
  /** Rows of the database beside those that were counted when the copy was made. Null: nobody counted them then. */
  rows: { tables: number; rows: number; different: string[] } | null
  record: { areas: number; runs: number; events: number; lists: number; openRuns: number; problems: number; notInEngine: number; keysMissing: number } | null
  files: { named: number; lost: number } | null
  /** How long it took to bring the tables to the version of this program, and until the Runtime answered. */
  tablesMs: number | null
  startMs: number | null
  check: CheckAnswer['check'] | null
}
export const nothingTried = (): Tried => ({ state: 'working', step: 'copy', failed: null, rows: null, record: null, files: null, tablesMs: null, startMs: null, check: null })

export interface BesideOf {
  settings: Settings
  /** Of the database, as a superuser. */
  adminUrl: string
  objects: ObjectStore
  /** The moment of the database. */
  at: Date
  log: Log
}

const WHY = 'Nexgile tries whether this copy is whole. Nothing works in it but the small run of the check.'

/** The database is told once that it is an older copy: from then on every action waits. The tables are those of this program first. */
export async function markRestored({ settings, objects, at }: Pick<BesideOf, 'settings' | 'objects' | 'at'>): Promise<void> {
  await migrateDatabase(settings.database.ownerUrl!, settings.database.url)
  await withStore(settings, objects, (store) => new Installation({ store, clock: systemClock }).restoredByHand(at))
}

async function withStore<T>(settings: Settings, objects: ObjectStore, work: (store: Store) => Promise<T>): Promise<T> {
  const store = await openStore({ url: settings.database.url, objects, connections: 6 })
  try {
    return await work(store)
  } finally {
    await store.close()
  }
}

/** Files that the database can name and that were deleted since come back, and so does what the copy wrote on its own volume while somebody looked into it. How many came out of the copies. */
export async function bringFilesBack(of: { copied: CopiedFiles; files: StoredFiles; own: StoredFiles | null; objects: ObjectStore }): Promise<number> {
  const back = await of.copied.bringBack(of.files, (path, bytes) => of.objects.put(path, bytes))
  if (of.own) for await (const { path, read } of of.own.list()) if (!path.startsWith('installation/') && (await of.objects.get(path)) === null) await of.objects.put(path, await read())
  return back
}

/** `begin`: starts the program with the store of this copy. `check`: one small run in it. */
export async function tryOut(of: BesideOf & { counts: Counts | null; checkArea: string; begin(): Promise<Program>; check(program: Program): Promise<CheckAnswer> }, tried: Tried): Promise<void> {
  const { settings, objects, log } = of
  const step = async (name: TryStep, work: () => Promise<boolean>): Promise<boolean> => {
    tried.step = name
    const isGood = await work().catch((err: unknown) => {
      log.error('hosted_copy_not_good', { step: name, ...errorWords(err) })
      return false
    })
    if (!isGood) tried.failed = name
    return isGood
  }
  const ms = async <T>(work: Promise<T>): Promise<[T, number]> => {
    const began = performance.now()
    const done = await work
    return [done, Math.round(performance.now() - began)]
  }
  let program: Program | null = null
  try {
    // before anything writes
    const isSame = await step('counts', async () => {
      if (!of.counts) return true
      const now = await countRows(of.adminUrl)
      const different = differences(of.counts, now)
      tried.rows = { tables: Object.keys(now).length, rows: rowsOf(now), different: different.slice(0, 50) }
      return different.length === 0
    })
    if (!isSame) return
    if (!(await step('tables', async () => ((tried.tablesMs = (await ms(markRestored(of)))[1]), true)))) return
    if (!(await step('record', () => withStore(settings, objects, (store) => readAll(of, store, tried))))) return
    if (!(await step('start', async () => ([program, tried.startMs] = await ms(of.begin())) && true))) return
    await step('run', async () => {
      const { check } = await of.check(program!)
      tried.check = check
      // whoever has taken the package of the check out has no small run: then it is enough that the Runtime answers
      return check !== 'failed'
    })
  } finally {
    await (program as Program | null)?.stop()
    tried.state = 'done'
  }
}

/** Every area as `recovery check` reads it, and then nothing in it goes on. */
async function readAll({ settings, log, checkArea }: BesideOf & { checkArea: string }, store: Store, tried: Tried): Promise<boolean> {
  const verifier = createRecordVerifier(signersOf(settings.encryptionKeys).map(({ publicKey }) => publicKey))
  const areas = (await store.asAdministrator((tx) => listAreas(tx), 'recovery.areas')).filter(({ closedAt }) => closedAt === null)
  const record: NonNullable<Tried['record']> = { areas: 0, runs: 0, events: 0, lists: 0, openRuns: 0, problems: 0, notInEngine: 0, keysMissing: 0 }
  const files: NonNullable<Tried['files']> = { named: 0, lost: 0 }
  Object.assign(tried, { record, files })
  let isGood = true
  const switches = new StopSwitches({ store, clock: systemClock })
  for (const { id } of areas) {
    const found = await checkRestored({ store, verifier, databaseUrl: settings.database.url, keyIds: [...settings.encryptionKeys.keys.keys()] }, id)
    record.areas++
    record.runs += found.record.runs
    record.events += found.record.events
    record.lists += found.record.lists
    record.openRuns += found.work.runs
    record.problems += found.record.problems.length
    record.notInEngine += found.notInEngine.length
    record.keysMissing += found.missingKeys.length
    files.named += found.objects.named
    files.lost += found.objects.lostCount
    if (!isWhole(found)) {
      isGood = false
      log.error('hosted_copy_not_whole', { area: id, problems: found.record.problems.length, not_in_engine: found.notInEngine.length, files_lost: found.objects.lostCount, keys_missing: found.missingKeys.length })
    }
    if (id !== checkArea) await switches.set(id, { covers: 'area', id: null, form: 'pause', reason: WHY }, { kind: 'server', name: 'Nexgile' })
  }
  return isGood
}

/** What a run needs that waits for nobody. */
export const TRY_PARTS: ReadonlySet<string> = new Set(['area-settings', 'recovery', 'releases', 'engine', 'stops', 'starts'])

/** Of a Runtime that people only look into: its settings, and that it knows itself. Whatever runs, sends, asks, measures or deletes stays off. */
export const LOOK_PARTS = ({ areaSettingsPart, recovery }: PartsBase): Part[] => [areaSettingsPart, recovery]
