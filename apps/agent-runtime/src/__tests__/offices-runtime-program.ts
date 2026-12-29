/**
 * The Runtime of a company in which the sales team uses a flow and an agent of the finance team (FLW-5), as a program for
 * apps/web/e2e/studio/walk-other-projects.e2e.ts and for a walk by hand: the real program with an area for work and one for the tests of drafts, a
 * sign-in service with the test people, the made-up systems of both teams, and a model that follows a script.
 *
 *     bun apps/agent-runtime/src/__tests__/offices-runtime-program.ts '{"studio": "…", "code": "…", "publicKey": "…"}'
 *
 * It says "ready" with its address when it is connected. Then a line `<deed> <number> <JSON>` on its input does one of DEEDS, and it says
 * `did <number>` with what came of it. It ends with SIGTERM.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { startFakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { officesAsConnections } from './two-offices.ts'
import { ENQUIRY, OfficesWorld } from './two-packages.ts'

const { studio, code, publicKey } = JSON.parse(process.argv[2] ?? '{}') as { studio: string; code: string; publicKey: string }
if (!studio || !code || !publicKey) throw new Error('Needed: the address of Studio, a pairing code and the public key of the releases.')

const [world, port] = [new OfficesWorld(), await freePort()]
const signIn = await startFakeSignIn({
  clientId: 'agents', clientSecret: 'hidden-word', license: null,
  users: [['owner', 'Olivia Owner'], ['admin', 'Adam Admin'], ['editor', 'Eddie Editor'], ['viewer', 'Victor Viewer']].map(([who, name]) => ({ email: `${who}@acme.test`, name: name! })),
})
const area = (id: string, more: string) => `
  ${id}:
    name: ${id === 'office' ? 'Head office' : 'Try-out'}
    timeZone: Europe/Berlin
    features: [flows, usage]
    ${more}
    connections:
${officesAsConnections(world.offices)}`
let text = ''
const t = await createInstallation((sound) => `${sound.slice(0, sound.indexOf('studio:'))
  .replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`)
  .replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`)
  .replace('https://sign-in.example.com', signIn.issuer)}studio:
  address: ${studio}
  orders: [releases, tests]
  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }
network: { noProxy: [127.0.0.1] }
releases:
  keys:
    - { name: Acme, publicKey: { file: ./studio-key.pem } }
areas:${area('office', 'roles: { administrator: { people: [owner@acme.test] }, operator: { people: [owner@acme.test] }, builder: { people: [editor@acme.test] }, finance-lead: { people: [admin@acme.test] } }')}${area('try-out', 'roles: { administrator: { people: [owner@acme.test] } }\n    forTests: true')}
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${world.model.origin}/v1", key: none } }
  areas:
${['office', 'try-out'].map((id) => `    ${id}: { main: { connection: made-up, model: made-up, prices: { input: "3.00", output: "15.00" } } }`).join('\n')}
`)
writeFileSync(join(t.folder, 'studio-key.pem'), publicKey)
const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
const env = { ...t.env, TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) }
Object.assign(t.env, env)
t.settings((made) => (text = made))
const file = join(t.folder, 'runtime.yaml')
writeFileSync(file, text)

let program: Program
/** Somebody of this Runtime who does by program what the walk does not look at. */
let helper: TestCaller
const ask = async (method: string, path: string, body?: unknown) => {
  const { status, body: said } = await call(program, helper, method, `/api/v1/areas/office${path}`, body)
  if (status >= 300) throw new Error(`${method} ${path} answers ${status}: ${JSON.stringify(said)}`)
  return said
}
const WORKERS: Record<string, { connection: string; who: string[] }> = {
  'credit-check': { connection: 'ledgerly', who: ['agent/credit-check/credit-expert', 'agent/credit-check/payment-reader', 'workflow/credit-check/check-customer'] },
  'new-offer': { connection: 'offerly', who: ['agent/new-offer/writer', 'workflow/new-offer/new-offer'] },
}

const DEEDS: Record<string, (input: any) => Promise<unknown>> = {
  /** A release that Studio offers comes in, and its agents and flows get what they need. */
  async install({ package: wanted, version }: { package: string; version: string }) {
    let digest = ''
    await until(`the release ${wanted} ${version} comes from Studio`, async () => {
      const { releases } = await ask('GET', '/studio/releases')
      digest = (releases as Array<{ digest: string; package: string; version: string }>).find((one) => one.package === wanted && one.version === version)?.digest ?? ''
      return digest !== ''
    }, 60_000)
    const { release } = await ask('POST', `/studio/releases/${digest}/install`)
    const { connection, who } = WORKERS[wanted]!
    const identity = { sponsor: helper.id, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { [connection]: connection } }
    for (const one of who) await ask('PUT', `/identities/${one}`, identity)
    return release.id
  },
  /** What the Runtime answers, also when it refuses. */
  async activate({ release }: { release: string }) {
    const { status, body } = await call(program, helper, 'POST', `/api/v1/areas/office/releases/${release}/activate`, { reason: 'Its tests passed.' })
    return { status, body }
  },
  async offer({ enquiryId, ...more }: { enquiryId: string }) {
    return (await ask('POST', '/workflows/new-offer/runs', { input: { ...ENQUIRY, ...more, enquiryId } })).runId
  },
  run: ({ id }: { id: string }) => ask('GET', `/runs/${id}`),
  /** What the made-up systems of both teams have now. */
  systems: async () => ({ offers: world.offices.shared.offerly.offers, notes: world.offices.shared.ledgerly.customers.map(({ customerId, note }) => ({ customerId, note })), booked: world.offices.shared.booked }),
  ask: ({ method, path, body }: { method: string; path: string; body?: unknown }) => ask(method, path, body),
}

let isStopping = false
async function stop(exit: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await Promise.all([world.stop(), signIn.close()])
  process.exit(exit)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
try {
  program = await t.start({ env, fetch: globalThis.fetch }, readSettings(file, env))
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, readSettings(file, env), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  helper = await addPerson(program, 'Hanna Helper', { office: ['operator', 'administrator', 'builder'] }, { email: 'hanna@acme.test' })
  console.log(`ready ${JSON.stringify({ address: `http://127.0.0.1:${port}/agents`, signIn: signIn.issuer })}`)
  for await (const line of createInterface({ input: process.stdin })) {
    const [, deed = '', number = '', input = '{}'] = /^(\S+) (\d+) (.*)$/.exec(line) ?? []
    // side by side: a deed can wait for what another one does
    void Promise.resolve(DEEDS[deed]?.(JSON.parse(input)) ?? Promise.reject(new Error(`There is no deed "${deed}".`)))
      .then((did) => ({ did: did ?? null }), (err: unknown) => ({ failed: err instanceof Error ? err.message : String(err) }))
      .then((said) => console.log(`did ${number} ${JSON.stringify(said)}`))
  }
} catch (err) {
  console.error(err)
  await stop(1)
}
