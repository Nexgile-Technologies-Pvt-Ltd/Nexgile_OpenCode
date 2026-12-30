/**
 * Nights of a schedule that is tried again when it fails (STP-5, #2173), for the tests in the browser: the workflow `repair` of repairs.ts at two o'clock, with a finance system
 * that is away as long as a test wants it. The runs are real ones of the real Runtime; only their times are moved afterwards, so that nobody waits for a night.
 */
import type { SQL } from 'bun'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { activeRepairs, type Ledgerly, sponsorRepairs } from './repairs.ts'
import { until } from './test-runs.ts'

export const NIGHTLY = 'repairs.repair.nightly'
/** `away`: it answers nothing. `after_part`: a part was put aside already, and then it says no to the refund. `after_refund`: the refund is booked, and then it answers nothing. */
type BooksAre = 'there' | 'away' | 'after_part' | 'after_refund'
export interface NightsOptions {
  area: string
  title?: string
  /** `try_again` of the package, as YAML. Without it, the schedule has none. */
  tryAgain?: string
  safeAgain?: 'from_start' | 'from_failed_step'
}

export class Nights {
  private readonly are = new Map<string, BooksAre>()
  private readonly known = new Set<string>()
  /** The invoices that were booked since a test said how the finance system is. */
  private readonly booked = new Set<string>()
  constructor(
    private readonly program: () => Program,
    private readonly owner: SQL,
    private readonly books: Ledgerly,
  ) {}

  async open({ area, title = 'Close of the day', tryAgain, safeAgain }: NightsOptions): Promise<{ schedule: string }> {
    this.books.isAway ??= ({ method, path, invoiceId }) => {
      const how = this.are.get(invoiceId.replace(/-part$/, ''))
      const isRefund = method === 'POST' && path.endsWith('/refunds')
      if (method === 'GET' && (how === 'away' || (how === 'after_refund' && this.booked.has(invoiceId) && !/\/(refunds|aside)$/.test(path)))) return 'before'
      if (isRefund) this.booked.add(invoiceId)
      return isRefund && how === 'after_part' ? 'refused' : null
    }
    if (!this.known.has(area)) await sponsorRepairs(this.program(), (await addPerson(this.program(), 'Sven', { [area]: ['operator'] })).id, area)
    this.known.add(area)
    const triggers = `{ id: nightly, kind: schedule, title: ${JSON.stringify(title)}, cron: "0 2 * * *", case_key: "\${run.id}", ${tryAgain ? `try_again: ${tryAgain}, ` : ''}input: { invoiceId: N-${area}, amount: "40.00", others: [N-${area}-part], asks: false } }`
    await activeRepairs(this.program(), { triggers, ...(safeAgain && { safeAgain }) }, area)
    return { schedule: NIGHTLY }
  }

  booksAre(area: string, are: BooksAre): void {
    this.booked.delete(`N-${area}`)
    this.are.set(`N-${area}`, are)
  }

  private async last(area: string): Promise<{ id: string; run: string; state: string } | undefined> {
    const [row] = await this.owner`select s.id, s.run_id as run, s.state from run_series s where s.area_id = ${area} and s.trigger_id = ${NIGHTLY} order by s.changed_at desc, s.id desc limit 1`
    return row
  }

  /** Its time has come. Returns when the run is over, and when it is known what comes next. */
  async begins(area: string): Promise<{ run: string; state: string }> {
    const starts = async (): Promise<string[]> => (await this.owner`select run_id from schedule_starts where area_id = ${area} and run_id is not null`).map(({ run_id: id }: { run_id: string }) => id)
    const before = await starts()
    // in whole milliseconds, as the Runtime writes it
    await this.owner`update triggers set next_at = ${new Date()} where area_id = ${area} and id = ${NIGHTLY}`
    let run: string | undefined
    await until('the night has begun', async () => (run = (await starts()).find((id) => !before.includes(id))) !== undefined)
    return { run: run!, state: await this.settled(area, run!) }
  }

  private async settled(area: string, first: string): Promise<string> {
    let state = ''
    await until('the run of the night is over', async () => {
      const [row] = await this.owner`select r.ended_at, r.state as run, coalesce(s.state, 'none') as state from runs r left join run_series s on s.area_id = r.area_id and s.id = r.id where r.area_id = ${area} and r.id = ${first}`
      state = `${row.run} ${row.state}`
      return row.ended_at !== null && row.state !== 'runs'
    }).catch((error: Error) => {
      throw new Error(`${error.message}, it is ${state}`)
    })
    return state.split(' ')[1]!
  }

  /** The next try is due. Returns when it is over too. */
  async tries(area: string): Promise<{ state: string }> {
    const { id, run } = (await this.last(area))!
    await this.owner`update run_series set next_at = now() where area_id = ${area} and id = ${id} and state = 'waits'`
    await until('the next try has begun', async () => (await this.owner`select run_id from run_series where area_id = ${area} and id = ${id}`)[0].run_id !== run)
    return { state: await this.settled(area, id) }
  }

  /** The last one was at this time, and its tries so many minutes later. */
  async was(area: string, at: string, minutes: readonly number[] = [0, 30, 90, 210]): Promise<void> {
    const { id } = (await this.last(area))!
    await this.owner.begin(async (tx) => {
      await tx`update schedule_starts set planned_at = ${new Date(at)}, at = ${new Date(at)}::timestamptz + interval '1 second' where area_id = ${area} and run_id = ${id}`
      for (const { number, run_id: run } of await tx`select number, run_id from run_tries where area_id = ${area} and series_id = ${id}`) {
        const began = new Date(Date.parse(at) + minutes[number - 1]! * 60_000)
        await tx`update run_tries set planned_at = ${began}, began_at = ${began} where area_id = ${area} and run_id = ${run}`
        await tx`update runs set created_at = ${began}, started_at = ${began}, ended_at = case when ended_at is null then null else ${began}::timestamptz + interval '40 seconds' end where area_id = ${area} and id = ${run}`
      }
      await tx`update run_series set planned_at = ${new Date(at)}, changed_at = ${new Date(at)} where area_id = ${area} and id = ${id}`
    })
  }

  /** The next try of the last one comes at this time. */
  async nextAt(area: string, at: string): Promise<void> {
    await this.owner`update run_series set next_at = ${new Date(at)} where area_id = ${area} and id = ${(await this.last(area))!.id}`
  }

  /** The last one on so many days before it too, with all of its tries. */
  async before(area: string, count: number): Promise<void> {
    const { id } = (await this.last(area))!
    const days = this.owner`generate_series(1, ${count}::int) i`
    await this.owner.begin(async (tx) => {
      await tx`insert into runs select (jsonb_populate_record(r, jsonb_build_object('id', 'day-' || i || '-' || t.number, 'created_at', r.created_at - i * interval '1 day', 'started_at', r.started_at - i * interval '1 day', 'ended_at', r.ended_at - i * interval '1 day'))).*
        from run_tries t join runs r on r.area_id = t.area_id and r.id = t.run_id, ${days} where t.area_id = ${area} and t.series_id = ${id}`
      await tx`insert into run_series select (jsonb_populate_record(s, jsonb_build_object('id', 'day-' || i || '-1', 'run_id', 'day-' || i || '-' || s.number, 'planned_at', s.planned_at - i * interval '1 day', 'changed_at', s.changed_at - i * interval '1 day'))).*
        from run_series s, ${days} where s.area_id = ${area} and s.id = ${id}`
      await tx`insert into run_tries select (jsonb_populate_record(t, jsonb_build_object('series_id', 'day-' || i || '-1', 'run_id', 'day-' || i || '-' || t.number, 'planned_at', t.planned_at - i * interval '1 day', 'began_at', t.began_at - i * interval '1 day'))).*
        from run_tries t, ${days} where t.area_id = ${area} and t.series_id = ${id}`
      await tx`insert into schedule_starts select (jsonb_populate_record(p, jsonb_build_object('id', 'day-' || i, 'run_id', 'day-' || i || '-1', 'planned_at', p.planned_at - i * interval '1 day', 'at', p.at - i * interval '1 day'))).*
        from schedule_starts p, ${days} where p.area_id = ${area} and p.run_id = ${id}`
    })
  }
}
