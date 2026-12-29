import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/json.ts'
import type { SettingRow } from '../../store/index.ts'
import { type ChangesToRead, PartsSince } from '../since.ts'

/** The changes of an area, in memory, with pages of two. */
class Changes implements ChangesToRead {
  rows: SettingRow[] = []
  readonly asked: number[] = []
  isAway = false
  add(name: string, value: Json | null, by = 'ada'): Date {
    const at = new Date(Date.UTC(2026, 11, 1 + this.rows.length))
    this.rows.push({ number: this.rows.length + 1, name, value, by, at } as SettingRow)
    return at
  }
  numberOf = (): number => this.rows.length
  async changesAfter(_area: string, startsWith: string, after: number): Promise<{ rows: SettingRow[]; last: number | null }> {
    this.asked.push(after)
    await Promise.resolve()
    if (this.isAway) throw new Error('The database is away')
    const rows = this.rows.filter(({ name, number }) => name.startsWith(startsWith) && number > after).slice(0, 2)
    return { rows, last: rows.at(-1)?.number ?? null }
  }
}
const since = (changes: Changes) => new PartsSince({ changes, startsWith: 'models.', partsOf: (value) => (value as string[]).map(String) })
const datesOf = async (one: PartsSince, name = 'models.main') => Object.fromEntries([...((await one.of('finance')).get(name) ?? [])].map(([part, { at, by }]) => [part, [at.toISOString().slice(8, 10), by]]))

describe('since when a part of a value is as it is', () => {
  test('it keeps its date while other parts change, and gets a new one when it was away in between', async () => {
    const changes = new Changes()
    const one = since(changes)
    expect(await datesOf(one)).toEqual({})
    changes.add('models.main', ['a=1', 'b=1'])
    changes.add('models.main', ['a=1', 'b=2'], 'otto')
    changes.add('models.judge', ['a=1'], 'sue')
    changes.add('content', ['a=1'], 'sue')
    changes.add('models.main', ['a=1', 'b=2', 'c=1'])
    expect(await datesOf(one)).toEqual({ 'a=1': ['01', 'ada'], 'b=2': ['02', 'otto'], 'c=1': ['05', 'ada'] })
    expect(await datesOf(one, 'models.judge')).toEqual({ 'a=1': ['03', 'sue'] })
    changes.add('models.main', ['b=2'])
    changes.add('models.main', ['a=1', 'b=2'], 'otto')
    expect(await datesOf(one)).toEqual({ 'a=1': ['07', 'otto'], 'b=2': ['02', 'otto'] })
  })

  test('only what came with the first change after the file is marked so', async () => {
    const changes = new Changes()
    const one = since(changes)
    const marks = async () => Object.fromEntries([...((await one.of('finance')).get('models.main') ?? [])].map(([part, { isOfFirst }]) => [part, isOfFirst]))
    changes.add('models.main', ['a=1'])
    changes.add('models.main', ['a=1', 'b=1'])
    expect(await marks()).toEqual({ 'a=1': true, 'b=1': false })
    changes.add('models.main', null)
    expect(await marks()).toEqual({})
    changes.add('models.main', ['b=1'])
    expect(await marks()).toEqual({ 'b=1': true })
  })

  test('with `keeps`, what went stays before what is there now, the last one that went nearest to it, also after the file holds again', async () => {
    const changes = new Changes()
    const one = new PartsSince({ changes, startsWith: 'models.', partsOf: (value) => (value as string[]).map(String), keeps: true })
    const parts = async () => [...((await one.of('finance')).get('models.main') ?? []).keys()]
    changes.add('models.main', ['a=1', 'b=1'])
    changes.add('models.main', ['a=2', 'b=1'])
    expect(await parts()).toEqual(['a=1', 'a=2', 'b=1'])
    changes.add('models.main', ['a=1'])
    expect(await parts()).toEqual(['a=2', 'b=1', 'a=1'])
    changes.add('models.main', null)
    changes.add('models.judge', null)
    expect(await parts()).toEqual(['a=2', 'b=1', 'a=1'])
    changes.add('models.main', ['c=1'])
    expect(await parts()).toEqual(['a=2', 'b=1', 'a=1', 'c=1'])
  })

  test('what was read once is not read again, also when two ask at the same moment', async () => {
    const changes = new Changes()
    const one = since(changes)
    for (let at = 0; at < 5; at++) changes.add('models.main', [`a=${at}`])
    await Promise.all([one.of('finance'), one.of('finance'), one.of('finance')])
    expect(changes.asked).toEqual([0, 2, 4, 5])
    changes.add('models.main', ['a=4'])
    expect(await datesOf(one)).toEqual({ 'a=4': ['05', 'ada'] })
    expect(changes.asked.slice(4)).toEqual([5, 6])
    await one.of('finance')
    expect(changes.asked).toHaveLength(6)
  })

  test('a database that did not answer is asked again, and one that came back from a backup is read from its beginning', async () => {
    const changes = new Changes()
    const one = since(changes)
    changes.add('models.main', ['a=1'])
    changes.add('models.main', ['a=2'])
    changes.isAway = true
    await expect(one.of('finance')).rejects.toThrow('away')
    changes.isAway = false
    expect(await datesOf(one)).toEqual({ 'a=2': ['02', 'ada'] })
    changes.rows.pop()
    expect(await datesOf(one)).toEqual({ 'a=1': ['01', 'ada'] })
  })
})
