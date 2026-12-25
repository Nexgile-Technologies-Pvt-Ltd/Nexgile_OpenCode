/**
 * The counters of the limits (GTW-3). A counter is one window of one limit, for example 28 March 2027 of "refunds of the
 * agent reader". Its id is made from both, so that every caller finds the same row. Whoever changes several counters does
 * it in the order of their ids: then two transactions never wait for each other.
 */
import { one, sqlOf, type AreaTx } from './internal.ts'

export interface NewReservation {
  attemptId: string
  counterId: string
  /** The limit and whose it is, as `LimitUse.counter` names it. */
  limit: string
  window: string
  windowEndsAt: Date | null
  /** Empty: the limit counts something else than money. */
  currency: string
  amount: string
  max: string
  at: Date
}

/**
 * Adds an amount to what is reserved, when the limit still holds with it. PostgreSQL locks the counter, so of two callers
 * at the same moment the second one sees the amount of the first.
 */
export async function reserveAmount(tx: AreaTx, r: NewReservation): Promise<{ kind: 'reserved' } | { kind: 'over_limit'; left: string } | { kind: 'other_currency'; currency: string }> {
  const sql = sqlOf(tx)
  // one statement for both rows: from here on, the others who count in this limit wait
  const isTaken =
    (
      await sql`
        with taken as (
          insert into limit_counters as c (area_id, id, limit_id, "window", currency, window_ends_at, reserved)
          select ${tx.area}, ${r.counterId}, ${r.limit}, ${r.window}, ${r.currency}, ${r.windowEndsAt}, ${r.amount}::numeric where ${r.amount}::numeric <= ${r.max}::numeric
          on conflict (area_id, id) do update set reserved = c.reserved + excluded.reserved
            where c.currency = excluded.currency and c.reserved + c.spent + excluded.reserved <= ${r.max}::numeric
          returning c.area_id, c.id
        )
        insert into limit_reservations (area_id, attempt_id, counter_id, amount, reserved_at)
        select area_id, ${r.attemptId}, id, ${r.amount}::numeric, ${r.at} from taken returning 1 as ok`
    ).length > 0
  if (isTaken) return { kind: 'reserved' }
  const counter = one(
    await sql<{ currency: string; left: string }>`
      select currency, trim_scale(greatest(${r.max}::numeric - reserved - spent, 0))::text as left from limit_counters where area_id = ${tx.area} and id = ${r.counterId}`,
  )
  if (counter && counter.currency !== r.currency) return { kind: 'other_currency', currency: counter.currency }
  if (counter) return { kind: 'over_limit', left: counter.left }
  const [none] = await sql<{ left: string }>`select trim_scale(${r.max}::numeric)::text as left`
  return { kind: 'over_limit', left: none!.left }
}

/**
 * What the reserved amounts of an attempt count for from now on: `times` times as spent, or not at all (0). The caller holds
 * the attempt. Doing it twice changes nothing the second time.
 */
export async function countReservations(tx: AreaTx, attemptId: string, times: number, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  const rows = await sql<{ counter_id: string }>`select counter_id from limit_reservations where area_id = ${tx.area} and attempt_id = ${attemptId}`
  for (const id of rows.map((r) => r.counter_id).sort()) {
    await sql`
      with old as (
        select state, amount, times from limit_reservations where area_id = ${tx.area} and attempt_id = ${attemptId} and counter_id = ${id}
      ), counter as (
        update limit_counters c
        set reserved = c.reserved - case when old.state = 'reserved' then old.amount else 0 end,
          spent = c.spent - case when old.state = 'spent' then old.amount * old.times else 0 end + old.amount * ${times}::int
        from old where c.area_id = ${tx.area} and c.id = ${id}
      )
      update limit_reservations set state = ${times === 0 ? 'released' : 'spent'}, times = ${times}, ended_at = ${at}
      where area_id = ${tx.area} and attempt_id = ${attemptId} and counter_id = ${id}`
  }
}

export interface CounterRow {
  reserved: string
  spent: string
  currency: string
}

/** What a counter holds, as decimal text; null when nothing was ever reserved in it. */
export async function getCounter(tx: AreaTx, counterId: string): Promise<CounterRow | null> {
  return one(
    await sqlOf(tx)<CounterRow>`
      select trim_scale(reserved)::text as reserved, trim_scale(spent)::text as spent, currency from limit_counters where area_id = ${tx.area} and id = ${counterId}`,
  )
}
