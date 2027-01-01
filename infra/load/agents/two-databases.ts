/**
 * A PostgreSQL and its standby (END-4, #2214), as an operator for PostgreSQL or a cloud runs them: the first one answers only when the second one has
 * written it down too. When the machine of the first one is gone, the second one takes over at the same address, and gets a standby of its own.
 *
 * Both run in containers from the image that infra/compose.yaml names, on the network of the machine: so only on Linux, and with Docker. Nothing stands
 * between the Runtime and the database that would cost time.
 */
import { SQL } from 'bun'
import { Container, docker, freePort, IMAGES } from './container.ts'
import { until } from './installation.ts'

const DATA = '/var/lib/postgresql/data'
/** A folder in the volume that `postgres` makes itself, so that it has the rights that PostgreSQL asks for. */
const STANDBY_DATA = `${DATA}/standby`
/** Whoever holds the disk of this one. */
const diskOf = (name: string): string => `${name}-disk`

export interface TwoDatabasesOptions {
  /** Settings of PostgreSQL beyond the usual ones, such as `shared_buffers=2GB`. */
  settings?: readonly string[]
  /** Each has a disk of this size of its own, which `fill` can fill. It lies in the memory of the machine. Without it, it is as large as the disk of the machine. */
  diskMb?: number
  /** Only the first one, without a standby. */
  isAlone?: boolean
  log?: (line: string) => void
}

export interface Statement {
  what: string
  calls: number
  allMs: number
  eachMs: number
  mostMs: number
}

export class TwoDatabases {
  private readonly id = `agents-pair-${crypto.randomUUID().slice(0, 8)}`
  private readonly password = crypto.randomUUID()
  private count = 0
  private first!: Container
  private second!: Container
  private secondPort = 0
  private port = 0
  /** A new standby is being made. */
  private preparing: Promise<void> = Promise.resolve()

  private constructor(private readonly options: TwoDatabasesOptions) {}

  static async open(options: TwoDatabasesOptions = {}): Promise<TwoDatabases> {
    const pair = new TwoDatabases(options)
    try {
      await pair.begin()
      return pair
    } catch (err) {
      await pair.close()
      throw err
    }
  }

  /** The login of the administrator, at the address that stays the same whoever is there. */
  get url(): string {
    return this.urlAt(this.port)
  }

  private urlAt = (port: number): string => `postgres://postgres:${this.password}@127.0.0.1:${port}/postgres`

  private readonly settings = (): string[] =>
    ['listen_addresses=127.0.0.1', 'max_connections=300', 'wal_level=replica', 'max_wal_senders=8', 'max_slot_wal_keep_size=4GB', 'shared_preload_libraries=pg_stat_statements', 'pg_stat_statements.max=5000', ...(this.options.settings ?? [])].flatMap((one) => ['-c', one])

  private async run(port: number, args: readonly string[]): Promise<Container> {
    const name = `${this.id}-${++this.count}`
    return Container.run(name, [...(await this.disk(name)), '--network', 'host', '--shm-size', '1g', '--env', `POSTGRES_PASSWORD=${this.password}`, '--env', `PGPASSWORD=${this.password}`, '--env', `PGPORT=${port}`, ...args])
  }

  /** Its disk outlives the container that loses its power, because a second one holds it. */
  private async disk(name: string): Promise<string[]> {
    const { diskMb } = this.options
    if (!diskMb) return []
    const { status, stderr } = await docker('volume', 'create', '--driver', 'local', '--opt', 'type=tmpfs', '--opt', 'device=tmpfs', '--opt', `o=size=${diskMb}m,mode=1777`, name)
    if (status !== 0) throw new Error(`There is no disk for the database: ${stderr.slice(-300)}`)
    await Container.run(diskOf(name), ['--volume', `${name}:${DATA}`, '--entrypoint', 'sleep', IMAGES.postgres, 'infinity'])
    return ['--volume', `${name}:${DATA}`]
  }

  /** Something else takes so much of the disk of the first one, as a part of 1. All of it: nothing more can be written. 0: there is room again. */
  async fill(part: number): Promise<void> {
    if (!this.options.diskMb) throw new Error('The database has no disk of a size of its own (`diskMb`).')
    const disk = new Container(diskOf(this.first.name))
    const filler = `${DATA}/filler`
    if (part === 0) {
      await disk.inside('rm', '-f', filler)
      // a PostgreSQL that could not even write its log has ended, and whoever watches over it starts it again
      if (!(await this.first.isRunning())) await this.first.start()
      await this.answers(this.first, this.port)
    }
    // the size of the filler, so that with everything else the disk is so full; `fallocate` takes nothing when it would not fit
    else if (part < 1) await disk.inside('sh', '-c', `set -- $(df -Pk ${DATA} | tail -1); fallocate -l $(( $2 * ${Math.round(part * 1000)} / 1000 - $3 ))K ${filler}`)
    else await disk.inside('sh', '-c', `cat /dev/zero >> ${filler} 2> /dev/null || true`)
    this.options.log?.(`the disk of the database: ${(await disk.inside('sh', '-c', `df -Ph ${DATA} | tail -1`)).split(/\s+/).slice(1, 5).join(' ')}`)
  }

  /** Seconds of a processor that the one that answers used since it began. */
  async processorSeconds(): Promise<number> {
    // in billionths where the kernel counts per kind (cgroup 1), else in millionths
    const said = await this.first.inside('sh', '-c', 'cat /sys/fs/cgroup/cpuacct/cpuacct.usage 2> /dev/null || sed -n "s/^usage_usec //p" /sys/fs/cgroup/cpu.stat | sed "s/$/000/"')
    return Number(said) / 1e9
  }

  private async asked<T>(port: number, work: (sql: SQL) => Promise<T>): Promise<T> {
    const sql = new SQL(this.urlAt(port), { max: 1, connectionTimeout: 5 })
    try {
      return await work(sql)
    } finally {
      await sql.close().catch(() => {})
    }
  }

  /** `pg_isready` says yes too early: the first start of the image runs a server that only makes the folder. */
  private answers = (one: Container, port: number, atMostMs = 120_000): Promise<true> =>
    until(
      `the database ${one.name}`,
      async () => {
        if (await this.asked(port, (sql) => sql`select 1`.then(() => true, () => false))) return true
        if (!(await one.isRunning())) throw new Error(`The database ended: ${await one.lastWords()}`)
        return false
      },
      atMostMs,
    )

  private async begin(): Promise<void> {
    this.port = await freePort()
    this.first = await this.run(this.port, [IMAGES.postgres, ...this.settings()])
    await this.answers(this.first, this.port)
    await this.asked(this.port, (sql) => sql`create extension pg_stat_statements`)
    if (!this.options.isAlone) await this.addStandby()
  }

  /** A copy of the first one that follows it. From then on nothing is told as written that is not there too. */
  private async addStandby(): Promise<void> {
    this.secondPort = await freePort()
    const slot = `standby_${this.count + 1}`
    this.second = await this.run(this.secondPort, [
      '--user', 'postgres', '--env', `PGDATA=${STANDBY_DATA}`, '--entrypoint', 'sh', IMAGES.postgres, '-c',
      // a container that is started again has its copy already; the port of the one that it copies is not its own
      `[ -s ${STANDBY_DATA}/PG_VERSION ] || { pg_basebackup --host 127.0.0.1 --port ${this.port} --username postgres --pgdata ${STANDBY_DATA} --write-recovery-conf --wal-method stream --create-slot --slot ${slot} --checkpoint fast && sed -i '/^port /d' ${STANDBY_DATA}/postgresql.auto.conf; } && exec postgres "$@"`,
      'sh', ...this.settings(),
    ])
    await this.answers(this.second, this.secondPort, 20 * 60_000)
    await this.asked(this.port, async (sql) => {
      await until('the standby to follow', async () => (await sql`select 1 from pg_stat_replication where state = 'streaming'`).length > 0, 120_000)
      await sql`alter system set synchronous_standby_names = '*'`
      await sql`select pg_reload_conf()`
      await until('the standby to be asked', async () => (await sql`select 1 from pg_stat_replication where sync_state = 'sync'`).length > 0)
    })
    this.options.log?.(`${this.second.name} follows ${this.first.name}`)
  }

  /**
   * The machine of the first one is gone, without a word. After `noticedMs`, in which nobody answers, the second one takes over its address. A new standby is
   * made beside the work that goes on. Answers the milliseconds without a database.
   */
  async changeOver(noticedMs = 5_000): Promise<number> {
    await this.preparing
    const from = performance.now()
    const [gone, next] = [this.first, this.second]
    await gone.kill()
    await Bun.sleep(noticedMs)
    await this.asked(this.secondPort, async (sql) => {
      await sql`select pg_promote(true, 60)`
      // its own standby comes later, and until then it waits for nobody
      await sql`alter system reset synchronous_standby_names`
      await sql.unsafe(`alter system set port = ${this.port}`)
    })
    await next.restart()
    await this.answers(next, this.port)
    this.first = next
    const awayMs = Math.round(performance.now() - from)
    this.options.log?.(`${next.name} is the database now, after ${awayMs} ms`)
    await gone.remove()
    this.preparing = this.addStandby()
    // whoever waits for it hears of a mistake, and nobody else has to
    this.preparing.catch(() => {})
    return awayMs
  }

  /** What this database spent most of its time on since it is the first one, without the values. */
  slowest = (count = 10): Promise<Statement[]> =>
    this.asked(this.port, async (sql) => await sql<Statement[]>`
      select regexp_replace(query, '\\s+', ' ', 'g') as what, calls::int as calls, round(total_exec_time)::int as "allMs", round(mean_exec_time::numeric, 2)::float as "eachMs", round(max_exec_time)::int as "mostMs"
      from pg_stat_statements where query not like 'COPY %' order by total_exec_time desc limit ${count}`)

  /** What the first one wrote into its log since then. */
  log = async (since: Date): Promise<string> => (await docker('logs', '--since', since.toISOString(), this.first.name)).stderr

  /** The standby is there again, and asked. */
  ready = (): Promise<void> => this.preparing

  /** The first one is gone for so long and then comes back by itself, with what it had written down. */
  async away(ms: number): Promise<void> {
    await this.first.goneFor(ms)
    await this.answers(this.first, this.port)
  }

  /**
   * A dump of one database of this server, restored into a new one, as the daily backup and `infra/dr/restore-db.ts` do it: read by the role that may only read for a backup, so that a table without
   * a policy for it fails here too. `snapshot`: what a transaction sees that is still open (`pg_export_snapshot()`), for whoever compares the two.
   */
  async restored(from: string, to: string, snapshot?: string): Promise<void> {
    const dump = `/tmp/${to}.dump`
    const login = '-h 127.0.0.1 -U postgres'
    await this.first.inside('sh', '-ec', [
      `pg_dump ${login} --role=nexgile_backup --format=custom --enable-row-security${snapshot ? ` --snapshot=${snapshot}` : ''} --file=${dump} ${from}`, `createdb ${login} ${to}`,
      `pg_restore ${login} --no-owner --exit-on-error -d ${to} ${dump}`, `rm -f ${dump}`,
    ].join('\n'))
  }

  async close(): Promise<void> {
    await this.preparing.catch(() => {})
    for (let number = 1; number <= this.count; number++) {
      const name = `${this.id}-${number}`
      await new Container(name).remove()
      if (!this.options.diskMb) continue
      await new Container(diskOf(name)).remove()
      await docker('volume', 'rm', '--force', name)
    }
  }
}
