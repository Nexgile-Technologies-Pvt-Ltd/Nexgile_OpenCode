/**
 * A connected Runtime whose agent puts charts, documents and pages beside a conversation (TLK-1), as a program for apps/web/e2e/studio/try-sheets.e2e.ts and for a walk by
 * hand: the example "turnover" with the made-up finance system and the scripted model of `helpdesk.ts`. Everything of it goes with it.
 *
 *     bun apps/agent-runtime/src/__tests__/sheets-runtime-program.ts <address of Studio> <pairing code>
 *
 * It says "ready" when it is connected. A line on its input is what the model says to the messages from now on, one after the other for each, as JSON (`Says[]` of
 * `helpdesk.ts`), and then it says "did". "heard" says the last message as the model has heard it. It ends with SIGTERM.
 */
import { createInterface } from 'node:readline'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { HelpdeskWorld, type Says } from './helpdesk.ts'
import { createInstallation } from './test-program.ts'
import { inTurn, soldIn2026 } from './turnover-world.ts'

const [address, code] = process.argv.slice(2)
if (!address || !code) throw new Error('Needed: the address of Studio and a pairing code.')

const world = new HelpdeskWorld()
world.turnover = soldIn2026()
world.script = () => 'Good morning.'
const t = await createInstallation((text) => world.settings(text)
  .replace('address: https://studio.example.com', `address: ${address}\n  orders: [releases, try]`)
  .replace('sign_in: none } }', 'sign_in: none }, test: true }')
  .replace('    connections:\n', '    forTests: true\n    content: { places: { input: { email: hide, iban: refuse } } }\n    connections:\n')
  .replace(/features: \[chat\]/, 'features: [chat, files, questions]'))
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
  if (line === 'heard') return console.log(`heard ${JSON.stringify(world.heard.at(-1)?.asked.at(-1) ?? null)}`)
  try {
    world.script = inTurn(...(JSON.parse(line) as Says[]))
    console.log('did')
  } catch (err) {
    console.log(`did not ${String(err)}`)
  }
})
try {
  await t.start({ fetch: (url, init) => (String(url).startsWith(address) ? fetch(url, init) : world.fetch(url, init)) })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, t.env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
