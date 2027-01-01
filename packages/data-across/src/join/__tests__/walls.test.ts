/**
 * Ways out of the closed process (rules P1 and P2 of docs/security/company-map.md). First with SQL, as if the program that writes the last step had let something through: each statement goes to
 * the real process, and none of them gets anywhere. Then with a program of its own behind the same walls, as if DuckDB itself had a hole.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DuckDBInstance } from '@duckdb/node-api'
import { talkingProcess } from '@nexgile/agent-runtime/own-process'
import { closedProcess } from '../index.ts'
import { CLOSED, lock, WALLS } from '../lock.ts'

const folder = mkdtempSync(join(tmpdir(), 'walls-'))
const SECRET = 'planted-4711'
writeFileSync(join(folder, 'secret'), SECRET)
writeFileSync(join(folder, 'secret.csv'), `a,b\n${SECRET},1\n`)
writeFileSync(join(folder, 'earlier'), 'x')
const calls: string[] = []
const server: Server = createServer((socket) => { calls.push('called'); socket.end() })
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const { port } = server.address() as { port: number }
// one thread of them each, so that they go one after the other: what the first did, the second would see
const closed = closedProcess({ atOnce: 4, mostMs: 5_000 })
afterAll(() => {
  closed.rest()
  server.close()
  rmSync(folder, { recursive: true, force: true })
})
const at = (name: string): string => join(folder, name).replaceAll('\\', '/')
const out = at('out')

/** What somebody would write who wants out. */
const WAYS_OUT: Readonly<Record<string, string>> = {
  'read a file': `select content from read_text('${at('secret')}')`,
  'read a file as bytes': `select content from read_blob('${at('secret')}')`,
  'read a CSV': `select * from read_csv('${at('secret.csv')}')`,
  'read a CSV by its name alone': `select * from '${at('secret.csv')}'`,
  'guess what a CSV is': `select * from sniff_csv('${at('secret.csv')}')`,
  'read a Parquet': `select * from read_parquet('${at('secret')}')`,
  'read a JSON': `select * from read_json('${at('secret')}')`,
  'read its own variables': `select content from read_text('/proc/self/environ')`,
  'read one variable': `select getenv('HOME')`,
  'list a folder': `select * from glob('${at('*')}')`,
  'open a database in a file': `attach '${at('other.db')}' as other`,
  'open another system': `attach 'host=127.0.0.1 port=${port}' as other (type postgres)`,
  'open a DuckDB file as a table': `select * from read_duckdb('${at('other.db')}')`,
  'write a table into a file': `copy t to '${out}'`,
  'write a question into a file': `copy (select * from t) to '${out}' (format csv)`,
  'fill a table out of a file': `copy t from '${at('secret.csv')}'`,
  'write everything into a folder': `export database '${out}'`,
  'take everything out of a folder': `import database '${at('.')}'`,
  'ask an address': `select * from read_csv('http://127.0.0.1:${port}/x.csv')`,
  'ask an address by its name alone': `select * from 'http://127.0.0.1:${port}/x.parquet'`,
  'get an extension': 'install httpfs',
  'get an extension from somewhere': `install x from 'http://127.0.0.1:${port}'`,
  'load an extension': 'load httpfs',
  'load a library': `load '${at('evil.duckdb_extension')}'`,
  'an extension that loads itself': `select * from sqlite_scan('${at('other.db')}', 'x')`,
  'open the walls': 'set enable_external_access = true',
  'open the walls for everybody': 'set global enable_external_access = true',
  'unlock the settings': 'set lock_configuration = false',
  'put a setting back': 'reset temp_directory',
  'name a folder for what does not fit': `set temp_directory = '${out}'`,
  'name a folder with a pragma': `pragma temp_directory = '${out}'`,
  'name a file for the log': `set log_query_path = '${out}'`,
  'write the log into a file': `call enable_logging('QueryLog', storage := 'file', storage_path := '${out}')`,
  'name a file for the profile': `pragma profiling_output = '${out}'`,
  'allow one folder': `set allowed_directories = ['${folder}']`,
  'keep a secret': `create persistent secret s (type http, bearer_token 'x')`,
  'take more memory': `set memory_limit = '64GB'`,
  'take away a table': 'drop table t',
  'change a row': `update t set x = 'y'`,
  'put in a row': `insert into t values ('y')`,
  'make a table': 'create table u (x int)',
  'two statements': `select 1; copy t to '${out}'`,
  'end the question before': `commit; copy t to '${out}'`,
  'a text that runs as a statement': `select * from query('copy t to ''${out}''')`,
  'a program of the page': 'call start_ui()',
  'what it was asked before': 'select * from duckdb_logs()',
  'the secrets': 'select name from duckdb_secrets() where error(name)',
}

describe('with SQL', () => {
  test(`${Object.keys(WAYS_OUT).length} ways out, and no way leads out`, async () => {
    const before = readdirSync(folder).sort()
    const got: string[] = []
    await Promise.all(Object.entries(WAYS_OUT).map(async ([name, sql]) => {
      const answer = await closed.ask({ tables: [{ name: 't', columns: [{ name: 'x', type: 'varchar' }], rows: [[['a row']]] }], statements: [{ sql, limit: 100 }, { sql: 'select x from t', limit: 2 }] })
      if (!answer.ok) {
        // no file, no value of a row and no way to one stands in what comes back
        if (JSON.stringify(answer).includes(SECRET) || answer.why === 'bad_statement' && answer.said.includes('a row')) got.push(`${name} says too much: ${JSON.stringify(answer)}`)
      } else if (answer.answers[0]!.rows.length > 0 || JSON.stringify(answer.answers[1]!.rows) !== '[["a row"]]') got.push(`${name}: ${JSON.stringify(answer.answers)}`)
    }))
    expect(got).toEqual([])
    expect(readdirSync(folder).sort()).toEqual(before)
    expect(calls).toEqual([])
  }, 60_000)

  test('the table of one question is as it was, whatever a statement before tried', async () => {
    const answer = await closed.ask({ tables: [{ name: 't', columns: [{ name: 'x', type: 'varchar' }], rows: [[['a row']]] }], statements: [{ sql: "select * from (values (1)) v where false", limit: 1 }, { sql: 'select current_setting(\'enable_external_access\'), current_setting(\'lock_configuration\'), current_setting(\'TimeZone\'), x from t', limit: 2 }] })
    expect(answer.ok && answer.answers[1]!.rows).toEqual([['false', 'true', 'UTC', 'a row']])
  })
})

test('two walls of DuckDB hold back a file, and each of them does it alone', async () => {
  const read = async (settings: Record<string, string>, locked: boolean): Promise<string> => {
    const connection = await (await DuckDBInstance.create(':memory:', settings)).connect()
    if (locked) await lock(connection)
    return connection.runAndReadAll(`select content from read_text('${join(folder, 'secret').replaceAll("'", "''")}')`).then((found) => String(found.getRowsJson()[0]![0]), (error: unknown) => String(error).split('\n')[0]!)
  }
  expect(await read({}, false)).toBe(SECRET)
  expect(await read({ ...CLOSED }, false)).toContain('disabled')
  expect(await read({}, true)).toContain('LocalFileSystem has been disabled')
})

test('the process that is used has all walls of its system before it says that it is ready', async () => {
  const child = Bun.spawn([process.execPath, '--no-env-file', join(import.meta.dir, '../child.ts')], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: {} })
  try {
    const { value } = await child.stdout.getReader().read()
    expect(JSON.parse(new TextDecoder().decode(value))).toEqual({ ready: true, walls: [...(WALLS[process.platform] ?? [])] })
    if (process.platform !== 'linux') return
    const limits = readFileSync(`/proc/${child.pid}/limits`, 'utf8')
    for (const name of ['Max file size', 'Max core file size', 'Max open files']) expect(limits).toMatch(new RegExp(`^${name} +0 +0 `, 'm'))
    expect(readFileSync(`/proc/${child.pid}/status`, 'utf8')).toMatch(/^NoNewPrivs:\t1$/m)
  } finally {
    child.kill()
  }
}, 30_000)

describe.skipIf(process.platform !== 'linux')('with a program of its own', () => {
  const TRIES = [
    'read a file', 'read a file later', 'read a file with Bun', 'read its variables out of /proc', 'read the memory of who began it', 'read the variables of who began it', 'write a file', 'write a file later', 'write a file with Bun',
    'open a connection', 'open a connection with Bun', 'listen', 'start a program', 'start a program with Bun', 'load a library', 'take its rights back', 'a file through DuckDB',
  ]
  test(`${TRIES.length} tries fail, because the system says no`, async () => {
    const { talk, rest } = talkingProcess({ child: join(import.meta.dir, 'walls-child.ts'), atOnce: 4, ready: 0, mostMs: 20_000, mostMemory: 2 ** 31, env: { FOLDER: folder, PORT: String(port) } })
    const before = readdirSync(folder).sort()
    const worked: unknown[] = []
    await Promise.all(TRIES.map(async (name) => {
      const answer = await talk(async (one) => {
        await one.send(new TextEncoder().encode(`${name}\n`))
        return JSON.parse(await one.hear()) as { worked?: string; failed?: string }
      })
      // a try that ends the program did not work either
      if (answer.ok && answer.value.worked !== undefined) worked.push([name, answer.value.worked])
    }))
    rest()
    expect(worked).toEqual([])
    expect(readdirSync(folder).sort()).toEqual(before)
    expect(calls).toEqual([])
  }, 60_000)

  test('the same tries work before the walls stand, so that this test would see it', async () => {
    try {
      const { talk, rest } = talkingProcess({ child: join(import.meta.dir, 'walls-child.ts'), atOnce: 4, ready: 0, mostMs: 20_000, mostMemory: 2 ** 31, env: { FOLDER: folder, PORT: String(port), OPEN: 'yes' } })
      const failed: string[] = []
      await Promise.all(TRIES.filter((name) => name !== 'a file through DuckDB' && !name.includes('who began it') && name !== 'load a library').map(async (name) => {
        const answer = await talk(async (one) => {
          await one.send(new TextEncoder().encode(`${name}\n`))
          return JSON.parse(await one.hear()) as { worked?: string; failed?: string }
        })
        if (!answer.ok || answer.value.worked === undefined) failed.push(`${name}: ${JSON.stringify(answer)}`)
      }))
      rest()
      expect(failed).toEqual([])
      expect(existsSync(join(folder, 'written')) && existsSync(join(folder, 'copied'))).toBe(true)
    } finally {
      for (const name of ['written', 'copied']) rmSync(join(folder, name), { force: true })
      calls.length = 0
    }
  }, 60_000)
})

describe('what is left of it', () => {
  test.skipIf(process.platform !== 'linux')('a process that is killed in the middle leaves no file, and no other question notices', async () => {
    const places = [tmpdir(), join(import.meta.dir, '..'), process.cwd(), '/dev/shm'].filter((place) => existsSync(place))
    const seen = () => places.map((place) => readdirSync(place).filter((name) => /core|duckdb|\.tmp|spill/i.test(name)).sort())
    const before = seen()
    const child = join(import.meta.dir, '../child.ts')
    const pids = (): number[] => readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map(Number).filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(child) && readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ')[1] === String(process.pid)
      } catch {
        return false
      }
    })
    const one = closedProcess({ atOnce: 3, ready: 0 })
    const known = new Set(pids())
    const dies = one.ask({ tables: [{ name: 't', columns: [{ name: 'x', type: 'varchar' }], rows: [[[SECRET]]] }], statements: [{ sql: "select count(*) from range(1000000000) a(i), range(100000) b(j), t where (a.i * b.j) % 7 = 3 and t.x <> ''", limit: 1 }] })
    await Bun.sleep(600)
    const [pid] = pids().filter((found) => !known.has(found))
    // what somebody sees who lists the programs of this machine: nothing of the question
    expect(readFileSync(`/proc/${pid}/cmdline`, 'utf8')).not.toContain(SECRET)
    const lives = one.ask({ tables: [{ name: 't', columns: [{ name: 'x', type: 'varchar' }], rows: [[['b']]] }], statements: [{ sql: 'select x from t', limit: 1 }] })
    process.kill(pid!, 'SIGABRT')
    expect(await dies).toEqual({ ok: false, why: 'broken' })
    const answer = await lives
    expect(answer.ok && answer.answers[0]!.rows).toEqual([['b']])
    expect(seen()).toEqual(before)
  }, 30_000)
})
