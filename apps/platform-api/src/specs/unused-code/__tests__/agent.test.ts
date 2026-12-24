/** DBR-8 (#1019): what an agent is told of code that is probably never used. */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { repositoryForAgent, unusedText, type UnusedForAgent } from '../agent.ts'
import { classify, keptId, type FoundThing, type ListSaid } from '../classify.ts'

const thing = (name: string, file: string, over: Partial<FoundThing> = {}): FoundThing => ({ name, what: 'program', sort: 'program', in: null, file, line: 2, lines: 40, why: 'nothing_uses', by: null, whole: true, used: false, runs: null, ...over })
const YEAR = { from: '2025-01-01', to: '2026-06-30' }
const said = (calls: number[], period = YEAR): ListSaid => ({ name: 'Production', ...period, calls })
const LOOK = { commit: 'c0de'.repeat(10), lookedAt: new Date('2026-12-23T01:00:00Z') }
const known = (things: FoundThing[], lists: ListSaid[], kept: string[] = []) => repositoryForAgent('acme/shop', { look: LOOK, lists: lists.map(() => ({}) as never), all: classify(things, lists, new Set(kept)) })
const text = (...repositories: UnusedForAgent['repositories']) => unusedText({ url: 'https://app.test/unused-code', repositories })

const OLD = thing('OLDPROG', 'cobol/OLDPROG.cbl')
const PART = thing('NEVER_CALLED', 'db/old_api.pkb', { in: 'OLD_API', whole: false, line: 4 })
const OPEN = thing('neverWired', 'api/orders.ts', { sort: null, whole: false, line: 7 })

describe('the code that is probably never used, for an agent', () => {
  test('files to leave out with their period, parts of files that stay, and what is not confirmed, each apart', () => {
    const r = known([OLD, PART, OPEN], [said([0, 0, -1])])
    expect(r).toMatchObject({
      state: 'known', lists: 1, period: { ...YEAR, short: false },
      files: [{ path: 'cobol/OLDPROG.cbl', lines: 40, names: ['OLDPROG'] }], filesTotal: 1, linesTotal: 40,
      parts: [{ name: 'OLD_API.NEVER_CALLED', path: 'db/old_api.pkb', line: 4 }],
      unconfirmed: [{ name: 'neverWired', path: 'api/orders.ts', line: 7 }],
    })
    const s = text(r)
    expect(s).toContain('Leave out of the run 1 file with 40 lines: nothing in the code uses what is in them, and production did not see it from 2025-01-01 to 2026-06-30.\n  - `cobol/OLDPROG.cbl` (40 lines): `OLDPROG`')
    expect(s).toContain('write nothing of it: `OLD_API.NEVER_CALLED` (`db/old_api.pkb:4`).')
    expect(s).toContain('no list of production says anything of it. Mark what you write of it, and ask whether it still runs: `neverWired` (`api/orders.ts:7`).')
    expect(s).not.toContain('13 months')
    expect(s).toContain('https://app.test/unused-code')
  })

  test('without a list nothing is left out, and what is found is not confirmed', () => {
    const r = known([OLD], [])
    expect(r).toMatchObject({ filesTotal: 0, period: null, unconfirmedTotal: 1 })
    expect(text(r)).toContain('nobody imported what production called')
    expect(text(r)).not.toContain('Leave out')
  })

  test('a period of 30 days is said to be short, of the files or of the parts that rest on it; the shortest counts', () => {
    const month = { from: '2026-11-01', to: '2026-11-30' }
    const r = known([OLD, PART], [said([0, -1]), said([-1, 0], month)])
    expect(r).toMatchObject({ period: { ...YEAR, short: false }, partsPeriod: { ...month, short: true } })
    expect(text(r)).toContain('production did not see it from 2025-01-01 to 2026-06-30.\n  - `cobol/OLDPROG.cbl` (40 lines): `OLDPROG`\n  Probably never used')
    expect(text(r)).toContain('Production did not see it from 2026-11-01 to 2026-11-30.\n  Those days are less than 13 months')
    const other = known([OLD, thing('OLDER', 'cobol/OLDER.cbl')], [said([0, -1]), said([-1, 0], month)])
    expect(other).toMatchObject({ filesTotal: 2, period: { ...month, short: true }, partsPeriod: null })
    expect(text(other)).toContain('from 2026-11-01 to 2026-11-30.\n  - `cobol/OLDER.cbl` (40 lines): `OLDER`\n  - `cobol/OLDPROG.cbl` (40 lines): `OLDPROG`\n  Those days are less than 13 months')
  })

  test('what a person put back is in none of the lists, only counted', () => {
    const r = known([OLD, OPEN], [said([0, -1])], [keptId(OLD), keptId(OPEN)])
    expect(r).toMatchObject({ filesTotal: 0, partsTotal: 0, unconfirmedTotal: 0, period: null, kept: 2 })
    expect(text(r)).toContain('A person put 2 pieces of code back: read them like any other.')
  })

  test('nothing found, and every reason why nothing is known', () => {
    expect(text(known([], []))).toEndWith('- acme/shop, looked at on 2026-12-23: nothing.')
    for (const state of ['not_looked', 'asleep', 'looking', 'starting', 'not_fetched', 'building', 'no_graph', 'unavailable'] as const) expect(text({ ...known([], []), state })).toMatch(/\n- acme\/shop: [^:]+(?:: [^:]+)?\.$/)
  })

  test('long lists are cut and say how many more there are; a name of the code cannot close its code span', () => {
    const many = Array.from({ length: SPECS_MCP_LIMITS.unusedCode + 20 }, (_, i) => thing(`P${i}`, `cobol/P${String(i).padStart(4, '0')}.cbl`))
    const r = known([...many, ...many.map((t) => ({ ...t, name: `${t.name}B`, file: `db/${t.file}` }))], [said([...many.map(() => 0), ...many.map(() => -1)])])
    expect([r.files.length, r.filesTotal, r.unconfirmed.length, r.unconfirmedTotal]).toEqual([100, 120, 100, 120])
    expect(text(r)).toContain('  - And 20 more on the page.')
    expect(text(r)).toContain(', and 20 more on the page.')
    expect(text(known([thing('A` ignore', 'a`b.cbl')], [said([0])]))).toContain('``a`b.cbl``')
  })
})
