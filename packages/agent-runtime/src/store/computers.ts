/** The computers on which agents work in a run (SBX-4, docs/agents/computer.md): where each of them stands, who works on it now, and what another box needs to go on. */
import type { JsonObject } from '../contracts/index.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

export interface ComputerRow {
  runId: string
  /** The key of the step in the run. */
  step: string
  caseId: string
  title: string
  sites: string[]
  mostMs: number
  /** In the money of the models. Null: the package says no money. */
  mostUsd: string | null
  /** What the package says of it, as `../computers` keeps it. */
  work: JsonObject
  /** In whose name the run happens. */
  forPerson: string | null
  /** How often a box was begun for it. 0: none yet. */
  times: number
  /** The digest of the sites and rules with which the last box was opened. */
  rules: string | null
  /** The place outside in which it was opened. Null: in the own box. */
  place: string | null
  /** How many acts there were. */
  acts: number
  /** The key of the last act that stands in the record. */
  done: string | null
  /** The person who works on it in place of the agent. */
  takenBy: string | null
  takenAt: Date | null
  handAt: Date | null
  /** Somebody is asked for a yes. */
  approvalId: string | null
  /** Somebody is asked to do something on it. */
  questionId: string | null
  questionFor: ComputerQuestion | null
  /** The agent was at work for so long, up to `workingSince`. */
  activeMs: number
  /** Null: it waits, or it is over. */
  workingSince: Date | null
  /** Encrypted with the key of the case: what another box needs to go on, and the page as it was last. */
  saved: Uint8Array | null
  seen: Uint8Array | null
  startedAt: Date
  endedAt: Date | null
}
export type ComputerQuestion = 'sign_in' | 'code'
/** `asks`: a person has to answer or to do something. `taken`: a person works on it. `waits`: nobody works on it for another reason, as when none is free yet or its run is stopped. */
export type ComputerState = 'works' | 'asks' | 'taken' | 'waits' | 'over'
export const stateOfComputer = ({ endedAt, takenBy, approvalId, questionId, workingSince }: Pick<ComputerRow, 'endedAt' | 'takenBy' | 'approvalId' | 'questionId' | 'workingSince'>): ComputerState =>
  endedAt !== null ? 'over' : takenBy !== null ? 'taken' : approvalId !== null || questionId !== null ? 'asks' : workingSince === null ? 'waits' : 'works'

type Raw = Omit<ComputerRow, 'sites' | 'work' | 'activeMs' | 'mostMs' | 'saved' | 'seen'> & { sites: string; work: string; activeMs: string; mostMs: string; saved: Uint8Array | null; seen: Uint8Array | null }

const rowOf = ({ sites, work, activeMs, mostMs, ...row }: Raw): ComputerRow => ({ ...row, sites: JSON.parse(sites) as string[], work: JSON.parse(work) as JsonObject, activeMs: Number(activeMs), mostMs: Number(mostMs) })

const columns = (tx: AreaTx) => partOf(tx)`
  run_id as "runId", step, case_id as "caseId", title, sites::text as sites, most_ms::text as "mostMs", most_usd::text as "mostUsd", work::text as work, for_person as "forPerson", times, rules, place, acts, done, taken_by as "takenBy", taken_at as "takenAt", hand_at as "handAt",
  approval_id as "approvalId", question_id as "questionId", question_for as "questionFor", active_ms::text as "activeMs", working_since as "workingSince", saved, seen, started_at as "startedAt", ended_at as "endedAt"`

/** The step begins, or a person lets it go again: then nobody is asked for anything any more, and what a site remembers of the visitor stays. Its clock begins with the browser. */
export async function beginComputer(tx: AreaTx, { runId, step, caseId, title, sites, mostMs, mostUsd, work, forPerson, startedAt }: Pick<ComputerRow, 'runId' | 'step' | 'caseId' | 'title' | 'sites' | 'mostMs' | 'mostUsd' | 'work' | 'forPerson' | 'startedAt'>): Promise<void> {
  await sqlOf(tx)`
    insert into computers (area_id, run_id, step, case_id, title, sites, most_ms, most_usd, work, for_person, started_at, working_since)
    values (${tx.area}, ${runId}, ${step}, ${caseId}, ${title}, ${JSON.stringify(sites)}::text::jsonb, ${mostMs}, ${mostUsd}::numeric, ${JSON.stringify(work)}::text::jsonb, ${forPerson}, ${startedAt}, null)
    on conflict (area_id, run_id, step) do update set title = excluded.title, sites = excluded.sites, most_ms = excluded.most_ms, most_usd = excluded.most_usd, work = excluded.work, for_person = excluded.for_person, taken_by = null, taken_at = null, hand_at = null,
      approval_id = null, question_id = null, question_for = null, active_ms = 0, working_since = null, ended_at = null`
}

export async function getComputer(tx: AreaTx, runId: string, step: string, { hold = false }: { /** Nobody else changes it until the transaction ends. */ hold?: boolean } = {}): Promise<ComputerRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from computers where area_id = ${tx.area} and run_id = ${runId} and step = ${step} ${hold ? partOf(tx)`for update` : partOf(tx)``}`)
  return row && rowOf(row)
}

/** Those of a run, the oldest first. `costUsd`: what the agent of each has cost so far, in the money of the models. */
export async function listComputers(tx: AreaTx, runId: string): Promise<Array<ComputerRow & { costUsd: string }>> {
  const rows = await sqlOf(tx)<Raw & { costUsd: string }>`
    select ${columns(tx)}, coalesce((select trim_scale(s.cost_usd + s.cost_rest)::text from run_steps s where s.area_id = computers.area_id and s.run_id = computers.run_id and s.key = computers.step order by s.attempt desc limit 1), '0') as "costUsd"
    from computers where area_id = ${tx.area} and run_id = ${runId} order by started_at, step`
  return all(rows).map(({ costUsd, ...row }) => ({ ...rowOf(row), costUsd }))
}

/** Writes what can change of a row that this transaction holds. */
export async function saveComputer(tx: AreaTx, row: ComputerRow): Promise<void> {
  await sqlOf(tx)`
    update computers set times = ${row.times}, rules = ${row.rules}, place = ${row.place}, acts = ${row.acts}, done = ${row.done}, taken_by = ${row.takenBy}, taken_at = ${row.takenAt}, hand_at = ${row.handAt},
      approval_id = ${row.approvalId}, question_id = ${row.questionId}, question_for = ${row.questionFor}, active_ms = ${Math.round(row.activeMs)}, working_since = ${row.workingSince}, saved = ${row.saved}, seen = ${row.seen}, ended_at = ${row.endedAt}
    where area_id = ${tx.area} and run_id = ${row.runId} and step = ${row.step}`
}

/** The Runtime let the browser outside not reach this site. */
export async function noteRefusedSite(tx: AreaTx, { runId, step, site, at }: { runId: string; step: string; site: string; at: Date }): Promise<void> {
  await sqlOf(tx)`update computers set refused_site = ${site.slice(0, 255)}, refused_at = ${at} where area_id = ${tx.area} and run_id = ${runId} and step = ${step}`
}
/** The last one of the area, and the place whose browser wanted it. Null: there was none. */
export async function lastRefusedSite(tx: AreaTx): Promise<{ site: string; place: string; at: Date } | null> {
  return one(await sqlOf(tx)<{ site: string; place: string; at: Date }>`
    select refused_site as site, place, refused_at as at from computers where area_id = ${tx.area} and refused_site is not null and place is not null order by refused_at desc limit 1`)
}

/** With the record of a run goes what is left of its computers. */
export async function forgetComputers(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from computers where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

/** The files that came to the case or were written by this step and that nothing newer has replaced, the oldest first. `keys`: under which its agent wrote them. */
export async function filesOfComputer(tx: AreaTx, { runId, field, keys }: { runId: string; field: string; keys: readonly string[] }): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select id from files where area_id = ${tx.area} and run_id = ${runId} and state = 'ready' and newer is null
      and (field = ${field} or step in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))) order by added_at, id`
  return all(rows).map(({ id }) => id)
}

/** What a question asks somebody to do on a computer, while it waits for that. Null: the question is about something else, or nobody waits for it any more. */
export async function askedOnComputer(tx: AreaTx, { runId, questionId }: { runId: string; questionId: string }): Promise<ComputerQuestion | null> {
  const row = one(await sqlOf(tx)<{ for: ComputerQuestion }>`select question_for as "for" from computers where area_id = ${tx.area} and run_id = ${runId} and question_id = ${questionId}`)
  return row?.for ?? null
}
