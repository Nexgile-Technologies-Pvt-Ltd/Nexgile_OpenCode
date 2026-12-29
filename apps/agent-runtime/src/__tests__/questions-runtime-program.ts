/**
 * A connected Runtime that answers questions about tables (DAT-5), as a program for apps/web/e2e/studio/try-tables.e2e.ts and for a walk by hand: the made-up
 * company of the example "figures" in a database for tests, and the scripted model of `figures-desk.ts`, which does what the message says. Everything of it goes
 * with it.
 *
 *     bun apps/agent-runtime/src/__tests__/questions-runtime-program.ts <address of Studio> <pairing code>
 *
 * It says "ready" when it is connected. A line on its input is run as SQL by the owner of the database, and then it says "did". It ends with SIGTERM.
 */
import { createInterface } from 'node:readline'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { FiguresDesk } from './figures-desk.ts'
import { createInstallation } from './test-program.ts'

const [address, code] = process.argv.slice(2)
if (!address || !code) throw new Error('Needed: the address of Studio and a pairing code.')

const desk = await FiguresDesk.open()
const t = await createInstallation((text) => `${text.slice(0, text.indexOf('studio:'))}studio:
  address: ${address}
  orders: [releases, try]
network: { noProxy: [127.0.0.1] }
areas:
  try-out:
    name: Try out
    timeZone: Europe/Berlin
    forTests: true
    features: [chat, connections, questions]
    roles: { administrator: { people: [operator@example.com] } }
    connections:
      ${desk.world.connection.replace(', secret:', ', test: true, secret:')}
models:
  exchangeRates: { EUR: "1.10" }
  connections:
${desk.connection}  areas:
    try-out: ${desk.models}
`)
let isStopping = false
async function stop(code: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await desk.world.stop()
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
createInterface({ input: process.stdin }).on('line', (line) => {
  desk.world.admin.unsafe(line).then(() => console.log('did'), (err: unknown) => console.log(`did not ${String(err)}`))
})
try {
  const env = { ...t.env, ...desk.world.env }
  await t.start({ connectionsIn: 'database', env, fetch: globalThis.fetch })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
