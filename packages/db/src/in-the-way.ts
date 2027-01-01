/**
 * Who holds what a migration waits for: a copy that is being made with `pg_dump`, a long report, a console that somebody left open in a transaction.
 * PostgreSQL only says "canceling statement due to lock timeout". The name is for whoever started the update. And a migration that knows that they are
 * still at it need not ask for the table again: each time that it asks, everybody who wants to write there stands behind it until it gives up.
 */
import { SQL } from 'bun'
import { tellToLetGo } from './let-go.ts'

export interface Holder {
  /** 0: a transaction that was prepared and left (`prepare transaction`). */
  pid: number
  program: string | null
  login: string | null
  /** When their transaction began. Null where the login of the migration may not see that of others. */
  since: Date | null
  /** Names the one transaction: whoever holds the same a moment later is not in the way any more. */
  transaction: string | null
}

/** Whatever takes less is over before anybody could read its name. */
const FIRST_LOOK_MS = 1_000
const LOOK_EVERY_MS = 1_000

const nameOf = ({ pid, program, login, since }: Holder): string => {
  if (pid === 0) return 'a prepared transaction that nobody ended (pg_prepared_xacts)'
  const more = [`process ${pid}`, ...(login ? [`login ${login}`] : []), ...(since ? [`since ${since.toISOString().slice(0, 19)}Z`] : [])]
  return `${program ? JSON.stringify(program) : 'a program without a name'} (${more.join(', ')})`
}
/** `"pg_dump" (process 4711, login backup, since 2027-01-01T02:00:04Z)`, three of them at most. */
export const namesOf = (holders: readonly Holder[]): string =>
  [...holders.slice(0, 3).map(nameOf), ...(holders.length > 3 ? [`${holders.length - 3} more`] : [])].join(', ')

/**
 * Looks every second who the session `pid` waits for, over a connection of its own, which is only made when there is a wait. `who` is what it saw last.
 * It is for a name in a message: whatever goes wrong here does not stop the migration.
 */
export function watchWaiting(url: string, pid: number): { who(): Holder[]; stop(): Promise<void> } {
  let holders: Holder[] = []
  let sql: SQL | null = null
  let isOver = false
  let timer: ReturnType<typeof setTimeout>
  let looking = Promise.resolve()
  const look = async (): Promise<void> => {
    try {
      if (!sql) {
        sql = new SQL(url, { max: 1, connectionTimeout: 5 })
        await tellToLetGo(sql)
      }
      holders = (await sql`
        select w.pid, nullif(a.application_name, '') as program, a.usename as login, a.xact_start as since,
          (select min(l.virtualtransaction) from pg_locks l where l.pid = w.pid) as transaction
        from (select distinct pid from unnest(pg_blocking_pids(${pid}::int)) as pid) w left join pg_stat_activity a on a.pid = w.pid order by a.xact_start nulls last, w.pid`) as Holder[]
    } catch {
      holders = []
    }
    if (!isOver) timer = setTimeout(again, LOOK_EVERY_MS)
  }
  const again = (): void => void (looking = look())
  timer = setTimeout(again, FIRST_LOOK_MS)
  return {
    who: () => holders,
    async stop() {
      isOver = true
      clearTimeout(timer)
      await looking
      await sql?.close().catch(() => {})
    },
  }
}

/** Waits until none of them is in the same transaction any more, at most for `most` ms. It asks for no lock meanwhile, so nobody stands behind it. */
export async function untilThrough(conn: SQL, holders: readonly Holder[], most: number): Promise<void> {
  const transactions = holders.flatMap(({ transaction }) => transaction ?? [])
  for (const end = performance.now() + most; transactions.length > 0 && performance.now() < end; await Bun.sleep(LOOK_EVERY_MS)) {
    const [there] = (await conn`
      select exists (select 1 from pg_locks where virtualtransaction = any (string_to_array(${transactions.join(' ')}, ' '))) as "isThere"`) as Array<{ isThere: boolean }>
    if (!there!.isThere) return
  }
}
