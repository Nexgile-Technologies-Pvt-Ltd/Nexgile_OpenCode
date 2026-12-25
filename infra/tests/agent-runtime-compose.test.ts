/**
 * SHP-1 (#1437): infra/agent-runtime/compose.yaml, the Runtime on one machine to try it out, with a made-up company around it.
 *
 *   docker build -f infra/Dockerfile.agent-runtime -t nexgile/agent-runtime:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-runtime bun test ./infra/tests/agent-runtime-compose.test.ts
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, normalize } from 'node:path'
import { answerAsModel, readLetter } from '../agent-runtime/compose/model.ts'
import { ROOT } from '../image-rules.ts'

interface Service {
  image: string
  volumes?: string[]
  ports?: string[]
  read_only?: boolean
  tmpfs?: string[]
  cap_drop?: string[]
  security_opt?: string[]
  privileged?: boolean
  environment?: Record<string, string>
}

const FILE = 'infra/agent-runtime/compose.yaml'
const { services } = Bun.YAML.parse(readFileSync(join(ROOT, FILE), 'utf8')) as { services: Record<string, Service> }
const mounts = (name: string) => (services[name]!.volumes ?? []).map((line) => line.split(':') as [from: string, to: string, how?: string])
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-runtime')

describe(FILE, () => {
  test('nothing but the image of the Runtime and a PostgreSQL that is named by its digest', () => {
    const others = Object.values(services).map(({ image }) => image).filter((image) => image !== '${NEXGILE_AGENTS_IMAGE:-nexgile/agent-runtime:dev}')
    expect(others).toEqual([expect.stringMatching(/^postgres:16@sha256:[0-9a-f]{64}$/)])
  })

  test('only this machine reaches it', () => {
    const ports = Object.values(services).flatMap(({ ports }) => ports ?? [])
    expect(ports.length).toBeGreaterThan(0)
    for (const port of ports) expect(port).toStartWith('127.0.0.1:')
  })

  test('the Runtime has no right that it does not need, as in a real installation', () => {
    for (const name of ['runtime', 'migrate']) expect(services[name]).toMatchObject({ read_only: true, tmpfs: ['/tmp'], cap_drop: ['ALL'], security_opt: ['no-new-privileges'] })
    for (const service of Object.values(services)) expect(service.privileged).toBeUndefined()
  })

  test('the owner of the database and the key that signs releases stay away from the Runtime', () => {
    const volumes = mounts('runtime').map(([from]) => from).filter((from) => !from.startsWith('.'))
    expect(volumes.sort()).toEqual(['keys-runtime', 'values'])
    expect(mounts('company').map(([from]) => from)).not.toContain('keys-database')
  })

  test('every file that it takes from the repository is there, and is only read', () => {
    for (const name of Object.keys(services)) {
      for (const [from, , how] of mounts(name).filter(([from]) => from.startsWith('.'))) {
        expect([from, existsSync(normalize(join(ROOT, 'infra/agent-runtime', from)))]).toEqual([from, true])
        expect([name, from, how]).toEqual([name, from, 'ro'])
      }
    }
  })

  test('no secret stands in it: each one is a file that the first start makes', () => {
    for (const { environment } of Object.values(services)) for (const name of Object.keys(environment ?? {})) expect(name).toEndWith('_FILE')
    const settings = readFileSync(join(ROOT, 'infra/agent-runtime/compose/runtime.yaml'), 'utf8')
    for (const word of ['url: {', 'key: {', 'clientSecret: {', 'secret: {']) expect(settings).toContain(`${word} file: /keys/`)
  })
})

describe('the made-up model', () => {
  const invoices = [{ id: 'inv-1', total: '480.00', description: 'Office chairs, 4 pieces' }, { id: 'inv-10', total: '90.00', description: 'Display units' }]
  test('takes the invoice that the letter names, or else the one that fits, and never guesses', () => {
    expect(readLetter('A chair of invoice inv-1 is broken, please pay 120.50 euros back.', invoices)).toEqual({ invoiceId: 'inv-1', amount: '120.50', reason: 'broken' })
    expect(readLetter('Invoice inv-10 came late.', invoices)).toEqual({ invoiceId: 'inv-10', amount: '90.00', reason: 'late' })
    expect(readLetter('You sent the wrong display units.', invoices)).toEqual({ invoiceId: 'inv-10', amount: '90.00', reason: 'wrong-item' })
    expect(readLetter('I want my money back.', invoices)).toEqual({ invoiceId: 'none', amount: '0.00', reason: 'other' })
    expect(readLetter('Invoice inv-1 again.', [])).toMatchObject({ invoiceId: 'none', amount: '0.00' })
  })

  test('says what is wrong with a request that it does not know', async () => {
    const send = (path: string, body: string) => answerAsModel(new Request(`http://127.0.0.1${path}`, { method: 'POST', body }))
    expect((await send('/v1/responses', '{}')).status).toBe(404)
    expect((await send('/v1/chat/completions', 'no JSON')).status).toBe(400)
    expect(await (await send('/v1/chat/completions', '{"model":"m","messages":[{"role":"user","content":"Hello"}]}')).text()).toContain('I read letters about refunds only.')
  })
})

describe.skipIf(!ENABLED)('docker compose up (NEXGILE_IMAGE_TESTS=1)', () => {
  // a name of its own, so that it takes nothing away from somebody who tries the Runtime out on this machine
  const env = { ...process.env, NEXGILE_AGENTS_IMAGE: process.env.NEXGILE_IMAGE_AGENT_RUNTIME || 'nexgile/agent-runtime:dev' }
  const compose = (...args: string[]) => spawnSync('docker', ['compose', '-p', 'nexgile-agents-test', '-f', join(ROOT, FILE), ...args], { encoding: 'utf8', env, maxBuffer: 32 << 20 })
  const down = () => compose('down', '-v', '--timeout', '5')
  const letters = () => {
    const up = compose('up', '--detach', '--no-build')
    if (up.status !== 0) throw new Error(`${up.stderr}\n${compose('logs').stdout}`)
    const { status } = compose('wait', 'letters')
    return { status, text: compose('logs', '--no-log-prefix', 'letters').stdout }
  }
  afterAll(() => void down(), 60_000)

  test('three letters: one refund is booked in the finance system, one waits for a person, and one is refused', () => {
    down()
    const { status, text } = letters()
    expect({ status, text }).toEqual({ status: 0, text: expect.stringMatching(/letter-1: booked\. .*\nletter-2: waits for the role finance-lead\. .*\nletter-3: refused\. .*\nIn the finance system Ledgerly: ref-\d+ of 480\.00 EUR for inv-1001\./) })
  }, 180_000)

  test('a second start goes on with what is there: no letter is paid twice', () => {
    compose('down', '--timeout', '5')
    const { status, text } = letters()
    expect({ status, text }).toEqual({ status: 0, text: expect.stringContaining('is active from an earlier start') })
    expect(text).toContain('letter-1: booked.')
    expect(text).toContain('started again since then')
  }, 180_000)
})
