/**
 * What workflows keep, for the people of an area (#2084): they look at it, put a wrong value right and delete one. The record of the area says
 * who did what to which value and why, and never the value.
 */
import { sizeOf } from '@nexgile/agent-spec/expr'
import { checkData, type DataProblem, type KeptValue, PACKAGE_LIMITS, plainData } from '@nexgile/agent-spec/schema'
import { HIDDEN, LONG, subjectOutside } from '../agent-memory/memory.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { Json } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  type AreaActor, type AreaTx, changeKept, deleteKept, dropKeptEntry, findKeptEntry, forgetHiddenValues, getKept, type KeptChange, type KeptRow, listKept, listKeptChanges, listKeptNames, type Titled,
} from '../store/index.ts'
import { fieldCode, type FieldCode } from '../triggers/field-code.ts'
import { digestsOf, keysOf, type KeptValuesOptions, shownValue } from './kept.ts'

/** Whose value it is. `hidden`: the area hides the key. `long`: only its digest is kept. */
export type ShownKey = { is: 'plain'; value: string } | { is: 'hidden' | 'long' }

export interface ShownKept {
  id: string
  package: string
  workflow: string
  name: string
  /** Null: all runs of the workflow share one value. */
  key: ShownKey | null
  /** Null: it is a long list, of which only digests are kept. */
  value: Json
  /** How many stand in the long list. Null: it is none. */
  entries: number | null
  version: number
  changedAt: Date
  until: Date
}

export interface KeptQuestion {
  /** Words that stand in the name, the workflow or the value, or the key as whoever knows it writes it. */
  text: string | null
  /** What has a title in which the words stand. */
  titled?: readonly Titled[]
  package: string | null
  workflow: string | null
  after: { changedAt: Date; id: string } | null
  limit: number
}

export interface KeptDeskOptions extends KeptValuesOptions {
  /** What the release in use says about this value, and its digest. Null: no workflow in use keeps it any more. */
  shapeOf(areaId: string, place: { package: string; workflow: string; name: string }): Promise<{ shape: KeptValue; release: string } | null>
}

/**
 * `changed`: a run or somebody else was faster. `gone`: it is not there any more. `unused`: no workflow in use keeps it, so nobody knows which
 * shape it needs. `hidden`, `harmful`, `marked`: it is nothing that is handed on to other runs. `wrong`: it does not have its shape.
 */
export interface KeptFault extends Pick<DataProblem, 'path' | 'message'> {
  /** `long_list`: it cannot be written. `kept_too_long`: it is more than a value may have. The others are those of a form. */
  code: FieldCode | 'long_list' | 'kept_too_long'
}
export type KeptDeed = 'done' | 'changed' | 'gone' | 'unused' | 'hidden' | 'harmful' | 'marked' | { wrong: KeptFault[] }

const shown = ({ id, package: name, workflow, name: of, key, value, entries, version, changedAt, until }: KeptRow): ShownKept => ({
  id, package: name, workflow, name: of, version, changedAt, until, value,
  key: key === '' ? null : key.startsWith(HIDDEN) ? { is: 'hidden' } : key.startsWith(LONG) ? { is: 'long' } : { is: 'plain', value: key },
  entries: value === null ? entries : null,
})

/** Everything that is wrong with a value that a person writes, each at its place. */
function faultsOf({ schema }: KeptValue, value: Json): KeptFault[] {
  const problems = checkData(schema!, value)
  if (problems.length > 0) return problems.map((problem) => ({ path: problem.path, message: problem.message, code: fieldCode(schema!, value, problem) }))
  const most = PACKAGE_LIMITS.keptText
  return sizeOf(value, most) > most ? [{ path: [], message: `has more than ${most.toLocaleString('en')} characters`, code: 'kept_too_long' }] : []
}

export class KeptDesk {
  private readonly sealer: Sealer

  constructor(private readonly options: KeptDeskOptions) {
    this.sealer = createSealer(options.keys)
  }

  /** One more than `limit` when there are more. `workflows`: all of the area that keep something. */
  async list(areaId: string, { text, ...question }: KeptQuestion): Promise<{ values: ShownKept[]; workflows: Array<{ package: string; workflow: string }> }> {
    const { store, clock } = this.options
    // the number of a customer that the area hides is found by its digest, and by nothing else
    const subject = text === null ? null : await subjectOutside(this.options, areaId, text)
    return store.inArea(areaId, async (tx) => {
      const names = await listKeptNames(tx, clock.now())
      const keys = subject?.isHidden ? names.flatMap((one) => keysOf(this.sealer, { areaId, ...one }, subject)) : []
      const rows = await listKept(tx, clock.now(), { ...question, text, keys, limit: question.limit + 1 })
      return { values: rows.map(shown), workflows: [...new Map(names.map(({ package: name, workflow }) => [`${name}/${workflow}`, { package: name, workflow }])).values()] }
    }, 'kept.list')
  }

  /** With who changed it, the newest first. `shape`: what the release in use says about it, or null. */
  async get(areaId: string, id: string): Promise<{ kept: ShownKept; changes: KeptChange[]; shape: KeptValue | null } | null> {
    const found = await this.options.store.inArea(areaId, async (tx) => {
      const row = await this.there(tx, id)
      return row && { kept: shown(row), changes: await listKeptChanges(tx, id) }
    }, 'kept.get')
    return found && { ...found, shape: (await this.options.shapeOf(areaId, found.kept))?.shape ?? null }
  }

  /** Whether this entry stands in a long list. */
  async has(areaId: string, id: string, entry: string): Promise<{ wasThere: boolean } | 'gone'> {
    const subject = await subjectOutside(this.options, areaId, await this.asInRuns(areaId, id, entry))
    return this.options.store.inArea(areaId, async (tx) => {
      const row = await this.there(tx, id)
      if (!row || row.value !== null) return 'gone'
      const found = await findKeptEntry(tx, id, digestsOf(this.sealer, { areaId, ...row }, subject))
      return { wasThere: found !== null && found.until > this.options.clock.now() }
    }, 'kept.has')
  }

  /** Writes another value. It holds as long as the one before was to hold. */
  async correct(areaId: string, id: string, version: number, { value: given, reason }: { value: Json; reason: string }, actor: AreaActor & { id: string }): Promise<KeptDeed> {
    const { store, clock, content } = this.options
    const seen = await store.inArea(areaId, (tx) => this.there(tx, id), 'kept.read')
    if (!seen) return 'gone'
    if (seen.value === null) return { wrong: [{ path: [], message: 'cannot be written: this is a long list, of which only digests are kept. Take an entry out of it instead', code: 'long_list' }] }
    const inUse = await this.options.shapeOf(areaId, seen)
    if (!inUse || inUse.shape.entries) return 'unused'
    const { shape, release } = inUse
    const value = plainData(shape.schema!, given)
    const faults = faultsOf(shape, value)
    if (faults.length > 0) return { wrong: faults }
    const caseId = `kept-${Bun.randomUUIDv7()}`
    let shown: Awaited<ReturnType<typeof shownValue>>
    try {
      shown = await shownValue(content, { areaId, caseId, release }, seen.name, value)
    } finally {
      // the check has kept what it hides for a case that is none
      await store.inArea(areaId, (tx) => forgetHiddenValues(tx, caseId), 'kept.forget')
    }
    if ('refused' in shown) return shown.refused === 'kept_shape' ? { wrong: [{ path: [], message: shown.says, code: 'not_possible' }] } : shown.refused === 'kept_harmful' ? 'harmful' : shown.refused === 'kept_marked' ? 'marked' : 'hidden'
    const after = shown.value
    // without signs that nobody sees it is another value
    const left = faultsOf(shape, after)
    if (left.length > 0) return { wrong: left }
    return this.change(areaId, id, version, 'kept.corrected', reason, actor, async (tx, row) => {
      const at = clock.now()
      await changeKept(tx, row, { does: 'set', value: after, before: row.value, after, by: { person: actor.id, reason }, at, until: new Date(at.getTime() + row.until.getTime() - row.changedAt.getTime()) })
      return {}
    })
  }

  /** Takes one entry out of a long list: the next run takes it as new. */
  async drop(areaId: string, id: string, { entry, reason }: { entry: string; reason: string }, actor: AreaActor & { id: string }): Promise<{ wasThere: boolean } | 'gone'> {
    const { store, clock } = this.options
    const subject = await subjectOutside(this.options, areaId, await this.asInRuns(areaId, id, entry))
    return store.inArea(areaId, async (tx) => {
      const row = await this.there(tx, id)
      if (!row || row.value !== null) return 'gone'
      const found = await findKeptEntry(tx, id, digestsOf(this.sealer, { areaId, ...row }, subject))
      if (!found) return { wasThere: false }
      await dropKeptEntry(tx, row, found.digest, { person: actor.id, reason }, clock.now())
      await this.say(tx, 'kept.entry_deleted', row, reason, actor)
      return { wasThere: found.until > clock.now() }
    }, 'kept.drop')
  }

  /** Deletes the value with its history. `version`: null for a long list, which grows while somebody looks at it. */
  delete(areaId: string, id: string, version: number | null, reason: string, actor: AreaActor): Promise<KeptDeed> {
    return this.change(areaId, id, version, 'kept.deleted', reason, actor, async (tx, row): Promise<{ [name: string]: Json }> => {
      await deleteKept(tx, id)
      return row.value === null ? { entries: row.entries } : {}
    })
  }

  /** An entry as a run writes it: an account number that somebody types in groups of four is the one that stands in the list without spaces. */
  private async asInRuns(areaId: string, id: string, entry: string): Promise<string> {
    const row = await this.options.store.inArea(areaId, (tx) => this.there(tx, id), 'kept.read')
    const shape = row && (await this.options.shapeOf(areaId, row))?.shape.entries
    return shape ? String(plainData(shape, entry)) : entry
  }

  /** The value as long as it holds, held until the end of the transaction. */
  private async there(tx: AreaTx, id: string): Promise<KeptRow | null> {
    const row = await getKept(tx, id)
    return row && row.until > this.options.clock.now() && (row.value !== null || row.entries > 0) ? row : null
  }

  private change(areaId: string, id: string, version: number | null, type: string, reason: string, actor: AreaActor, work: (tx: AreaTx, row: KeptRow) => Promise<{ [name: string]: Json }>): Promise<KeptDeed> {
    return this.options.store.inArea(areaId, async (tx): Promise<KeptDeed> => {
      // it is held until the end, so no run changes it in between
      const row = await this.there(tx, id)
      if (!row) return 'gone'
      if (version === null ? row.value !== null : row.version !== version) return 'changed'
      await this.say(tx, type, row, reason, actor, await work(tx, row))
      return 'done'
    }, type)
  }

  private async say(tx: AreaTx, type: string, { id, package: name, workflow, name: of }: KeptRow, reason: string, actor: AreaActor, more: { [name: string]: Json } = {}): Promise<void> {
    await addAreaEvent(tx, this.options.clock, { type, v: 1, actor, details: { kept: id, package: name, workflow, name: of, ...more, reason } })
  }
}
