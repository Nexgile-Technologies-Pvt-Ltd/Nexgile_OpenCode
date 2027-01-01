/** Code of one repository that nothing uses, as platform-api gets it (DBR-8). */
import { expect, it } from 'bun:test'
import type { GraphManifest, UnusedCode } from '@nexgile/code-graph'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { answerCodeUnused } from '../unused.ts'

const manifest = { engineId: 'e', root: '/r', commit: 'c1', file: 'graph-1.db', bytes: 1, files: 2, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 } satisfies GraphManifest
const thing = { name: 'old', what: 'function', sort: null, file: 'src/a.ts', line: 4, in: null }
const FOUND = {
  found: [{ ...thing, lines: 3, why: 'nothing_uses', by: null, whole: false }], foundTotal: 1,
  named: [{ ...thing, name: 'byName', at: { file: 'jobs.sql', line: 1 } }], namedTotal: 1,
  startable: [{ ...thing, name: 'GET /orders', what: 'route', sort: 'route', used: false, runs: { name: 'orders', file: 'src/a.ts', line: 9 }, service: '' }], startableTotal: 1, files: 2, cut: false,
} satisfies UnusedCode

it('asks with the hidden files left out, and answers the code with the graph it comes from', async () => {
  const asked: Array<{ tool: string; args: Record<string, unknown> }> = []
  const ask = async (reply: CodeGraphReply | null, request: { forReview?: true } = {}) => {
    const access = {
      graphs: {
        status: () => ({ manifest }),
        files: async () => ['src/a.ts', '.env'],
        ask: async (_root: unknown, _from: string, tool: string, args: Record<string, unknown>) => {
          asked.push({ tool, args })
          return reply ?? { state: 'answered', text: JSON.stringify({ ...FOUND, more: 'of nothing' }), manifest, updating: false }
        },
      } as unknown as CodeGraphs,
      locate: () => ({ root: { path: '/index/shop', commit: 'c2' }, view: '/nowhere/acme/shop' }),
    } as CodeGraphAccess
    return await answerCodeUnused(access, { request: { repository: 'acme/shop', ...request }, folder: '/nowhere', workspaceRootPath: '/nowhere' })
  }
  expect(await ask(null)).toEqual({ state: 'answered', graph: { commit: 'c1', builtAt: 1_000, files: 2, newer: true }, ...FOUND })
  expect(asked).toEqual([{ tool: 'unused', args: { hidden: [1] } }])
  // SCN-5: who looks at each piece afterwards gets the less sure ones too, and not the answer of a look for Specs
  await ask(null, { forReview: true })
  expect(asked[1]).toEqual({ tool: 'unused', args: { forReview: true, hidden: [1] } })
  expect(await ask({ state: 'failed', code: 'too_large' })).toEqual({ state: 'failed', code: 'too_large' })
  expect(await ask({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
})

/** A repository of thousands of files: the look takes longer than a caller waits. */
function slow() {
  const looks: Array<(reply: CodeGraphReply) => void> = []
  const access = {
    graphs: {
      status: () => ({ manifest }),
      files: async () => ['src/a.ts'],
      ask: () => new Promise<CodeGraphReply>(resolve => looks.push(resolve)),
    } as unknown as CodeGraphs,
    locate: () => ({ root: { path: '/index/shop', commit: 'c1' }, view: '/nowhere/acme/shop' }),
  } as CodeGraphAccess
  const ask = () => answerCodeUnused(access, { request: { repository: 'acme/shop' }, folder: '/nowhere', workspaceRootPath: '/nowhere' }, { waitMs: 20, keptMs: 10_000, sharedMs: 60 })
  return { looks, ask }
}

it('says that a long look goes on, and answers whoever asks again from that same look', async () => {
  const { looks, ask } = slow()
  const looking = { state: 'building', phase: 'looking', current: 0, total: 0 } as const
  expect(await ask()).toEqual(looking)
  expect(await Promise.all([ask(), ask()])).toEqual([looking, looking])
  expect(looks).toHaveLength(1)
  looks[0]!({ state: 'answered', text: JSON.stringify(FOUND), manifest, updating: false })
  expect((await ask()).state).toBe('answered')
  expect((await ask()).state).toBe('answered')
  expect(looks).toHaveLength(1)
  // Once it was told, it is looked at anew
  await Bun.sleep(80)
  expect(await ask()).toEqual(looking)
  expect(looks).toHaveLength(2)
})

it('tells who asks again that a long look failed, instead of starting it over', async () => {
  const { looks, ask } = slow()
  expect((await ask()).state).toBe('building')
  looks[0]!({ state: 'error', code: 'timeout' })
  expect(await ask()).toEqual({ state: 'error', code: 'timeout' })
  expect(looks).toHaveLength(1)
})
