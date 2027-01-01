/**
 * A connected Runtime whose area tells of its databases (CMP-3), as a program for apps/web/e2e/company-map-sources.e2e.ts and for a walk by hand.
 *
 *     bun apps/agent-runtime/src/__tests__/databases-runtime-program.ts <address of Studio> <pairing code> '[{"name":"crm","database":"…","user":"…","password":"…"}]'
 *
 * The databases are in the PostgreSQL of `TEST_DATABASE_URL`. It says "way <host> <port>" first: there they can be reached by the same name from Cowork too. It says "ready"
 * when it is connected, and "did" after each of these lines on its input: `cut` and `lay` cut the way to the databases and lay it again. It ends with SIGTERM.
 */
import { createInterface } from 'node:readline'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { createInstallation } from './test-program.ts'
import { HOST, wayTo } from './way-to.ts'

const [address, code, given] = process.argv.slice(2)
if (!address || !code || !given) throw new Error('Needed: the address of Studio, a pairing code and the databases.')
const databases = JSON.parse(given) as Array<{ name: string; database: string; user: string; password: string }>

const { hostname: host, port } = new URL(process.env.TEST_DATABASE_URL!)
const way = await wayTo({ host, port: Number(port || 5432) })
console.log(`way ${HOST} ${way.port()}`)
const t = await createInstallation((text) => `${text.slice(0, text.indexOf('studio:'))}studio:
  address: ${address}
  orders: [releases]
areas:
  sales:
    name: Sales
    timeZone: Europe/Berlin
    features: [connections]
    tellsSources: true
    roles: { administrator: { people: [operator@example.com] } }
    connections:
${databases.map(({ name, database, user }, at) => `      ${name}: ${JSON.stringify({ kind: 'sql', settings: { system: 'postgresql', host: HOST, port: way.port(), database, user, tls: 'off' }, secret: { env: `DATABASE_${at}` } })}\n`).join('')}`)
let isStopping = false
async function stop(ends: number): Promise<void> {
  if (isStopping) return
  isStopping = true
  await t.drop()
  await way.cut().catch(() => {})
  process.exit(ends)
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void stop(0))
const deeds: Record<string, () => Promise<void>> = { cut: way.cut, lay: way.begin }
createInterface({ input: process.stdin }).on('line', (line) => {
  Promise.resolve().then(() => deeds[line]!()).then(() => console.log('did'), (err: unknown) => console.log(`did not ${String(err)}`))
})
try {
  await t.start({ connectionsIn: 'database', env: { ...t.env, ...Object.fromEntries(databases.map(({ password }, at) => [`DATABASE_${at}`, password])) }, fetch: globalThis.fetch })
  const failed = await studioCommand(readStudioCommand(['pair', '--code', code])!, t.settings(), { out: () => {}, err: (line) => console.error(line) }, t.env)
  if (failed) await stop(failed)
  console.log('ready')
} catch (err) {
  console.error(err)
  await stop(1)
}
