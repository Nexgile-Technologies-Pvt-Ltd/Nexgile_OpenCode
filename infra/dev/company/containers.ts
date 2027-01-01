/**
 * The systems of Lumina Lamps that run nowhere without Docker: the ERP in a SQL Server. The rows go into the container as text and are read there, because no
 * driver puts five million of them into it in a few seconds.
 */
import { erpRowRights, erpTables, erpViews } from './erp.ts'
import { LOGINS, MARK, markOf } from './install.ts'
import { finishing, linking, making, placeOf, type Table, textOf } from './tables.ts'
import type { Company } from './truth.ts'

export const SQLSERVER_IMAGE = process.env.COMPANY_SQLSERVER_IMAGE || 'mcr.microsoft.com/mssql/server:2022-latest'
/** Made up as the others: the container listens on this machine only. */
export const ADMIN_PASSWORD = 'Made-up-admin-1'
export const ERP_DATABASE = 'lumina_erp'
const STARTS_WITHIN_MS = 120_000

export class DockerFailed extends Error {}
/** Runs Docker and gives back what it printed. `input`: what its program reads, in pieces. */
export async function docker(args: readonly string[], input?: Iterable<string | Uint8Array>): Promise<string> {
  const child = Bun.spawn(['docker', ...args], { stdin: input ? 'pipe' : 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = [new Response(child.stdout).text(), new Response(child.stderr).text()]
  if (input && child.stdin) {
    try {
      for (const part of input) { child.stdin.write(part); await child.stdin.flush() }
      await child.stdin.end()
    } catch { /* it ended before it had read everything: its own words say why */ }
  }
  const code = await child.exited
  if (code !== 0) throw new DockerFailed(`docker ${args[0]} ended with ${code}: ${((await err) || (await out)).trim().slice(0, 1_000)}`)
  return (await out).trim()
}

/** Why no container runs here, as the second half of a sentence, or null. */
export async function whyNoDocker(): Promise<string | null> {
  try {
    const architecture = await docker(['info', '--format', '{{.Architecture}}'])
    return /^(x86_64|amd64)$/.test(architecture) ? null : 'there is no SQL Server for processors of the kind arm64'
  } catch { return 'Docker does not answer here' }
}
export type ContainerState = 'missing' | 'stopped' | 'running'
export async function stateOf(container: string): Promise<ContainerState> {
  try { return (await docker(['inspect', '--format', '{{.State.Running}}', container])) === 'true' ? 'running' : 'stopped' } catch { return 'missing' }
}

/** Statements as the administrator, each as a batch of its own. The first one that fails ends it. */
export async function runInSqlServer(container: string, database: string, statements: readonly string[]): Promise<string> {
  return docker(['exec', '-i', '-e', `SQLCMDPASSWORD=${ADMIN_PASSWORD}`, container, '/opt/mssql-tools18/bin/sqlcmd', '-C', '-b', '-I', '-S', 'localhost', '-U', 'sa', '-d', database, '-h', '-1', '-W'], ['set nocount on\nGO\n', ...statements.map((statement) => `${statement}\nGO\n`)])
}
export async function startSqlServer(container: string, port: number): Promise<void> {
  const state = await stateOf(container)
  if (state === 'stopped') await docker(['start', container])
  if (state === 'missing') await docker(['run', '-d', '--name', container, '-e', 'ACCEPT_EULA=Y', '-e', 'MSSQL_PID=Developer', '-e', `MSSQL_SA_PASSWORD=${ADMIN_PASSWORD}`, '-e', 'MSSQL_MEMORY_LIMIT_MB=2500', '-p', `127.0.0.1:${port}:1433`, SQLSERVER_IMAGE])
  for (const end = Date.now() + STARTS_WITHIN_MS; ; await Bun.sleep(400)) {
    try { await runInSqlServer(container, 'master', ['select 1']); return } catch (error) { if (Date.now() > end) throw error }
  }
}
/** What the database says about itself (`markOf`), or null when there is none. */
export async function markInSqlServer(container: string): Promise<string | null> {
  const out = await runInSqlServer(container, 'master', [`if db_id('${ERP_DATABASE}') is null select 'none' else exec ('use ${ERP_DATABASE}; select coalesce((select cast(value as nvarchar(200)) from sys.extended_properties where class = 0 and name = ''company''), ''not finished'')')`])
  return out === 'none' ? null : out
}

/** Letters that are in no ASCII need a file of another kind: SQL Server on Linux reads no UTF-8. */
const isWide = (table: Table): boolean => table.columns.some(({ kind }) => kind.startsWith('text:'))
async function fill(container: string, table: Table): Promise<void> {
  const [file, wide] = [`/var/opt/mssql/${table.name}.txt`, isWide(table)]
  function* bytes(): Generator<Uint8Array> {
    if (wide) yield new Uint8Array([0xff, 0xfe])
    for (const part of textOf(table, 'sqlserver')) yield Buffer.from(part, wide ? 'utf16le' : 'latin1')
  }
  await docker(['exec', '-i', container, 'sh', '-c', `cat > ${file}`], bytes())
  const how = wide ? "datafiletype = 'widechar', rowterminator = '\\n'" : "rowterminator = '0x0a'"
  await runInSqlServer(container, ERP_DATABASE, [making(table, 'sqlserver'), `bulk insert ${placeOf(table, 'sqlserver')} from '${file}' with (fieldterminator = '\\t', ${how}, tablock, keepnulls)`, ...finishing(table, 'sqlserver')])
  await docker(['exec', container, 'rm', file])
}
export async function installInSqlServer(container: string, company: Company): Promise<void> {
  const before = await markInSqlServer(container)
  await runInSqlServer(container, 'master', [
    ...(before === null ? [] : [`alter database ${ERP_DATABASE} set single_user with rollback immediate`, `drop database ${ERP_DATABASE}`]),
    `create database ${ERP_DATABASE} collate Latin1_General_100_CI_AS`, `alter database ${ERP_DATABASE} set recovery simple`, `alter database ${ERP_DATABASE} set read_committed_snapshot on`,
    ...(company.size === 'full' ? [`alter database ${ERP_DATABASE} modify file (name = '${ERP_DATABASE}', size = 1500MB)`, `alter database ${ERP_DATABASE} modify file (name = '${ERP_DATABASE}_log', size = 1000MB)`] : []),
    ...Object.values(LOGINS).map(({ name, password }) => `if suser_id('${name}') is null create login ${name} with password = '${password}'`),
  ])
  const tables = erpTables(company)
  // the longest one beside all others
  const longest = tables.find(({ name }) => name === 'VBAP')!
  await Promise.all([fill(container, longest), (async () => { for (const table of tables) if (table !== longest) await fill(container, table) })()])
  const { reader, person, writer } = LOGINS
  await runInSqlServer(container, ERP_DATABASE, [
    ...tables.flatMap((table) => linking(table, 'sqlserver')), ...erpViews('sqlserver'),
    ...Object.values(LOGINS).map(({ name }) => `create user ${name} for login ${name}; grant select, view definition on schema::dbo to ${name}`), `grant insert, update, delete on schema::dbo to ${writer.name}`,
    ...erpRowRights('sqlserver', [reader.name, writer.name], person.name),
    `exec sys.sp_addextendedproperty @name = N'company', @value = N'${markOf(company)}'`,
  ])
}
export { MARK }
