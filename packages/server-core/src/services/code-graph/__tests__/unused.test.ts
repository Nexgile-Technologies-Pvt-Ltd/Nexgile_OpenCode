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
  startable: [{ ...thing, name: 'GET /orders', what: 'route', sort: 'route', used: false, runs: { name: 'orders', file: 'src/a.ts', line: 9 } }], startableTotal: 1, files: 2, cut: false,
} satisfies UnusedCode

it('asks with the hidden files left out, and answers the code with the graph it comes from', async () => {
  const asked: Array<{ tool: string; args: Record<string, unknown> }> = []
  const ask = async (reply: CodeGraphReply | null) => {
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
    return await answerCodeUnused(access, { request: { repository: 'acme/shop' }, folder: '/nowhere', workspaceRootPath: '/nowhere' })
  }
  expect(await ask(null)).toEqual({ state: 'answered', graph: { commit: 'c1', builtAt: 1_000, files: 2, newer: true }, ...FOUND })
  expect(asked).toEqual([{ tool: 'unused', args: { hidden: [1] } }])
  expect(await ask({ state: 'failed', code: 'too_large' })).toEqual({ state: 'failed', code: 'too_large' })
  expect(await ask({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
})
