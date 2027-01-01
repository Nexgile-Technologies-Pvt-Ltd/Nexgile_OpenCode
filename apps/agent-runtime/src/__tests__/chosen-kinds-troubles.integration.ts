/**
 * Towns, jobs, organisations, links and moved days (GRD-7) with Azure AI Language beside our own check, while things go wrong around them: the database is away for
 * half a minute, the service gets more requests than it was ordered for, and somebody stops the area. No letter is lost, none goes out twice, and the day that
 * a model has worked out is right in each.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MADE_UP_KEY, startContentVendors } from '@nexgile/agent-runtime/testing'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { valuesOfKinds } from './every-place-kinds.ts'
import { KilledLetters, LETTERS } from './killed-letters.ts'
import { answers, goesOutFor, letterOf, MOVED_RULES } from './moved-letters.ts'
import type { OwnProcess } from './own-process.ts'
import { withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
const vendors = startContentVendors()
const letters = new KilledLetters()
let program: OwnProcess
let proxy: ReturnType<typeof startTcpProxy>
beforeAll(async () => {
  await letters.open({
    change: withFeatures('organization_rules'),
    area: `${MOVED_RULES}    checks: { personal: { places: [input, to_system], away: stop, found: ask } }\n`,
    more: `checks:\n  personal: { kind: azure-ai-language, name: Azure AI Language, url: "${vendors.address}", access: { key: { env: CLOUD_KEY } }, seconds: 5 }\n`,
    env: { CLOUD_KEY: MADE_UP_KEY },
    writes: answers,
  })
  const { DB_URL, DB_OWNER_URL } = letters.t.env
  const { hostname, port } = new URL(DB_URL!)
  proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const through = (url: string) => Object.assign(new URL(url), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  program = await letters.start({ DB_URL: through(DB_URL!), DB_OWNER_URL: through(DB_OWNER_URL!) })
})
afterAll(async () => {
  await letters.close()
  proxy?.stop()
  await vendors.close()
})
const sent = () => letters.given.map(({ number }) => number).toSorted()

test('50 letters, PostgreSQL is away for half a minute, and every fifth request is one too many for the service: each goes out once with the day that is right', async () => {
  vendors.slowMs = 700
  await letters.through(program, letterOf, async () => {
    await until('some are on their way', () => letters.runs.size >= 12 && letters.given.length > 0, 30_000)
    proxy.down()
    await Bun.sleep(30_000)
    vendors.plan(...Array.from({ length: 50 }, (_, i) => (i % 5 === 0 ? new Response('{}', { status: 429, headers: { 'retry-after': '1' } }) : null)))
    proxy.up()
  })
  expect(program.child.exitCode).toBeNull()
  expect(sent()).toEqual(Array.from({ length: LETTERS }, (_, i) => `L-${i}`).toSorted())
  for (const { number, body } of letters.given) expect(body).toEqual(goesOutFor(Number(number.slice(2))))
  expect(vendors.refused).toEqual([])
  // what our own check has hidden first does not leave the network
  const read = vendors.seen.flatMap(({ texts }) => texts).join('\n')
  expect(read).toMatch(/\[town 1 \w{5}\]/)
  expect(Array.from({ length: LETTERS }, (_, i) => valuesOfKinds(i)).flatMap(({ town, organisation, link }) => [town, organisation, link]).filter((one) => read.includes(one))).toEqual([])
})

test('somebody stops the area while the service looks at the answer: the letter stays here until that is taken away, and then goes out once with the day that is right', async () => {
  const seen = vendors.seen.length
  vendors.slowMs = 1_500
  const { body: { runId } } = (await letters.ask(program, '/workflows/reply/runs', { method: 'POST', body: { input: { number: 'S-1', letter: letterOf(7) } } }))!
  await until('the service looks at the answer', () => vendors.seen.length > seen + 1, 30_000)
  const { body: { stop } } = (await letters.ask(program, '/stops', { method: 'POST', body: { covers: 'area', id: null, form: 'pause', reason: 'We look at the letters.' } }))!
  await Bun.sleep(4_000)
  expect(sent()).not.toContain('S-1')
  vendors.slowMs = 0
  expect((await letters.ask(program, `/stops/${stop.stopId}`, { method: 'DELETE', body: { reason: 'They are right.' } }))!.status).toBe(204)
  await letters.yesTo(program, runId)
  expect(letters.given.filter(({ number }) => number === 'S-1').map(({ body }) => body)).toEqual([goesOutFor(7)])
})
