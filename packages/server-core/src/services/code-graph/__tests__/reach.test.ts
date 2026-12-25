/** What the impact report of a spec gets from one repository: the rows in groups, nearest first, each group cut and counted whole. */
import { describe, expect, it } from 'bun:test'
import type { GraphManifest, ReachOfChange } from '@nexgile/code-graph'
import { CODE_REACH_LIMITS, type CodeReached } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { answerCodeReach, groupOf } from '../reach.ts'

const manifest = { engineId: 'e', root: '/r', commit: 'c1', file: 'graph-1.db', bytes: 1, files: 2, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 } satisfies GraphManifest
const row = (over: Partial<CodeReached>): CodeReached => ({ name: 'x', what: 'function', file: 'src/a.ts', line: 3, start: 1, end: 5, how: 'calls', steps: 1, through: null, in: null, test: false, print: 'p', from: [0], ...over })
const START = { state: 'found', things: [], thingsTotal: 0, column: null, matches: [], matchesTotal: 0, direct: 1, total: 2, tests: 1, testedBy: [], routes: [], risk: 'low', more: false } satisfies ReachOfChange['starts'][number]

describe('what a change reaches', () => {
  const asked: Array<{ tool: string; args: Record<string, unknown> }> = []
  const ask = async (reply: CodeGraphReply | Partial<ReachOfChange>) => {
    const access = {
      graphs: {
        status: () => ({ manifest }),
        files: async () => ['src/a.ts', '.env'],
        ask: async (_root: unknown, _from: string, tool: string, args: Record<string, unknown>) => {
          asked.push({ tool, args })
          return 'state' in reply ? reply : { state: 'answered', text: JSON.stringify({ starts: [START], rows: [], otherRoutes: [], more: false, ...reply }), manifest, updating: false }
        },
      } as unknown as CodeGraphs,
      locate: () => ({ root: { path: '/index/shop', commit: 'c2' }, view: '/nowhere/acme/shop' }),
    } as CodeGraphAccess
    return await answerCodeReach(access, { request: { repository: 'acme/shop', starts: [{ symbol: 'employees' }, { file: 'src/a.ts', from: 2 }] }, folder: '/nowhere', workspaceRootPath: '/nowhere' })
  }

  it('shows code and tests for three steps, routes and jobs for five', () => {
    const at = (what: string, steps: number, test = false) => groupOf({ what, steps, test })
    expect([at('function', 3), at('function', 4), at('route', 5), at('job', 4), at('step', 5), at('function', 1, true), at('route', 1, true), at('job', 5, true)]).toEqual(['code', null, 'routes', 'jobs', 'jobs', 'tests', 'tests', null])
  })

  it('asks once with all starts and the hidden files left out, and answers groups in a fixed order', async () => {
    asked.length = 0
    const rows = [
      row({ name: 'far', steps: 4 }), row({ name: 'GET /pay', what: 'route', steps: 4, file: 'src/server.ts', line: 9, start: 9, end: 9 }), row({ name: 'NIGHT', what: 'job', steps: 2 }), row({ name: 'pays', test: true, file: 'src/a.test.ts' }),
      row({ name: 'c2', steps: 2 }), row({ name: 'b1', file: 'src/b.ts', line: 1 }), row({ name: 'a9', line: 9 }), row({ name: 'a3' }), row({ name: 'w', how: 'writes', file: 'src/z.ts' }),
    ]
    const answer = await ask({ rows })
    expect(asked).toEqual([{ tool: 'reach', args: { starts: [{ symbol: 'employees' }, { file: 'src/a.ts', from: 2 }], steps: 5, testSteps: 3, hidden: [1] } }])
    if (answer.state !== 'answered') throw new Error(answer.state)
    expect(answer).toMatchObject({ graph: { commit: 'c1', files: 2, newer: true }, starts: [{ state: 'found', direct: 1, total: 2, tests: 1, risk: 'low' }], more: false })
    // For this process only
    for (const own of ['routes', 'testedBy']) expect(answer.starts[0]).not.toHaveProperty(own)
    expect(answer.groups.code.entries.map(entry => entry.name)).toEqual(['w', 'a3', 'a9', 'b1', 'c2'])
    expect(answer.groups).toMatchObject({ code: { total: 5 }, routes: { total: 1, entries: [{ name: 'GET /pay', steps: 4 }] }, jobs: { total: 1, entries: [{ name: 'NIGHT' }] }, tests: { total: 1, entries: [{ name: 'pays' }] } })
    // Where rules' evidence is looked for: no tests, nothing further than the report says
    expect(answer.places.map(place => `${place.file}:${place.start}-${place.end} ${place.steps}`)).toEqual(['src/z.ts:1-5 1', 'src/a.ts:1-5 1', 'src/a.ts:1-5 1', 'src/b.ts:1-5 1', 'src/a.ts:1-5 2', 'src/a.ts:1-5 2', 'src/server.ts:9-9 4'])
    // The order of the helper's rows changes nothing
    expect(await ask({ rows: [...rows].reverse() })).toEqual(answer)
  })

  it('cuts a group and counts all of it', async () => {
    const answer = await ask({ rows: Array.from({ length: 1_000 }, (_, index) => row({ name: `f${index}`, line: index + 1 })), more: true })
    if (answer.state !== 'answered') throw new Error(answer.state)
    expect(answer.groups.code.entries).toHaveLength(CODE_REACH_LIMITS.entries)
    expect(answer).toMatchObject({ groups: { code: { total: 1_000 } }, more: true })
    expect(answer.groups.code.entries.at(-1)!.name).toBe('f199')
    expect(answer.places).toHaveLength(1_000)
  })

  it('answers a missing graph with its reason', async () => {
    expect(await ask({ state: 'building', progress: { phase: 'parsing', current: 5, total: 90 } })).toEqual({ state: 'building', phase: 'parsing', current: 5, total: 90 })
    expect(await ask({ state: 'failed', code: 'memory' })).toEqual({ state: 'failed', code: 'memory' })
    expect(await ask({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
  })
})
