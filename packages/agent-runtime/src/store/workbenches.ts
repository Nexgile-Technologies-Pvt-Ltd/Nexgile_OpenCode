/** The workbenches of agents in a run (TOL-4, docs/agents/workbench.md): where each of them stands, who works on it now, and the pieces of its folder. */
import type { JsonObject } from '../contracts/index.ts'
import { type ComputerState, stateOfComputer } from './computers.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'

export interface WorkbenchRow {
  runId: string
  /** The key of the step in the run, or of a helper in it. */
  step: string
  caseId: string
  title: string
  image: string
  mostMs: number
  /** In the money of the models. Null: the package says no money. */
  mostUsd: string | null
  mostCommands: number
  /** What the package says of it, as `../workbenches` keeps it. */
  work: JsonObject
  /** In whose name the run happens. */
  forPerson: string | null
  /** How often a box was begun for it. 0: none yet. */
  times: number
  /** The name of the last one at the service of the boxes. */
  box: string | null
  /** How many acts there were, and how many of them were commands of the agent. */
  acts: number
  commands: number
  /** The key of a command that a box was told and whose end does not stand in the record. */
  begun: string | null
  /** Packages that a person has allowed. */
  allowed: Array<{ from: 'npm' | 'pypi' | 'maven'; name: string }>
  /** The person who works on it in place of the agent. */
  takenBy: string | null
  takenAt: Date | null
  handAt: Date | null
  /** Somebody is asked for a yes. */
  approvalId: string | null
  /** The agent was at work for so long, up to `workingSince`. */
  activeMs: number
  /** Null: it waits, or it is over. */
  workingSince: Date | null
  /** Encrypted with the key of the case: the commands that are at work, and what the agent heard last. */
  running: Uint8Array | null
  told: Uint8Array | null
  /** So much of what the box wanted from outside stands in the record. */
  heard: number
  /** So many addresses and packages were refused. */
  refused: number
  /** Of its folder, as it was kept last. */
  entries: number
  bytes: number
  /** Where the next command begins. */
  place: string
  /** So long the folder stays after the step. */
  keepMs: number
  /** Null: somebody works on it still. */
  keepUntil: Date | null
  folderGoneAt: Date | null
  startedAt: Date
  endedAt: Date | null
}
export const stateOfWorkbench = (row: Pick<WorkbenchRow, 'endedAt' | 'takenBy' | 'approvalId' | 'workingSince'>): ComputerState => stateOfComputer({ ...row, questionId: null })

/** What was new in the folder after a command. The bytes lie in the object store, under the names in `head` and `pieces`. */
export interface WorkbenchPart {
  number: number
  head: string
  pieces: string[]
  bytes: number
  /** It holds the whole folder, so nothing before it counts. */
  isWhole: boolean
}

type Numbers = 'mostMs' | 'activeMs' | 'bytes' | 'keepMs'
type Raw = Omit<WorkbenchRow, 'work' | 'allowed' | Numbers> & { work: string; allowed: string } & Record<Numbers, string>
const rowOf = ({ work, allowed, mostMs, activeMs, bytes, keepMs, ...row }: Raw): WorkbenchRow =>
  ({ ...row, work: JSON.parse(work) as JsonObject, allowed: JSON.parse(allowed) as WorkbenchRow['allowed'], mostMs: Number(mostMs), activeMs: Number(activeMs), bytes: Number(bytes), keepMs: Number(keepMs) })

const columns = (tx: AreaTx) => partOf(tx)`
  run_id as "runId", step, case_id as "caseId", title, image, most_ms::text as "mostMs", most_usd::text as "mostUsd", most_commands as "mostCommands", work::text as work, for_person as "forPerson", times, box, acts, commands, begun,
  allowed::text as allowed, taken_by as "takenBy", taken_at as "takenAt", hand_at as "handAt", approval_id as "approvalId", active_ms::text as "activeMs", working_since as "workingSince", running, told, heard, refused, entries,
  bytes::text as bytes, place, keep_ms::text as "keepMs", keep_until as "keepUntil", folder_gone_at as "folderGoneAt", started_at as "startedAt", ended_at as "endedAt"`

export type NewWorkbench = Pick<WorkbenchRow, 'runId' | 'step' | 'caseId' | 'title' | 'image' | 'mostMs' | 'mostUsd' | 'mostCommands' | 'work' | 'forPerson' | 'keepMs' | 'startedAt'>
/**
 * The step begins, or a person lets it go again: then nobody is asked for anything any more, its time and its commands count anew, and its folder is the
 * one of before. After the time of the folder it is an empty one.
 */
export async function beginWorkbench(tx: AreaTx, { runId, step, caseId, title, image, mostMs, mostUsd, mostCommands, work, forPerson, keepMs, startedAt }: NewWorkbench): Promise<void> {
  await sqlOf(tx)`
    insert into workbenches (area_id, run_id, step, case_id, title, image, most_ms, most_usd, most_commands, work, for_person, keep_ms, started_at)
    values (${tx.area}, ${runId}, ${step}, ${caseId}, ${title}, ${image}, ${mostMs}, ${mostUsd}::numeric, ${mostCommands}, ${JSON.stringify(work)}::text::jsonb, ${forPerson}, ${keepMs}, ${startedAt})
    on conflict (area_id, run_id, step) do update set title = excluded.title, image = excluded.image, most_ms = excluded.most_ms, most_usd = excluded.most_usd, most_commands = excluded.most_commands, work = excluded.work,
      for_person = excluded.for_person, keep_ms = excluded.keep_ms, commands = 0, refused = 0, begun = null, taken_by = null, taken_at = null, hand_at = null, approval_id = null, active_ms = 0, working_since = null, running = null, told = null,
      keep_until = null, folder_gone_at = null, ended_at = null`
}

export async function getWorkbench(tx: AreaTx, runId: string, step: string, { hold = false }: { /** Nobody else changes it until the transaction ends. */ hold?: boolean } = {}): Promise<WorkbenchRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from workbenches where area_id = ${tx.area} and run_id = ${runId} and step = ${step} ${hold ? partOf(tx)`for update` : partOf(tx)``}`)
  return row && rowOf(row)
}

/** Those of a run, the oldest first. `costUsd`: what the agent of each has cost so far, in the money of the models. That of a helper stands with the step that asked it. */
export async function listWorkbenches(tx: AreaTx, runId: string): Promise<Array<WorkbenchRow & { costUsd: string }>> {
  const rows = await sqlOf(tx)<Raw & { costUsd: string }>`
    select ${columns(tx)}, coalesce((select trim_scale(s.cost_usd + s.cost_rest)::text from run_steps s
      where s.area_id = workbenches.area_id and s.run_id = workbenches.run_id and s.key = split_part(workbenches.step, '/', 1) order by s.attempt desc limit 1), '0') as "costUsd"
    from workbenches where area_id = ${tx.area} and run_id = ${runId} order by started_at, step`
  return all(rows).map(({ costUsd, ...row }) => ({ ...rowOf(row), costUsd }))
}

/** Those of the area on which somebody works, for whoever has stopped something. */
export async function listOpenWorkbenches(tx: AreaTx): Promise<Array<Pick<WorkbenchRow, 'runId' | 'step'>>> {
  return all(await sqlOf(tx)<Pick<WorkbenchRow, 'runId' | 'step'>>`select run_id as "runId", step from workbenches where area_id = ${tx.area} and ended_at is null and box is not null order by started_at limit 1000`)
}

/** Writes what can change of a row that this transaction holds. */
export async function saveWorkbench(tx: AreaTx, row: WorkbenchRow): Promise<void> {
  await sqlOf(tx)`
    update workbenches set times = ${row.times}, box = ${row.box}, acts = ${row.acts}, commands = ${row.commands}, begun = ${row.begun}, allowed = ${JSON.stringify(row.allowed)}::text::jsonb, taken_by = ${row.takenBy}, taken_at = ${row.takenAt},
      hand_at = ${row.handAt}, approval_id = ${row.approvalId}, active_ms = ${Math.round(row.activeMs)}, working_since = ${row.workingSince}, running = ${row.running}, told = ${row.told}, heard = ${row.heard}, refused = ${row.refused}, entries = ${row.entries},
      bytes = ${row.bytes}, place = ${row.place}, keep_until = ${row.keepUntil}, folder_gone_at = ${row.folderGoneAt}, ended_at = ${row.endedAt}
    where area_id = ${tx.area} and run_id = ${row.runId} and step = ${row.step}`
}

/** The packages that people have allowed for this run, on whichever of its workbenches they were asked for. */
export async function allowedInRun(tx: AreaTx, runId: string): Promise<WorkbenchRow['allowed']> {
  return all(await sqlOf(tx)<WorkbenchRow['allowed'][number]>`
    select distinct one->>'from' as "from", one->>'name' as name from workbenches, jsonb_array_elements(allowed) one where area_id = ${tx.area} and run_id = ${runId} order by 1, 2`)
}

/** The pieces of the folder that count, the oldest first. */
export async function listParts(tx: AreaTx, { runId, step }: Pick<WorkbenchRow, 'runId' | 'step'>): Promise<WorkbenchPart[]> {
  const rows = await sqlOf(tx)<Omit<WorkbenchPart, 'pieces' | 'bytes'> & { pieces: string; bytes: string }>`
    select number, head, pieces::text as pieces, bytes::text as bytes, is_whole as "isWhole" from workbench_parts
    where area_id = ${tx.area} and run_id = ${runId} and step = ${step} order by number`
  return all(rows).map(({ pieces, bytes, ...part }) => ({ ...part, pieces: JSON.parse(pieces) as string[], bytes: Number(bytes) }))
}

/** A whole folder takes the place of everything before it. */
export async function addPart(tx: AreaTx, { runId, step }: Pick<WorkbenchRow, 'runId' | 'step'>, { head, pieces, bytes, isWhole }: Omit<WorkbenchPart, 'number'>): Promise<void> {
  const sql = sqlOf(tx)
  const [{ next }] = await sql<{ next: number }>`select coalesce(max(number), 0) + 1 as next from workbench_parts where area_id = ${tx.area} and run_id = ${runId} and step = ${step}` as [{ next: number }]
  if (isWhole) await sql`delete from workbench_parts where area_id = ${tx.area} and run_id = ${runId} and step = ${step}`
  await sql`insert into workbench_parts (area_id, run_id, step, number, head, pieces, bytes, is_whole) values (${tx.area}, ${runId}, ${step}, ${next}, ${head}, ${JSON.stringify(pieces)}::text::jsonb, ${bytes}, ${isWhole})`
}

/** The folders whose time is over. */
export async function listFoldersDue(tx: AreaTx, now: Date, limit = 100): Promise<Array<Pick<WorkbenchRow, 'runId' | 'step'>>> {
  return all(await sqlOf(tx)<Pick<WorkbenchRow, 'runId' | 'step'>>`
    select run_id as "runId", step from workbenches where area_id = ${tx.area} and keep_until <= ${now} and folder_gone_at is null order by keep_until limit ${limit}`)
}

/** The folder is there no more. False: somebody works on it again. */
export async function forgetFolder(tx: AreaTx, { runId, step }: Pick<WorkbenchRow, 'runId' | 'step'>, now: Date): Promise<boolean> {
  const sql = sqlOf(tx)
  const gone = await sql`
    update workbenches set folder_gone_at = ${now}, entries = 0, bytes = 0, place = '/work' where area_id = ${tx.area} and run_id = ${runId} and step = ${step} and keep_until <= ${now} and folder_gone_at is null returning step`
  if (gone.length === 0) return false
  await sql`delete from workbench_parts where area_id = ${tx.area} and run_id = ${runId} and step = ${step}`
  return true
}

/** With the record of a run goes what is left of its workbenches. */
export async function forgetWorkbenches(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from workbenches where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}

/** What was done on one workbench, by the numbers of the events, the newest first. `act`: its own number on the workbench. `before`: only what stands before this event. */
export async function listActsOnWorkbench(tx: AreaTx, { runId, step }: Pick<WorkbenchRow, 'runId' | 'step'>, { before = null, limit }: { before?: number | null; limit: number }): Promise<Array<{ number: number; act: number }>> {
  return all(await sqlOf(tx)<{ number: number; act: number }>`
    select number, (details ->> 'number')::int as act from run_events
    where area_id = ${tx.area} and run_id = ${runId} and type = 'workbench.did' and details ->> 'step' = ${step} and number < ${before ?? 2_147_483_647} order by number desc limit ${limit}`)
}

/** The events that name what these acts have loaded. */
export async function numbersOfPackages(tx: AreaTx, { runId, step }: Pick<WorkbenchRow, 'runId' | 'step'>, acts: readonly number[]): Promise<number[]> {
  if (acts.length === 0) return []
  const rows = await sqlOf(tx)<{ number: number }>`
    select number from run_events where area_id = ${tx.area} and run_id = ${runId} and type = 'workbench.loaded' and details ->> 'step' = ${step}
      and (details ->> 'number')::int in (select jsonb_array_elements_text(${JSON.stringify(acts)}::text::jsonb)::int) order by number limit 1000`
  return all(rows).map(({ number }) => number)
}
