/** The documents given with the first sentence of a spec (docs/cloud/home.md, "What is there already?"). */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_FILES_AT_ONCE, type KnowledgeFile } from '@nexgile/platform-client'
import { AddingServer, offline } from '../../knowledge/__tests__/fixtures/adding-server'
import { addDocuments, placesRead, readDocuments, READ_WAIT_MS, type DocumentDeps } from '../documents'

const doc = (name: string, text = 'words') => new File([text], name, { lastModified: 1 })
const scope = { orgId: 'o1', projectId: 'p1' }

describe('addDocuments', () => {
  test('takes what can be read, each file once, and says why another is left out', () => {
    const first = addDocuments([], [doc('rules.docx'), doc('basket.pdf')])
    expect([first.files.map(file => file.name), first.problem]).toEqual([['rules.docx', 'basket.pdf'], null])
    const again = addDocuments(first.files, [doc('rules.docx'), doc('empty.md', ''), doc('notes.md')])
    expect(again.files.map(file => file.name)).toEqual(['rules.docx', 'basket.pdf', 'notes.md'])
    expect(again.problem).toMatchObject({ key: 'specs.knowledge.pick.empty', values: { name: 'empty.md' } })
    expect(addDocuments([], [doc('setup.exe')])).toMatchObject({ files: [], problem: { key: 'specs.knowledge.pick.type', values: { name: 'setup.exe' } } })
  })
  test('too many are refused together, and what was there stays', () => {
    const files = Array.from({ length: KNOWLEDGE_FILES_AT_ONCE }, (_, index) => doc(`${index}.md`))
    expect(addDocuments(files, [doc('one-more.md')])).toEqual({ files, problem: { key: 'specs.knowledge.pick.count', values: { max: KNOWLEDGE_FILES_AT_ONCE } } })
  })
})

/** A platform whose files are read after `looks` looks at them, or end in another state. */
function platform(states: Record<string, { looks: number; end: KnowledgeFile['status'] }> = {}) {
  const server = new AddingServer()
  let looks = 0
  server.before = what => {
    if (!what.endsWith('.added')) return
    looks++
    if (looks === 1) throw offline()
    for (const { file } of server.stored) if (file.status === 'processing' && looks > (states[file.name]?.looks ?? 1)) file.status = states[file.name]?.end ?? 'ready'
  }
  const deps = { ...server.deps, hash: async (file: { name?: string }) => file.name!, put: async () => {}, client: server.client, most: { read: 200, away: 40 } } as unknown as DocumentDeps
  // these are real files: their bytes arrive as soon as they are sent
  deps.put = async url => { for (const one of server.stored) for (const version of one.versions) if (url.endsWith(`/${version.objectId}`)) version.arrived = true }
  return { deps, server }
}

describe('readDocuments', () => {
  test('waits until every file is read, also when one look gets no answer, and says how many are', async () => {
    const { deps } = platform({ 'a.md': { looks: 2, end: 'ready' }, 'b.md': { looks: 4, end: 'ready' } })
    const seen: number[] = []
    const read = await readDocuments(deps, scope, [doc('a.md'), doc('b.md')], now => seen.push(now))
    expect(read.ready.map(file => file.name)).toEqual(['a.md', 'b.md'])
    expect([read.late, read.unreadable]).toEqual([[], []])
    expect(seen).toEqual([1, 2])
  })
  test('a file with a secret or without words is named, and one that takes too long is not waited for', async () => {
    const { deps } = platform({ 'key.md': { looks: 1, end: 'refused' }, 'scan.pdf': { looks: 1, end: 'failed' }, 'long.pdf': { looks: Infinity, end: 'ready' }, 'good.md': { looks: 1, end: 'ready' } })
    const read = await readDocuments(deps, scope, ['key.md', 'scan.pdf', 'long.pdf', 'good.md'].map(name => doc(name)))
    expect(read.ready.map(file => file.name)).toEqual(['good.md'])
    expect(read.unreadable).toEqual(['key.md', 'scan.pdf'])
    expect(read.late).toEqual(['long.pdf'])
    // each of them is a file of the project, so the next page shows what became of it
    expect(read.files.map(file => file.name)).toEqual(['key.md', 'scan.pdf', 'long.pdf', 'good.md'])
    expect(read.refused).toEqual([])
  })
  test('a hundred documents go together, and are asked about with one question at a time', async () => {
    const { deps, server } = platform()
    const read = await readDocuments(deps, scope, Array.from({ length: 100 }, (_, index) => doc(`${index}.md`)))
    expect(read.ready).toHaveLength(100)
    expect(server.asked.filter(id => id.endsWith('.added')).length).toBeLessThan(10)
  })
  test('one that the platform refuses is named, those without room too, and the spec begins with the others', async () => {
    const { deps, server } = platform()
    server.maxBytes = 100
    server.room = 2
    const read = await readDocuments(deps, scope, [doc('large.md', 'x'.repeat(101)), doc('a.md'), doc('b.md'), doc('c.md')])
    expect(read.files.map(file => file.name)).toEqual(['a.md', 'b.md'])
    expect(read.refused).toEqual(['large.md', 'c.md'])
    expect(read.unreadable).toEqual(['large.md', 'c.md'])
  })
  test('without a connection for long the start ends with the reason, and pressing again sends nothing twice', async () => {
    const { deps, server } = platform()
    const before = server.before
    let isAway = false
    server.before = what => {
      if (what === 'objects.completeMany') isAway = true
      if (isAway) throw offline()
      before(what)
    }
    await expect(readDocuments(deps, scope, [doc('a.md'), doc('b.md')])).rejects.toMatchObject({ code: 'network' })
    server.before = before
    const read = await readDocuments(deps, scope, [doc('a.md'), doc('b.md')])
    expect(read.ready).toHaveLength(2)
    expect(server.stored).toHaveLength(2)
  })
})

test('placesRead: waits for the first copy of the places that were chosen, not for others, and not for ever', async () => {
  let time = 0
  let looks = 0
  const run = (finishedAt: string | null) => ({ run: { finishedAt } })
  const deps = (sources: () => unknown[]) => ({
    client: { async call() { looks++; return { sources: sources() } } } as never,
    sleep: async (ms: number) => { time += ms }, now: () => time,
  })
  const other = { id: 'other', sync: run(null) }
  await placesRead(deps(() => [other, { id: 's1', sync: looks < 2 ? { run: null } : run(looks < 4 ? null : '2027-01-01T00:00:00Z') }]), scope, ['s1'])
  expect(looks).toBe(4)
  await placesRead(deps(() => [{ id: 's1', sync: run(null) }]), scope, ['s1'])
  expect(time).toBeGreaterThanOrEqual(READ_WAIT_MS)
})
