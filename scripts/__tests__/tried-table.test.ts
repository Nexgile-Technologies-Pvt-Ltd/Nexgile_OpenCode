/** The table in docs/agents/check-a-connection.md says what the reports of `connection:prove` say, and nothing else (RDY-4). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PROOF_KINDS, STEPS, TRIED, TRIED_WITH, triedOf, withTried } from '../../packages/agent-runtime/src/proof/index.ts'
import { systemsOf } from '../connection-prove/kinds/command.ts'
import { GUIDE, tableOf, withTable } from '../connection-prove/kinds/table.ts'

const guide = readFileSync(join(import.meta.dir, '../..', GUIDE), 'utf8')
const today = new Date().toISOString().slice(0, 10)

describe('what was tried how, when and with which version', () => {
  test('the table of the guide is made of what the program has written down: "bun run connection:table" writes it', () => {
    expect(guide).toBe(withTable(guide, TRIED))
  })
  test('each system of each kind has a line, and each was tried', () => {
    const rows = tableOf(TRIED).split('\n').slice(2)
    expect(rows).toHaveLength(PROOF_KINDS.flatMap(systemsOf).length)
    expect(rows.filter((row) => row.includes('nothing yet'))).toEqual([])
    for (const kind of PROOF_KINDS) for (const system of systemsOf(kind)) expect([kind, system, triedOf(kind, system)]).toEqual([kind, system, expect.anything()])
  })
  test('the list has nothing but systems that are there, days that have been, and steps', () => {
    for (const one of TRIED) {
      expect(systemsOf(one.kind)).toContain(one.system)
      expect(TRIED_WITH).toContain(one.with)
      expect(one.on <= today).toBe(true)
      expect(one.version === null || /^[\w.-]{1,40}$/.test(one.version)).toBe(true)
      for (const step of one.without) expect(STEPS[one.kind] as readonly string[]).toContain(step.split(' ')[0]!)
    }
    // one line for each, in the order in which the table has them
    expect(TRIED.reduce((all, one) => withTried(all, one), [] as typeof TRIED)).toEqual(TRIED)
  })
  test('a real account counts more than the program, and that more than our copy', () => {
    const one = { kind: 'index', system: 'qdrant', title: 'Qdrant', on: '2027-01-04', version: '1.12', works: 11, without: [] } as const
    const all = [{ ...one, with: 'made_up' }, { ...one, with: 'real_account' }, { ...one, with: 'program' }] as const
    expect(triedOf('index', 'qdrant', all as never)?.with).toBe('real_account')
    expect(tableOf(all as never)).toContain('| Qdrant | index | a real account | 4 January 2027 | 1.12 | 11 | 0 |')
  })
})
