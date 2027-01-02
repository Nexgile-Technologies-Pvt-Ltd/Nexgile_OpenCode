/**
 * Brings what happens in the runs to those who follow them, and writes down who is called for it (OPN-2). The events get their numbers a moment
 * after they were written; which program of several does that makes no difference, and each looks for itself how far the numbers are.
 */
import { pause } from '../clock/pause.ts'
import type { Clock } from '../contracts/index.ts'
import { addWebhookCalls, type CallBackOfNews, deleteOldRunNews, deleteOldWebhookCalls, getNewsState, listAreasWithNews, listCallBacksOfNews, listRunsOfNews, listRunsWithNews, listRunWebhooks, listWebhooksThatHear, type NewWebhookCall, type NumberedNews, numberNews, type RunOfNews, type RunWebhook, sha256, type Store, type WebhookRow } from '../store/index.ts'
import { CALLING_TYPES, type CalledFor } from './said.ts'

/** While somebody follows here, they hear of an event after this time at most, twice. */
const FAST_MS = 150
const SLOW_MS = 1_000
const AT_ONCE = 1_000
const CLEAN_MS = 10 * 60_000
/** So long somebody can go on where they stopped, and the list of the calls goes back. */
export const NEWS_KEPT_MS = 30 * 24 * 3_600_000

export interface RunNewsDeps {
  store: Store
  clock: Pick<Clock, 'now' | 'waitUntil'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  /** The areas in which somebody can follow runs. */
  areas: readonly string[]
  /** Those of them in which addresses are called too. */
  calling: readonly string[]
  /** New calls stand in the list of an area. */
  onCalls(areaId: string): void
}

/** `run`: only when this run has something new. */
interface Follower {
  run: string | null
  wake(): void
}

/** `of`: from now on they follow this run, which goes on with the work of the one before. */
export interface Following {
  of(run: string): void
  close(): void
}

export class RunNews {
  private readonly followers = new Map<string, Set<Follower>>()
  /** How far those who follow in an area were woken. */
  private readonly told = new Map<string, number>()
  private readonly cleanedAt = new Map<string, number>()
  private came = new AbortController()

  constructor(private readonly deps: RunNewsDeps) {}

  /** Calls `wake` when there may be something new. Whoever follows looks for themselves what it is, and looks once after this. */
  follow(areaId: string, run: string | null, wake: () => void): Following {
    const all = this.followers.get(areaId) ?? new Set()
    const one: Follower = { run, wake }
    if (all.size === 0) this.told.delete(areaId)
    this.followers.set(areaId, all.add(one))
    this.came.abort()
    return { of: (next) => void (one.run = next), close: () => void all.delete(one) }
  }

  async run(signal: AbortSignal): Promise<void> {
    const { clock, log } = this.deps
    while (!signal.aborted) {
      this.came = new AbortController()
      const { signal: came } = this.came
      const isMore = await this.round().catch((error: unknown) => {
        log.warn('run_news_failed', { code: (error as { code?: string } | null)?.code ?? 'unknown' })
        return false
      })
      const isFollowed = [...this.followers.values()].some(({ size }) => size > 0)
      if (!isMore) await pause(clock, isFollowed ? FAST_MS : SLOW_MS, AbortSignal.any([signal, came])).catch(() => {})
    }
  }

  /** True: there may be more at once. */
  async round(): Promise<boolean> {
    const { store, areas, calling: callingAreas, onCalls } = this.deps
    let isMore = false
    const waiting = new Set(await store.asAdministrator((tx) => listAreasWithNews(tx), 'programs.areas'))
    for (const areaId of areas) {
      if (waiting.has(areaId)) {
        const { count, calls } = await store.inArea(areaId, async (tx) => {
          const news = await numberNews(tx, AT_ONCE)
          const calling = callingAreas.includes(areaId) ? (news ?? []).filter(({ type }) => (CALLING_TYPES as readonly string[]).includes(type)) : []
          if (calling.length === 0) return { count: news?.length ?? 0, calls: 0 }
          const runs = [...new Set(calling.map(({ runId }) => runId))]
          const calls = callsFor(areaId, calling, { runs: await listRunsOfNews(tx, runs), hear: await listWebhooksThatHear(tx), ofRuns: await listRunWebhooks(tx, runs), ofTasks: await listCallBacksOfNews(tx, runs) })
          return { count: news!.length, calls: await addWebhookCalls(tx, calls) }
        }, 'programs.number')
        if (count === AT_ONCE) isMore = true
        if (calls > 0) onCalls(areaId)
      }
      await this.wake(areaId)
      await this.cleanNowAndThen(areaId)
    }
    return isMore
  }

  private async wake(areaId: string): Promise<void> {
    const all = this.followers.get(areaId)
    if (!all || all.size === 0) return
    const before = this.told.get(areaId)
    const { end, runs } = await this.deps.store.inArea(areaId, async (tx) => {
      if (before === undefined) return { end: (await getNewsState(tx))?.last ?? 0, runs: null }
      return listRunsWithNews(tx, before, AT_ONCE)
    }, 'programs.wake')
    // after a restore the numbers go on from an older one
    this.told.set(areaId, end)
    if (runs?.length === 0) return
    const those = runs && new Set(runs)
    for (const one of [...all]) if (one.run === null || !those || those.has(one.run)) one.wake()
  }

  private async cleanNowAndThen(areaId: string): Promise<void> {
    const now = this.deps.clock.now()
    if (now.getTime() - (this.cleanedAt.get(areaId) ?? 0) < CLEAN_MS) return
    this.cleanedAt.set(areaId, now.getTime())
    await this.clean(areaId)
  }

  /** What nobody can follow any more, and the calls that went out long ago. Also in an area in which nobody follows runs now. */
  async clean(areaId: string): Promise<void> {
    const now = this.deps.clock.now()
    const before = new Date(now.getTime() - NEWS_KEPT_MS)
    await this.deps.store.inArea(areaId, async (tx) => {
      while ((await deleteOldRunNews(tx, before)) > 0);
      await deleteOldWebhookCalls(tx, { before, now })
    }, 'programs.clean')
  }
}

/** By which of the four names an address can hear of an event. */
const nameOf = ({ type, result }: NumberedNews): CalledFor => (type === 'run.finished' ? (result === 'done' ? 'run.done' : 'run.failed') : type === 'approval.decided' ? 'approval.decided' : 'run.waits')

/** The tries of drafts call nobody. */
function callsFor(areaId: string, news: readonly NumberedNews[], { runs, hear, ofRuns, ofTasks }: { runs: readonly RunOfNews[]; hear: readonly WebhookRow[]; ofRuns: readonly RunWebhook[]; ofTasks: readonly CallBackOfNews[] }): NewWebhookCall[] {
  const byId = new Map(runs.map((run) => [run.id, run]))
  return news.flatMap((one) => {
    const run = byId.get(one.runId)
    if (!run || run.isTry) return []
    // a new run goes on with its work, and its end is the one that counts
    if (one.type === 'run.finished' && run.goesOn) return []
    const event = nameOf(one)
    const who = [
      ...hear.filter(({ events, workflows }) => events.includes(event) && (workflows === null || workflows.includes(`${run.package}.${run.workflow}`))).map(({ id }) => id),
      ...ofRuns.filter(({ runId, events }) => runId === one.runId && events.includes(event)).map(({ webhookId }) => webhookId),
    ]
    // Made of the event itself: when the database comes back from a backup, the same event goes out under the same number once more, and another one never does
    const call = { runId: one.runId, number: one.number, event, at: one.at }
    const idOf = (...of: string[]): string => `call_${sha256(JSON.stringify([areaId, ...of, one.digest])).slice(0, 40)}`
    // whoever has asked for a task hears of what waits in a run that it has started, and of the end of no other one than its own
    const tasks = ofTasks.filter(({ of, isItself }) => of === one.runId && (isItself || one.type !== 'run.finished'))
    return [
      ...who.map((webhookId) => ({ ...call, id: idOf(webhookId), webhookId })),
      ...tasks.map(({ taskRunId, id, webhookId }) => ({ ...call, id: idOf(webhookId, taskRunId, id), webhookId, task: { runId: taskRunId, callBack: id } })),
    ]
  })
}
