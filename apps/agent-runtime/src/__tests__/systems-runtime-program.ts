/**
 * A connected Runtime with made-up systems for customers and tickets (CNX-8), as a program for apps/web/e2e/studio/company-fields.e2e.ts and for a
 * walk by hand: it says which fields the made-up companies of infra/dev/fake-apps have. Everything of it goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/systems-runtime-program.ts <address of Studio> <pairing code>
 *
 * It says "ready" when it is connected. `field Case Floor__c Floor` on its input makes a field in the made-up Salesforce; then it says "did". It
 * ends with SIGTERM.
 */
import { createInterface } from 'node:readline'
import { startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { SYSTEM_SECRETS, systemsOf } from './studio-fields-systems.ts'
import { createInstallation } from './test-program.ts'

const [address, code] = process.argv.slice(2)
if (!address || !code) throw new Error('Needed: the address of Studio and a pairing code.')

const apps = await startFakeApps({ port: 0 })
const t = await createInstallation((text) => `${text.slice(0, text.indexOf('studio:'))}studio:
  address: ${address}
  orders: [releases, fields]
areas:
  try-out:
    name: Try out
    timeZone: Europe/Berlin
    forTests: true
    features: [connections]
    roles: { administrator: { people: [operator@example.com] } }
    connections:
${systemsOf(apps.url)}`)
let isStopping = false
async function stop(code: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await apps.stop()
  process.exit(code)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
createInterface({ input: process.stdin }).on('line', (line) => {
  const [, kind, name, label] = line.split(' ')
  apps.do('salesforce', 'add_field', { kind, name, label }).then(() => console.log('did'), (err: unknown) => console.log(`did not ${String(err)}`))
})
try {
  await t.start({ connectionsIn: 'database', env: { ...t.env, ...SYSTEM_SECRETS }, fetch: globalThis.fetch })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, t.env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
