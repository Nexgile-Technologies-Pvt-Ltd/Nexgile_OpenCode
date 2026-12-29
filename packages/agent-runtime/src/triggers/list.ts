/** What starts runs in an area, for the people who look after it. */
import type { AppStartWanted } from '../contracts/index.ts'
import { type AppStartRow, type AreaTx, listAppStarts, listLines, listTriggers, type LineLimit, type Store, type TriggerKind, type TriggerRow } from '../store/index.ts'
import { everyMsOf } from './app-asker.ts'
import { appStartOf, areaPartOf, isOpenToOne, limitOf, nameInFile, openToOf, scheduleOf } from './rows.ts'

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
  /** `nextAt` is over while a stop holds the schedule, or while no program is there to start it. Null while the schedule is paused. `cron` has several lines when the area has given it several times. */
  schedule: { cron: string; timeZone: string; isNeverLate: boolean; nextAt: Date | null; lastAt: Date | null; pausedAt: Date | null } | null
  /** What it waits for in a ready connection, how often the system is asked, and what stands in the way. */
  app: (Pick<AppStartWanted, 'connection' | 'app' | 'start' | 'version'> & { everyMs: number; since: Date | null } & Pick<AppStartRow, 'askedAt' | 'eventAt' | 'problem'>) | null
}

/** Those of the active releases, by their ids. */
export async function listStarts(store: Store, areaId: string): Promise<StartToSee[]> {
  const [rows, lines, asked] = await store.inArea(areaId, async (tx) => [await listTriggers(tx), await listLines(tx), await listAppStarts(tx)] as const, 'starts.list')
  const lineOf = new Map(lines.map(({ triggerId, waiting, since }) => [triggerId, { waiting, since }]))
  const askedOf = new Map(asked.map((one) => [one.triggerId, one]))
  return rows.map((row) => ({
    id: row.id, package: row.package, workflow: row.workflow, name: nameInFile(row), title: titleOf(row), kind: row.kind, openTo: openToOf(row), limit: limitOf(row), line: lineOf.get(row.id) ?? null,
    proof: row.kind === 'event' ? (row.settings.proof === 'access_key' ? 'access_key' : 'signature') : null,
    schedule: row.kind === 'schedule' ? scheduleToSee(row) : null,
    app: appToSee(row, askedOf.get(row.id)),
  }))
}

export const titleOf = (row: TriggerRow): string | null => areaPartOf(row)?.title ?? (typeof row.settings.title === 'string' ? row.settings.title : null)

function scheduleToSee(row: TriggerRow): StartToSee['schedule'] {
  const { cron, timeZone, catchUp } = scheduleOf(row)
  const { nextAt, lastAt, pausedAt } = row
  return { cron: typeof cron === 'string' ? cron : cron.join('\n'), timeZone, isNeverLate: catchUp === 'none', nextAt: pausedAt ? null : nextAt, lastAt, pausedAt }
}

function appToSee(row: TriggerRow, asked: AppStartRow | undefined): StartToSee['app'] {
  const wanted = appStartOf(row)
  if (!wanted) return null
  const { connection, app, start, version } = wanted
  const { since = null, askedAt = null, eventAt = null, problem = null } = asked ?? {}
  return { connection, app, start, version, everyMs: everyMsOf(wanted), since, askedAt, eventAt, problem }
}

/** Whether somebody with these roles may use a start of the area that names one of them. */
export async function hasOpenStart(tx: AreaTx, roles: Iterable<string>): Promise<boolean> {
  const mine = [...roles]
  return (await listTriggers(tx)).some((row) => isOpenToOne(row, mine))
}
