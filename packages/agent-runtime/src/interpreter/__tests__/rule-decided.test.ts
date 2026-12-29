/** What the record says about a table in which several rows fit: which rows, what each gave where the result does not show it, and no hidden value. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import { type CheckedRule, checkRule, evaluateRule } from '@nexgile/agent-spec/tables'
import type { Json, JsonObject, RunEvent } from '../../contracts/index.ts'
import { checkEvent } from '../../record/event-schemas.ts'
import { MemoryWorkflows } from '../../testing/index.ts'
import { personDecided, ruleDecidedBy } from '../rule-decided.ts'

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/delays')
const paths = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(FOLDER, path)).isFile())
const read = readPackage(new Map(paths.map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, path)))])))
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const pkg = read.package.model

const RUN = { id: 'run-1', caseId: 'case-1', startedAt: '2028-05-04T09:30:00Z', timeZone: 'Europe/Berlin' }
type Decided = Extract<RunEvent, { type: 'rule.decided' }>

function decided(id: string, input: JsonObject, hide?: <T extends Json>(value: T) => T): Decided {
  const checked = checkRule(pkg.rules[id]!).checked as CheckedRule
  const result = evaluateRule(checked, input, RUN)
  if (!result.ok) throw new Error(result.message)
  const event = ruleDecidedBy(checked, { step: 'decide', rule: id }, input, result, hide)
  expect(checkEvent(event)).toEqual(event)
  return event
}
const LATE = { days_late: 12, orders: 6, key_account: true }

describe('a table in which several rows fit', () => {
  test('of a sum, each row stands there with what it gave', () => {
    expect(decided('delay-points', LATE)).toEqual({
      type: 'rule.decided', v: 2, step: 'decide', rule: 'delay-points', by: 'table', person: null, row: null,
      rows: ['late', 'very-late', 'many-orders', 'key-account'], gives: [{ points: 10 }, { points: 30 }, { points: 20 }, { points: 25 }], input: LATE, output: { points: 85 },
    })
  })
  test('no row at all is an empty list, and not "nobody knows"', () => {
    expect(decided('delay-points', { days_late: 1, orders: 0, key_account: false })).toMatchObject({ v: 2, row: null, rows: [], gives: [], output: { points: 0 } })
  })
  test('of a list and of a number of rows, the result shows it, and the rows are only named', () => {
    expect(decided('delay-reasons', LATE)).toMatchObject({ v: 2, row: null, rows: ['very-late', 'key-account', 'many-orders'], gives: null })
    expect(decided('delay-signs', LATE)).toMatchObject({ v: 2, row: null, gives: null, output: { signs: 3 } })
  })
  test('of the most important one, that row decides, and those that it left behind stand beside it', () => {
    const { rows, row } = decided('delay-level', { points: 85, key_account: true }) as Extract<Decided, { v: 2 }>
    expect([row, rows[0], rows.length > 1]).toEqual([rows[0]!, rows[0]!, true])
  })
  test('what is hidden stays hidden also in what each row gave', () => {
    const hide = <T extends Json>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll('30', '"[number 1]"')) as T
    const event = decided('delay-points', LATE, hide) as Extract<Decided, { v: 2 }>
    expect(JSON.stringify([event.gives, event.output])).toBe('[[{"points":10},{"points":"[number 1]"},{"points":20},{"points":25}],{"points":85}]')
  })
})

test('a person who decides, and a table in which one row fits, are written as before', () => {
  expect(personDecided({ step: 'decide', rule: 'delay-points' }, 'lea', LATE, { points: 5 })).toEqual({ type: 'rule.decided', v: 1, step: 'decide', rule: 'delay-points', by: 'person', row: null, person: 'lea', input: LATE, output: { points: 5 } })
  const rule = { ...pkg.rules['delay-points']!, table: { fits: 'first' as const, rows: pkg.rules['delay-points']!.table!.rows } }
  const checked = checkRule(rule).checked as CheckedRule
  const result = evaluateRule(checked, LATE, RUN)
  if (!result.ok) throw new Error(result.message)
  expect(ruleDecidedBy(checked, { step: 'decide', rule: rule.id }, LATE, result)).toMatchObject({ v: 1, by: 'table', row: 'late', person: null })
})

test('the whole package runs, and its record holds the six tables', async () => {
  // the clock of the tests stands in 2027
  const inUse = Object.fromEntries(Object.entries(pkg.rules).map(([id, rule]) => [id, { ...rule, valid: { from: '2027-01-01', until: null } }]))
  const workflows = new MemoryWorkflows({ ...pkg, rules: inUse })
  const done = await workflows.run('late-delivery', { delivery: 'D-1', ...LATE })
  expect(done).toMatchObject({ result: 'done', output: { points: 85, level: 'now', credit: '75.00', currency: 'EUR', signs: 3 } })
  const events = workflows.record.of('run-late-delivery', 'rule.decided')
  expect(events.map(({ v, rule, row }) => [v, rule, row === null])).toEqual([[2, 'delay-points', true], [2, 'delay-level', false], [2, 'delay-reasons', true], [2, 'delay-people', true], [2, 'delay-credit', true], [2, 'delay-signs', true]])
})
