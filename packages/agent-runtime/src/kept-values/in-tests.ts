/** What a test of a package says that a workflow has kept, and what is there when it is over (#2084). */
import type { KeptValue } from '@nexgile/agent-spec/schema'
import { subjectOutside } from '../agent-memory/memory.ts'
import { createSealer } from '../content-checks/seal.ts'
import type { Json } from '../contracts/index.ts'
import { changeKept, findKept, findKeptEntry, holdKept, listKeptOfRuns, putKeptEntry } from '../store/index.ts'
import { isSameKept } from './change.ts'
import { digestsOf, keysOf, type KeptValuesOptions, newKeptId } from './kept.ts'

/** A value by its names, as a test writes it. */
export interface NamedKept {
  package: string
  workflow: string
  name: string
  key: string | null
}

export interface GivenKept extends NamedKept {
  /** Null for a long list. */
  value: Json
  /** Of a long list. */
  entries: readonly Json[]
  keepMs: number
}

/** Puts values into an area, as runs before would have left them. */
export async function fillKept(options: KeptValuesOptions, areaId: string, values: readonly GivenKept[]): Promise<void> {
  const { store, clock, keys } = options
  const sealer = createSealer(keys)
  const at = clock.now()
  for (const { package: of, workflow, name, key, value, entries, keepMs } of values) {
    const place = { areaId, package: of, workflow, name }
    const until = new Date(at.getTime() + keepMs)
    const whose = key === null ? null : await subjectOutside(options, areaId, key)
    const subjects = await Promise.all(entries.map((entry) => subjectOutside(options, areaId, String(entry))))
    await store.inArea(areaId, async (tx) => {
      const row = (await holdKept(tx, { package: of, workflow, name, keys: keysOf(sealer, place, whose), tryCase: null }, { id: newKeptId(), at, until }))!
      if (value !== null) await changeKept(tx, row, { does: 'set', value, before: null, after: value, by: { person: 'test', reason: 'It stands in the test.' }, at, until })
      for (const subject of subjects) await putKeptEntry(tx, row.id, digestsOf(sealer, place, subject)[0]!, { at, until, runId: null, requestKey: null })
    }, 'kept.fill')
  }
}

/** What there is under these names, and what the runs have changed that nobody names. */
export interface KeptAtTheEnd {
  /** In the order of the question. `has`: whether each entry stands in it. */
  asked: Array<{ value: Json; has: boolean[] }>
  others: Array<{ workflow: string; name: string }>
}

export type AskedKept = NamedKept & { is: KeptValue; entries: readonly Json[] }

export async function keptAtTheEnd(options: KeptValuesOptions, areaId: string, questions: readonly AskedKept[]): Promise<KeptAtTheEnd> {
  const { store, clock, keys } = options
  const sealer = createSealer(keys)
  const ready = await Promise.all(questions.map(async ({ key, entries, is, ...names }) => ({
    ...names, is, entries,
    keys: keysOf(sealer, { areaId, ...names }, key === null ? null : await subjectOutside(options, areaId, key)),
    digests: is.entries ? await Promise.all(entries.map(async (entry) => digestsOf(sealer, { areaId, ...names }, await subjectOutside(options, areaId, String(entry))))) : [],
  })))
  return store.inArea(areaId, async (tx) => {
    const now = clock.now()
    const named = new Set<string>()
    const asked: KeptAtTheEnd['asked'] = []
    for (const { package: of, workflow, name, keys: whose, is, entries, digests } of ready) {
      const [row] = await findKept(tx, { package: of, workflow, tryCase: null }, [{ name, keys: whose }])
      if (row) named.add(row.id)
      const value = row && row.until > now ? row.value : null
      const has: boolean[] = []
      if (is.entries) for (const one of digests) has.push(row !== undefined && ((await findKeptEntry(tx, row.id, one))?.until ?? now) > now)
      else has.push(...entries.map((entry) => Array.isArray(value) && value.some((one) => isSameKept(one, entry))))
      asked.push({ value, has })
    }
    return { asked, others: (await listKeptOfRuns(tx)).filter(({ id }) => !named.has(id)).map(({ workflow, name }) => ({ workflow, name })) }
  }, 'kept.at_the_end')
}
