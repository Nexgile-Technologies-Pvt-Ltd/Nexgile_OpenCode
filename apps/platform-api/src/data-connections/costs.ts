/**
 * ACR-9 (#2464): what our questions cost a source, for a day and for a person, out of the record of questions. Nothing is counted beside that record, so both always say the same.
 * Whoever looks after the connection sees everybody. Everybody else sees themselves, and the numbers of questions about rows of theirs in steps (steps.ts).
 */
import type { OrgTx } from '@nexgile/db'
import type { DataCosts } from '@nexgile/platform-client'
import { inSteps } from './steps.ts'

const DAY_MS = 86_400_000
/** With the most work first. More of them are added up in one line. */
export const COST_PEOPLE = 50

interface Sum {
  questions: number
  refused: number
  ms: number
  bytes: number | null
  usd: number | null
  calls: number | null
  /** Of questions about rows that only this person sees. */
  ownRows: boolean
}
const NONE = { questions: 0, refused: 0, seconds: 0, bytes: null, usd: null, calls: null } as const
type Line = { -readonly [Key in keyof typeof NONE]: Key extends 'bytes' | 'usd' | 'calls' ? number | null : number }

const both = (one: number | null, other: number | null): number | null => (one === null ? other : one + (other ?? 0))
function lineOf(sums: readonly Sum[], manages: boolean): Line {
  const line: Line = { ...NONE }
  let ms = 0
  for (const { questions, refused, ownRows, ...sum } of sums) {
    const said = (value: number | null): number | null => (value === null || manages || !ownRows ? value : inSteps(value))
    line.questions += questions
    line.refused += refused
    ms += sum.ms
    line.bytes = both(line.bytes, said(sum.bytes))
    line.usd = both(line.usd, said(sum.usd))
    line.calls = both(line.calls, said(sum.calls))
  }
  return { ...line, seconds: Math.round(ms / 100) / 10 }
}

export async function costsOf(tx: OrgTx, { connectionId, askedBy, days, at }: { connectionId: string; /** Null: everybody. */ askedBy: string | null; days: number; at: Date }): Promise<DataCosts> {
  const today = new Date(at.toISOString().slice(0, 10))
  const since = new Date(today.getTime() - (days - 1) * DAY_MS)
  const manages = askedBy === null
  // a question that was asked has a time, and one that was not has none
  const sums = tx.fragment`
    count(*) filter (where q.ms is not null)::int as questions, count(*) filter (where q.ms is null and q.state in ('refused', 'over_limit'))::int as refused, coalesce(sum(q.ms), 0)::float8 as ms,
    (sum(coalesce(q.read_bytes, q.stated_bytes)) filter (where q.ms is not null))::float8 as bytes, sum(q.usd)::float8 as usd, sum(q.calls)::int as calls, q.own_rows as "ownRows"`
  const which = tx.fragment`q.org_id = ${tx.orgId} and q.connection_id = ${connectionId} and q.asked_at >= ${since} and q.state <> 'running' and (${askedBy}::uuid is null or q.user_id = ${askedBy}::uuid)`
  const ofDays = await tx.named('data.costs_of_days')<Sum & { day: string }>`
    select to_char(q.asked_at at time zone 'UTC', 'YYYY-MM-DD') as day, ${sums} from data_questions q where ${which} group by 1, q.own_rows`
  const ofPeople = await tx.named('data.costs_of_people')<Sum & { id: string | null; name: string | null; isProgram: boolean }>`
    select case when q.is_program then null else q.user_id end as id, case when q.is_program then null else max(u.display_name) end as name, q.is_program as "isProgram", ${sums}
    from data_questions q left join users u on u.id = q.user_id where ${which} group by 1, q.is_program, q.own_rows`
  const byDay = Map.groupBy(ofDays, ({ day }) => day)
  const people = [...Map.groupBy(ofPeople, ({ id, isProgram }) => (isProgram ? 'programs' : (id ?? 'gone'))).values()]
    .map((own) => ({ is: own[0]!.isProgram ? 'programs' as const : 'person' as const, person: own[0]!.isProgram ? null : { id: own[0]!.id, name: own[0]!.name }, sums: own, ...lineOf(own, manages) }))
    .sort((a, b) => b.seconds - a.seconds || b.questions - a.questions || (a.person?.name ?? '').localeCompare(b.person?.name ?? ''))
  const rest = people.slice(COST_PEOPLE)
  const shown = people.slice(0, COST_PEOPLE).map(({ sums: _, ...line }) => line)
  return {
    of: manages ? 'everyone' : 'me',
    days: Array.from({ length: days }, (_, n) => new Date(since.getTime() + n * DAY_MS).toISOString().slice(0, 10)).map((day) => ({ day, ...lineOf(byDay.get(day) ?? [], manages) })),
    people: rest.length === 0 ? shown : [...shown, { is: 'others' as const, person: null, ...lineOf(rest.flatMap(({ sums: own }) => own), manages) }],
    others: rest.length,
  }
}
