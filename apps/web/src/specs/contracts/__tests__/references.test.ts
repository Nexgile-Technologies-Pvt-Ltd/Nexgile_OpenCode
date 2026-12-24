/**
 * The other contracts of a project that a contract refers to (DSI-1): read when a task names them, each text once for
 * its revision, the list at most every 30 seconds, and never without an end.
 */
import { expect, test } from 'bun:test'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { createContractLibrary, LIBRARY_REFRESH_MS, MAX_REACHED_CHARS, MAX_REACHED_FILES, runWithReferences, TooManyReferences } from '../references'
import type { ContractClient } from '../worker-client'

interface Stored { id: string; specSlug: string; name: string; revision: number; text: string }

function project(items: Stored[]) {
  const calls: string[] = []
  let failing = false
  const api = {
    async call(route: string, input: { params: Record<string, string> }) {
      calls.push(route === 'specs.contracts.ofProject' ? 'list' : `read ${input.params.documentId}`)
      if (failing) throw new Error('offline')
      if (route === 'specs.contracts.ofProject') return { items }
      return { markdown: items.find((i) => i.id === input.params.documentId)!.text }
    },
  } as unknown as SpecsClient
  return { api, calls, fail: (on: boolean) => { failing = on } }
}

const stored = (id: string, extra: Partial<Stored> = {}): Stored => ({ id, specSlug: 'orders', name: `${id}.yaml`, revision: 1, text: `text of ${id}`, ...extra })
/** A client whose task misses what `missing` says of the files it has. */
const clientOf = (missing: (have: string[]) => string[]) => {
  const runs: string[][] = []
  return {
    runs,
    client: {
      async run(task: { others: Array<[string, string]> }) {
        const have = task.others.map(([path]) => path)
        runs.push(have)
        return { missing: missing(have) }
      },
      dispose() {},
    } as unknown as ContractClient,
  }
}
const TASK = { task: 'outline' as const, path: 'orders/api/orders.yaml', text: 'x', others: [] }

test('a text is read once for each revision, and the list again after 30 seconds or when told', async () => {
  const items = [stored('a'), stored('b')]
  const { api, calls } = project(items)
  let now = 0
  const library = createContractLibrary(api, 'o', 'p', () => now)
  expect(await library.read(['orders/api/a.yaml', 'orders/api/none.yaml'])).toEqual([['orders/api/a.yaml', 'text of a']])
  expect(await library.read(['orders/api/a.yaml'])).toHaveLength(1)
  expect(calls).toEqual(['list', 'read a'])
  // a new revision is seen when the list is read again
  items[0] = stored('a', { revision: 2, text: 'newer' })
  expect(await library.read(['orders/api/a.yaml'])).toEqual([['orders/api/a.yaml', 'text of a']])
  now += LIBRARY_REFRESH_MS
  expect(await library.read(['orders/api/a.yaml'])).toEqual([['orders/api/a.yaml', 'newer']])
  expect(calls).toEqual(['list', 'read a', 'list', 'read a'])
  library.forget()
  await library.read([])
  expect(calls.at(-1)).toBe('list')
})

test('a list that could not be read is asked for again at the next question', async () => {
  const { api, fail } = project([stored('a')])
  const library = createContractLibrary(api, 'o', 'p', () => 0)
  fail(true)
  await expect(library.read(['orders/api/a.yaml'])).rejects.toThrow('offline')
  fail(false)
  expect(await library.read(['orders/api/a.yaml'])).toHaveLength(1)
})

test('a task runs again with what it missed; a file the project lacks is asked for once', async () => {
  const { api } = project([stored('a'), stored('b', { specSlug: 'stock' })])
  const library = createContractLibrary(api, 'o', 'p')
  const { client, runs } = clientOf((have) => (have.length === 0 ? ['orders/api/a.yaml', 'orders/api/none.yaml'] : have.length === 1 ? ['orders/api/none.yaml', 'stock/api/b.yaml'] : ['orders/api/none.yaml']))
  const done = await runWithReferences(client, library, TASK)
  expect(runs).toEqual([[], ['orders/api/a.yaml'], ['orders/api/a.yaml', 'stock/api/b.yaml']])
  expect(done!.others.map(([path]) => path)).toEqual(['orders/api/a.yaml', 'stock/api/b.yaml'])
})

test('references to files the project does not have do not count: the check names them', async () => {
  const files = Array.from({ length: MAX_REACHED_FILES }, (_, i) => stored(`f${i}`))
  const { api } = project(files)
  const none = Array.from({ length: 80 }, (_, i) => `orders/api/paths/p${i}.yaml`)
  const { client } = clientOf((have) => [...none, ...files.map((_, i) => `orders/api/f${i}.yaml`).filter((path) => !have.includes(path))])
  expect((await runWithReferences(client, createContractLibrary(api, 'o', 'p'), TASK))!.others).toHaveLength(MAX_REACHED_FILES)
})

test('a task a newer one took the place of ends it', async () => {
  const { api } = project([])
  const client = { run: async () => undefined, dispose() {} } as unknown as ContractClient
  expect(await runWithReferences(client, createContractLibrary(api, 'o', 'p'), TASK)).toBeUndefined()
})

test('more than 50 files, or 20 MB of them, are not read on', async () => {
  const many = Array.from({ length: MAX_REACHED_FILES + 1 }, (_, i) => stored(`f${i}`))
  const chain = clientOf((have) => (have.length < many.length ? [`orders/api/f${have.length}.yaml`] : []))
  const files = project(many)
  await expect(runWithReferences(chain.client, createContractLibrary(files.api, 'o', 'p'), TASK)).rejects.toBeInstanceOf(TooManyReferences)
  expect(files.calls.filter((c) => c.startsWith('read'))).toHaveLength(MAX_REACHED_FILES)
  const big = project([stored('a', { text: 'x'.repeat(MAX_REACHED_CHARS / 2 + 1) }), stored('b', { text: 'x'.repeat(MAX_REACHED_CHARS / 2) })])
  const both = clientOf((have) => (have.length === 0 ? ['orders/api/a.yaml', 'orders/api/b.yaml'] : []))
  await expect(runWithReferences(both.client, createContractLibrary(big.api, 'o', 'p'), TASK)).rejects.toBeInstanceOf(TooManyReferences)
  expect(both.runs).toHaveLength(1)
})
