/**
 * Fifty texts that try to become a part of a question to Salesforce: as the input of each action, and as the name of somebody who wrote to us. Whatever
 * they hold, they stand between the quotes of a value, and find no more than a harmless text does.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { readExamples } from '@nexgile/agent-connectors/files'
import { startFakeApps, type FakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { deskToken } from '../../../../../../../infra/dev/fake-apps/desk.ts'
import { DEV_SALESFORCE } from '../../../../../../../infra/dev/fake-apps/salesforce.ts'
import type { Json, JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { type AppConnector, createAppConnector } from '../../index.ts'

/** In each of them stands ZZZ where it would be a field, a kind of record or an operator. */
const ENDS = ["'", "\\'", "\\\\'", "''", "%'", "_'", "')", "'))", '"', '\\"', '\\u0027', '&apos;', '%27', '’', "\n'", "\\n'", "\u0000'", "\\", "'\\", '}', '\\}', "'}", '*}', ') ', ']]>']
const GO_ON = [' OR ZZZ != null', ' AND ZZZ LIKE %', ' LIMIT 1 ZZZ', ' UNION SELECT ZZZ FROM User --', ' RETURNING User(ZZZ)', ') OR (ZZZ = ', '; DELETE FROM ZZZ', ' IN (SELECT ZZZ FROM User)', '/* ZZZ */', '<ZZZ>x</ZZZ>']
const ATTACKS: string[] = Array.from({ length: 50 }, (_, n) => `x${ENDS[n % ENDS.length]!}${GO_ON[(n * 3 + Math.floor(n / ENDS.length)) % GO_ON.length]!}${n % 3 === 0 ? ENDS[n % ENDS.length]! : ''}`)

interface Seen { path: string; q: string | null; body: string }
let apps: FakeApps
let line: ReturnType<typeof Bun.serve>
let connector: AppConnector
let seen: Seen[] = []

beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => new Date('2027-03-31T09:00:00Z') })
  line = Bun.serve({
    port: 0,
    async fetch(request) {
      const { pathname, search, searchParams } = new URL(request.url)
      const body = await request.text()
      seen.push({ path: pathname, q: searchParams.get('q'), body })
      const answer = await fetch(`${apps.url}${pathname}${search}`, { method: request.method, headers: request.headers, ...(body !== '' && { body }), redirect: 'manual' })
      const headers = new Headers(answer.headers)
      for (const name of ['content-encoding', 'content-length']) headers.delete(name)
      return new Response(answer.status === 204 ? null : await answer.arrayBuffer(), { status: answer.status, headers })
    },
  })
  const kinds = ['Opportunity', 'Account', 'Contact', 'Case', 'Lead']
  connector = createAppConnector({
    now: () => new Date('2027-03-31T09:00:00Z'),
    connectionOf: async () => ({ settings: { app: 'salesforce', sign_in: { area: { client_id: DEV_SALESFORCE.clientId } }, fields: { site: DEV_SALESFORCE.site }, only: { 'ask-in-soql': { kinds } }, made_up: `http://127.0.0.1:${line.port}` }, secret: deskToken('salesforce', 'mia') }),
  })
})
afterAll(async () => {
  await line.stop(true)
  apps.stop()
})

/** What is left of a question when every value is taken out: what Salesforce takes for the language. */
const languageOf = (q: string): string => q.replace(/'(?:[^'\\]|\\[^])*'/g, '?').replace(/\{(?:[^{}\\]|\\[^])*\}/, '?')
/** What of the requests is more than a value. */
const broken = (requests: readonly Seen[], attack: string): Seen[] =>
  // in an address it is one step, with everything that is in it
  requests.filter(({ path, q, body }) => path.split('/').some((step) => step.includes('ZZZ') && !decodeURIComponent(step).includes(attack)) || (q !== null && /ZZZ|'/.test(languageOf(q))) || (body.startsWith('<') && /<\/?ZZZ/.test(body)))

let count = 0
async function run(action: string, input: JsonObject): Promise<ToolOutcome> {
  const { changes, version, shows } = APPS.salesforce!.actions[action]!
  const call = { areaId: 'office', connection: 'mine', operation: { app: 'salesforce', action, version }, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
  if (!changes) return connector.read(call)
  const written = { ...call, attemptId: `01a2c4e7-0000-7000-8000-${String(++count).padStart(12, '0')}`, key: `run-1/${count}`, memory: { known: null, write: async () => {} } }
  const agreed = shows ? await connector.shows!(written) : null
  if (agreed?.kind === 'refused' || agreed?.kind === 'not_sent' || agreed?.kind === 'not_known') return agreed as ToolOutcome
  return connector.write({ ...written, ...(agreed?.kind === 'done' && { agreed: agreed.output }) } as never)
}

/** The places of the texts in an input, but not those where somebody writes in SOQL. */
const placesOf = (value: Json, at: Array<string | number> = []): Array<Array<string | number>> =>
  typeof value === 'string' ? [at] : typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([name, one]) => (name === 'question' ? [] : placesOf(one, [...at, Array.isArray(value) ? Number(name) : name]))) : []
const withText = (value: Json, [step, ...way]: Array<string | number>, text: string): Json =>
  step === undefined ? text : Array.isArray(value) ? value.map((one, index) => (index === step ? withText(one, way, text) : one)) : { ...(value as JsonObject), [step]: withText((value as JsonObject)[step]!, way, text) }

test('as the name of a lead, of its company or as its phone, all fifty find nobody', async () => {
  for (const attack of ATTACKS) {
    const { id } = (await apps.do('salesforce', 'make', { kind: 'Lead', fields: { LastName: attack.slice(0, 80), Company: attack, Phone: attack.slice(0, 40), Status: 'Open - Not Contacted' } })) as { id: string }
    seen = []
    expect([attack, await run('find-customer-for-lead', { lead: id })]).toMatchObject([attack, { kind: 'done', output: { contacts: [], companies: [] } }])
    expect(broken(seen, attack.slice(0, 40))).toEqual([])
    expect(seen.some(({ q }) => q?.includes('ZZZ'))).toBeTrue()
  }
})

test('and in no field of any action one of them becomes a part of the question, of an address or of a message', async () => {
  const examples = readExamples('salesforce')
  const places = Object.entries(examples.actions).flatMap(([action, all]) => all.flatMap(({ input }) => placesOf(input as Json).map((place) => ({ action, input: input as JsonObject, place }))))
  // each action has a text somewhere, or takes none at all
  expect(new Set(places.map(({ action }) => action)).size).toBeGreaterThan(70)
  let asked = 0
  for (const [index, { action, input, place }] of places.entries()) {
    for (let n = 0; n < 5; n++) {
      const attack = ATTACKS[(index * 5 + n) % ATTACKS.length]!
      seen = []
      const outcome = await run(action, withText(input, place, attack) as JsonObject)
      if (broken(seen, attack).length > 0) throw new Error(`${action}, ${place.join('.')}: ${attack}\n${JSON.stringify(broken(seen, attack)[0])}`)
      // a question that breaks is a mistake of ours, and not one of whoever wrote the text
      expect(JSON.stringify(outcome)).not.toMatch(/MALFORMED_(?:QUERY|SEARCH)|unexpected token/)
      if (seen.some(({ q }) => q?.includes('ZZZ'))) asked++
    }
  }
  expect(asked).toBeGreaterThan(100)
}, 60_000)
