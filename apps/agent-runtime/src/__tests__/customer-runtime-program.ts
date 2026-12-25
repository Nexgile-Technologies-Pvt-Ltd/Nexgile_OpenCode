/**
 * The Runtime of a customer as a program, for apps/web/e2e/studio/whole-process.e2e.ts: the real program with an area for work and one for the
 * tests of drafts, the made-up finance system, and a model that follows a script and reads the letters of the template "Refund from a letter".
 * It has a database of its own on the server of TEST_DATABASE_URL, which goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/customer-runtime-program.ts <address of Studio> <pairing code> <file with the public key of the releases>
 *
 * It says "ready" when it is connected. Then its people wait for the first release: they install it, activate it, and start it with one letter
 * about 480.00 euros. It says "worked" with what came of it, as JSON, and ends with SIGTERM.
 */
import { copyFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { type Script, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const [address, code, publicKey] = process.argv.slice(2)
if (!address || !code || !publicKey) throw new Error('Needed: the address of Studio, a pairing code and the file with the public key.')

const readsLetters: Script = ({ input }) => {
  const { letter } = input as { letter: string }
  const amount = /(\d+\.\d\d) euros back/.exec(letter)
  return { says: { wish: /money back|euros back/.test(letter) ? 'refund' : 'other', invoiceId: /inv-\d+/.exec(letter)?.[0] ?? 'none', amount: amount?.[1] ?? '0.00', reason: /broken/.test(letter) ? 'broken' : 'other' } }
}
const business = await startFakeBusiness({ port: 0 })
const model = startScriptedModel()
model.script = readsLetters

const area = (id: string, more: string) => `
  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    roles: { administrator: { people: [administrator@acme.test] } }
    ${more}`
const ledgerly = (more = '') => `connections: { ledgerly: { kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: { env: LEDGERLY_KEY }${more} } }`
let text = ''
const t = await createInstallation((sound) => `${sound.slice(0, sound.indexOf('studio:'))}studio:
  address: ${address}
  orders: [releases, tests]
  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }
network: { noProxy: [127.0.0.1] }
releases:
  keys:
    - { name: Acme, publicKey: { file: ./studio-key.pem } }
areas:${area('finance', ledgerly())}${area('try-out', `forTests: true\n    ${ledgerly(`, test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`)}`)}
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
${['finance', 'try-out'].map((id) => `    ${id}: { main: { connection: made-up, model: made-up-1, prices: { input: "1.00", output: "2.00" } } }`).join('\n')}
`)
copyFileSync(publicKey, join(t.folder, 'studio-key.pem'))
const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
const env = { ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) }
Object.assign(t.env, env)
t.settings((made) => (text = made))
const file = join(t.folder, 'runtime.yaml')
writeFileSync(file, text)

let isStopping = false
async function stop(code: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await business.stop()
  await model.stop()
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
try {
  const program = await t.start({ env, fetch: globalThis.fetch }, readSettings(file, env))
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, readSettings(file, env), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  console.log('ready')

  const [operator, lead, administrator] = [await addPerson(program, 'Olga', { finance: ['operator'] }), await addPerson(program, 'Lena', { finance: ['finance-lead'] }), await addPerson(program, 'Adele', { finance: ['administrator'] })]
  const ask = async (who: TestCaller, method: string, path: string, body?: unknown) => {
    const answer = await call(program, who, method, `/api/v1/areas/finance${path}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${path} answers ${answer.status}: ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  let digest = ''
  await until('a release comes from Studio', async () => {
    const [first] = (await ask(operator, 'GET', '/studio/releases')).releases
    digest = first?.digest ?? ''
    return digest !== '' || isStopping
  }, 600_000)
  if (!isStopping) {
    const { release } = await ask(operator, 'POST', `/studio/releases/${digest}/install`)
    await ask(administrator, 'PUT', `/identities/workflow/${release.package}/refund`, { sponsor: lead.id, until: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } })
    await ask(operator, 'POST', `/releases/${release.id}/activate`, { reason: 'Its tests passed.' })
    const { runId } = await ask(operator, 'POST', '/workflows/refund/runs', { input: { letterId: 'letter-7', customerId: 'cus-1001', letter: 'The chairs of invoice inv-1001 arrived broken. I want my money back.' } })
    const run = () => ask(operator, 'GET', `/runs/${runId}`)
    const isOver = ({ state }: { state: string }) => ['done', 'failed', 'canceled'].includes(state)
    let approval: { id: string } | undefined
    await until('it asks a person, or is over', async () => {
      approval = (await ask(lead, 'GET', '/inbox?kind=approval')).entries.find((entry: { run: string }) => entry.run === runId)
      return approval !== undefined || isOver(await run())
    })
    if (approval) await ask(lead, 'POST', `/approvals/${approval.id}/decide`, { answer: 'yes', reason: 'I looked at the chairs.' })
    await until('it is over', async () => isOver(await run()))
    // the finance system itself says what was paid back
    const refunds = (await (await fetch(`${business.urls.ledgerly}/refunds?invoiceId=inv-1001`, { headers: { 'X-Api-Key': DEV_LEDGERLY.apiKeys.clerk } })).json()) as { items: Array<{ amount: string }> }
    console.log(`worked ${JSON.stringify({ version: release.version, askedAPerson: approval !== undefined, state: (await run()).state, refunds: refunds.items.map(({ amount }) => amount) })}`)
  }
} catch (err) {
  console.error(err)
  await stop(1)
}
