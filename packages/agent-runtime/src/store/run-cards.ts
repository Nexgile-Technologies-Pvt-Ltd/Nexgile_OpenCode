/**
 * The other numbers that stand above the runs (SEE-3, #2196): the time to the first word, conversations, people, scores and the wait for a person. How
 * many runs there are, their errors, their length, their cost, and what can be added up beside them, are in `numbersOfRuns`. Each of them is counted
 * from the same runs as that, so a number, the list below it and the list that a person opens with it (`RunFinder.has`) agree.
 */
import type { SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { type AreaTx, one, partOf, sqlOf } from './internal.ts'
import { mayBeSeen, placeOf, roughOf, type RunFinder, RUNS_WITH, thatFit, timeOfPart, withOwnPlan } from './run-facts.ts'

/** Each of these needs a walk over the runs of its own. */
export const MORE_NUMBERS = ['firstWord', 'talks', 'people', 'scores', 'waited'] as const
export type MoreNumber = (typeof MORE_NUMBERS)[number]

/** `runs`: so many a number was counted from. The others have nothing to say to it, or nobody knows. */
interface Times {
  runs: number
  /** So long it was for half of them, and for 95 of 100 at most, in milliseconds, as `roughMs` gives them. Null without any. */
  half: number | null
  p95: number | null
}
export interface MoreNumbers {
  /** Until a person could read the first word. */
  firstWord?: Times
  /** Conversations with an agent, however many answers each of them has. */
  talks?: { runs: number; talks: number }
  /** Those who have started a run, or in whose name it works. */
  people?: { runs: number; people: number }
  /** What judges gave the work of the agents, from 1 to 5: of the sample that the lot has chosen, because the others were chosen for being bad. */
  scores?: { runs: number; judged: number; mean: number | null }
  /** How long people let a run wait that has asked them. */
  waited?: Times
}

/** Place 0 is the whole time, and the others are the parts, from 1. */
type Row = { place: number }

/** The numbers that are asked for, of the runs that fit: of all together, and of those from each of the edges until the next one, as in `numbersOfRuns`. */
export async function moreNumbersOfRuns(tx: AreaTx, finder: Omit<RunFinder, 'from' | 'to'>, edges: readonly Date[], asked: readonly MoreNumber[]): Promise<{ total: MoreNumbers; parts: MoreNumbers[] }> {
  const places: MoreNumbers[] = edges.map(() => ({}))
  const part = partOf(tx)
  const isAsked = (one: MoreNumber): boolean => asked.includes(one)
  const where = (): SqlFragment => part`${mayBeSeen(tx, { ...finder, from: edges[0]!, to: edges.at(-1)! })} and ${thatFit(tx, { ...finder, from: edges[0]! })}`
  const fill = <R extends Row, K extends MoreNumber>(name: K, rows: readonly R[], number: (row: R | undefined) => MoreNumbers[K]): void => {
    for (const [place, numbers] of places.entries()) numbers[name] = number(rows.find((row) => row.place === place))
  }
  await withOwnPlan(tx, finder, async () => {
    if (isAsked('firstWord')) fill('firstWord', await timesOf(tx, edges, part`${where()} and ${RUNS_WITH.first_word(tx)}`, part`f.first_word_ms`), timesIn)
    if (isAsked('waited')) fill('waited', await timesOf(tx, edges, part`${where()} and ${RUNS_WITH.wait(tx)}`, part`f.person_ms`), timesIn)
    if (isAsked('talks')) fill('talks', await eachOnce(tx, edges, part`run_facts f where ${where()} and ${RUNS_WITH.talk(tx)}`, part`f.case_id`), (row) => ({ runs: Number(row?.runs ?? 0), talks: Number(row?.n ?? 0) }))
    if (isAsked('people')) {
      const who = part`case when f.started_by_kind = 'person' then f.started_by else s.for_person end`
      fill('people', await eachOnce(tx, edges, part`run_facts f left join starts s on s.area_id = f.area_id and s.run_id = f.run_id and s.for_person is not null where ${where()} and (f.started_by_kind = 'person' or s.run_id is not null)`, who), (row) => ({ runs: Number(row?.runs ?? 0), people: Number(row?.n ?? 0) }))
    }
    if (isAsked('scores')) {
      const rows = await sqlOf(tx)<Row & Record<'runs' | 'judged' | 'sum', string>>`
        with judged as (
          select ${placeOf(tx, edges)} as place, f.run_id, q.score from quality_runs q join run_facts f on f.area_id = q.area_id and f.run_id = q.run_id
          where q.area_id = ${tx.area} and q.why = 'sample' and q.state = 'judged' and ${where()}
        )
        select coalesce(place, 0) as place, count(distinct run_id)::text as runs, count(*)::text as judged, sum(score)::text as sum from judged group by grouping sets ((place), ())`
      fill('scores', rows, (row) => ({ runs: Number(row?.runs ?? 0), judged: Number(row?.judged ?? 0), mean: Number(row?.judged ?? 0) === 0 ? null : Number(row!.sum) / Number(row!.judged) }))
    }
  })
  return { total: places[0]!, parts: places.slice(1) }
}

const timesIn = (row: (Row & { times: Array<[ms: number, runs: number]> }) | undefined): Times => {
  const sorted = (row?.times ?? []).toSorted(([a], [b]) => a - b)
  const runs = sorted.reduce((sum, [, n]) => sum + n, 0)
  return { runs, half: timeOfPart(sorted, runs, 0.5), p95: timeOfPart(sorted, runs, 0.95) }
}

/** How often each time was there, made rough before it is counted: so only few rows come out of a million. */
async function timesOf(tx: AreaTx, edges: readonly Date[], where: SqlFragment, ms: SqlFragment): Promise<Array<Row & { times: Array<[ms: number, runs: number]> }>> {
  const rows = await sqlOf(tx)<Row & { ms: string; n: string }>`
    with seen as (select ${roughOf(tx, ms)} * ${edges.length + 1}::int + ${placeOf(tx, edges)} as key, count(*) as n from run_facts f where ${where} group by 1)
    select (key % ${edges.length + 1}::int)::int as place, (key / ${edges.length + 1}::int)::text as ms, n::text as n from seen`
  const known = new Map<number, Map<number, number>>()
  for (const { place, ms: time, n } of rows) {
    for (const at of [0, place]) {
      const times = known.get(at) ?? known.set(at, new Map()).get(at)!
      times.set(Number(time), (times.get(Number(time)) ?? 0) + Number(n))
    }
  }
  return [...known].map(([place, times]) => ({ place, times: [...times] }))
}

/** How many different ones there are, each counted once in a part and once in the whole, and in how many runs. */
const eachOnce = (tx: AreaTx, edges: readonly Date[], from: SqlFragment, one: SqlFragment): Promise<Array<Row & { runs: string; n: string }>> => sqlOf(tx)<Row & { runs: string; n: string }>`
  with each as (select ${placeOf(tx, edges)} as place, ${one} as one, count(*) as runs from ${from} group by 1, 2)
  select place, sum(runs)::text as runs, count(*)::text as n from each group by place
  union all select 0, coalesce(sum(runs), 0)::text, count(*)::text from (select one, sum(runs) as runs from each group by one) whole`

// --- What a person wants to see --------------------------------------------------------------------------------------------------------------

/** The numbers that can stand above the runs, each on a card. */
export const RUN_CARDS = ['runs', 'failed', 'time', 'first_word', 'tokens', 'cost', 'talks', 'people', 'scores', 'waited', 'tool_calls', 'saved'] as const
export type RunCard = (typeof RUN_CARDS)[number]
/** Who has not chosen others sees these. */
export const USUAL_CARDS: readonly RunCard[] = RUN_CARDS.slice(0, 6)
export const MOST_CARDS = 6

/** The cards that a person has chosen for the runs of this area, in their order. Null: none, so the usual ones. A card that this version does not know is left out. */
export async function cardsOf(tx: AreaTx, personId: string): Promise<RunCard[] | null> {
  const row = one(await sqlOf(tx)<{ cards: string | null }>`select array_to_json(cards)::text as cards from run_looks where area_id = ${tx.area} and person_id = ${personId}`)
  const cards = row?.cards ? (JSON.parse(row.cards) as string[]).filter((card): card is RunCard => (RUN_CARDS as readonly string[]).includes(card)) : null
  return cards && cards.length > 0 ? cards : null
}

export async function chooseCards(tx: AreaTx, { personId, cards, at }: { personId: string; cards: readonly RunCard[]; at: Date }): Promise<void> {
  await sqlOf(tx)`insert into run_looks (area_id, person_id, cards, changed_at) values (${tx.area}, ${personId}, string_to_array(${cards.join(',')}, ','), ${at})
    on conflict (area_id, person_id) do update set cards = excluded.cards, changed_at = excluded.changed_at`
}
