import { describe, expect, test } from 'bun:test'
import { History, sideBySide, type HistoryRecord } from '../history.ts'

const record = (id: number, name: string, p = '', value: number = id): HistoryRecord => ({ id, name, kept: { t: id, p, v: value } })
const failed = (id: number, name: string, p = ''): HistoryRecord => ({ id, name, kept: { t: id, p, error: { code: 'error', reason: 'no', attempts: 1 } } })
const names = (history: History, records: HistoryRecord[]) => records.filter((r) => history.find(r.name)).map((r) => r.name)

describe('the history of a run', () => {
  test('finds a step by its name, in whatever order the steps were kept', () => {
    const history = new History([record(2, 'step b'), record(0, 'step a'), record(5, 'step c')])
    expect(history.find('step a')).toEqual({ t: 0, p: '', v: 0 })
    expect(history.find('step c')).toEqual({ t: 5, p: '', v: 5 })
    expect(history.find('step d')).toBeUndefined()
  })

  test('gives new steps the numbers after the last one, also when numbers are missing', () => {
    expect(new History([]).nextId).toBe(0)
    expect(new History([record(0, 'a'), record(7, 'b')]).nextId).toBe(8)
  })

  test('branches of one `all` are side by side, everything else is one after the other', () => {
    expect(sideBySide('/0.1', '/0.2')).toBe(true)
    expect(sideBySide('/0.1/0.3', '/0.2')).toBe(true)
    expect(sideBySide('/0.1/0.3', '/0.1/0.4/2.2')).toBe(true)
    expect(sideBySide('/0.1', '/0.1')).toBe(false)
    expect(sideBySide('', '/0.1')).toBe(false)
    expect(sideBySide('/0.1', '/1.2')).toBe(false)
    expect(sideBySide('/0.1/0.3', '/0.1')).toBe(false)
    // the eleventh branch is not the first
    expect(sideBySide('/0.1', '/0.11')).toBe(true)
  })

  test('a step that a person lets run again takes back what came after it, and leaves the other branches', () => {
    const records = [record(0, 'before'), failed(3, 'step book', '/0.1'), record(1, 'other', '/0.0'), record(4, 'other later', '/0.0'), record(5, 'same branch', '/0.1'), record(6, 'apologize')]
    const history = new History(records, [{ stepKey: 'book', firstRecord: 3, lastRecord: 6, by: 'Ada', reason: null }])
    expect(names(history, records)).toEqual(['before', 'other', 'other later'])
    expect(history.nextId).toBe(7)
  })

  test('what came after that is kept: the step ran again, and the run was stopped once more', () => {
    const records = [failed(0, 'step book'), record(1, 'apologize'), record(2, 'step book', '', 42), record(3, 'after')]
    const history = new History(records, [{ stepKey: 'book', firstRecord: 0, lastRecord: 1, by: 'Ada', reason: null }])
    expect(history.find('step book')).toMatchObject({ v: 42 })
    expect(names(history, records)).toEqual(['step book', 'step book', 'after'])
  })

  test('what was done because of a failure is undone, until it was done anew under the same name', () => {
    const records = [failed(0, 'step book'), record(1, 'step tell'), failed(2, 'step mail'), record(3, 'step book@failed')]
    const retry = { stepKey: 'book', firstRecord: 0, lastRecord: 3, by: 'Ada', reason: null }
    const history = new History(records, [retry])
    expect(['book', 'tell', 'mail', 'book@failed', 'other'].filter((key) => history.isUndone(`step ${key}`))).toEqual(['tell', 'book@failed'])
    // an older version of the interpreter did that, and the run is still open
    const older = new History([...records, failed(4, 'step book'), record(5, 'step tell', '', 42)], [retry])
    expect(older.isUndone('step tell')).toBe(false)
    expect(older.find('step tell')).toMatchObject({ v: 42 })
  })
})
