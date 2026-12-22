/**
 * The five databases of the export scripts' test, each in the container image that its vendor or the community offers for
 * development and tests (docs/cloud/database-export.md, "How it is tested", has the terms of each).
 *
 * Everything here runs through `docker` as a child process without a shell of this machine. The passwords are made for
 * one run and go into the containers by their environment.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SCRIPTS = join(import.meta.dir, '..')
/** Letters, digits and a sign: the databases that check a password take it, and no shell reads anything into it. */
const PASSWORD = `Px9-${randomBytes(12).toString('hex')}`

export type DatabaseName = 'postgresql' | 'mysql' | 'sqlserver' | 'oracle' | 'db2'

export interface TestDatabase {
  name: DatabaseName
  image: string
  /** Options of `docker run` before the image. */
  options: string[]
  /** Words after the image. */
  command?: string[]
  /** Runs a script that is already in the container, as the administrator or as one of the two logins. */
  run: (login: 'admin' | 'reader' | 'limited', file: string, purpose: 'export' | 'setup' | 'query') => string
  /** Whether it takes connections; the images start their server twice, so this asks from outside the first start. */
  ready: string
  /** Counts the rows of the made-up shop, to show that a run changed nothing. */
  rows: string
  /** A statement that writes. */
  write: string
  /** Goes before `write` in the script itself: the line that opens its read-only transaction. null: the login has no right to write. */
  readOnlyAfter: string | null
  /** Where the export stands when the script writes a file of its own. */
  file?: string
  /** What the tool says when the write is refused. */
  refused: RegExp
  /** Makes 20,000 objects: 8,000 tables, 8,000 views and 4,000 functions. Only where the licence lets anyone say how long it took. */
  many?: () => string
}

const range = (count: number, line: (i: number) => string) => Array.from({ length: count }, (_, i) => line(i + 1)).join('\n')

export const DATABASES: Record<DatabaseName, TestDatabase> = {
  postgresql: {
    name: 'postgresql',
    image: 'postgres:17',
    options: ['-e', `POSTGRES_PASSWORD=${PASSWORD}`, '-e', 'POSTGRES_DB=shop'],
    ready: 'psql -h 127.0.0.1 -U postgres -d shop -c "select 1"',
    run: (login, file, purpose) => `PGPASSWORD='${PASSWORD}' psql -X -h 127.0.0.1 -U ${login === 'admin' ? 'postgres' : login} -d shop ${purpose === 'export' ? '' : '-v ON_ERROR_STOP=1 -qtA'} -f ${file}`,
    rows: 'select (select count(*) from sales.customer) + (select count(*) from sales.orders);',
    write: "insert into sales.customer (name) values ('written');",
    readOnlyAfter: 'begin transaction isolation level repeatable read read only;',
    file: 'nexgile-export.txt',
    refused: /cannot execute INSERT in a read-only transaction/,
    many: () => `create schema big;
do $do$ begin
  for i in 1..8000 loop
    execute format('create table big.t%s (id int primary key, name text not null, amount numeric(10,2) default %s check (amount > %s))', i, i, i);
    execute format('create view big.v%s as select id, name from big.t%s where amount > %s', i, i, i);
    -- a transaction may hold only so many locks
    if i % 500 = 0 then commit; end if;
  end loop;
  for i in 1..4000 loop
    execute format('create function big.f%s(a int) returns int language plpgsql as $f$ begin if a > %s then return %s; end if; return a; end $f$', i, i, i);
  end loop;
end $do$;`,
  },
  mysql: {
    name: 'mysql',
    image: 'mysql:8.4',
    options: ['-e', `MYSQL_ROOT_PASSWORD=${PASSWORD}`],
    ready: `MYSQL_PWD='${PASSWORD}' mysql -h 127.0.0.1 -u root -e "select 1"`,
    run: (login, file, purpose) => `MYSQL_PWD='${PASSWORD}' mysql -h 127.0.0.1 --batch --raw --skip-column-names --default-character-set=utf8mb4 -u ${login === 'admin' ? 'root' : login} ${purpose === 'setup' ? '' : 'shop'} < ${file}`,
    rows: 'select (select count(*) from customer) + (select count(*) from orders);',
    write: "insert into customer (name) values ('written');",
    readOnlyAfter: 'start transaction read only;',
    refused: /Cannot execute statement in a READ ONLY transaction/,
    many: () => `use shop;
${range(8_000, i => `create table t${i} (id int primary key, name varchar(50) not null, amount decimal(10,2) default ${i}, constraint c${i} check (amount > ${i}), key k (name)); create view v${i} as select id, name from t${i} where amount > ${i};`)}
delimiter //
${range(4_000, i => `create function f${i}(a int) returns int deterministic no sql begin if a > ${i} then return ${i}; end if; return a; end//`)}`,
  },
  sqlserver: {
    name: 'sqlserver',
    image: 'mcr.microsoft.com/mssql/server:2022-latest',
    options: ['-e', 'ACCEPT_EULA=Y', '-e', 'MSSQL_PID=Express', '-e', `MSSQL_SA_PASSWORD=${PASSWORD}`],
    ready: `/opt/mssql-tools18/bin/sqlcmd -C -b -S localhost -U sa -P '${PASSWORD}' -Q "select 1"`,
    run: (login, file, purpose) => `/opt/mssql-tools18/bin/sqlcmd -C -S localhost -U ${login === 'admin' ? 'sa' : login} -P '${PASSWORD}' ${purpose === 'setup' ? '' : '-d shop'} ${purpose === 'query' ? '-h -1' : ''} -i ${file} -f 65001`,
    rows: 'set nocount on; select (select count(*) from sales.customer) + (select count(*) from sales.orders);',
    write: "set quoted_identifier on;\nGO\ninsert into sales.customer (name) values ('written');",
    readOnlyAfter: null,
    file: 'nexgile-export.txt',
    refused: /INSERT permission was denied/,
  },
  oracle: {
    name: 'oracle',
    image: 'gvenzl/oracle-free:23-slim-faststart',
    options: ['-e', `ORACLE_PASSWORD=${PASSWORD}`],
    ready: `bash -lc "echo 'select 1 from dual;' | sqlplus -S -L 'system/\\"${PASSWORD}\\"@//localhost/FREEPDB1'"`,
    run: (login, file) => `NLS_LANG=.AL32UTF8 bash -lc "sqlplus -S -L '${login === 'admin' ? 'system' : login}/\\"${PASSWORD}\\"@//localhost/FREEPDB1' @${file}"`,
    rows: 'set heading off feedback off\nselect (select count(*) from sales.customer) + (select count(*) from sales.orders) from dual;\nexit',
    write: "insert into sales.customer (name) values ('written');\ncommit;",
    readOnlyAfter: 'set transaction read only;',
    file: 'nexgile-export.txt',
    refused: /ORA-01456/,
  },
  db2: {
    name: 'db2',
    image: 'icr.io/db2_community/db2:latest',
    options: ['--privileged', '-e', 'LICENSE=accept', '-e', 'DB2INSTANCE=db2inst1', '-e', `DB2INST1_PASSWORD=${PASSWORD}`, '-e', 'DBNAME=shop', '-e', 'ARCHIVE_LOGS=false', '-e', 'AUTOCONFIG=false'],
    ready: `su - db2inst1 -c "db2 connect to shop" && test -f /tmp/logins || { su - db2inst1 -c "db2 connect to shop" && useradd reader && useradd limited && echo 'reader:${PASSWORD}' | chpasswd && echo 'limited:${PASSWORD}' | chpasswd && su - db2inst1 -c "db2 terminate; db2set DB2_COMPATIBILITY_VECTOR=800; db2 force applications all; sleep 2; db2stop force; db2start" && touch /tmp/logins; }`,
    run: (login, file, purpose) => `su - db2inst1 -c "db2 \\"connect to shop ${login === 'admin' ? '' : `user ${login} using '${PASSWORD}'`}\\" > /dev/null; db2 ${purpose === 'query' ? '-x' : ''} ${purpose === 'setup' ? '' : '+c'} -tf ${file}; db2 commit > /dev/null; db2 terminate > /dev/null"`,
    rows: 'select (select count(*) from sales.customer) + (select count(*) from sales.orders) from sysibm.sysdummy1;',
    write: "insert into sales.customer (name) values ('written');",
    readOnlyAfter: null,
    refused: /SQL0551N/,
  },
}

export interface Ran {
  stdout: string
  stderr: string
  code: number
}

async function docker(args: string[], input?: string): Promise<Ran> {
  const child = Bun.spawn(['docker', ...args], { stdin: input === undefined ? 'ignore' : new Blob([input]), stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { stdout, stderr, code }
}

export class DatabaseContainer {
  private constructor(readonly database: TestDatabase, private readonly id: string) {}

  /** Starts the image, waits for the server and makes the shop in it. */
  static async start(name: DatabaseName, waitMs = 10 * 60_000): Promise<DatabaseContainer> {
    // another version of the same database, such as the oldest one that a script promises to work with
    const database = { ...DATABASES[name], image: process.env.DB_EXPORT_IMAGE || DATABASES[name].image }
    const started = await docker(['run', '-d', '--rm', ...database.options, database.image, ...(database.command ?? [])])
    if (started.code !== 0) throw new Error(`${database.image} did not start: ${started.stderr.slice(-500)}`)
    const container = new DatabaseContainer(database, started.stdout.trim())
    try {
      const until = Date.now() + waitMs
      let answers = 0
      while (answers < 2) {
        const { code, stdout, stderr } = await container.sh(database.ready)
        answers = code === 0 && !/ORA-|SP2-/.test(stdout + stderr) ? answers + 1 : 0
        if (Date.now() > until) throw new Error(`${name} does not answer: ${(stderr || stdout).slice(-500)}`)
        await Bun.sleep(2_000)
      }
      const made = await container.runText('admin', readFileSync(join(import.meta.dir, 'schemas', `${name}.sql`), 'utf8').replaceAll('__PASSWORD__', PASSWORD), 'setup')
      const failed = /^(?:SQL\d+N|ORA-\d+|Msg \d+, Level 1[1-9]|ERROR|psql:.*ERROR).*/m.exec(made.stdout + made.stderr)
      if (failed) throw new Error(`The made-up shop is not complete in ${name}: ${failed[0]}`)
      return container
    } catch (error) {
      await container.stop()
      throw error
    }
  }

  private sh(command: string, input?: string): Promise<Ran> {
    return docker(['exec', ...(input === undefined ? [] : ['-i']), '-w', '/tmp', this.id, 'sh', '-c', command], input)
  }

  async runText(login: 'admin' | 'reader' | 'limited', sql: string, purpose: 'export' | 'setup' | 'query'): Promise<Ran> {
    const file = `/tmp/run-${randomBytes(6).toString('hex')}.sql`
    await this.sh(`cat > ${file} && chmod 644 ${file}`, sql)
    return await this.sh(this.database.run(login, file, purpose))
  }

  /** The script of this database, run as an administrator of a customer would: the export, and what the tool printed. */
  async export(login: 'admin' | 'reader' | 'limited', change: (script: string) => string = script => script): Promise<{ text: string; printed: string }> {
    if (this.database.file) await this.sh(`rm -f ${this.database.file}`)
    const ran = await this.runText(login, change(readFileSync(join(SCRIPTS, `${this.database.name}.sql`), 'utf8')), 'export')
    const text = this.database.file ? (await this.sh(`cat ${this.database.file}`)).stdout : ran.stdout
    return { text, printed: ran.stdout + ran.stderr }
  }

  async makeMany(): Promise<void> {
    const { stdout, stderr, code } = await this.runText('admin', this.database.many!(), 'setup')
    if (code !== 0) throw new Error(`The 20,000 objects were not made: ${(stderr || stdout).slice(-500)}`)
  }

  async rows(): Promise<number> {
    const { stdout, stderr } = await this.runText('admin', this.database.rows, 'query')
    const count = /\d+/.exec(stdout)
    if (!count) throw new Error(`No count of rows: ${stdout}${stderr}`)
    return Number(count[0])
  }

  async stop(): Promise<void> {
    await docker(['rm', '-f', '-v', this.id])
  }
}
