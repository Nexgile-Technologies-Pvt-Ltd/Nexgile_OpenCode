/** Answers of Supermemory that its made-up one does not give by itself (REM-2). What a usual one does: `supermemory.integration.ts`. */
import { expect, test } from 'bun:test'
import { nameOfOwner } from '../owners.ts'
import { type OutsideEntry, ServiceProblem } from '../service.ts'
import { supermemory } from '../supermemory.ts'

const SPACE = 'nexgile-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
const MEMORY = 'memory-0199aaaa-bbbb-7ccc-8ddd-eeeeffff0000'
const never = new AbortController().signal
const ENTRY: OutsideEntry = { key: `${MEMORY}/1`, version: 1, about: 'customer:C-1', memory: MEMORY, package: 'letters', agent: 'writer', text: 'Wants letters in German.', at: new Date('2027-03-01'), until: new Date('2027-06-01') }

type Asked = { method: string; path: string; body: Record<string, unknown> }
function service(says: (asked: Asked) => { status?: number; json?: unknown }) {
  const asked: Asked[] = []
  const one = supermemory({
    address: 'https://memory.acme.example', key: async () => 'a-made-up-key',
    fetch: async (url, init) => {
      const now = { method: init!.method!, path: String(url).replace('https://memory.acme.example', ''), body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {} }
      asked.push(now)
      const { status = 200, json = {} } = says(now)
      return Response.json(json, { status })
    },
  })
  return { ...one, asked }
}
const document = (number: number, about: string, memory = MEMORY) => ({ id: `d-${number}`, content: `Text ${number}.`, metadata: { entry: `${memory}/${number}`, owner: nameOfOwner(SPACE, about), memory }, system: { status: 'done' } })

test('404 is no namespace: an empty list, nothing found and nothing to read, and for a new entry an address where no such service is', async () => {
  const one = service(() => ({ status: 404 }))
  expect([await one.list!({ space: SPACE }, null, never), await one.find!({ space: SPACE }, 'Which language?', 3, never), await one.read(SPACE, 'd-1', never)]).toEqual([{ entries: [], next: null }, [], null])
  const said = await one.write(SPACE, ENTRY, never).catch((error: unknown) => error)
  expect(said).toBeInstanceOf(ServiceProblem)
  expect((said as ServiceProblem).message).toBe('There is no memory service of this kind at the address (404).')
})

test('only the entries of the one who is asked about come, by a filter there or, when there are too many for one, by looking here', async () => {
  const all = [document(1, 'customer:C-1'), document(2, 'customer:C-2'), document(3, 'customer:C-1', 'memory-other')]
  const one = service(({ body }) => (body.filter ? { status: 422 } : { json: { documents: all, pagination: {} } }))
  const got = await one.list!({ space: SPACE, about: 'customer:C-1', memory: MEMORY }, null, never)
  expect([got.entries.map(({ id }) => id), one.asked.length]).toEqual([['d-1'], 2])
  const owner = { field: 'owner', operator: 'eq', value: nameOfOwner(SPACE, 'customer:C-1') }
  expect(one.asked[0]!.body.filter).toEqual({ operator: 'and', operands: [owner, { field: 'memory', operator: 'eq', value: MEMORY }] })
  const alone = service(() => ({ json: { documents: [], pagination: {} } }))
  await alone.list!({ space: SPACE, about: 'customer:C-1' }, null, never)
  await alone.list!({ space: SPACE }, null, never)
  expect(alone.asked.map(({ body }) => body.filter)).toEqual([owner, undefined])
})

test('a text that is found at several places comes once, with its best place, and more places are asked for than entries are wanted', async () => {
  const at = (id: string, similarity: number) => ({ similarity, included: { document: { id } } })
  const one = service(() => ({ json: { results: [at('d-1', 0.4), at('d-2', 0.7), at('d-1', 0.9), at('d-1', 0.2), at('d-3', 1.2)] } }))
  expect(await one.find!({ space: SPACE }, 'Which language?', 2, never)).toEqual([{ id: 'd-3', likeness: 1 }, { id: 'd-1', likeness: 0.9 }])
  expect(one.asked[0]!.body.limit).toBe(6)
  await one.find!({ space: SPACE }, 'Which language?', 80, never)
  expect(one.asked[1]!.body.limit).toBe(100)
})
