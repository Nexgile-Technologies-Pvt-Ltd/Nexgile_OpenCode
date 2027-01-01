/**
 * A connected Runtime that asks five systems of a company for one question (ACR-4), as a program for apps/web/e2e/studio/try-across.e2e.ts and for a walk by hand: Lumina Lamps (`lamps-world.ts`)
 * in an area for tests, and a model that does what the message says. Everything of it goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/lamps-runtime-program.ts <address of Studio> <pairing code> [off]
 *
 * With `off`, questions over several sources are switched off there. It says "ready" when it is connected. A line on its input is run as SQL by the owner of the systems, and then it says "did".
 * It ends with SIGTERM.
 */
import { createInterface } from 'node:readline'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { LampsWorld } from './lamps-world.ts'
import { createInstallation } from './test-program.ts'

const [address, code, without] = process.argv.slice(2)
if (!address || !code) throw new Error('Needed: the address of Studio and a pairing code.')

const world = await LampsWorld.open()
const t = await createInstallation((text) => `${text.slice(0, text.indexOf('studio:'))}studio:
  address: ${address}
  orders: [releases, try]
network: { noProxy: [127.0.0.1] }
areas:
  try-out:
    name: Try out
    timeZone: Europe/Berlin
    forTests: true
    features: [chat, connections, questions${without === 'off' ? '' : ', across'}]
    roles: { administrator: { people: [operator@example.com] } }
    connections:
${world.connections(', test: true')}${world.models('try-out')}`, undefined, without === 'off' ? { off: ['across'] } : {})
let isStopping = false
async function stop(code: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await world.stop()
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
createInterface({ input: process.stdin }).on('line', (line) => {
  world.admin.unsafe(line).then(() => console.log('did'), (err: unknown) => console.log(`did not ${String(err)}`))
})
try {
  const env = { ...t.env, ...world.env }
  await t.start({ connectionsIn: 'database', env, fetch: globalThis.fetch })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
