/**
 * Business systems that answer anything. What stands between a connector and its made-up system changes the answers at random: a wrong field,
 * another status, half of the body, a page, a line that breaks. Whatever comes, a call has one of its four ends, in time and with words that
 * a person may read; and it never says "done" of what was not done, nor "refused" of what was.
 *
 * `WILD=4711` plays one story again, and `WILD=1000-5000` plays others.
 */
import { afterAll, expect, test } from 'bun:test'
import type { JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { Fetch } from '../../http/index.ts'
import { compileSchema, schemaErrors } from '../../agent-step/answer.ts'
import { isSaveable, unsaveableIn } from '../../store/index.ts'
import { randomFrom, type Random } from '../../testing/random.ts'
import { callOf as httpCall, closeLedgerly, connected, object, openLedgerly, SIGN_INS, text } from '../http/__tests__/world.ts'
import { ADD, GET, openWorld as openTools, RECORD_SCHEMA, TOKEN } from '../mcp/__tests__/world.ts'
import { callOf as deskCall, closeServicely, connected as deskConnected, one, openServicely, rowsOf, signInAs } from '../servicenow/__tests__/world.ts'
import { callOf as searchCall, closeDocuments, own, World as Microsoft } from '../sharepoint/__tests__/world.ts'
import { MARK, WildWay } from './wild-way.ts'

const [FIRST = 1, LAST = FIRST] = (process.env.WILD ?? '1-100').split('-').map(Number)
const AT_ONCE = 25
const TIMEOUT_MS = 6_000

afterAll(async () => void (await Promise.all([closeLedgerly(), closeServicely(), closeDocuments()])))

interface Played {
  /** Null: a read. Else whether the system did it. */
  did: boolean | null
  outcome: ToolOutcome
  way: WildWay
  schema: JsonObject | null
  tookMs: number
}

const wayOf = (random: Random, secret: string, real: Fetch = fetch as Fetch): WildWay => new WildWay(random, real, random.pick([5, 10, 30, 60, 100]), () => secret)

async function call(connector: ToolConnector, kind: 'read' | 'write', asked: ToolCall): Promise<{ outcome: ToolOutcome; tookMs: number }> {
  const begun = performance.now()
  const outcome = await connector[kind]({ ...asked, timeoutMs: TIMEOUT_MS })
  return { outcome, tookMs: performance.now() - begun }
}

const amount = text({ format: 'decimal', currency: 'EUR' })
const SYSTEMS: Record<string, (random: Random) => Promise<Played>> = {
  async http(random) {
    const world = await openLedgerly({ customers: [{ id: 'c-1' }], invoices: [{ id: 'i-1', customerId: 'c-1', total: '10.00', description: 'Ada ✓' }] })
    const signIn = random.pick(Object.keys(SIGN_INS) as Array<keyof typeof SIGN_INS>)
    const { sign_in, secret } = SIGN_INS[signIn]
    const way = wayOf(random, secret)
    const { connector } = connected({ url: world.urls.ledgerly, sign_in: sign_in(world.urls.ledgerly) }, secret, { fetch: way.fetch })
    try {
      if (random.below(2) === 0) {
        const schema = object({ id: text(), description: text() }, ['id', 'description'])
        return { did: null, way, schema, ...(await call(connector, 'read', httpCall({ method: 'GET', path: '/invoices/{id}' }, { id: 'i-1' }, { outputSchema: schema }))) }
      }
      const schema = object({ invoiceId: text(), amount }, ['invoiceId', 'amount'])
      // the second one is more than was paid, so the system says no
      const operation = { method: 'POST', path: '/refunds', body: { invoiceId: 'i-1', amount: random.pick(['10.00', '10.01']), currency: 'EUR' }, key_sent_as: { header: 'Idempotency-Key' } }
      const played = await call(connector, 'write', httpCall(operation, {}, { outputSchema: schema, attemptId: 'a-1', key: 'k-1' }))
      return { did: (world.state() as unknown as { ledgerly: { refunds: unknown[] } }).ledgerly.refunds.length > 0, way, schema, ...played }
    } finally {
      await world.close()
    }
  },
  async mcp(random) {
    const way = wayOf(random, TOKEN)
    const world = await openTools({ connector: { fetch: way.fetch } })
    try {
      const played = (kind: 'read' | 'write', asked: ToolCall) => call(world.connector, kind, asked)
      if (random.below(2) === 0) return { did: null, way, schema: RECORD_SCHEMA, ...(await played('read', await world.call(GET, { id: 'r-1' }))) }
      const id = random.pick(['r-1', 'r-2'])
      const done = await played('write', await world.call(ADD, { id, key: 'k-1' }))
      return { did: world.records.get(id)?.key === 'k-1', way, schema: RECORD_SCHEMA, ...done }
    } finally {
      await world.close()
    }
  },
  async servicenow(random) {
    const world = await openServicely()
    const { sign_in, secret } = signInAs('svc.agents')
    const way = wayOf(random, secret)
    const { connector } = deskConnected({ url: world.urls.servicely, sign_in }, secret, { fetch: way.fetch })
    const schema = one({ sys_id: text(), number: text() }, ['sys_id'])
    try {
      if (random.below(2) === 0) {
        const list = { type: 'array', items: schema }
        return { did: null, way, schema: list, ...(await call(connector, 'read', deskCall({ table: 'incident', columns: { sys_id: 'sys_id', number: 'number' }, limit: 5 }, {}, { outputSchema: list }))) }
      }
      const before = rowsOf(world).length
      const values = { short_description: 'A refund is missing', ...(random.below(2) === 0 && { state: 6 }) }
      const played = await call(connector, 'write', deskCall({ table: 'incident', change: 'create', values }, {}, { outputSchema: schema, attemptId: Bun.randomUUIDv7() }))
      return { did: rowsOf(world).length > before, way, schema, ...played }
    } finally {
      await world.close()
    }
  },
  async sharepoint(random) {
    const world = await Microsoft.open()
    const word = own('lamp').replaceAll('-', '')
    world.library.addFile(`${word}.txt`, `The ${word} goes back within 14 days.`)
    const way = wayOf(random, world.tokens.get('mia')!, world.fetch)
    const connector = world.connector({ fetch: way.fetch })
    return { did: null, way, schema: null, ...(await call(connector, 'read', searchCall(word))) }
  },
}

function wrongIn({ did, outcome, way, schema, tookMs }: Played, secrets = [TOKEN, ...Object.values(SIGN_INS).map(({ secret }) => secret as string)]): string[] {
  const wrong: string[] = []
  if (!['done', 'refused', 'not_sent', 'not_known'].includes(outcome.kind)) wrong.push('has no end that is known')
  if (tookMs > TIMEOUT_MS + 1_000) wrong.push(`took ${Math.round(tookMs)} ms`)
  const all = JSON.stringify(outcome)
  for (const secret of secrets) if (all.includes(secret)) wrong.push('tells a secret')
  if (outcome.kind === 'done') {
    if (schema && outcome.output !== null) for (const error of schemaErrors(compileSchema(schema), outcome.output)) wrong.push(`its output: ${error}`)
    if (outcome.notes.some((note) => note.includes(MARK))) wrong.push('a note has words of the system')
    if (outcome.version !== null && !isSaveable(outcome.version)) wrong.push('its version cannot be written down')
    if (outcome.documents && unsaveableIn(outcome.documents)) wrong.push('its documents cannot be written down')
  } else {
    if (outcome.message.length > 1_500) wrong.push(`its message has ${outcome.message.length} signs`)
    if (!/^\w{1,40}$/.test(outcome.code)) wrong.push('its code is none')
    if (outcome.message.includes('undefined') || outcome.message.includes('[object')) wrong.push('its message has a hole')
  }
  if (did !== null && !way.met.some(({ change }) => change === 'verdict')) {
    if (did && (outcome.kind === 'refused' || outcome.kind === 'not_sent')) wrong.push('was done')
    if (!did && outcome.kind === 'done') wrong.push('was not done')
  }
  return wrong
}

const kinds = new Map<string, number>()
for (const name of Object.keys(SYSTEMS)) {
  test(`${name}: the stories ${FIRST} to ${LAST}`, async () => {
    const wrong: string[] = []
    const stories = Array.from({ length: LAST - FIRST + 1 }, (_, at) => FIRST + at)
    const play = async (): Promise<void> => {
      for (let story = stories.shift(); story !== undefined; story = stories.shift()) {
        const met: string[] = []
        let found: string[]
        let outcome = ''
        try {
          const played = await SYSTEMS[name]!(randomFrom(story * 7_919))
          met.push(...played.way.met.map(({ what }) => what))
          found = wrongIn(played)
          outcome = JSON.stringify(played.outcome).slice(0, 400)
          kinds.set(`${name} ${played.outcome.kind}`, (kinds.get(`${name} ${played.outcome.kind}`) ?? 0) + 1)
        } catch (error) {
          found = [`throws: ${(error as Error).stack?.split('\n').slice(0, 5).join('\n')}`]
        }
        if (found.length > 0) wrong.push(`Story ${story}\n  the way: ${met.join('\n           ')}\n  ${found.join('\n  ')}\n  ${outcome}`)
      }
    }
    await Promise.all(Array.from({ length: AT_ONCE }, play))
    if (process.env.WILD) console.log(JSON.stringify(Object.fromEntries(kinds)))
    if (process.env.WILD_OUT) await Bun.write(`${process.env.WILD_OUT}-${name}.txt`, wrong.join('\n\n'))
    expect(wrong.join('\n\n')).toBe('')
  }, 600_000)
}
