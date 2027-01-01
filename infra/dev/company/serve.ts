/**
 * The two systems of Lumina Lamps that somebody else would run in the cloud, each as a program of its own, so that one can be away while the other answers: the
 * warehouse is the made-up Snowflake, and Salesforce the made-up one of the agent stack. `bun run company:dev` starts both. Development and tests only.
 *
 *   bun infra/dev/company/serve.ts warehouse  --size=full --number=20270101 --port=5449 --database-url=<a PostgreSQL of this machine> --folder=<for its key>
 *   bun infra/dev/company/serve.ts salesforce --size=full --number=20270101 --port=5450 --folder=<for its key>
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { startFakeApps } from '../fake-apps.ts'
import { DEV_SALESFORCE } from '../fake-apps/salesforce.ts'
import { type FakeSnowflake, startSnowflake } from '../fake-warehouses/snowflake.ts'
import { newKept } from '../fake-warehouses/world.ts'
import { refuseOutsideDevelopment } from '../guard.ts'
import { ask, copyInto, LOGINS, markOf, withClient } from './install.ts'
import { salesforceRecords } from './salesforce.ts'
import { makingInSnowflake } from './tables.ts'
import { type Company, makeCompany, type Size } from './truth.ts'
import { warehouseTables } from './warehouse.ts'

export const SNOWFLAKE = { account: 'ACME-EU1', database: 'LUMINA', schema: 'LOGISTICS', warehouse: 'ASKS' } as const
/** What a program of this kind writes down when it answers. Keys lie in files of their own. */
export interface Serving { pid: number; /** `markOf`. */ company: string; url: string; settings: Record<string, string | number>; keyFile: string; /** A database that is gone with the program, unless it was killed. */ database?: string }

/** The warehouse with the rows of a company, and two accounts that sign in with one key. */
export async function startWarehouse({ databaseUrl, port, company, publicKey }: { databaseUrl: string; port?: number; company: Company; publicKey: string }): Promise<FakeSnowflake> {
  const snowflake = await startSnowflake({ url: databaseUrl, database: SNOWFLAKE.database, ...(port !== undefined && { port }) })
  const { database, schema, warehouse } = SNOWFLAKE
  await snowflake.run(`create schema ${schema}`)
  await snowflake.run(`create warehouse ${warehouse}`)
  const tables = warehouseTables(company)
  for (const table of tables) await snowflake.run(makingInSnowflake(table))
  await withClient(snowflake.store.address, async (client) => {
    for (const table of tables) {
      const place = `"${database}.${schema}"."${table.name}"`
      await copyInto(client, place, table)
      await client.query(`alter table ${place} add primary key (${table.key.map((name) => `"${name}"`).join(', ')}); analyze ${place}`)
    }
  })
  const text = (note: string): string => note.replaceAll("'", "''")
  for (const { name, note, columns } of tables) {
    if (note) await snowflake.run(`comment on table ${schema}.${name} is '${text(note)}'`)
    for (const column of columns) if (column.note) await snowflake.run(`comment on column ${schema}.${name}.${column.name} is '${text(column.note)}'`)
  }
  for (const { name, rights } of [{ name: LOGINS.reader.name, rights: 'select' }, { name: LOGINS.writer.name, rights: 'select, insert, update, delete' }]) {
    const own = name.toUpperCase()
    await snowflake.run([
      `create role ${own}`, `create user ${own} type = service default_role = ${own} default_secondary_roles = () rsa_public_key = '${publicKey}'`, `grant role ${own} to user ${own}`, `grant usage on warehouse ${warehouse} to role ${own}`,
      `grant usage on database ${database} to role ${own}`, `grant usage on schema ${schema} to role ${own}`, ...tables.flatMap((table) => rights.split(', ').map((right) => `grant ${right} on table ${schema}.${table.name} to role ${own}`)),
    ].join('; '))
  }
  return snowflake
}

/** Written beside it first: whoever reads it never gets half of it. */
const write = (file: string, text: string): void => { writeFileSync(`${file}.new`, text, { mode: 0o600 }); renameSync(`${file}.new`, file) }

async function main(): Promise<void> {
  refuseOutsideDevelopment('The made-up company')
  const { values, positionals: [which] } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: { size: { type: 'string' }, number: { type: 'string' }, port: { type: 'string' }, 'database-url': { type: 'string' }, folder: { type: 'string' } } })
  const folder = values.folder!
  const port = Number(values.port)
  const stateFile = join(folder, `company-${which}.json`)
  const before = existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, 'utf8')) as Partial<Serving>) : null
  let company: Company | null = makeCompany({ size: values.size as Size, seed: Number(values.number) })
  const mark = markOf(company)
  let close: () => Promise<void>
  let serving: Serving
  if (which === 'warehouse') {
    const databaseUrl = values['database-url']!
    // one that was killed could not put its database away. The name is one that the program before wrote down itself
    // nosemgrep: sql-built-from-strings
    if (before?.database && /^[a-z0-9_]+$/.test(before.database)) await ask(databaseUrl, `drop database if exists ${before.database} with (force)`)
    const keyFile = join(folder, 'company-snowflake.json')
    const kept = existsSync(keyFile) ? (JSON.parse(readFileSync(keyFile, 'utf8')) as ReturnType<typeof newKept>) : newKept()
    write(keyFile, JSON.stringify(kept))
    const pem = join(folder, 'company-snowflake.pem')
    write(pem, kept.key.secret)
    const snowflake = await startWarehouse({ databaseUrl, port, company, publicKey: kept.key.body })
    close = () => snowflake.close()
    serving = {
      pid: process.pid, company: mark, url: snowflake.url, keyFile: pem, database: new URL(snowflake.store.address).pathname.slice(1),
      settings: { system: 'snowflake', host: '127.0.0.1', port: snowflake.port, tls: 'off', account: SNOWFLAKE.account, warehouse: SNOWFLAKE.warehouse, database: SNOWFLAKE.database, schema: SNOWFLAKE.schema, user: LOGINS.reader.name.toUpperCase(), role: LOGINS.reader.name.toUpperCase() },
    }
  } else if (which === 'salesforce') {
    const apps = await startFakeApps({ port, hostname: '127.0.0.1' })
    for (const [kind, records] of Object.entries(salesforceRecords(company))) await apps.do('salesforce', 'records', { kind, records })
    const { private_key: key } = (await apps.do('salesforce', 'certificate')) as { private_key: string }
    const pem = join(folder, 'company-salesforce.pem')
    write(pem, key)
    const host = `${DEV_SALESFORCE.site}.my.salesforce.com`
    close = () => apps.stop()
    serving = { pid: process.pid, company: mark, url: apps.at(host), keyFile: pem, settings: { host, made_up: apps.url, client_id: DEV_SALESFORCE.clientId, user: 'owner@acme.test' } }
  } else throw new Error(`There is no “${which}” here. There are warehouse and salesforce`)
  company = null
  const end = (): void => void close().finally(() => process.exit(0))
  process.on('SIGINT', end)
  process.on('SIGTERM', end)
  write(stateFile, JSON.stringify(serving))
}
if (import.meta.main) await main()
