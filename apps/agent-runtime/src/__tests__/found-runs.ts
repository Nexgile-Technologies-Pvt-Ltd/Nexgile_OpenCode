/**
 * Runs that are known by heart, and what a filter means for each of them, thought once more without the program (SEE-2). Whatever finds runs by the
 * filter of an address is held against this: the list, the numbers above it, the rows and the file.
 */
import { randomFrom } from '@nexgile/agent-runtime/testing'
import { addStart, putTrigger } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addTestRelease } from '@nexgile/agent-runtime/store/testing'
import { recordedRun } from './recorded-run.ts'
import type { TestInstallation } from './test-program.ts'

export interface Known {
  id: string
  at: Date
  state: 'done' | 'failed' | 'canceled' | 'overdue'
  package: string
  agents: string[]
  tools: string[]
  model: string
  release: string
  error: string | null
  costUsd: number
  workedMs: number | null
  firstWordMs: number | null
  tokens: { input: number; cached: number; output: number; thinking: number | null } | null
  waitedMs: number
  calls: number
  savedUsd: number | null
  isOwn: boolean
  /** In a conversation, with what is known of the message. */
  talk: { id: string; channel: string | null; language: string | null } | null
  caseId: string
  scores: number[]
  marks: Array<'good' | 'bad'>
  tags: string[]
  centre: string | null
  files: number
}

const DAY_MS = 86_400_000
export const TAGS = ['late', 'a, b', 'ümlaut 😀', '=1+1']

/** So many runs of the last 30 days, a third of them in 12 conversations. `person`: some of them work in their name. */
export async function knownRuns(t: TestInstallation, program: Program, { person, count = 120, seed = 2195 }: { person: string; count?: number; seed?: number }): Promise<Known[]> {
  const { below, pick } = randomFrom(seed)
  const chance = (share: number): boolean => below(1_000) < share * 1_000
  const now = Date.now()
  const { store } = program.runtime
  await store.inArea('finance', (tx) => putTrigger(tx, { id: 'form', package: 'refunds', workflow: 'refund', kind: 'event', settings: {}, nextAt: null, at: new Date(now) }))
  const releases = [await addTestRelease(store, 'finance', '3.0.0'), await addTestRelease(store, 'finance', '3.1.0')]
  const known: Known[] = []
  for (let index = 0; index < count; index++) {
    const at = new Date(now - 120_000 - below(30 * 24 * 3_600) * 1_000)
    const [release, end] = [pick(releases), index % 6 === 0 ? 'failed' : 'done'] as const
    const id = await recordedRun(program, { at, release: { id: release, package: 'refunds' }, events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'event', id: 'form' }, input: {} }], startedBy: { kind: 'event', id: 'form' }, end })
    const isTalk = index % 3 === 0
    const talk = isTalk ? { id: `talk-${below(12)}`, channel: pick([null, 'slack', 'teams']), language: pick([null, 'de', 'en']) } : null
    const tools = ['list-invoices', 'pay'].filter(() => chance(0.4))
    known.push({
      id, at, release, state: end === 'failed' ? pick(['failed', 'overdue']) : pick(['done', 'done', 'canceled']), package: pick(['refunds', 'refunds', 'letters']), agents: chance(0.7) ? ['clerk', ...(chance(0.3) ? ['helper'] : [])] : [], tools,
      model: pick(['own/large', 'own/small, new']), error: end === 'failed' ? pick(['timeout', 'limit']) : null, costUsd: below(400) / 1000, workedMs: chance(0.05) ? null : below(40_000), firstWordMs: chance(0.6) ? below(5_000) : null,
      tokens: chance(0.1) ? null : { input: below(4) * 2_000, cached: below(3) * 100, output: below(4) * 90, thinking: chance(0.4) ? null : below(4) * 30 }, waitedMs: chance(0.3) ? 1 + below(9_000_000) : 0, calls: tools.length + below(2),
      savedUsd: chance(0.5) ? (below(9) - 2) / 1000 : null, isOwn: chance(0.3), talk, caseId: talk ? `case-of-${talk.id}` : `case-${id}`, scores: chance(0.4) ? Array.from({ length: 1 + below(2) }, () => 1 + below(5)) : [],
      marks: (['good', 'bad'] as const).filter(() => chance(0.15)), tags: TAGS.filter(() => chance(0.12)), centre: pick([null, null, '4711', '47, 12']), files: chance(0.25) ? 1 + below(2) : 0,
    })
  }
  for (const one of known) if (one.isOwn) await store.inArea('finance', (tx) => addStart(tx, { runId: one.id, triggerId: 'form', forPerson: person, accessKey: null, content: null, at: one.at, waits: false }))
  await t.owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    for (const [index, one] of known.entries()) {
      const { id, talk, caseId, tokens } = one
      const uses = [...one.agents.map((agent) => `agent:${agent}`), ...one.tools.map((tool) => `tool:${tool}`), `model:${one.model}`]
      if (talk) {
        await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${caseId}, 'refunds', 'chat:clerk', ${talk.id}, ${id}, ${one.at}, ${one.at}) on conflict do nothing`
        await sql`insert into conversations (area_id, id, person_id, package, agent, case_id, first_run_id, release_id, release_since, title_by, state, created_at, last_at, keep_ms, until)
          values ('finance', ${talk.id}, ${person}, 'refunds', 'clerk', ${caseId}, ${id}, ${one.release}, ${one.at}, 'program', 'open', ${one.at}, ${one.at}, 1000, 'infinity') on conflict do nothing`
        await sql`insert into conversation_turns (area_id, conversation_id, number, run_id, key, body, said, said_at, channel, language) values ('finance', ${talk.id}, ${index + 1}, ${id}, ${id}, 'x', ''::bytea, ${one.at}, ${talk.channel}, ${talk.language})`
      }
      const workflow = talk ? 'chat:clerk' : 'refund'
      await sql`update runs set state = ${one.state}, package = ${one.package}, workflow = ${workflow}, case_id = case when ${talk !== null} then ${caseId} else case_id end, cost_usd = ${String(one.costUsd)}::text::numeric, cost_rest = 0 where area_id = 'finance' and id = ${id}`
      await sql`update run_facts set state = ${one.state}, package = ${one.package}, workflow = ${workflow}, case_id = case when ${talk !== null} then ${caseId} else case_id end, error = ${one.error}, cost_usd = ${String(one.costUsd)}::text::numeric,
        worked_ms = ${one.workedMs}, working_since = null, first_word_ms = ${one.firstWordMs}, tokens_in = ${tokens?.input ?? null}, tokens_cached = ${tokens?.cached ?? null}, tokens_out = ${tokens?.output ?? null}, tokens_thinking = ${tokens?.thinking ?? null},
        person_ms = ${one.waitedMs}, tool_calls = ${one.calls}, saved_usd = ${one.savedUsd === null ? null : String(one.savedUsd)}::text::numeric, cost_centre = ${one.centre},
        uses = array(select jsonb_array_elements_text(${JSON.stringify(uses)}::text::jsonb)) where area_id = 'finance' and run_id = ${id}`
      for (const [n, score] of one.scores.entries()) {
        await sql`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, chosen_at, ended_at) values ('finance', ${id}, ${`a${n}`}, 'refunds', '2026-12-01', '1.0.0', 'sample', 'x', 'judged', ${score}, now(), now())`
      }
      for (const [n, tool] of one.tools.entries()) await sql`insert into run_uses (area_id, run_id, kind, name, times, took_ms) values ('finance', ${id}, ${tool === 'pay' ? 'action' : 'read'}, ${tool}, 1, ${((index * 37 + n * 401) % 900) + n})`
      for (const mark of one.marks) await sql`insert into run_marks (area_id, run_id, person_id, is_good, at) values ('finance', ${id}, ${mark === 'good' ? person : `other-${mark}`}, ${mark === 'good'}, now())`
      for (const tag of one.tags) await sql`insert into run_tags (area_id, run_id, tag, person_id, at) values ('finance', ${id}, ${tag}, ${person}, now())`
      for (let n = 0; n < one.files; n++) await sql`insert into files (area_id, id, run_id, case_id, state, name, type, size, given_as, given_by, added_at) values ('finance', ${`file-${crypto.randomUUID()}`}, ${id}, ${caseId}, 'ready', 'letter.txt', 'text/plain', 3, 'person', ${person}, now())`
    }
    // the ids of the cases of all others, as they are in the database
    for (const { id, case_id } of (await sql`select run_id as id, case_id from run_facts where area_id = 'finance'`) as Array<{ id: string; case_id: string }>) {
      const one = known.find((run) => run.id === id)
      if (one) one.caseId = case_id
    }
  })
  return known
}

export const mean = (all: readonly number[]): number | null => (all.length === 0 ? null : all.reduce((sum, one) => sum + one, 0) / all.length)
/** What nobody may find with a role that only a package names, because it is not shown to them. */
const HIDDEN = ['tag', 'mark', 'scoreFrom', 'scoreTo', 'has=score']

type Field = { value(): string; fits(run: Known, value: string): boolean; canBeNot?: boolean }
/** Each field of the filter: what somebody can ask, and for which runs it holds. */
function fieldsOf(known: readonly Known[], { below, pick }: ReturnType<typeof randomFrom>): Record<string, Field> {
  const some = (all: readonly string[], between = ','): string => {
    const those = all.filter(() => below(10) < 4)
    return (those.length > 0 ? those : [pick(all)]).join(between)
  }
  const one = (values: string[], between: string, value: string): boolean => value.split(between).some((single) => values.includes(single))
  const parts = (run: Known, ids: string[], value: string): boolean => value.split(',').some((single) => {
    const [name, id] = single.includes('/') ? single.split('/') as [string, string] : [run.package, single]
    return name === run.package && ids.includes(id)
  })
  const HAS: Record<string, (run: Known) => boolean> = {
    time: ({ workedMs }) => workedMs !== null, first_word: ({ firstWordMs }) => firstWordMs !== null, tokens: ({ tokens }) => (tokens?.input ?? 0) + (tokens?.output ?? 0) > 0, cost: ({ costUsd }) => costUsd > 0, talk: ({ talk }) => talk !== null,
    person: ({ isOwn }) => isOwn, score: ({ scores }) => scores.length > 0, wait: ({ waitedMs }) => waitedMs > 0, tool: ({ calls }) => calls > 0, cache: ({ savedUsd }) => (savedUsd ?? 0) !== 0, file: ({ files }) => files > 0,
  }
  const all = (run: Known): number | null => run.tokens && run.tokens.input + run.tokens.output
  return {
    package: { value: () => some(['refunds', 'letters', 'gone']), fits: (run, value) => one([run.package], ',', value), canBeNot: true },
    workflow: { value: () => some(['refund', 'refunds/chat:clerk', 'letters/refund']), fits: (run, value) => parts(run, [run.talk ? 'chat:clerk' : 'refund'], value), canBeNot: true },
    agent: { value: () => some(['clerk', 'refunds/helper', 'letters/clerk']), fits: (run, value) => parts(run, run.agents, value), canBeNot: true },
    tool: { value: () => some(['pay', 'letters/list-invoices', 'none']), fits: (run, value) => parts(run, run.tools, value), canBeNot: true },
    release: { value: () => some([...new Set(known.map(({ release }) => release))]), fits: (run, value) => one([run.release], ',', value), canBeNot: true },
    state: { value: () => some(['done', 'failed', 'canceled', 'overdue']), fits: (run, value) => one([run.state], ',', value), canBeNot: true },
    startedBy: { value: () => some(['event', 'person', 'api']), fits: (_, value) => one(['event'], ',', value), canBeNot: true },
    model: { value: () => some(['own/large', 'own/small, new'], '\n'), fits: (run, value) => one([run.model], '\n', value), canBeNot: true },
    error: { value: () => some(['timeout', 'limit']), fits: (run, value) => run.error !== null && one([run.error], ',', value), canBeNot: true },
    tag: { value: () => some(TAGS, '\n'), fits: (run, value) => one(run.tags, '\n', value), canBeNot: true },
    costCentre: { value: () => some(['-', '4711', '47, 12'], '\n'), fits: (run, value) => one([run.centre ?? '-'], '\n', value), canBeNot: true },
    conversation: { value: () => some(['talk-1', 'talk-2', 'talk-3', 'gone']), fits: (run, value) => run.talk !== null && one([run.talk.id], ',', value), canBeNot: true },
    case: { value: () => some(known.slice(0, 8).map(({ caseId }) => caseId)), fits: (run, value) => one([run.caseId], ',', value), canBeNot: true },
    mark: { value: () => some(['good', 'bad']), fits: (run, value) => one(run.marks, ',', value), canBeNot: true },
    channel: { value: () => some(['slack', 'teams', '-']), fits: (run, value) => one([run.talk?.channel ?? '-'], ',', value), canBeNot: true },
    language: { value: () => some(['de', 'en', '-']), fits: (run, value) => one([run.talk?.language ?? '-'], ',', value), canBeNot: true },
    has: { value: () => some(Object.keys(HAS)).split(',').slice(0, 2).map((name) => (below(3) === 0 ? `-${name}` : name)).join(','), fits: (run, value) => value.split(',').every((name) => (name.startsWith('-') ? !HAS[name.slice(1)]!(run) : HAS[name]!(run))) },
    longerThanMs: { value: () => String(below(20_000)), fits: (run, value) => run.workedMs !== null && run.workedMs > Number(value) },
    dearerThanUsd: { value: () => String(below(300) / 1000), fits: (run, value) => run.costUsd > Number(value) },
    moreTokensThan: { value: () => String(below(4_000)), fits: (run, value) => (all(run) ?? -1) > Number(value) },
    fewerTokensThan: { value: () => String(2_000 + below(4_000)), fits: (run, value) => all(run) !== null && all(run)! < Number(value) },
    moreThinkingThan: { value: () => String(below(80)), fits: (run, value) => (run.tokens?.thinking ?? -1) > Number(value) },
    firstWordOverMs: { value: () => String(below(4_000)), fits: (run, value) => (run.firstWordMs ?? -1) > Number(value) },
    scoreFrom: { value: () => String(1 + below(40) / 10), fits: (run, value) => run.scores.length > 0 && mean(run.scores)! >= Number(value) },
    scoreTo: { value: () => String(1 + below(40) / 10), fits: (run, value) => run.scores.length > 0 && mean(run.scores)! <= Number(value) },
  }
}

export interface MadeUpFilter {
  query: Record<string, string>
  /** The runs of `known` that it means, the newest first, for somebody who sees all of them, or only their own. */
  means(seesAll: boolean): Known[]
}
/** Filters that nobody has thought of: one to four things at once, and each field in turn. */
export function* madeUpFilters(known: readonly Known[], seed = 21950): Generator<MadeUpFilter> {
  const random = randomFrom(seed)
  const fields = fieldsOf(known, random)
  const names = Object.keys(fields)
  for (let turn = 0; ; turn++) {
    const asked = [...new Set([names[turn % names.length]!, ...Array.from({ length: random.below(3) }, () => random.pick(names))])]
    const query: Record<string, string> = Object.fromEntries(asked.map((name) => [name, fields[name]!.value()]))
    const not = asked.filter((name) => fields[name]!.canBeNot && random.below(10) < 3)
    if (not.length > 0) query.not = not.join(',')
    const days = random.pick([null, null, 7, 14])
    if (days !== null) query.from = new Date(Date.now() - days * DAY_MS).toISOString()
    const holds = (run: Known, name: string, seesAll: boolean): boolean => {
      if (name === 'has' && !seesAll) return query.has!.split(',').every((one) => one === '-score' || (one !== 'score' && fields.has!.fits(run, one)))
      return ((seesAll || !HIDDEN.includes(name)) && fields[name]!.fits(run, query[name]!)) !== not.includes(name)
    }
    yield {
      query,
      means: (seesAll) => known.filter((run) => (seesAll || run.isOwn) && (days === null || run.at >= new Date(query.from!)) && asked.every((name) => holds(run, name, seesAll))).toSorted((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1)),
    }
  }
}

export const SORTS = ['at', 'worked', 'waited', 'first_word', 'cost', 'saved', 'tokens', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'tool_calls', 'score', 'runs', 'errors'] as const
export type Sort = (typeof SORTS)[number]
const NUMBERS: Record<Exclude<Sort, 'at' | 'runs'>, (run: Known) => number | null> = {
  worked: ({ workedMs }) => workedMs, waited: ({ waitedMs }) => waitedMs, first_word: ({ firstWordMs }) => firstWordMs, cost: ({ costUsd }) => costUsd, saved: ({ savedUsd }) => savedUsd, tokens: ({ tokens }) => tokens && tokens.input + tokens.output,
  tokens_in: ({ tokens }) => tokens && tokens.input, tokens_cached: ({ tokens }) => tokens && tokens.cached, tokens_out: ({ tokens }) => tokens && tokens.output, tokens_thinking: ({ tokens }) => tokens && tokens.thinking, tool_calls: ({ calls }) => calls,
  score: ({ scores }) => mean(scores), errors: ({ state }) => (state === 'failed' || state === 'overdue' ? 1 : 0),
}
const exact = (number: number | null): number | null => (number === null ? null : Math.round(number * 1e6) / 1e6)

/** A row as it has to be. */
export interface MeantRow {
  key: string
  /** The newest first. */
  runs: Known[]
  number(sort: Exclude<Sort, 'at'>): number | null
}
/** These runs as the rows of a table, thought once more without the program. */
export function meantRows(runs: readonly Known[], by: 'run' | 'conversation' | 'case', sort: Sort = 'at', order: 'desc' | 'asc' = 'desc'): MeantRow[] {
  const groups = by === 'run' ? runs.map((run) => [run.id, [run]] as const) : [...Map.groupBy(by === 'conversation' ? runs.filter(({ talk }) => talk !== null) : runs, ({ caseId }) => caseId)]
  const rows = groups.map(([key, those]): MeantRow => {
    const newest = those.toSorted((a, b) => b.at.getTime() - a.at.getTime() || (a.id < b.id ? 1 : -1))
    return {
      key, runs: newest,
      number(name) {
        const all = name === 'runs' ? newest.map(() => 1) : newest.flatMap((run) => NUMBERS[name](run) ?? [])
        if (all.length === 0) return null
        return exact(name === 'first_word' ? Math.max(...all) : name === 'score' ? Math.min(...all) : all.reduce((sum, one) => sum + one, 0))
      },
    }
  })
  const later = (a: MeantRow, b: MeantRow): number => b.runs[0]!.at.getTime() - a.runs[0]!.at.getTime() || (tieOf(a) < tieOf(b) ? 1 : -1)
  const tieOf = (row: MeantRow): string => (sort === 'at' ? row.runs[0]!.id : row.key)
  return rows.toSorted((a, b) => {
    if (sort === 'at') return order === 'desc' ? later(a, b) : -later(a, b)
    const [one, other] = [a.number(sort), b.number(sort)]
    if (one === null || other === null || one === other) return one === other ? later(a, b) : one === null ? 1 : -1
    return order === 'desc' ? other - one : one - other
  })
}
