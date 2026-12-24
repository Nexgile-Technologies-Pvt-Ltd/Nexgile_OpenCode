/** What people get for a question about uses: hidden files go to the engine's process as positions, pages in reading order, and no graph is an answer. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GraphManifest, UsesOfThing } from '@nexgile/code-graph'
import type { CodeUse } from '@nexgile/shared/protocol'
import type { CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { answerCodeUses, pageOf } from '../uses.ts'

const FILES = ['db/pay.sql', 'secrets/key.sql', 'src/a.ts', '.env', 'src/b.ts']
const manifest = (file = 'graph-1.db', commit: string | null = 'c1') => ({ engineId: 'e', root: '/r', commit, file, bytes: 1, files: 5, symbols: 9, links: 9, builtAt: 1_000, checkedAt: 2_000 }) satisfies GraphManifest
const use = (over: Partial<CodeUse>): CodeUse => ({ name: 'x', what: 'function', file: 'src/a.ts', line: 1, how: 'reads', steps: 1, through: null, in: null, test: false, ...over })
const FOUND: UsesOfThing = {
  name: 'employees', target: { match: 'db/pay.sql:1', name: 'employees', what: 'table', file: 'db/pay.sql', line: 1, in: null, places: 1 }, column: null, matches: [], matchesTotal: 1, similar: [], more: false,
  rows: [use({ name: 'load' }), use({ name: 'save', how: 'writes', file: 'src/b.ts' })],
  maybe: [],
}

describe('a question about uses', () => {
  let folder: string
  let view: string
  const asked: Array<{ tool: string; args: Record<string, unknown>; view: string; waitMs?: number }> = []

  /** The graphs of one repository; each `ask` takes the next reply. */
  const access = (replies: CodeGraphReply[], status: Array<GraphManifest | null>, commit = 'c1'): CodeGraphAccess => ({
    graphs: {
      status: () => ({ manifest: status.length > 1 ? status.shift()! : status[0]! }),
      files: async () => FILES,
      ask: async (_root: unknown, from: string, tool: string, args: Record<string, unknown>, options: { waitMs?: number }) => {
        asked.push({ tool, args, view: from, ...options })
        return replies.length > 1 ? replies.shift()! : replies[0]!
      },
    } as unknown as CodeGraphs,
    locate: () => ({ root: { path: '/index/shop', commit }, view }),
  })
  const question = (request = {}) => ({ request: { repository: 'acme/shop', symbol: 'employees', steps: 3, tests: true, offset: 0, limit: 200, ...request }, folder, workspaceRootPath: folder })
  const answered = (file?: string): CodeGraphReply => ({ state: 'answered', text: JSON.stringify(FOUND), manifest: manifest(file), updating: false })

  beforeAll(() => {
    folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-uses-')))
    view = join(folder, 'acme', 'shop')
    mkdirSync(view, { recursive: true })
    writeFileSync(join(view, '.nexgileignore'), 'secrets/\n')
  })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  it('asks the engine\'s process with the hidden files left out, and says of which commit the answer is', async () => {
    asked.length = 0
    const answer = await answerCodeUses(access([answered()], [manifest()]), question({ match: 'db/pay.sql:1', column: 'salary', steps: 2 }))
    // `.nexgileignore` of the repository, and a file that may hold secrets
    expect(asked).toEqual([{ tool: 'uses', view: '/index/shop', waitMs: 1_000, args: { symbol: 'employees', steps: 2, match: 'db/pay.sql:1', column: 'salary', hidden: [1, 3] } }])
    expect(answer).toMatchObject({ state: 'answered', graph: { commit: 'c1', builtAt: 1_000, files: 5, newer: false }, target: { name: 'employees' }, total: 2, counts: { writes: 1, reads: 1, calls: 0, runs: 0, uses: 0 }, inTests: 0 })
    expect(answer.state === 'answered' && answer.uses.map(row => row.name)).toEqual(['save', 'load'])
    expect(answer).not.toHaveProperty('rows')
  })

  it('hands on what may use it as well: the first 50, by the same filters', async () => {
    const maybe = [...Array.from({ length: 60 }, (_, at) => use({ name: `m${at}`, how: 'calls' })), use({ name: 't', how: 'calls', file: 'src/a.test.ts', test: true })]
    const ask = async (request = {}) => {
      const answer = await answerCodeUses(access([{ ...answered(), text: JSON.stringify({ ...FOUND, maybe }) } as CodeGraphReply], [manifest()]), question(request))
      return answer.state === 'answered' ? `${answer.maybe.uses.length} of ${answer.maybe.total}, ${answer.total} sure` : answer.state
    }
    expect(await ask()).toBe('50 of 61, 2 sure')
    expect(await ask({ tests: false, kind: 'calls' })).toBe('50 of 60, 0 sure')
    expect(await ask({ kind: 'reads' })).toBe('0 of 0, 1 sure')
  })

  it('says when the code is newer than the graph', async () => {
    expect(await answerCodeUses(access([answered()], [manifest()], 'c2'), question())).toMatchObject({ graph: { commit: 'c1', newer: true } })
  })

  it('asks again when a newer graph came between, whose hidden files it had not looked up', async () => {
    asked.length = 0
    expect(await answerCodeUses(access([answered('graph-2.db')], [manifest(), manifest('graph-2.db')]), question())).toMatchObject({ state: 'answered' })
    expect(asked).toHaveLength(2)
    // and never answers from one it could not check
    expect(await answerCodeUses(access([answered('graph-3.db')], [manifest()]), question())).toEqual({ state: 'error', code: 'engine_error' })
    expect(await answerCodeUses(access([answered()], [null]), question())).toEqual({ state: 'error', code: 'engine_error' })
  })

  it('answers a missing graph with its reason', async () => {
    const reply = async (r: CodeGraphReply) => await answerCodeUses(access([r], [null]), question())
    expect(await reply({ state: 'building', progress: { phase: 'parsing', current: 5, total: 90 } })).toEqual({ state: 'building', phase: 'parsing', current: 5, total: 90 })
    expect(await reply({ state: 'failed', code: 'memory' })).toEqual({ state: 'failed', code: 'memory' })
    expect(await reply({ state: 'failed', code: 'not_started' })).toEqual({ state: 'failed', code: 'not_available' })
    expect(await reply({ state: 'failed', code: 'bad_request' })).toEqual({ state: 'failed', code: 'engine_error' })
    expect(await reply({ state: 'error', code: 'timeout' })).toEqual({ state: 'error', code: 'timeout' })
    expect(await answerCodeUses({ ...access([answered()], [manifest()]), locate: () => 'preparing' }, question())).toEqual({ state: 'building', phase: 'waiting', current: 0, total: 0 })
    expect(await answerCodeUses({ ...access([answered()], [manifest()]), locate: () => null }, question())).toEqual({ state: 'failed', code: 'not_available' })
    // its clone failed: waiting brings nothing
    expect(await answerCodeUses({ ...access([answered()], [manifest()]), locate: () => 'fetch_failed' }, question())).toEqual({ state: 'failed', code: 'fetch_failed' })
  })
})

describe('a page of uses', () => {
  const rows = [
    use({ name: 'c', how: 'calls', file: 'src/z.ts', line: 4 }), use({ name: 'r2', file: 'src/b.ts', line: 9 }), use({ name: 'r1', file: 'src/b.ts', line: 2 }), use({ name: 'r3', file: 'src/deep/a.ts' }),
    use({ name: 'r0', file: 'top.sql' }), use({ name: 't', file: 'src/a.test.ts', test: true }), use({ name: 'w', how: 'writes', file: 'z/z.ts' }),
  ]
  const page = (request = {}) => pageOf(rows, { tests: true, offset: 0, limit: 200, ...request })
  const names = (request = {}) => page(request).uses.map(row => row.name).join(' ')

  it('goes by kind, then folder, file and line', () => {
    expect(names()).toBe('w r0 t r1 r2 r3 c')
    expect(names({ offset: 2, limit: 3 })).toBe('t r1 r2')
    expect(names({ offset: 50 })).toBe('')
  })

  it('has what names the thing itself on the first page, however far down the folders it is', () => {
    const far = Array.from({ length: 300 }, (_, i) => use({ name: `far${i}`, how: 'calls', file: `contrib/a${i}.py`, steps: 2 + (i % 4), through: 'run' }))
    const near = [use({ name: 'n1', how: 'calls', file: 'st2common/z.py', steps: 1 }), use({ name: 'n2', how: 'uses', file: 'st2web/z.py', steps: 1 })]
    const first = pageOf([...far, ...near], { tests: true, offset: 0, limit: 200 }).uses
    expect(first.slice(0, 2).map(row => row.name)).toEqual(['n1', 'n2'])
    expect(first.map(row => row.steps)).toEqual([...first.map(row => row.steps)].sort((a, b) => a - b))
  })

  it('counts what the filters leave, and the tests in any case', () => {
    expect(page()).toMatchObject({ total: 7, inTests: 1, counts: { writes: 1, reads: 5, calls: 1, runs: 0, uses: 0 } })
    expect(page({ tests: false })).toMatchObject({ total: 6, inTests: 1, counts: { writes: 1, reads: 4, calls: 1, runs: 0, uses: 0 } })
    expect(names({ kind: 'reads', tests: false })).toBe('r0 r1 r2 r3')
    expect(page({ kind: 'reads' })).toMatchObject({ total: 5, counts: { writes: 1, reads: 5 } })
  })
})
