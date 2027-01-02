/**
 * A SQL Server for tests: the one of TEST_SQLSERVER_URL (`sqlserver://sa:…@127.0.0.1:1433?trustServerCertificate=true`, on your own machine),
 * or a container that this file starts and stops. It needs Docker and a large image, so only files that end in `.container.ts` use it.
 */
import { randomBytes } from 'node:crypto'

/** `TEST_SQLSERVER_IMAGE=mcr.microsoft.com/mssql/server:2025-latest` tries another version. */
const IMAGE = process.env.TEST_SQLSERVER_IMAGE || 'mcr.microsoft.com/mssql/server:2022-latest'
const STARTED_WITHIN_MS = 120_000

export interface TestSqlServer {
  /** The address of the administrator, for a database. Never print it. */
  urlOf(database: string, login?: { user: string; password: string }): string
  /** Runs a script as the administrator. `GO` on a line of its own divides it, as in Microsoft's tools. */
  script(database: string, text: string): Promise<Record<string, unknown>[]>
  stop(): Promise<void>
}

export async function startSqlServer(): Promise<TestSqlServer> {
  const given = process.env.TEST_SQLSERVER_URL
  const started = given ? { url: given, stop: async () => {} } : await startContainer()
  const urlOf: TestSqlServer['urlOf'] = (database, login) => {
    const url = new URL(started.url)
    url.pathname = `/${encodeURIComponent(database)}`
    if (login) { url.username = login.user; url.password = login.password }
    return url.href
  }
  return { urlOf, script: (database, text) => runScript(urlOf(database), text), stop: started.stop }
}

async function startContainer(): Promise<{ url: string; stop(): Promise<void> }> {
  const password = `${randomBytes(12).toString('hex')}Aa1`
  const id = await docker(['run', '-d', '--rm', '-e', 'ACCEPT_EULA=Y', '-e', 'MSSQL_PID=Developer', '-e', 'MSSQL_SA_PASSWORD', '-e', 'MSSQL_MEMORY_LIMIT_MB=2000', '-p', '127.0.0.1::1433', IMAGE], { MSSQL_SA_PASSWORD: password })
  const stop = async () => { await docker(['stop', '--time', '1', id]) }
  try {
    const port = (await docker(['port', id, '1433/tcp'])).split(':').at(-1)!
    const url = `sqlserver://sa:${password}@127.0.0.1:${port}?trustServerCertificate=true`
    for (const end = Date.now() + STARTED_WITHIN_MS; ; await Bun.sleep(1_000)) {
      try { await runScript(url, 'select 1 as one'); return { url, stop } } catch (error) { if (Date.now() > end) throw error }
    }
  } catch (error) {
    // one that ended by itself is gone already, and why it did not answer is what somebody needs
    await stop().catch(() => {})
    throw error
  }
}

async function docker(args: string[], env: Record<string, string> = {}): Promise<string> {
  const child = Bun.spawn(['docker', ...args], { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) throw new Error(`docker ${args[0]} ended with ${code}: ${err.trim()}`)
  return out.trim()
}

async function runScript(address: string, text: string): Promise<Record<string, unknown>[]> {
  // only here: every test of the Runtime loads this folder, and few need the driver
  const { Connection, Request } = await import('tedious')
  const url = new URL(address)
  const connection = new Connection({
    server: url.hostname,
    authentication: { type: 'default', options: { userName: decodeURIComponent(url.username), password: decodeURIComponent(url.password) } },
    options: { port: Number(url.port || 1433), database: decodeURIComponent(url.pathname.slice(1)) || 'master', trustServerCertificate: true, requestTimeout: 60_000, connectTimeout: 5_000, rowCollectionOnRequestCompletion: true, useColumnNames: true },
  })
  connection.on('error', () => {})
  await new Promise<void>((resolve, reject) => connection.connect((error) => (error ? reject(error) : resolve())))
  try {
    let last: Record<string, unknown>[] = []
    for (const batch of text.split(/^GO$/m)) {
      if (batch.trim() === '') continue
      last = await new Promise((resolve, reject) => {
        connection.execSqlBatch(new Request(batch, (error: Error | null | undefined, _count?: number, rows?: Record<string, { value: unknown }>[]) => (error ? reject(error) : resolve((rows ?? []).map((row) => Object.fromEntries(Object.entries(row).map(([name, cell]) => [name, cell.value])))))))
      })
    }
    return last
  } finally {
    connection.close()
  }
}
