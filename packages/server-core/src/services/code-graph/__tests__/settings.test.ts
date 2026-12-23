/** The tables of one repository that look like settings, as platform-api gets them (DBR-2). */
import { expect, it } from 'bun:test'
import type { GraphManifest, SettingTables } from '@nexgile/code-graph'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { answerCodeSettings } from '../settings.ts'

const manifest = { engineId: 'e', root: '/r', commit: 'c1', file: 'graph-1.db', bytes: 1, files: 2, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 } satisfies GraphManifest
const FOUND = { tables: 30, candidates: [{ name: 't_limits', why: ['never_written', 'name'], file: 'db/tables.sql', line: 4, columns: ['country', 'max_amount'], readers: 1, readBy: [{ name: 'may_order', file: 'src/a.sql', line: 3 }] }], more: 2 } satisfies SettingTables

it('asks with the hidden files left out, and answers the tables with the graph they come from', async () => {
  const asked: Array<{ tool: string; args: Record<string, unknown> }> = []
  const ask = async (reply: CodeGraphReply | null) => {
    const access = {
      graphs: {
        status: () => ({ manifest }),
        files: async () => ['src/a.sql', '.env'],
        ask: async (_root: unknown, _from: string, tool: string, args: Record<string, unknown>) => {
          asked.push({ tool, args })
          return reply ?? { state: 'answered', text: JSON.stringify(FOUND), manifest, updating: false }
        },
      } as unknown as CodeGraphs,
      locate: () => ({ root: { path: '/index/shop', commit: 'c2' }, view: '/nowhere/acme/shop' }),
    } as CodeGraphAccess
    return await answerCodeSettings(access, { request: { repository: 'acme/shop' }, folder: '/nowhere', workspaceRootPath: '/nowhere' })
  }
  expect(await ask(null)).toEqual({ state: 'answered', graph: { commit: 'c1', builtAt: 1_000, files: 2, newer: true }, ...FOUND })
  expect(asked).toEqual([{ tool: 'settings', args: { hidden: [1] } }])
  expect(await ask({ state: 'failed', code: 'memory' })).toEqual({ state: 'failed', code: 'memory' })
  expect(await ask({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
})
