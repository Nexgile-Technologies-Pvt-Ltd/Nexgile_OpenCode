/**
 * Holds a program at each of its writes in turn, while a person takes away what it writes about: one has to come after the other, nobody is refused, and
 * nothing is left over. A trigger stops the program where it is about to write, so no moment is missed, and none is hit by luck.
 */
import type { SQL } from 'bun'

/** Whoever writes waits while a session of the test holds this number. */
const GATE = 40_412

export interface Meanwhile {
  /** Everything up to the work of the program, new for each of its writes. */
  before(): Promise<unknown>
  program(): Promise<unknown>
  person(): Promise<unknown>
  /** All other work that waits then. */
  after(): Promise<unknown>
}
export interface HeldAtEachWrite {
  /** How often the program has written. */
  writes: number
  /** By the number of the write: who was refused, and what was left. */
  wrong: string[]
}

export class Gate {
  private constructor(private readonly sql: SQL, private readonly tables: readonly string[], private readonly word: string) {}

  /** `word`: it stands only in what goes away. */
  static async open(sql: SQL, { of, word }: { of: RegExp; word: string }): Promise<Gate> {
    await sql.unsafe(`
      create sequence writes; create table gate (at int not null); insert into gate values (0); grant select on gate to public; grant all on sequence writes to public;
      create function wait_at_gate() returns trigger security definer language plpgsql as $$ begin
        if nextval('writes') = (select at from gate) then perform pg_advisory_xact_lock_shared(${GATE}); end if; return null; end $$`)
    const tables = ((await sql`select tablename as name from pg_tables where schemaname = 'public'`) as Array<{ name: string }>).map(({ name }) => name)
    for (const name of tables.filter((one) => of.test(one))) await sql.unsafe(`create trigger gate before insert or update or delete on ${name} for each statement execute function wait_at_gate()`)
    return new Gate(sql, tables, word)
  }

  /** Every table that still has the word. */
  private async left(): Promise<string[]> {
    const holds = `x::text like '%${this.word}%'`
    const rows = (await this.sql.unsafe(this.tables.map((name) => `select '${name}' as name where exists (select 1 from ${name} x where ${holds})`).join(' union all '))) as Array<{ name: string }>
    // the next one looks for its own
    for (const { name } of rows) await this.sql.unsafe(`delete from ${name} x where ${holds}`).catch(() => {})
    return rows.map(({ name }) => name)
  }

  private async somebodyWaits(where: 'at the gate' | 'for the other'): Promise<boolean> {
    const atTheGate = `select l.pid from pg_locks l join pg_database d on d.oid = l.database where d.datname = current_database() and l.locktype = 'advisory' and l.objid = ${GATE} and not l.granted`
    const asked = where === 'at the gate' ? atTheGate : `select 1 from pg_stat_activity a where a.datname = current_database() and a.wait_event_type = 'Lock' and a.pid not in (${atTheGate})`
    return ((await this.sql.unsafe(asked)) as unknown[]).length > 0
  }

  async atEachWrite({ before, program, person, after }: Meanwhile, most = 80): Promise<HeldAtEachWrite> {
    const own = await this.sql.reserve()
    const wrong: string[] = []
    try {
      for (let at = 1; at <= most; at++) {
        await own`update gate set at = 0`
        await before()
        await own`select pg_advisory_lock(${GATE})`
        await own.unsafe(`update gate set at = ${at}; alter sequence writes restart`)
        const writes = watched(program())
        while (!writes.isDone && !(await this.somebodyWaits('at the gate'))) await Bun.sleep(2)
        const isOver = writes.isDone
        const takes = watched(person())
        while (!isOver && !takes.isDone && !(await this.somebodyWaits('for the other'))) await Bun.sleep(2)
        await own`select pg_advisory_unlock(${GATE})`
        await Promise.all([writes.done, takes.done])
        await own`update gate set at = 0`
        await after()
        const left = await this.left()
        const said = [writes.error && `the program: ${String(writes.error)}`, takes.error && `the person: ${String(takes.error)}`, left.length > 0 && `left in ${left.join(', ')}`].filter(Boolean)
        if (said.length > 0) wrong.push(`${at}: ${said.join('; ')}`)
        if (isOver) return { writes: at - 1, wrong }
      }
      return { writes: most, wrong: [...wrong, `it writes more than ${most} times`] }
    } finally {
      own.release()
    }
  }
}

interface Watched {
  isDone: boolean
  error: unknown
  done: Promise<void>
}
function watched(work: Promise<unknown>): Watched {
  const one: Watched = { isDone: false, error: null, done: Promise.resolve() }
  one.done = work.then(() => void (one.isDone = true), (error: unknown) => void ((one.isDone = true), (one.error = error)))
  return one
}
