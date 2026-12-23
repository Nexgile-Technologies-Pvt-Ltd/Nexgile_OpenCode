/** What a chat reads: only the arguments the tools name reach the engine, hidden files stay hidden, and no graph is no error. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODE_GRAPH_TOOLS, type GraphManifest } from '@nexgile/code-graph'
import { CODE_GRAPH_TOOL_NAMES } from '@nexgile/session-tools-core'
import { answerCodeGraph, engineArguments, type CodeGraphAccess } from '../answers.ts'
import type { CodeGraphReply, CodeGraphs } from '../code-graphs.ts'
import { withoutHiddenFiles } from '../hidden-files.ts'

/** The shapes of a real answer (CodeGraph 2.13.1), shortened. */
const EXPLORE = `**Flow (call path among the symbols you queried)**

1. place (src/order.ts:4)
   ↓ calls
2. sign (secrets/signing.ts:2)
   ↓ calls
3. charge (src/pay.ts:9)

> Full source for these symbols is below.
**Exploration: place sign charge**

Found 6 symbols across 3 files.

**Blast radius — what depends on these (update/verify before editing)**

- \`place\` (src/order.ts:4) — 2 callers in \`src/api.ts\`
- \`sign\` (secrets/signing.ts:2) — 1 caller in \`src/order.ts\`
- \`charge\` (src/pay.ts:9) — 1 caller in \`src/order.ts\`, \`secrets/signing.ts\`

**Source Code**

> The code below is the current on-disk source.

**\`src/order.ts\`** — place(function), sign(calls)

\`\`\`typescript
4	export function place() {
5	  // see secrets/signing.ts
6	  \`\`\`
7	}
\`\`\`

**\`secrets/signing.ts\`** — sign(function)

\`\`\`typescript
1	const KEY = 'top-secret'
2	export function sign() {}
\`\`\`

> Trimmed: 3 lines of KEY left out.

\`\`\`typescript
9	KEY again
\`\`\`

**\`src/pay.ts\`** — charge(function)

\`\`\`typescript
9	export function charge() {}
\`\`\`

**Not shown above — explore these names for their source**

- src/api.ts: route:3
- secrets/signing.ts: KEY:1

---
> Verbatim source for 3 files is included above.`

describe('leaving hidden files out of an answer', () => {
  it('drops the file\'s source, the items that name it and the call path through it, and keeps the rest', () => {
    const { text, left } = withoutHiddenFiles(EXPLORE, ['secrets/signing.ts', 'secrets/other.ts'])
    expect(left).toBe(1)
    expect(text).not.toContain('KEY')
    expect(text).not.toContain('top-secret')
    expect(text).not.toContain('2. sign')
    expect(text).not.toContain('1. place')
    // The file that mentions it keeps its own source, with the fence inside a comment
    expect(text).toContain('5\t  // see secrets/signing.ts\n6\t  ```\n7\t}\n```')
    expect(text).toContain('**`src/pay.ts`** — charge(function)\n\n```typescript\n9\texport function charge() {}\n```')
    expect(text).toContain('- `place` (src/order.ts:4)')
    expect(text).not.toContain('- `charge` (src/pay.ts:9)')
    expect(text).toContain('- src/api.ts: route:3')
    expect(text).toContain('> Verbatim source for 3 files is included above.')
  })
  it('leaves an answer as it is when it names none', () => {
    expect(withoutHiddenFiles(EXPLORE, ['src/private.ts', 'signing.ts', 'ecrets/signing.ts', 'secrets/signing.tsx'])).toEqual({ text: EXPLORE, left: 0 })
    expect(withoutHiddenFiles(EXPLORE, [])).toEqual({ text: EXPLORE, left: 0 })
  })
  it('works for the lists of the other tools, and for a path with spaces', () => {
    const list = '**Callers of charge (2)**\n\n- place (function) src/order.ts:4 [calls]\n- run (function) My App/private/run.ts:7 [calls]\n  registered at src/order.ts:1'
    expect(withoutHiddenFiles(list, ['My App/private/run.ts']).text).toBe('**Callers of charge (2)**\n\n- place (function) src/order.ts:4 [calls]')
  })
  it('closes what never closes: a cut answer drops to its end', () => {
    expect(withoutHiddenFiles('**`a.env.ts`** — x\n\n```ts\n1\tSECRET', ['a.env.ts']).text).not.toContain('SECRET')
  })
})

describe('the engine\'s arguments', () => {
  it('are only those the tools name, in range', () => {
    expect(engineArguments('nxgraph_explore', { query: ' a b ', maxFiles: 99, projectPath: '/etc', _cgExploreSession: {} })).toEqual({ query: 'a b', maxFiles: 20 })
    expect(engineArguments('nxgraph_callers', { symbol: 'x', file: null, limit: '7', offset: -4, projectPath: '/etc' })).toEqual({ symbol: 'x', limit: 7, offset: 0 })
    expect(engineArguments('nxgraph_impact', { symbol: 'x', file: 'a.ts', depth: 50, includeTests: false, summaryOnly: 'maybe' })).toEqual({ symbol: 'x', file: 'a.ts', depth: 5, includeTests: false })
    expect(engineArguments('nxgraph_explore', { query: 'q'.repeat(5000) })).toEqual({ query: 'q'.repeat(2000) })
  })
  it('say what is missing', () => {
    expect(engineArguments('nxgraph_explore', { query: '  ' })).toContain('`query`')
    expect(engineArguments('nxgraph_impact', { symbol: null })).toContain('`symbol`')
  })
  it('belong to the same tools on both sides', () => {
    expect([...CODE_GRAPH_TOOL_NAMES].sort()).toEqual([...CODE_GRAPH_TOOLS].sort())
  })
})

describe('an answer', () => {
  let dir: string
  const manifest = (patch: Partial<GraphManifest> = {}): GraphManifest => ({ engineId: 'e', root: dir, commit: null, file: 'g1.db', bytes: 1, files: 1234, symbols: 1, links: 1, builtAt: 0, checkedAt: 1000, ...patch })
  const access = (reply: CodeGraphReply, files: readonly string[] | null = ['src/order.ts', 'secrets/signing.ts', 'src/pay.ts', 'src/api.ts']): CodeGraphAccess => ({
    graphs: { ask: async () => reply, files: async () => files } as unknown as CodeGraphs,
    locate: () => ({ root: { path: dir }, view: dir }),
  })
  const ask = (from: CodeGraphAccess, folder = dir) => answerCodeGraph(from, { tool: 'nxgraph_explore', args: { query: 'place' }, folder, workspaceRootPath: join(dir, 'ws') }, 1000 + 5 * 60_000)

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'graph-answers-')))
    mkdirSync(join(dir, 'src'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('leaves out files that may hold secrets and says so, and what it is an answer about', async () => {
    const text = await ask(access({ state: 'answered', text: EXPLORE, manifest: manifest(), updating: true }))
    expect(text).not.toContain('top-secret')
    expect(text).toContain('export function charge()')
    expect(text).toEndWith('Code graph of 1,234 files, compared with the folder 5 minutes ago; a newer one is being built. Code written since is not in it: find that with search. 1 file left out: ignored for the agent, or may hold secrets.')
  })

  it('follows the ignore file, also when it changes', async () => {
    const reply = { state: 'answered' as const, text: EXPLORE, manifest: manifest({ commit: 'abcdef0123456789', file: 'g2.db' }), updating: false }
    writeFileSync(join(dir, '.nexgileignore'), 'src/pay.ts\n')
    const ignored = await ask(access(reply))
    expect(ignored).not.toContain('export function charge()')
    expect(ignored).toContain('2 files left out')
    expect(ignored).toContain('commit abcdef012345.')
    writeFileSync(join(dir, '.nexgileignore'), '# nothing now\n')
    expect(await ask(access(reply))).toContain('export function charge()')
  })

  it('says what paths are relative to when the chat works in a folder inside the repository', async () => {
    expect(await ask(access({ state: 'answered', text: 'x', manifest: manifest(), updating: false }), join(dir, 'src'))).toContain(`Paths are relative to ${dir}.`)
  })

  it('never gives an answer it could not check', async () => {
    const text = await ask(access({ state: 'answered', text: EXPLORE, manifest: manifest(), updating: false }, null))
    expect(text).toBe('The code graph did not answer. Use the search and read tools for this.')
  })

  it('follows the repository\'s ignore file for a chat that works above it', async () => {
    const shop = join(dir, 'acme', 'shop')
    mkdirSync(shop, { recursive: true })
    writeFileSync(join(shop, '.nexgileignore'), 'src/pay.ts\n')
    const above: CodeGraphAccess = { ...access({ state: 'answered', text: EXPLORE, manifest: manifest({ file: 'g3.db' }), updating: false }), locate: () => ({ root: { path: shop }, view: shop }) }
    const text = await ask(above)
    expect(text).not.toContain('export function charge()')
    expect(text).not.toContain('top-secret')
    expect(text).toContain(`Paths are relative to ${shop}.`)
  })

  it('leaves out what is outside the places a chat is kept to (RPO-7.2)', async () => {
    const reply: CodeGraphReply = { state: 'answered', text: EXPLORE, manifest: manifest({ file: 'g4.db' }), updating: false }
    const kept = (places: string[]) => answerCodeGraph(access(reply), { tool: 'nxgraph_explore', args: { query: 'place' }, folder: dir, workspaceRootPath: join(dir, 'ws'), only: { folder: dir, places, own: [] } }, 1000)
    const pay = await kept(['src/pay.ts'])
    expect(pay).toContain('export function charge()')
    expect(pay).not.toContain('src/order.ts')
    expect(pay).not.toContain('src/api.ts')
    expect(pay).toContain('left out: outside the places this work may read, ignored for the agent, or may hold secrets.')
    const order = await kept(['src/order.ts'])
    expect(order).not.toContain('export function charge()')
    expect(order).toContain('src/order.ts')
    // the same question of a chat that is not kept to places
    expect(await ask(access(reply))).toContain('export function charge()')
  })

  it('asks which repository is meant in a folder above several, and passes the answer on', async () => {
    const asked: Array<string | undefined> = []
    const several: CodeGraphAccess = { ...access({ state: 'failed', code: 'memory' }), locate: (_, repository) => { asked.push(repository); return { choose: ['acme/billing', 'acme/shop'] } } }
    expect(await ask(several)).toBe('This chat\'s folder holds several repositories, each with its own code graph. Ask again with `repository` set to one of them: acme/billing, acme/shop.')
    await answerCodeGraph(several, { tool: 'nxgraph_callers', args: { symbol: 'x', repository: ' acme/shop ' }, folder: dir, workspaceRootPath: dir })
    expect(asked).toEqual([undefined, 'acme/shop'])
  })

  it('says what to do without a graph', async () => {
    expect(await ask(access({ state: 'building', progress: { phase: 'parsing', current: 12, total: 90 } }))).toBe('The code graph of this repository is being built: 12 of 90 files read. Use the search and read tools for this. Ask again later in this chat.')
    expect(await ask(access({ state: 'failed', code: 'memory' }))).toContain('Do not ask again in this chat.')
    expect(await ask(access({ state: 'error', code: 'timeout' }))).toContain('did not answer in time')
    expect(await ask(access({ state: 'failed', code: 'memory' }), '')).toBe('This chat\'s folder has no code graph. Use the search and read tools for this.')
    expect(await ask({ ...access({ state: 'failed', code: 'memory' }), locate: () => null })).toContain('has no code graph')
  })
})
