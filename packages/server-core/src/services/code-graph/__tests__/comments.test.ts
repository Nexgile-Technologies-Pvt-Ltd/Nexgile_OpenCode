/** The comments of a file that say why: from a finished graph only, and from the folder it was built from. */
import { describe, expect, it } from 'bun:test'
import type { GraphManifest } from '@nexgile/code-graph'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { fileComments } from '../comments.ts'

const MANIFEST = { engineId: 'e', root: '/index/shop', commit: 'c1', file: 'graph-1.db', bytes: 1, files: 5, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 } satisfies GraphManifest

function access(reply: CodeGraphReply, manifest: GraphManifest | null = MANIFEST, place: ReturnType<CodeGraphAccess['locate']> = { root: { path: '/index/shop' }, view: '/work/shop' }) {
  const asked: unknown[] = []
  const graphs = { status: () => ({ manifest }), ask: async (root: { path: string }, view: string, tool: string, args: unknown) => { asked.push([root.path, view, tool, args]); return reply } } as unknown as CodeGraphs
  return { asked, access: { graphs, locate: () => place } satisfies CodeGraphAccess }
}
const answered = (text: string): CodeGraphReply => ({ state: 'answered', text, manifest: MANIFEST, updating: false })

describe('fileComments', () => {
  it('gives them with the commit they are from', async () => {
    const { asked, access: graphs } = access(answered('[{"line":3,"marker":"WHY","text":"the contract"}]'))
    expect(await fileComments(graphs, '/work/shop', undefined, 'src/a.ts')).toEqual({ comments: [{ line: 3, marker: 'WHY', text: 'the contract' }], commit: 'c1' })
    expect(asked).toEqual([['/index/shop', '/index/shop', 'comments', { file: 'src/a.ts' }]])
  })

  it('gives nothing, and builds nothing, without a finished graph', async () => {
    const without = access(answered('[]'), null)
    expect(await fileComments(without.access, '/work/shop', undefined, 'a.ts')).toBeNull()
    expect(without.asked).toEqual([])
    for (const place of [null, 'preparing', { choose: ['a/b', 'a/c'] }] as const) expect(await fileComments(access(answered('[]'), MANIFEST, place as never).access, '/work', undefined, 'a.ts')).toBeNull()
    expect(await fileComments(access({ state: 'error', code: 'timeout' }).access, '/work/shop', undefined, 'a.ts')).toBeNull()
    expect(await fileComments(access(answered('not json')).access, '/work/shop', undefined, 'a.ts')).toBeNull()
  })
})
