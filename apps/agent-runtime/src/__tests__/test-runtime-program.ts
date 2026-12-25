/**
 * The test Runtime of ours (STU-10, docs/agents/try-a-draft.md) as a program for apps/web/e2e/studio/try.e2e.ts: the real Runtime with one area
 * for tests, the made-up finance system, one for each try, and a scripted model that reads a letter of the example `refund`. It has a database of
 * its own on the server of TEST_DATABASE_URL, which goes with it. An agent with the helper "clerk" asks it, and the clerk books the refund.
 *
 *     bun apps/agent-runtime/src/__tests__/test-runtime-program.ts <address of Studio> <pairing code>
 *
 * It says "ready" when it is connected, and ends with SIGTERM.
 */
import { startVendors } from '@nexgile/agent-runtime/testing'
import { DEV_LEDGERLY, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { createInstallation } from './test-program.ts'

const [address, code] = process.argv.slice(2)
if (!address || !code) throw new Error('Needed: the address of Studio and a pairing code.')

const business = await startFakeBusiness({ port: 0 })
const vendors = await startVendors()
/** It finds the invoice and the amount in a letter such as "inv-1009 arrived broken, pay back 520.00". */
vendors.plan(...Array.from({ length: 1_000 }, () => ({ body }: { body: Record<string, unknown> }) => {
  const [, invoiceId = 'none', amount = '0.00'] = /(inv-\d+) arrived broken, pay back (\d+\.\d\d)/.exec(JSON.stringify(body)) ?? []
  const names = ((body.tools ?? []) as Array<{ function: { name: string } }>).map((tool) => tool.function.name)
  const name = ['clerk', 'book-refund'].find((one) => names.includes(one))
  if (name === undefined) return { kind: 'text' as const, text: [JSON.stringify({ invoiceId, amount, reason: 'broken' })] }
  const isDone = (body.messages as Array<{ role: string }>).some(({ role }) => role === 'tool')
  if (isDone) return { kind: 'text' as const, text: [JSON.stringify({ refund: 'booked' })] }
  const letter = `${invoiceId} arrived broken, pay back ${amount}`
  return { kind: 'tool' as const, name, input: JSON.stringify(name === 'clerk' ? { letter } : { invoiceId, amount, reason: 'broken' }) }
}))
const model = (name: string) => `{ connection: scripted, model: ${name}, prices: { input: "1.00", output: "5.00" } }`
const t = await createInstallation(
  (text) => `${text.slice(0, text.indexOf('studio:'))}studio:
  address: ${address}
  orders: [try]
areas:
  try-out:
    name: Try out
    timeZone: Europe/Berlin
    forTests: true
    roles: { administrator: { people: [operator@example.com] } }
    connections:
      ledgerly:
        kind: http
        settings: { url: "https://ledgerly.example.com", sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
        test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { scripted: { kind: openai-compatible, address: "${vendors.address}/v1", key: none } }
  areas: { try-out: { main: ${model('careful-1')}, reserve: ${model('careful-1-reserve')}, small: ${model('quick-2')} } }
`)
let isStopping = false
async function stop(code: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await business.stop()
  await vendors.close()
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
try {
  await t.start({ env: { ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }, fetch: globalThis.fetch })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, t.env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
