/** Answers that nobody expects from a service of the company's own, or from the tools of an MCP server (REM-2): very large ones, and a field that has another name one day. Nothing is lost, agents go on with this database, and the operators hear why. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Fetch } from '../../../http/index.ts'
import { type RecordWorld, recordWorld } from '../../../record/__tests__/db.ts'
import { countMemoryOutside, getMemoryService } from '../../../store/index.ts'
import { fillMemory } from '../../index.ts'
import { type ServiceWorld, serviceWorld } from './world.ts'

const DAY_MS = 86_400_000
const MB = 1_000_000
type Shape = Record<string, any>

describe.each(['own', 'mcp'] as const)('%s', (kind) => {
  let w: RecordWorld
  let one: ServiceWorld
  /** What becomes of each good answer on its way here. */
  let changes: ((answer: Shape) => Shape) | null = null
  beforeAll(async () => void (w = await recordWorld()))
  afterAll(() => w?.drop())
  beforeEach(async () => {
    w.clock.at += DAY_MS
    changes = null
    for (const table of ['agent_memories', 'memory_outside', 'memory_services', 'troubles']) await w.sql`delete from ${w.sql(table)}`
    const through: Fetch = async (input, init) => {
      const answer = await one.cloud!.fetch(input, init)
      const text = await answer.text()
      return new Response(changes && text.startsWith('{') ? JSON.stringify(changes(JSON.parse(text))) : text === '' ? null : text, { status: answer.status, headers: answer.headers })
    }
    one = await serviceWorld(w, { kind, fetch: through as typeof fetch })
  })
  afterEach(() => one.close())

  const counts = () => w.t.store.inArea('finance', async (tx) => Object.fromEntries(Object.entries(await countMemoryOutside(tx, (await getMemoryService(tx))!.id)).filter(([, some]) => some > 0)))
  const fill = (texts: readonly string[]) => fillMemory(one.options, 'finance', texts.map((text) => ({ package: 'refunds', agent: 'helper', about: { field: 'customer', value: 'C-1' }, text, keepMs: 90 * DAY_MS })))
  const recalled = async () => (await one.memory.recall({ scope: await w.newRun(), package: 'refunds', agent: 'helper', about: { field: 'customer', value: 'C-1' } }, 'dog')).entries.map(({ text }) => text).toSorted()
  async function rounds(times: number, ms: number): Promise<void> {
    for (let at = 0; at < times; at++) {
      w.clock.at += ms
      await one.round()
    }
  }
  /** With so many bytes that nobody has asked for. */
  const larger = (bytes: number) => (answer: Shape): Shape => (kind === 'own' ? { ...answer, more: 'x'.repeat(bytes) } : { ...answer, ...(answer.result && { result: { ...answer.result, _meta: { more: 'x'.repeat(bytes) } } }) })
  /** An entry has its text under another name. */
  function renamed(answer: Shape): Shape {
    const other = (value: unknown): unknown => (Array.isArray(value) ? value.map(other) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([name, inner]) => [name === (kind === 'own' ? 'text' : 'memory') ? 'said' : name, other(inner)])) : value)
    if (kind === 'own') return other(answer) as Shape
    const { result } = answer
    if (!result?.content) return answer
    const structured = other(result.structuredContent ?? JSON.parse(result.content[0].text))
    return { ...answer, result: { ...result, content: [{ type: 'text', text: JSON.stringify(structured) }], ...(result.structuredContent && { structuredContent: structured }) } }
  }

  test('answers of 5 MB are read, and with 9 MB nothing goes there until they are smaller', async () => {
    changes = larger(5 * MB)
    await fill(['Has a dog.'])
    await one.connect()
    await rounds(1, 0)
    expect([await counts(), one.errors, (await one.state()).row?.state]).toEqual([{ there: 1 }, [], 'used'])
    changes = larger(9 * MB)
    await fill(['Has a cat.'])
    await rounds(2, 60_000)
    expect([await counts(), await recalled(), one.errors]).toEqual([{ there: 1, waits: 1 }, ['Has a cat.', 'Has a dog.'], []])
    expect((await one.state()).row?.awayWhy).toBe(kind === 'own' ? 'Its answer is larger than 8 MB.' : 'The answer of the server has more than 8 MB.')
    changes = null
    await rounds(6, 11 * 60_000)
    expect([await counts(), one.there()]).toEqual([{ there: 2 }, ['Has a cat.', 'Has a dog.']])
  }, 30_000)

  test('a field has another name one day: what stands there is not taken for something else, and the operators hear why', async () => {
    await fill(['Has a dog.'])
    await one.connect()
    await rounds(1, 0)
    expect(await counts()).toEqual({ there: 1 })
    changes = renamed
    await fill(['Has a cat.'])
    await rounds(3, 60_000)
    expect([await recalled(), one.errors, Object.keys(await counts()).toSorted()]).toEqual([['Has a cat.', 'Has a dog.'], [], ['there', 'waits']])
    expect((await one.state()).row?.awayWhy).toMatch(kind === 'own' ? /"read" is not as described/ : /^The text of an entry is not where it was when the tools were joined\.$/)
    changes = null
    await rounds(6, 11 * 60_000)
    expect([await counts(), one.there()]).toEqual([{ there: 2 }, ['Has a cat.', 'Has a dog.']])
  }, 30_000)
})
