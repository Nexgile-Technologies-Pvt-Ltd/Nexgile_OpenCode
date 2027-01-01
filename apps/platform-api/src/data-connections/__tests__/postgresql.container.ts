/**
 * WIS-4 (#2366): a PostgreSQL that wants to see a certificate, in a container: `bun run test:databases postgresql`. The one of the other tests has no encryption.
 * https://www.postgresql.org/docs/current/auth-cert.html
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DataConnectionBody } from '@nexgile/platform-client'
import { makeCertificates } from '../../../../../packages/agent-runtime/src/testing/databases.ts'
import { type DataWorld, dataWorld } from './data-world.ts'
import { goesTheWay } from './systems-tests.ts'

/** `TEST_POSTGRESQL_IMAGE=postgres:18` tries another version. The usual one is that of the test stack (infra/dev/compose.yml). */
const IMAGE = process.env.TEST_POSTGRESQL_IMAGE || 'pgvector/pgvector:1.0.0-pg16-trixie@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30'
const word = () => `Pass1${randomBytes(12).toString('hex')}`
const [admin, asks] = [word(), word()]
/** One account shows only its certificate, the other one its certificate and a password. Nobody comes in without encryption. */
const RULES = 'local all all trust\nhostssl shop reads all cert map=shown\nhostssl shop asks all scram-sha-256 clientcert=verify-ca\n'
const SHOP = `
  create role reads login; create role asks login password '${asks}'; create schema sales;
  create table sales.orders (id int primary key, total numeric(12, 2)); insert into sales.orders select n, n * 1.5 from generate_series(1, 6) n;
  revoke create on schema public from public; grant usage on schema sales to reads, asks; grant select on sales.orders to reads, asks;`

let x: DataWorld
let folder: string
let machine = ''
let port = 0
async function docker(args: string[], stdin = ''): Promise<string> {
  const child = Bun.spawn(['docker', ...args], { env: { ...process.env, POSTGRES_PASSWORD: admin }, stdin: new Blob([stdin]), stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`docker ${args[0]} ended with ${code}: ${err.trim()}`)
  return out.trim()
}
const file = (name: string) => readFileSync(join(folder, name), 'utf8')

beforeAll(async () => {
  ;[x, folder] = await Promise.all([dataWorld(), makeCertificates()])
  // the server takes a key only when it is its own
  const start = 'cp -r /given /own && chown -R postgres /own && chmod 600 /own/server.key && exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/own/server.pem -c ssl_key_file=/own/server.key -c ssl_ca_file=/own/ca.pem'
  machine = await docker(['run', '-d', '--rm', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=shop', '-v', `${folder}:/given:ro`, '-p', '127.0.0.1::5432', '--entrypoint', 'sh', IMAGE, '-c', start])
  port = Number((await docker(['port', machine, '5432/tcp'])).split(':').at(-1))
  const inside = (command: string[], stdin = '') => docker(['exec', '-i', '-u', 'postgres', machine, ...command], stdin)
  // over the network: until the first start is done, it listens on its socket alone
  for (const end = Date.now() + 60_000; ; await Bun.sleep(500)) {
    try { await inside(['pg_isready', '-h', '127.0.0.1', '-d', 'shop']); break } catch (error) { if (Date.now() > end) throw error }
  }
  await inside(['psql', '-v', 'ON_ERROR_STOP=1', '-d', 'shop'], SHOP)
  await inside(['sh', '-c', 'cat > "$PGDATA/pg_hba.conf"'], RULES)
  await inside(['sh', '-c', 'cat > "$PGDATA/pg_ident.conf"'], 'shown test-client reads\n')
  await inside(['psql', '-d', 'shop', '-c', 'select pg_reload_conf()'])
}, 200_000)
afterAll(async () => {
  if (machine) await docker(['stop', '--time', '1', machine])
  if (folder) rmSync(folder, { recursive: true, force: true })
  await x?.close()
}, 60_000)

let count = 0
const body = (user: string, secret: Record<string, string>, settings: Record<string, string | number> = {}): DataConnectionBody =>
  ({ name: `certificate ${++count}`, system: 'postgresql', way: 'certificate', settings: { host: 'localhost', port, database: 'shop', user, ca: file('ca.pem'), ...settings }, secret })
const shown = () => `${file('client.pem')}\n${file('client.key')}`

test('an account shows its certificate, alone or with a password, and its key may be locked', async () => {
  const alone = await goesTheWay({ x }, body('reads', { certificate: shown() }))
  expect(alone.proof!.steps.find(({ name }) => name === 'certificate')).toMatchObject({ state: 'yes' })
  await goesTheWay({ x }, body('asks', { certificate: shown(), password: asks }))
  const lock = word()
  const made = Bun.spawnSync(['openssl', 'pkcs8', '-topk8', '-v2', 'aes-256-cbc', '-in', join(folder, 'client.key'), '-passout', 'env:LOCK'], { env: { ...process.env, LOCK: lock } })
  await goesTheWay({ x }, body('reads', { certificate: `${file('client.pem')}\n${made.stdout.toString()}`, certificate_password: lock }))
}, 60_000)

test('a server of an authority that nobody named, and a certificate that is not enough, are said', async () => {
  const wrongIn = async (what: DataConnectionBody) => {
    const { connection: { id } } = await x.call(x.P.admin, 'POST', x.at(), what, 201)
    await x.work()
    const { state, proof } = await x.get(id)
    return [state, proof!.steps.find((step) => step.state === 'no')?.name]
  }
  const { ca: _, ...nobody } = body('reads', { certificate: shown() }).settings
  expect(await wrongIn({ ...body('reads', { certificate: shown() }), settings: nobody })).toEqual(['failing', 'certificate'])
  expect(await wrongIn(body('asks', { certificate: shown(), password: word() }))).toEqual(['failing', 'sign_in'])
}, 60_000)
