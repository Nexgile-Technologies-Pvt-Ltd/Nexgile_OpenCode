/** Many people open the checks of a spec with large API contracts at the same moment: everybody gets an answer, also other organisations (#1554). */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { contractsWorld, type ContractsWorld } from '../../contracts/__tests__/world.ts'
import { createChecksRunner } from '../runner.ts'

setDefaultTimeout(120_000)
let x: ContractsWorld
beforeAll(async () => {
  x = await contractsWorld('many')
})
afterAll(() => x?.close())

/** A valid API with so many routes, each with a schema of its own that names the next one. */
function largeApi(title: string, count: number): string {
  const all = Array.from({ length: count }, (_, n) => n)
  return `openapi: 3.1.0
info: { title: ${title}, version: 1.0.0 }
paths:
${all.map((n) => `  /things-${n}/{id}:
    get:
      operationId: get${n}
      x-requirements: ["1.1"]
      parameters:
        - { name: id, in: path, required: true, schema: { type: string } }
      responses:
        "200":
          description: Thing ${n}
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/T${n}"`).join('\n')}
components:
  schemas:
${all.map((n) => `    T${n}:
      type: object
      required: [id]
      properties:
        id: { type: string }
        price: { type: number }
        other: { $ref: "#/components/schemas/T${(n + 1) % count}" }`).join('\n')}
`
}

test('24 looks at once share one run, and another organisation notices nothing', async () => {
  const { specId } = await x.aSpec('Many looks')
  for (const name of ['a', 'b', 'c']) expect((await x.call(x.editor, 'POST', `/specs/${specId}/contracts`, { name: `${name}.yaml`, text: largeApi(name, 2_500) })).status).toBe(201)

  const from = performance.now()
  let isOver = false
  const looks = Promise.all(Array.from({ length: 24 }, async () => {
    const { status, body } = await x.call(x.editor, 'GET', `/specs/${specId}/checks`)
    return { status, contracts: (body.documents as Array<{ kind: string }>).filter(({ kind }) => kind === 'contract').length, at: performance.now() - from }
  })).finally(() => (isOver = true))
  const waited: number[] = []
  while (!isOver) {
    const at = performance.now()
    expect((await x.w.call(x.stranger, 'GET', `/api/v1/orgs/${x.B}/members`)).status).toBe(200)
    waited.push(performance.now() - at)
    await Bun.sleep(50)
  }
  const found = await looks
  console.log(`24 looks: answered after ${Math.min(...found.map(({ at }) => at)).toFixed()} to ${Math.max(...found.map(({ at }) => at)).toFixed()} ms; another organisation ${waited.length} times, the slowest after ${Math.max(...waited).toFixed()} ms`)
  expect(found.map(({ status, contracts }) => [status, contracts])).toEqual(found.map(() => [200, 3]))
  expect(waited.length).toBeGreaterThan(5)
  expect(Math.max(...waited)).toBeLessThan(1_000)
  // they waited for the same run: the last one is not a run behind the first one
  const [first, last] = [Math.min(...found.map(({ at }) => at)), Math.max(...found.map(({ at }) => at))]
  expect(last - first).toBeLessThan(first)
})

test('whoever lets a transaction wait for a thread is found by a test', async () => {
  const runner = createChecksRunner()
  const files = [{ kind: 'requirements' as const, markdown: '# Requirements\n' }]
  try {
    await expect(x.w.t.db.withOrg(x.A, () => runner.run(files, {}), { name: 'test.waits' })).rejects.toThrow('The transaction test.waits waits for a thread.')
    // what a transaction leaves running holds nothing any more
    let later: Promise<unknown> = Promise.resolve()
    await x.w.t.db.withOrg(x.A, async () => void (later = Bun.sleep(20).then(() => runner.run(files, {}))), { name: 'test.closed' })
    expect(await later).toMatchObject({ findings: expect.any(Array) })
  } finally {
    runner.close()
  }
})
