/** Where one repository reads feature flags, as platform-api gets it (DBR-5). */
import { expect, it } from 'bun:test'
import type { FlagReads, GraphManifest } from '@nexgile/code-graph'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { answerCodeFlags } from '../flags.ts'

const manifest = { engineId: 'e', root: '/r', commit: 'c1', file: 'graph-1.db', bytes: 1, files: 2, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 } satisfies GraphManifest
const place = { name: 'total', file: 'src/a.ts', line: 4 }
const FOUND = {
  flags: [{ name: 'new-pricing', reads: 1, at: [{ ...place, through: 'newPricingOn' }], tests: 0, elsewhere: null, perhaps: 0 }],
  unknown: [{ name: 'beta', reads: 1, at: [place] }], unknownTotal: 1, unresolved: [{ ...place, pattern: 'pricing-…' }], unresolvedTotal: 1, readers: ['isOn'], cut: false,
} satisfies FlagReads

it('asks for the names with the hidden files left out, and answers the places with the graph they come from', async () => {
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
    return await answerCodeFlags(access, { request: { repository: 'acme/shop', names: ['new-pricing'] }, folder: '/nowhere', workspaceRootPath: '/nowhere' })
  }
  expect(await ask(null)).toEqual({ state: 'answered', graph: { commit: 'c1', builtAt: 1_000, files: 2, newer: true }, ...FOUND })
  expect(asked).toEqual([{ tool: 'flags', args: { names: ['new-pricing'], hidden: [1] } }])
  expect(await ask({ state: 'failed', code: 'too_large' })).toEqual({ state: 'failed', code: 'too_large' })
  expect(await ask({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
})
