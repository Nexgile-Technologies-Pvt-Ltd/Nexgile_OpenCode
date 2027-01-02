/** #2562: what the small questions beside one may take of the calls of Salesforce, SAP, ServiceNow and Dynamics. */
import { describe, expect, test } from 'bun:test'
import { fewCalls } from '../few-calls.ts'

const AT = new Date('2027-01-02T12:00:00Z')
const row = (question = 20, day = 2_000, used = 0) => ({ id: 'crm', system: 'salesforce' as const, calls: { question, day, used, on: '2027-01-02' } })
const took = (calls: number | null, tables = 1, connectionId = 'crm') => ({ connectionId, calls, tables })

describe('the calls of small questions', () => {
  test('a database has none to count', async () => {
    const few = fewCalls([took(null)], AT)
    for (let n = 0; n < 50; n++) expect(await few.take({ id: 'crm', system: 'postgresql', calls: null }, 1)).not.toBeNull()
  })
  test('half of what one question may take, and as many for each as the question took', async () => {
    const few = fewCalls([took(4)], AT)
    const [one, two] = [await few.take(row(), 1), await few.take(row(), 1)]
    expect([one, two].every((each) => each !== null)).toBe(true)
    // two are left, and a third one waits for what the others give back
    const third = few.take(row(), 1)
    one!(4)
    two!(4)
    expect(await third).toBeNull()
  })
  test('what the others did not need is there for the next one', async () => {
    const few = fewCalls([took(4)], AT)
    const [one, two] = [await few.take(row(), 1), await few.take(row(), 1)]
    const waits = few.take(row(), 1)
    one!(1)
    const third = await waits
    expect(third).not.toBeNull()
    // one is left, and what nobody said it took is gone
    const fourth = few.take(row(), 1)
    two!(null)
    third!(4)
    expect(await fourth).toBeNull()
  })
  test('of a question over two tables, one that reads one of them takes half', async () => {
    const few = fewCalls([took(10, 2)], AT)
    const all = [await few.take(row(), 1), await few.take(row(), 1)]
    expect(all.every((each) => each !== null)).toBe(true)
    expect(await fewCalls([took(11, 1)], AT).take(row(), 1)).toBeNull()
    expect(await fewCalls([took(11, 1)], AT).take(row(40), 2)).not.toBeNull()
  })
  test('each connection has its own, and one that was not asked yet takes one call', async () => {
    const few = fewCalls([took(10), took(1, 1, 'erp')], AT)
    expect(await few.take(row(), 1)).not.toBeNull()
    expect(await few.take({ ...row(), id: 'erp' }, 1)).not.toBeNull()
    expect(await few.take({ ...row(), id: 'desk' }, 1)).not.toBeNull()
  })
  test('the last quarter of a day is for what people ask', async () => {
    expect(await fewCalls([took(2)], AT).take(row(20, 2_000, 1_488), 1)).not.toBeNull()
    expect(await fewCalls([took(2)], AT).take(row(20, 2_000, 1_489), 1)).toBeNull()
    // those of yesterday do not count
    expect(await fewCalls([took(2)], AT).take({ ...row(20, 2_000, 1_999), calls: { ...row().calls, used: 1_999, on: '2027-01-01' } }, 1)).not.toBeNull()
    expect(await fewCalls([took(1)], AT).take(row(1), 1)).toBeNull()
  })
})
