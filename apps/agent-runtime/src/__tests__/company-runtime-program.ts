/**
 * One of several Runtimes of a large company as a program, for apps/web/e2e/studio/walk-administrator.e2e.ts (FIN-3, #2089): the real program
 * with its Console, an area for work and one for the tests of drafts, the made-up finance system, a sign-in service with the test people, and
 * a model that follows a script and reads the letters of the template "Refund from a letter". It has a database of its own on the server of
 * TEST_DATABASE_URL, which goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/company-runtime-program.ts <what, as JSON>
 *
 * It says "ready" with its address when it is connected. Then it takes a line for each deed of `DEEDS`, `<name> <number> <JSON>`, and says
 * `did <number>` with what came of it. It ends with SIGTERM.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { startFakeSignIn } from '../../../../infra/dev/fake-sign-in.ts'
import { startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { freePort } from './free-port.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const { studio, code, publicKey, area, name, timeZone, keepsBack = [] } = JSON.parse(process.argv[2] ?? '{}') as
  { studio: string; code: string; publicKey: string; area: string; name: string; timeZone: string; keepsBack?: string[] }
if (!studio || !code || !publicKey || !area) throw new Error('Needed: the address of Studio, a pairing code, the public key of the releases and the area.')

const [business, port] = [await startFakeBusiness({ port: 0 }), await freePort()]
const signIn = await startFakeSignIn({
  clientId: 'agents', clientSecret: 'hidden-word', license: null,
  users: [['owner', 'Olivia Owner'], ['admin', 'Adam Admin'], ['editor', 'Eddie Editor'], ['member', 'Mia Member'], ['viewer', 'Victor Viewer']].map(([who, name]) => ({ email: `${who}@acme.test`, name: name! })),
})
const model = startScriptedModel()
/** Whom an alert calls: what came is kept as it came. */
const calls: unknown[] = []
const onCall = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: async (request) => (calls.push(await request.json()), Response.json({})) })

const ledgerly = (more = '') => `connections: { ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY }${more} } }`
const priced = (id: string) => `    ${id}: { main: { connection: made-up, model: made-up-1, prices: { input: "25.00", output: "50.00" } } }`
let text = ''
const t = await createInstallation((sound) => `${sound.slice(0, sound.indexOf('studio:'))
  .replace('https://tools.example.com/agents', `http://127.0.0.1:${port}/agents`)
  .replace('listen: 127.0.0.1:0', `listen: 127.0.0.1:${port}`)
  .replace('https://sign-in.example.com', signIn.issuer)}studio:
  address: ${studio}
  orders: [releases, try, tests, rules]
  contentRules: true
  keepsBack: [${keepsBack.join(', ')}]
  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }
network: { noProxy: [127.0.0.1] }
releases:
  keys:
    - { name: Nordwerk, publicKey: { file: ./studio-key.pem } }
areas:
  ${area}:
    name: ${name}
    timeZone: ${timeZone}
    features: [alerts, budgets, quality, settings, connections, usage]
    roles: { administrator: { people: [admin@acme.test] }, auditor: { people: [viewer@acme.test] } }
    ${ledgerly()}
  try-out:
    name: Try-out
    timeZone: ${timeZone}
    roles: { administrator: { people: [admin@acme.test] } }
    forTests: true
    ${ledgerly(`, test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`)}
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
${[area, 'try-out'].map(priced).join('\n')}
`)
writeFileSync(join(t.folder, 'studio-key.pem'), publicKey)
const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
const env = { ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) }
Object.assign(t.env, env)
t.settings((made) => (text = made))
const file = join(t.folder, 'runtime.yaml')
writeFileSync(file, text)

let program: Program | null = null
const start = async () => void (program = await t.start({ env, fetch: globalThis.fetch }, readSettings(file, env)))
/** Somebody of this Runtime who does by program what the walk does not look at. */
let helper: TestCaller
const ask = async (method: string, path: string, body?: unknown) => {
  const answer = await call(program!, helper, method, `/api/v1/areas/${area}${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path} answers ${answer.status}: ${JSON.stringify(answer.body)}`)
  return answer.body
}
const mails = () => {
  const folder = join(t.folder, 'mail')
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.txt')).toSorted().map((name) => readFileSync(join(folder, name), 'utf8')) : []
}

const DEEDS: Record<string, (input: any) => Promise<unknown>> = {
  /** The newest release of a package that Studio offers comes in and works. `sponsor`: the email of who answers for it. */
  async install({ package: wanted, version }: { package: string; version?: string }) {
    let digest = ''
    await until(`the release ${wanted} ${version ?? ''} comes from Studio`, async () => {
      const { releases } = await ask('GET', '/studio/releases')
      digest = (releases as Array<{ digest: string; package: string; version: string }>).find((one) => one.package === wanted && (version === undefined || one.version === version))?.digest ?? ''
      return digest !== ''
    }, 60_000)
    const { release } = await ask('POST', `/studio/releases/${digest}/install`)
    const identity = { sponsor: helper.id, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } }
    for (const who of [`workflow/${wanted}/refund`, `agent/${wanted}/letter-reader`]) await ask('PUT', `/identities/${who}`, identity)
    await ask('POST', `/releases/${release.id}/activate`, { reason: 'Its tests passed.' })
    return { id: release.id, version: release.version }
  },
  /** A letter comes in. It answers with the run as it is when it asks a person or is over. */
  async letter({ invoice = 'inv-1001', amount, customer = 'cus-1001' }: { invoice?: string; amount: string; customer?: string }) {
    const { runId } = await ask('POST', '/workflows/refund/runs', { input: { letterId: `letter-${crypto.randomUUID().slice(0, 8)}`, customerId: customer, letter: `The chairs of invoice ${invoice} arrived broken. I want my ${amount} euros back.` } })
    let state = ''
    let asks = false
    await until('it asks a person, waits, or is over', async () => {
      state = (await ask('GET', `/runs/${runId}`)).state
      asks = (await ask('GET', '/inbox?kind=approval')).entries.some((entry: { run: string }) => entry.run === runId)
      return asks || ['done', 'failed', 'canceled', 'waiting'].includes(state)
    })
    return { runId, state, asks }
  },
  ask: ({ method, path, body }: { method: string; path: string; body?: unknown }) => ask(method, path, body),
  mails: async () => mails(),
  calls: async () => calls,
  onCall: async () => ({ address: `${onCall.url.origin}/agents` }),
  /** The Runtime stands still, as when its server is away, and comes back with `start`. */
  stop: async () => void (await program!.stop()),
  start,
  log: async ({ word }: { word: string }) => t.lines.filter(({ event }) => event.includes(word)),
}

let isStopping = false
async function stop(exit: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await Promise.all([business.stop(), model.stop(), signIn.close(), onCall.stop(true)])
  process.exit(exit)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
try {
  await start()
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, readSettings(file, env), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  helper = await addPerson(program!, 'Hanna Helper', { [area]: ['operator', 'administrator'] }, { email: 'hanna@acme.test' })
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
