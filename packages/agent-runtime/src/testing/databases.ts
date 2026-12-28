/**
 * A MySQL, a MariaDB or an Oracle for tests: the one of `TEST_MYSQL_URL`, `TEST_MARIADB_URL` or `TEST_ORACLE_URL` on your own machine
 * (`mysql://root:…@127.0.0.1:3306`, with `?ca=/…/ca.pem` from `makeCertificates` for the tests of encryption; `oracle://system:…@127.0.0.1:1521/FREEPDB1`), or a container that this file starts and stops. It needs
 * Docker and a large image, so only files that end in `.container.ts` use it.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export type TestSystem = 'mysql' | 'mariadb' | 'oracle'

export interface TestDatabase {
  host: string
  port: number
  user: string
  password: string
  /** The service of an Oracle. A MySQL needs none. */
  service: string
  /** The folder of `makeCertificates`, when the server takes TLS at the same port with the certificate in it. */
  certificates: string | null
  stop(): Promise<void>
}

/** The oldest version that a connection takes, as far as there is an image for tests: Oracle has one for its newest version only. */
const IMAGES: Record<TestSystem, string> = { mysql: 'mysql:8.0', mariadb: 'mariadb:10.6', oracle: 'gvenzl/oracle-free:23-slim-faststart' }
const PORTS: Record<TestSystem, number> = { mysql: 3306, mariadb: 3306, oracle: 1521 }
const STARTED_WITHIN_MS = 180_000

/** `TEST_MYSQL_IMAGE=mysql:9` tries another version. */
export async function startDatabase(system: TestSystem): Promise<TestDatabase> {
  const given = process.env[`TEST_${system.toUpperCase()}_URL`]
  if (!given) return await startContainer(system)
  const url = new URL(given)
  const ca = url.searchParams.get('ca')
  return { host: url.hostname, port: Number(url.port || PORTS[system]), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), service: url.pathname.slice(1), certificates: ca === null ? null : dirname(ca), stop: async () => {} }
}

async function startContainer(system: TestSystem): Promise<TestDatabase> {
  const password = `Px9${randomBytes(12).toString('hex')}`
  const isOracle = system === 'oracle'
  const folder = isOracle ? null : await makeCertificates()
  const image = process.env[`TEST_${system.toUpperCase()}_IMAGE`] || IMAGES[system]
  const server = folder === null ? [] : ['--ssl-ca=/certs/ca.pem', '--ssl-cert=/certs/server.pem', '--ssl-key=/certs/server.key']
  const id = await run('docker', ['run', '-d', '--rm', '-e', isOracle ? 'ORACLE_PASSWORD' : 'MYSQL_ROOT_PASSWORD', ...(folder === null ? [] : ['-v', `${folder}:/certs:ro`]), '-p', `127.0.0.1::${PORTS[system]}`, image, ...server], { MYSQL_ROOT_PASSWORD: password, ORACLE_PASSWORD: password })
  const stop = async () => {
    await run('docker', ['stop', '--time', '1', id])
    if (folder !== null) await rm(folder, { recursive: true, force: true })
  }
  try {
    const port = Number((await run('docker', ['port', id, `${PORTS[system]}/tcp`])).split('\n')[0]!.split(':').at(-1))
    const started: TestDatabase = { host: '127.0.0.1', port, user: isOracle ? 'system' : 'root', password, service: isOracle ? 'FREEPDB1' : '', certificates: folder, stop }
    // the images start their server twice, and the first one takes no connection from outside
    for (const end = Date.now() + STARTED_WITHIN_MS; ; await Bun.sleep(1_000)) {
      try {
        const admin = await openAdmin(system, started)
        await admin.close()
        return started
      } catch (error) {
        if (Date.now() > end) throw error
      }
    }
  } catch (error) {
    await stop()
    throw error
  }
}

/** An authority of our own and a certificate for this machine, as a company makes them. */
export async function makeCertificates(names = 'DNS:localhost,IP:127.0.0.1'): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-certificates-'))
  const openssl = (...args: string[]) => run('openssl', args, {}, folder)
  await writeFile(join(folder, 'server.ext'), `subjectAltName=${names}\n`)
  await openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Test authority', '-keyout', 'ca.key', '-out', 'ca.pem', '-addext', 'basicConstraints=critical,CA:TRUE')
  for (const name of ['server', 'client']) {
    await openssl('req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=test-${name}`, '-keyout', `${name}.key`, '-out', `${name}.csr`)
    await openssl('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-out', `${name}.pem`, ...(name === 'server' ? ['-extfile', 'server.ext'] : []))
  }
  // the server in the container is another user than the one who made them
  await run('chmod', ['-R', 'a+rX', folder])
  return folder
}

/** The administrator of the server, for what a test prepares and looks at. One statement after the other. */
export interface Admin {
  run(text: string, values?: Array<string | number | null>): Promise<Array<Record<string, unknown>>>
  /** Has the server read a statement, and runs nothing. Fails with its error. */
  prepare(text: string): Promise<void>
  close(): Promise<void>
}

export async function openAdmin(system: TestSystem, { host, port, user, password, service }: TestDatabase): Promise<Admin> {
  // only here: every test of the Runtime loads this folder, and few need the drivers
  if (system === 'oracle') {
    const { default: oracledb } = await import('oracledb')
    const connection = await oracledb.getConnection({ user, password, connectString: `(DESCRIPTION=(CONNECT_TIMEOUT=5)(ADDRESS=(PROTOCOL=tcp)(HOST=${host})(PORT=${port}))(CONNECT_DATA=(SERVICE_NAME=${service})))` })
    await connection.execute("alter session set nls_date_format = 'YYYY-MM-DD\"T\"HH24:MI:SS' nls_timestamp_format = 'YYYY-MM-DD\"T\"HH24:MI:SS.FF' nls_timestamp_tz_format = 'YYYY-MM-DD\"T\"HH24:MI:SS.FFTZH:TZM' nls_numeric_characters = '.,'")
    let last: Promise<unknown> = Promise.resolve()
    return {
      run(text, values = []) {
        const next = last.then(async () => (await connection.execute<Record<string, unknown>>(text, values, { outFormat: oracledb.OUT_FORMAT_OBJECT, autoCommit: true })).rows ?? [])
        last = next.catch(() => {})
        return next
      },
      prepare: async (text) => void (await connection.getStatementInfo(text)),
      close: () => connection.close(),
    }
  }
  const { default: mysql } = await import('mysql2/promise')
  const connection = await mysql.createConnection({ host, port, user, password, multipleStatements: true, connectTimeout: 5_000, charset: 'utf8mb4', allowPublicKeyRetrieval: true } as Parameters<typeof mysql.createConnection>[0])
  connection.on('error', () => {})
  return {
    async run(text, values) {
      const [rows] = values ? await connection.execute(text, values) : await connection.query(text)
      return Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []
    },
    prepare: async (text) => (await connection.prepare(text)).close(),
    close: async () => { connection.destroy() },
  }
}

async function run(program: string, args: string[], env: Record<string, string> = {}, cwd?: string): Promise<string> {
  const child = Bun.spawn([program, ...args], { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe', ...(cwd !== undefined && { cwd }) })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`${program} ${args[0]} ended with ${code}: ${err.trim()}`)
  return out.trim()
}
