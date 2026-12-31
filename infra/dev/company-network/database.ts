/**
 * The database of the made-up company (`../company-network.ts`): a real PostgreSQL of this machine's own programs, in a folder of its own that is thrown
 * away, with a certificate of the company's authority. It lets one login in, over TLS and with a password alone, and that login only reads.
 */
import { SQL } from 'bun'
import { appendFileSync, chownSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Cluster, clusterOwner, clusterUrl, makeCluster, startCluster, stopCluster } from '../../../scripts/agents-dev/cluster.ts'
import { locatePostgres, postgresBinCandidates } from '../../../scripts/cloud-dev/local-postgres.ts'

export const DATABASE = 'orders'
export const LOGIN = 'nexgile_read'
/** What it holds: the number of an order, the thing and the price. */
export const ORDERS = [
  [1, 'chair', 49],
  [2, 'table', 199],
  [3, 'lamp', 25],
] as const

export interface CompanyDatabase {
  host: string
  port: number
  /** The database as its administrator: for a test that looks at what happened there. */
  admin: string
  stop(): void
}

const freePort = (host: string): Promise<number> =>
  new Promise((done, fail) => {
    const probe = createServer().on('error', fail)
    probe.listen(0, host, () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })

/** Null when this machine has no PostgreSQL that is new enough. */
export async function startDatabase(certificate: { cert: string; key: string }, password: string, at: { host: string; port: number | null } = { host: '127.0.0.1', port: null }): Promise<CompanyDatabase | null> {
  const found = locatePostgres(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
  if (!('dir' in found)) return null
  if (!/^[\w-]+$/.test(password)) throw new Error('the password of the made-up database is letters, digits, "-" and "_" alone')
  const owner = clusterOwner()
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-company-db-'))
  if (owner) chownSync(folder, owner.uid, owner.gid)
  const cluster: Cluster = { binDir: found.dir, dir: join(folder, 'data'), port: at.port ?? (await freePort(at.host)), logFile: join(folder, 'postgres.log'), owner }
  const stop = () => {
    stopCluster(cluster)
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
  try {
    makeCluster(cluster, 'TMPDIR')
    for (const [name, content] of [['server.crt', certificate.cert], ['server.key', certificate.key]] as const) {
      const path = join(cluster.dir, name)
      writeFileSync(path, content, { mode: 0o600 })
      if (owner) chownSync(path, owner.uid, owner.gid)
    }
    appendFileSync(join(cluster.dir, 'postgresql.conf'), `\n# The made-up company\nlisten_addresses = '127.0.0.1${at.host === '127.0.0.1' ? '' : `, ${at.host}`}'\nssl = on\npassword_encryption = 'scram-sha-256'\n`)
    writeFileSync(join(cluster.dir, 'pg_hba.conf'), `host all nexgile 127.0.0.1/32 trust\nhostssl ${DATABASE} ${LOGIN} 127.0.0.0/8 scram-sha-256\n`)
    startCluster(cluster)
    const first = new SQL(clusterUrl(cluster.port, 'postgres'), { max: 1 })
    await first.unsafe(`create role ${LOGIN} login password '${password}'`)
    await first.unsafe(`create database ${DATABASE}`)
    await first.close()
    const admin = clusterUrl(cluster.port, DATABASE)
    const sql = new SQL(admin, { max: 1 })
    await sql.unsafe('create table orders (id integer primary key, thing text not null, price integer not null)')
    for (const [id, thing, price] of ORDERS) await sql`insert into orders values (${id}, ${thing}, ${price})`
    await sql.unsafe(`grant select on orders to ${LOGIN}`)
    await sql.close()
    return { host: at.host, port: cluster.port, admin, stop }
  } catch (error) {
    stop()
    throw error
  }
}
