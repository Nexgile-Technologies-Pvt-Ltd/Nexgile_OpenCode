/** The documents given with the first sentence of a spec (docs/cloud/home.md, "What is there already?"). */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_FILES_PER_REQUEST } from '@nexgile/platform-client'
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
    const files = Array.from({ length: KNOWLEDGE_FILES_PER_REQUEST }, (_, index) => doc(`${index}.md`))
    expect(addDocuments(files, [doc('one-more.md')])).toEqual({ files, problem: { key: 'specs.knowledge.pick.count', values: { max: KNOWLEDGE_FILES_PER_REQUEST } } })
  })
})

/** A platform whose files are read after `looks` looks at them, or end in another state. */
function platform(states: Record<string, { looks: number; end: string }>) {
  let time = 0
  const looked = new Map<string, number>()
  const file = (id: string, status: string) => ({ id, name: id, status })
  const deps = {
    client: {
      async call(id: string, { body, params }: { body?: { files: Array<{ name: string }> }; params: { fileId?: string } }) {
        if (id === 'specs.knowledge.project.upload') return { files: body!.files.map(one => file(one.name, 'uploading')), uploads: body!.files.map(one => ({ fileId: one.name, objectId: one.name, url: 'https://store.test', headers: {} })) }
        if (id !== 'specs.knowledge.get') return {}
        const name = params.fileId!
        const looks = (looked.get(name) ?? 0) + 1
        looked.set(name, looks)
        if (looks === 1) throw new TypeError('network')
        return { file: file(name, looks > states[name]!.looks ? states[name]!.end : 'processing') }
      },
    },
    hash: async () => 'a'.repeat(64), put: async () => {},
    sleep: async (ms: number) => { time += ms }, now: () => time,
  } as unknown as DocumentDeps
  return { deps, time: () => time }
}

describe('readDocuments', () => {
  test('waits until every file is read, also when one look gets no answer, and says how many are', async () => {
    const { deps } = platform({ 'a.md': { looks: 1, end: 'ready' }, 'b.md': { looks: 3, end: 'ready' } })
    const seen: number[] = []
    const read = await readDocuments(deps, scope, [doc('a.md'), doc('b.md')], now => seen.push(now))
    expect(read.ready.map(file => file.id)).toEqual(['a.md', 'b.md'])
    expect([read.late, read.unreadable]).toEqual([[], []])
    expect(seen).toEqual([0, 1, 1, 2])
  })
  test('a file with a secret or without words is named, and one that takes too long is not waited for', async () => {
    const { deps, time } = platform({ 'key.md': { looks: 1, end: 'refused' }, 'scan.pdf': { looks: 1, end: 'failed' }, 'long.pdf': { looks: Infinity, end: 'ready' }, 'good.md': { looks: 1, end: 'ready' } })
    const read = await readDocuments(deps, scope, ['key.md', 'scan.pdf', 'long.pdf', 'good.md'].map(name => doc(name)))
    expect(read.ready.map(file => file.id)).toEqual(['good.md'])
    expect(read.unreadable).toEqual(['key.md', 'scan.pdf'])
    expect(read.late).toEqual(['long.pdf'])
    // each of them is a file of the project, so the next page shows what became of it
    expect(read.files.map(file => file.id)).toEqual(['key.md', 'scan.pdf', 'long.pdf', 'good.md'])
    expect(read.refused).toEqual([])
    expect(time()).toBeGreaterThanOrEqual(READ_WAIT_MS)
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
