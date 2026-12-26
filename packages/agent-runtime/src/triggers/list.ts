/** What starts runs in an area, for the people who look after it. */
import { type AreaTx, listLines, listTriggers, type LineLimit, type Store, type TriggerKind } from '../store/index.ts'
import { isOpenToOne, limitOf, nameInFile, openToOf, scheduleOf } from './rows.ts'

export interface StartToSee {
  /** The package, the workflow and the name of the start in it, as in the address of an event. */
  id: string
  package: string
  workflow: string
  /** The name of the start in the file of the workflow. */
  name: string
  title: string | null
  kind: TriggerKind
  /** The roles whose people may use it beside the operators and the builders. */
  openTo: string[]
  limit: LineLimit
  /** Its runs that wait until its limit allows them to begin. */
  line: { waiting: number; since: Date } | null
  /** How the sender of its events shows who it is. */
  proof: 'signature' | 'access_key' | null
  /** `nextAt` is over while a stop holds the schedule, or while no program is there to start it. */
  schedule: { cron: string; timeZone: string; isNeverLate: boolean; nextAt: Date | null; lastAt: Date | null } | null
}

/** Those of the active releases, by their ids. */
export async function listStarts(store: Store, areaId: string): Promise<StartToSee[]> {
  const [rows, lines] = await store.inArea(areaId, async (tx) => [await listTriggers(tx), await listLines(tx)] as const, 'starts.list')
  const lineOf = new Map(lines.map(({ triggerId, waiting, since }) => [triggerId, { waiting, since }]))
  return rows.map((row) => ({
    id: row.id, package: row.package, workflow: row.workflow, name: nameInFile(row), title: typeof row.settings.title === 'string' ? row.settings.title : null, kind: row.kind, openTo: openToOf(row), limit: limitOf(row), line: lineOf.get(row.id) ?? null,
    proof: row.kind === 'event' ? (row.settings.proof === 'access_key' ? 'access_key' : 'signature') : null,
    schedule: row.kind === 'schedule' ? { ...scheduleOf(row), nextAt: row.nextAt, lastAt: row.lastAt } : null,
  }))
}

/** Whether somebody with these roles may use a start of the area that names one of them. */
export async function hasOpenStart(tx: AreaTx, roles: Iterable<string>): Promise<boolean> {
  const mine = [...roles]
  return (await listTriggers(tx)).some((row) => isOpenToOne(row, mine))
}
