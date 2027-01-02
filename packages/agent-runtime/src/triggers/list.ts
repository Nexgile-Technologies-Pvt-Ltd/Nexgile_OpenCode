/** What starts runs in an area, for the people who look after it. */
import type { AppStartWanted } from '../contracts/index.ts'
import { type AppStartRow, type AreaTx, type HeldSender, listAppStarts, listHeldSenders, listLines, listThanks, listTriggers, type LineLimit, type Store, type TriggerKind, type TriggerRow } from '../store/index.ts'
import { everyMsOf } from './app-asker.ts'
import { appStartOf, areaPartOf, perSenderOf, isOpenToOne, limitOf, nameInFile, openToOf, scheduleOf } from './rows.ts'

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
  limit: LineLimit & { perSender: number | null }
  /** Its runs that wait until its limit allows them to begin. */
  line: { waiting: number; since: Date } | null
  /** What came from one sender after the most that the package allows in an hour, one entry for each sender: it waits until a person has looked. `runId`: the last run. */
  held: Array<Pick<HeldSender, 'runId' | 'runs' | 'since'>>
  /** Its package says that a letter with nothing but thanks begins no run: so many came, and when the last one did. Null: such a letter begins one, like any other. */
  thanks: { letters: number; lastAt: Date | null } | null
  /** How the sender of its events shows who it is. */
  proof: 'signature' | 'access_key' | null
  /** `nextAt` is over while a stop holds the schedule, or while no program is there to start it. Null while the schedule is paused. `cron` has several lines when the area has given it several times. */
  schedule: { cron: string; timeZone: string; isNeverLate: boolean; nextAt: Date | null; lastAt: Date | null; pausedAt: Date | null } | null
  /** What it waits for in a ready connection, how often the system is asked, and what stands in the way. */
  app: (Pick<AppStartWanted, 'connection' | 'app' | 'start' | 'version'> & { everyMs: number; since: Date | null } & Pick<AppStartRow, 'askedAt' | 'eventAt' | 'problem'>) | null
}

/** Those of the active releases, by their ids. */
export async function listStarts(store: Store, areaId: string): Promise<StartToSee[]> {
  const [rows, lines, asked, held, thanks] = await store.inArea(areaId, async (tx) => [await listTriggers(tx), await listLines(tx), await listAppStarts(tx), await listHeldSenders(tx), await listThanks(tx)] as const, 'starts.list')
  const lineOf = new Map(lines.flatMap(({ triggerId, waiting, since }) => (waiting === 0 ? [] : [[triggerId, { waiting, since }] as const])))
  const askedOf = new Map(asked.map((one) => [one.triggerId, one]))
  const thanksOf = new Map(thanks.map(({ triggerId, ...one }) => [triggerId, one]))
  return rows.map((row) => ({
    id: row.id, package: row.package, workflow: row.workflow, name: nameInFile(row), title: titleOf(row), kind: row.kind, openTo: openToOf(row), limit: { ...limitOf(row), perSender: perSenderOf(row) }, line: lineOf.get(row.id) ?? null, held: held.filter(({ triggerId }) => triggerId === row.id).map(({ runId, runs, since }) => ({ runId, runs, since })),
    thanks: row.settings.thanks === 'nothing' ? (thanksOf.get(row.id) ?? { letters: 0, lastAt: null }) : null,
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
