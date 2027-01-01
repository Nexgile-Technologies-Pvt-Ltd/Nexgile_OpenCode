/**
 * SHP-1 (#1437): infra/agent-runtime/compose.yaml, the Runtime on one machine to try it out, with a made-up company around it.
 *
 *   docker build -f infra/Dockerfile.agent-runtime -t nexgile/agent-runtime:dev .
 *   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-runtime bun test ./infra/tests/agent-runtime-compose.test.ts
 *
 * With the image nexgile/agent-box:dev, too, it tries the sealed boxes of compose.boxes.yaml (SBX-1, #2072), and with nexgile/agent-office:dev
 * the files of old Office programs of compose.office.yaml (FIL-3, #2024).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, normalize, posix } from 'node:path'
import { missingFor } from '../agent-runtime/compose/files.ts'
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
const BOXES = 'infra/agent-runtime/compose.boxes.yaml'
const OFFICE = 'infra/agent-runtime/compose.office.yaml'
const GRPC = 'infra/agent-runtime/compose.grpc.yaml'
const BOX_IMAGE = process.env.NEXGILE_IMAGE_AGENT_BOX || 'nexgile/agent-box:dev'
const OFFICE_IMAGE = process.env.NEXGILE_IMAGE_AGENT_OFFICE || 'nexgile/agent-office:dev'
const { services } = Bun.YAML.parse(readFileSync(join(ROOT, FILE), 'utf8')) as { services: Record<string, Service> }
const mounts = (name: string) => (services[name]!.volumes ?? []).map((line) => line.split(':') as [from: string, to: string, how?: string])
const ONLY = process.env.NEXGILE_IMAGE_ONLY
const ENABLED = process.env.NEXGILE_IMAGE_TESTS === '1' && (!ONLY || ONLY === 'agent-runtime')
const has = (image: string) => ENABLED && spawnSync('docker', ['image', 'inspect', image]).status === 0
const hasBoxImage = has(BOX_IMAGE)
const hasOfficeImage = has(OFFICE_IMAGE)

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

  test('every file of the repository that its programs load is in the image, or comes with a folder that the program is given', () => {
    for (const [name, program] of [['prepare', 'prepare.ts'], ['company', 'company.ts'], ['letters', 'letters.ts']] as const) {
      const given = (services[name]!.volumes ?? services.company!.volumes!).map((line) => line.split(':')[0]!).filter((from) => from.startsWith('.')).map((from) => posix.join('infra/agent-runtime', from))
      expect([name, missingFor([`infra/agent-runtime/compose/${program}`], given)]).toEqual([name, []])
    }
  })

  test('no secret stands in it: each one is a file that the first start makes', () => {
    for (const { environment } of Object.values(services)) for (const name of Object.keys(environment ?? {})) expect(name).toEndWith('_FILE')
    const settings = readFileSync(join(ROOT, 'infra/agent-runtime/compose/runtime.yaml'), 'utf8')
    for (const word of ['url: {', 'key: {', 'clientSecret: {', 'secret: {']) expect(settings).toContain(`${word} file: /keys/`)
  })
})

describe(BOXES, () => {
  const added = (Bun.YAML.parse(readFileSync(join(ROOT, BOXES), 'utf8')) as { name: string; services: Record<string, Service> }).services
  test('the service that reaches Docker is a program of its own, without another right, a port or a key of the Runtime', () => {
    expect(added.boxes).toMatchObject({ read_only: true, cap_drop: ['ALL'], security_opt: ['no-new-privileges'], volumes: ['keys-boxes:/keys/boxes:ro', '/var/run/docker.sock:/var/run/docker.sock'] })
    for (const [name, service] of Object.entries(added)) {
      expect([name, service.ports, service.privileged]).toEqual([name, undefined, undefined])
      if (name !== 'boxes') expect(JSON.stringify(service)).not.toContain('docker.sock')
    }
    // nothing of it is in the trial without it
    expect(readFileSync(join(ROOT, FILE), 'utf8')).not.toContain('docker.sock')
  })
})

describe(GRPC, () => {
  test('one port more, for programs of this machine alone, and no other change', () => {
    const added = Bun.YAML.parse(readFileSync(join(ROOT, GRPC), 'utf8')) as { name: string; services: Record<string, Service> }
    expect(added.services).toEqual({
      prepare: { environment: { NEXGILE_TRY_GRPC: 'plain' } }, company: { ports: ['127.0.0.1:4443:4443'] },
      migrate: { environment: { NEXGILE_AGENTS_SETTINGS: '/keys/runtime.yaml' } }, runtime: { environment: { NEXGILE_AGENTS_SETTINGS: '/keys/runtime.yaml' } },
    } as never)
    expect(added.name).toBe((Bun.YAML.parse(readFileSync(join(ROOT, BOXES), 'utf8')) as { name: string }).name)
    // without this file, nothing of it is there
    for (const file of [FILE, 'infra/agent-runtime/compose/runtime.yaml']) expect(readFileSync(join(ROOT, file), 'utf8')).not.toContain('4443')
  })
})

describe(OFFICE, () => {
  const added = Bun.YAML.parse(readFileSync(join(ROOT, OFFICE), 'utf8')) as { name: string; services: Record<string, Service & { networks?: string[] }>; networks: Record<string, object> }
  test('LibreOffice is in a program of its own, without a right, a port, another secret than its key, or a way out', () => {
    expect(added.services.office).toMatchObject({ read_only: true, tmpfs: ['/tmp'], cap_drop: ['ALL'], security_opt: ['no-new-privileges'], volumes: ['keys-office:/keys/office:ro'], networks: ['office'] })
    expect(added.networks).toEqual({ office: { internal: true } })
    for (const [name, service] of Object.entries(added.services)) expect([name, service.ports, service.privileged]).toEqual([name, undefined, undefined])
    // both files beside compose.yaml belong to the same trial
    expect(added.name).toBe((Bun.YAML.parse(readFileSync(join(ROOT, BOXES), 'utf8')) as { name: string }).name)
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
  const env = { ...process.env, NEXGILE_AGENTS_IMAGE: process.env.NEXGILE_IMAGE_AGENT_RUNTIME || 'nexgile/agent-runtime:dev', NEXGILE_BOX_IMAGE: BOX_IMAGE, NEXGILE_OFFICE_IMAGE: OFFICE_IMAGE }
  const withBoxes = (...args: string[]) => compose('-f', join(ROOT, BOXES), ...args)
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
  test.skipIf(!hasOfficeImage)('with the third file, a file of an old Office program is read by a service that reaches neither the database nor anything outside', async () => {
    down()
    const withOffice = (...args: string[]) => compose('-f', join(ROOT, OFFICE), ...args)
    try {
      const up = withOffice('up', '--detach', '--no-build')
      expect({ status: up.status, stderr: up.status === 0 ? '' : `${up.stderr}${withOffice('logs').stdout}` }).toEqual({ status: 0, stderr: '' })
      const inside = (service: string, command: string, input?: Uint8Array) => spawnSync('docker', ['compose', '-p', 'nexgile-agents-test', '-f', join(ROOT, FILE), '-f', join(ROOT, OFFICE), 'exec', '-T', service, 'sh', '-c', command], { encoding: 'utf8', env, input })
      expect(inside('runtime', 'nexgile-agent-runtime check').stdout).toContain('every setting can be read')
      expect(inside('runtime', 'nexgile-agent-runtime office state').stdout).toContain('The service for files of old Office programs works.')
      const old = readFileSync(join(ROOT, 'packages/file-readers/src/__tests__/fixtures/old-office/terms.doc'))
      expect(inside('runtime', 'cat > /tmp/terms.doc && nexgile-agent-runtime office try /tmp/terms.doc', old)).toMatchObject({ status: 0, stdout: expect.stringContaining('Refunds within 30 days of the purchase.') })
      const reach = (host: string, port: number) => inside('office', `bun -e "await Bun.connect({ hostname: '${host}', port: ${port}, socket: { data() {} } }).then(() => console.log('reached'), () => console.log('closed')); process.exit()"`).stdout.trim()
      expect([reach('127.0.0.1', 4170), reach('database', 5432), reach('1.1.1.1', 443)]).toEqual(['reached', 'closed', 'closed'])
    } finally {
      expect(withOffice('down', '-v', '--timeout', '5').status).toBe(0)
    }
  }, 180_000)

  test.skipIf(!hasBoxImage)('with the second file, a program runs in a sealed box and does not reach the database, and nothing of it is left behind', async () => {
    down()
    try {
      const up = withBoxes('up', '--detach', '--no-build')
      expect({ status: up.status, stderr: up.status === 0 ? '' : `${up.stderr}${withBoxes('logs').stdout}` }).toEqual({ status: 0, stderr: '' })
      const inside = (command: string) => withBoxes('exec', '-T', 'runtime', 'sh', '-c', command)
      const state = () => inside('nexgile-agent-runtime boxes state')
      for (const end = Date.now() + 30_000; state().status !== 0 && Date.now() < end; ) await Bun.sleep(500)
      expect(state().stdout).toMatch(/Their walls: a container without rights\.[^]*: (\d+) of \1 ways out are closed\./)
      const program = `import socket\ntry: socket.create_connection(("database", 5432), timeout=2); print("reached")\nexcept OSError: print("closed")\nprint(sum(map(float, open("sums.txt"))))`
      expect(inside(`printf '1.5\\n2\\n' > /tmp/sums.txt; printf '%s' '${program}' > /tmp/sum.py; nexgile-agent-runtime boxes try /tmp/sum.py --file /tmp/sums.txt`)).toMatchObject({ status: 0, stdout: 'closed\n3.5\n' })
      // the page of the area is there, and code is off until somebody allows it
      expect(inside('nexgile-agent-runtime check').stdout).toContain('every setting can be read')
    } finally {
      expect(withBoxes('down', '-v', '--timeout', '30').status).toBe(0)
    }
    expect(spawnSync('docker', ['ps', '-aq', '--filter', 'label=nexgile.agent-box=nexgile-agents-try'], { encoding: 'utf8' }).stdout).toBe('')
  }, 180_000)
})
