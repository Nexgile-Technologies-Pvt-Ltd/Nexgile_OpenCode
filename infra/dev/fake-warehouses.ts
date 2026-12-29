#!/usr/bin/env bun
/**
 * The made-up warehouses of the agent stack (DAT-2, #2004; ports 4160 to 4165 and 4171): a Snowflake, a Databricks, a BigQuery, a Redshift and, beside
 * them, a DynamoDB (DAT-3, #2005), with one small shop in each. Development and tests only: with NEXGILE_ENV set to staging or production it exits 1 at once. It listens on 127.0.0.1 and calls nobody.
 *
 *   4160  /_dev              what to type into the page "Add a database" for each of them, as a page; for a program the same as JSON
 *   4161  Snowflake          4162  Databricks    4163  BigQuery    4164  Redshift    4165  the services of AWS that give a password for Redshift
 *   4171  DynamoDB           between them stand the made-up website and the made-up indexes of `agents:dev`
 *
 * A warehouse refuses what the real one refuses: the parts of `infra/dev/fake-warehouses/` name the documents of the vendors. Its rows are in a database
 * of a PostgreSQL, which it makes at each start and takes away at the end. A test or a developer orders a fault and looks at what was asked:
 *
 *   GET    /_dev/questions?system=snowflake   the questions as whoever pays sees them: their text, label, state and what they read
 *   POST   /_dev/faults      { "system": "snowflake", "fault": "too_many", "times": 1, "path"? } orders a fault (`FAULTS` in fake-warehouses/core.ts)
 *   DELETE /_dev/faults      takes every order back
 *   POST   /_dev/sleep       { "system": "snowflake", "seconds": 20 }: nobody has asked for a while, so the next question waits until the warehouse is awake
 *
 * Usage: bun infra/dev/fake-warehouses.ts --database postgres://postgres@127.0.0.1:5443/postgres [--port 4160] [--keep <file>]
 * `--keep` names a file for the made-up keys, so that a connection that somebody saved still works after a new start.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { escapeHtml, html } from './fake-apps/oauth.ts'
import { FAULTS, type FaultOrder, PORTS_AFTER_PAGE } from './fake-warehouses/core.ts'
import { dropLeftStores } from './fake-warehouses/store.ts'
import { type Kept, MADE_UP_NAMES, type MadeUpName, newKept, startWarehouses, type Warehouses } from './fake-warehouses/world.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const FAKE_WAREHOUSES_PORT = 4160
const PORT_VARIABLE = 'NEXGILE_DEV_WAREHOUSES_PORT'
const HOST = '127.0.0.1'
const TITLES: Record<MadeUpName, string> = { snowflake: 'Snowflake', databricks: 'Databricks', bigquery: 'BigQuery', redshift: 'Redshift', dynamodb: 'DynamoDB' }
const MOST_BODY = 64 * 1024

class Wrong extends Error {}
const systemIn = (value: unknown): MadeUpName => {
  if (!MADE_UP_NAMES.includes(value as MadeUpName)) throw new Wrong(`"system" is one of ${MADE_UP_NAMES.join(', ')}`)
  return value as MadeUpName
}
const numberIn = (value: unknown, name: string, most: number): number => {
  if (typeof value !== 'number' || !(value >= 0 && value <= most)) throw new Wrong(`"${name}" is a number up to ${most}`)
  return value
}
const orderIn = ({ fault, times = 1, path }: Record<string, unknown>): FaultOrder => {
  if (!FAULTS.includes(fault as FaultOrder['fault'])) throw new Wrong(`"fault" is one of ${FAULTS.join(', ')}`)
  if (path !== undefined && typeof path !== 'string') throw new Wrong('"path" is a text')
  return { fault: fault as FaultOrder['fault'], times: numberIn(times, 'times', 1000), ...(path !== undefined && { path }) }
}

const loginsOf = (warehouses: Warehouses) => MADE_UP_NAMES.map((system) => ({ system, title: TITLES[system], reads: warehouses[system].reads, writes: warehouses[system].writes }))

function pageOf(warehouses: Warehouses): string {
  const table = (rows: Array<[string, unknown]>): string => `<dl>${rows.map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd><pre>${escapeHtml(String(value))}</pre></dd>`).join('')}</dl>`
  return `<style>dl{display:grid;grid-template-columns:9rem 1fr;gap:.2rem 1rem}dd{margin:0;min-width:0}pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>Made-up warehouses</h1>
<p>What to type into the page "Add a database" of the Console. Each has a shop with 120 orders of four customers in the tables <code>orders</code> and <code>customers</code>, of the schema <code>shop</code> where there are schemas.</p>
${loginsOf(warehouses).map(({ title, reads, writes }) => `<h2>${title}</h2>${table([...Object.entries(reads.settings), ...Object.entries(reads.secret)])}<details><summary>An account that may write, which a connection must refuse</summary>${table([...Object.entries(writes.settings).filter(([name, value]) => reads.settings[name] !== value), ...Object.entries(writes.secret)])}</details>`).join('\n')}`
}

/** `{ url, warehouses, close }`: with `port` 0 each part takes a free one. */
export async function startFakeWarehouses({ database, port = 0, kept }: { database: string; port?: number; kept?: Kept }): Promise<{ url: string; warehouses: Warehouses; close(): Promise<void> }> {
  const warehouses = await startWarehouses({ url: database, ...(kept && { kept }), ...(port > 0 && { ports: PORTS_AFTER_PAGE.map((after) => port + after) }) })
  const answer = async (method: string, url: URL, text: string): Promise<{ status: number; body: unknown }> => {
    const given = (): Record<string, unknown> => {
      const value: unknown = (() => { try { return JSON.parse(text) } catch { return null } })()
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Wrong('the body is no JSON object')
      return value as Record<string, unknown>
    }
    switch (`${method} ${url.pathname}`) {
      case 'GET /healthz': return { status: 200, body: { ok: true, name: 'fake-warehouses' } }
      case 'GET /_dev': return { status: 200, body: { warehouses: loginsOf(warehouses) } }
      case 'GET /_dev/questions': {
        const asked = url.searchParams.get('system')
        return { status: 200, body: { questions: (asked === null ? MADE_UP_NAMES : [systemIn(asked)]).flatMap((system) => warehouses[system].questions().slice(-500).map((question) => ({ system, ...question }))) } }
      }
      case 'POST /_dev/faults': {
        const { system, ...order } = given()
        warehouses[systemIn(system)].order(orderIn(order))
        return { status: 200, body: { ordered: true } }
      }
      case 'DELETE /_dev/faults':
        for (const system of MADE_UP_NAMES) warehouses[system].settle()
        return { status: 200, body: { ordered: false } }
      case 'POST /_dev/sleep': {
        const { system, seconds } = given()
        warehouses[systemIn(system)].sleep(numberIn(seconds, 'seconds', 600) * 1000)
        return { status: 200, body: { sleeps: true } }
      }
      default: return { status: 404, body: { error: 'There is nothing at this address. GET /_dev says what there is.' } }
    }
  }
  const server = createServer((request, response) => {
    void (async () => {
      // no page of another address may order something here: a browser asks first for what is no form, and nothing answers it
      if (request.method === 'POST' && request.headers['content-type']?.split(';')[0] !== 'application/json') return void response.writeHead(415).end('The body is JSON, with the content type application/json.')
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of request) {
        size += (chunk as Buffer).length
        if (size > MOST_BODY) return void response.writeHead(413, { connection: 'close' }).end()
        chunks.push(chunk as Buffer)
      }
      const url = new URL(request.url ?? '/', `http://${HOST}`)
      if (request.method === 'GET' && url.pathname === '/_dev' && request.headers.accept?.includes('text/html')) {
        const { status, headers, body } = html(200, 'Made-up warehouses', pageOf(warehouses))
        return void response.writeHead(status, headers).end(body as string)
      }
      const { status, body } = await answer(request.method ?? 'GET', url, Buffer.concat(chunks).toString('utf8')).catch((error: unknown) => {
        if (error instanceof Wrong) return { status: 400, body: { error: error.message } }
        throw error
      })
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    })().catch((error: unknown) => {
      console.error('[fake-warehouses]', error)
      if (!response.headersSent) response.writeHead(500).end()
    })
  })
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, HOST, resolve))
  } catch (error) {
    await warehouses.close()
    throw error
  }
  return {
    url: `http://${HOST}:${(server.address() as AddressInfo).port}`,
    warehouses,
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
      await warehouses.close()
    },
  }
}

export interface FakeWarehousesArgs {
  port: number
  database: string
  keep: string | null
}
export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): FakeWarehousesArgs {
  const args = { port: Number(env[PORT_VARIABLE] || FAKE_WAREHOUSES_PORT), database: '', keep: null as string | null }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--port') args.port = Number(argv[++i])
    else if (arg === '--database') args.database = String(argv[++i])
    else if (arg === '--keep') args.keep = String(argv[++i])
    else throw new Error(`unknown option ${String(arg).slice(0, 40)}: the options are --database, --port and --keep`)
  }
  if (!Number.isInteger(args.port) || args.port < 0 || args.port > 65_535 - Math.max(...PORTS_AFTER_PAGE)) throw new Error(`--port ${args.port} is not a port number`)
  const host = URL.canParse(args.database) ? new URL(args.database).hostname : ''
  if (![HOST, '[::1]', 'localhost'].includes(host)) throw new Error('--database names a PostgreSQL of this machine: the made-up warehouses keep their rows there')
  return args
}

/** The made-up keys of the last start, else new ones. */
export function keptIn(file: string): Kept {
  if (existsSync(file)) {
    const { key, secrets } = JSON.parse(readFileSync(file, 'utf8')) as Partial<Kept>
    if (key?.secret && key.body && secrets?.reads && secrets.writes) return { key, secrets }
  }
  const kept = newKept()
  writeFileSync(file, JSON.stringify(kept), { mode: 0o600 })
  return kept
}

if (import.meta.main) {
  const main = async () => {
    refuseOutsideDevelopment('fake-warehouses')
    const { port, database, keep } = parseArgs(process.argv.slice(2))
    // one that was killed could not take its databases away
    await dropLeftStores(database)
    const fake = await startFakeWarehouses({ database, port, ...(keep !== null && { kept: keptIn(keep) }) })
    console.log(`[fake-warehouses] ${fake.url}/_dev says what to type for ${Object.values(TITLES).join(', ')}`)
    const stop = async () => {
      await fake.close()
      process.exit(0)
    }
    const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
    signals.on('SIGINT', () => void stop())
    signals.on('SIGTERM', () => void stop())
  }
  main().catch((error: unknown) => {
    console.error(`[fake-warehouses] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
