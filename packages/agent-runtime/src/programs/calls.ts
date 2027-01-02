/**
 * Sends the calls that wait in the list (OPN-2). Each goes out until it is taken, for a day, and the next one of the same run waits for it. An
 * address that fails gets one call at a time, with longer and longer pauses, and is switched off after a day in which it took nothing.
 */
import type { ClassDesk } from '../classes/index.ts'
import { pause } from '../clock/pause.ts'
import type { Clock, Json, JsonObject } from '../contracts/index.ts'
import { addAreaEvent, type PageEvent, type StoredRunRecord } from '../record/index.ts'
import { SecretUnreadable } from '../secrets/unreadable.ts'
import {
  addTrouble, dropWebhookCall, endCallBack, endRunWebhook, endWebhookCall, failWebhookCall, getRun, getWebhook, REST_AFTER_FAILS, restWebhook, type Store, switchWebhook, takeWebhookCalls, type TakenCall, type WebhookOff,
} from '../store/index.ts'
import { type WhereWaits, whereWaits } from '../waiting/index.ts'
import type { WebhookDesk } from './desk.ts'
import { saidBy } from './said.ts'
import { type Answered, sendSigned, type SendDeps, type SignedCall } from './send.ts'

const SECOND = 1000
const HOUR = 3_600 * SECOND
/** So long a call is tried, and an address may take nothing. */
export const TRIED_FOR_MS = 24 * HOUR
/** Longer than a call may take. After it, another program may try. */
export const CALL_LEASE_MS = 60 * SECOND
const PAUSE_MS = SECOND
const LONGEST_REST_MS = 10 * 60 * SECOND
const MOST_AT_ONCE = 100
const MOST_TO_ONE = 10
/** How a rule for classes names all addresses that are called. */
export const WEBHOOKS = 'webhooks'
/** What a run brought out goes along up to this size. */
const MOST_OUTPUT_BYTES = 1_000_000

/** 5 s, 15 s, 45 s … 3 h, and some of it by chance, so that those which failed together do not come together again. */
export const pauseAfter = (tries: number, chance = Math.random()): number => Math.min(5 * SECOND * 3 ** Math.max(0, tries - 1), 3 * HOUR) * (0.9 + chance / 5)
/** For all calls to an address that takes nothing. */
const restAfter = (fails: number): number => Math.min(5 * SECOND * 2 ** (fails - REST_AFTER_FAILS), LONGEST_REST_MS)

/** `question`: what follows the address, with its "?". */
export interface TaskCall extends Pick<SignedCall, 'body' | 'headers'> {
  question: string
}

export interface WebhookCallsDeps {
  store: Store
  clock: Pick<Clock, 'now' | 'waitUntil'>
  log: { warn(event: string, details: Record<string, string | number | null>): void }
  areas: readonly string[]
  desk: Pick<WebhookDesk, 'keysOf'>
  /** What a case says goes to no address when its class may not (GRD-3). Left out: nothing has a class here. */
  classes?: Pick<ClassDesk, 'whyNotIn'>
  sending: Omit<SendDeps, 'now'>
  record: Pick<StoredRunRecord, 'page'>
  /** Where the Runtime is reached. */
  address: string
  /** What of an event may leave: null when its values belong to one person, or were deleted. */
  outputOf(place: { areaId: string; runId: string }, event: PageEvent): Promise<{ output: Json } | null>
  /**
   * What whoever asked for a run as a task hears of it (OPN-4). Null: the task or its receiver is gone, or they may not hear of it any more. It
   * throws `SecretUnreadable` when what the receiver knows a call by cannot be read now.
   */
  taskCallOf(areaId: string, of: { taskRunId: string; callBack: string }): Promise<TaskCall | null>
  leaseMs?: number
}

const UNREAD: Answered = { status: null, code: 'secret', tookMs: 0, isTaken: false, isGone: false, waitMs: null }

export class WebhookCalls {
  private woken = new AbortController()
  private readonly onTheWay = new Set<Promise<void>>()

  private readonly where: WhereWaits

  constructor(private readonly deps: WebhookCallsDeps) {
    this.where = whereWaits(deps, 'webhooks.where', ['webhookCalls'])
  }

  /** There may be something to send. */
  wake(): void {
    this.woken.abort()
  }

  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      this.woken = new AbortController()
      const { signal: woken } = this.woken
      if ((await this.round(signal)) === 0) await pause(this.deps.clock, PAUSE_MS, AbortSignal.any([signal, woken])).catch(() => {})
    }
    await this.idle()
  }

  /** Until nobody is called at this moment: whoever is, is not cut off. */
  async idle(): Promise<void> {
    await Promise.allSettled(this.onTheWay)
  }

  /** Sends what is due, and answers how much that is without waiting for its end. */
  async round(signal?: AbortSignal): Promise<number> {
    let taken = 0
    for (const areaId of await this.where.among(this.deps.areas)) if (!signal?.aborted) taken += await this.takeNext(areaId)
    return taken
  }

  private async takeNext(areaId: string): Promise<number> {
    const { store, clock, leaseMs = CALL_LEASE_MS } = this.deps
    const limit = MOST_AT_ONCE - this.onTheWay.size
    if (limit <= 0) return 0
    const now = clock.now()
    const calls = await store.inArea(areaId, (tx) => takeWebhookCalls(tx, { now, until: new Date(now.getTime() + leaseMs), atOnce: MOST_TO_ONE, limit }), 'webhooks.take').catch((error: unknown) => this.failedHere(areaId, error, []))
    for (const call of calls) {
      const way = this.sendOne(areaId, call).catch((error: unknown) => void this.failedHere(areaId, error, [])).finally(() => {
        this.onTheWay.delete(way)
        this.wake()
      })
      this.onTheWay.add(way)
    }
    return calls.length
  }

  /** The database is away: the call stays taken until its lease is over, and goes out once more then. */
  private failedHere<T>(areaId: string, error: unknown, instead: T): T {
    this.deps.log.warn('webhooks.not_done', { area: areaId, code: (error as { code?: string } | null)?.code ?? 'unknown' })
    return instead
  }

  private async sendOne(areaId: string, call: TakenCall): Promise<void> {
    const { store, clock, desk, sending } = this.deps
    const said = await this.saidIn(areaId, call)
    if (said === 'unread') return await this.failed(areaId, call, UNREAD)
    if (said === null) return await store.inArea(areaId, (tx) => dropWebhookCall(tx, call.id, clock.now()), 'webhooks.drop')
    const { question = '', ...sent } = said
    const keys = await desk.keysOf(areaId, call.webhookId)
    const answered = keys === null ? UNREAD : await sendSigned({ ...sending, now: () => clock.now() }, { id: call.id, url: new URL(call.address + question), keys, ...sent })
    if (answered.isTaken) return await store.inArea(areaId, (tx) => endWebhookCall(tx, call, answered, clock.now()), 'webhooks.sent')
    await this.failed(areaId, call, answered)
  }

  private async failed(areaId: string, call: TakenCall, answered: Answered): Promise<void> {
    const { store, clock, log } = this.deps
    const at = clock.now()
    const wait = Math.max(pauseAfter(call.tries), answered.waitMs ?? 0)
    const isOver = answered.isGone || at.getTime() + wait - call.since.getTime() > TRIED_FOR_MS
    log.warn('webhooks.not_sent', { area: areaId, webhook: call.webhookId, call: call.id, tries: call.tries, status: answered.status, code: answered.code, ends: isOver ? 1 : 0 })
    await store.inArea(areaId, async (tx) => {
      const row = await getWebhook(tx, { id: call.webhookId }, { hold: true })
      const failing = await failWebhookCall(tx, call, answered, { at, nextAt: isOver ? null : new Date(at.getTime() + wait) })
      if (!row || !failing || row.offAt !== null) return
      // the receiver of one run is gone, and the others at this host are not
      if (answered.isGone && call.taskRunId !== null) return await endCallBack(tx, { runId: call.taskRunId, id: call.callBack! }, at)
      if (answered.isGone && call.kind === 'host') return await endRunWebhook(tx, { runId: call.runId!, webhookId: call.webhookId }, at)
      const why: WebhookOff | null = answered.isGone ? 'gone' : at.getTime() - failing.since.getTime() >= TRIED_FOR_MS ? 'failed' : null
      if (why === null) {
        const rest = Math.max(failing.fails >= REST_AFTER_FAILS ? restAfter(failing.fails) : 0, answered.waitMs ?? 0)
        if (rest > 0) await restWebhook(tx, row.id, new Date(at.getTime() + rest))
        return
      }
      await switchWebhook(tx, row.id, { at, why })
      await addAreaEvent(tx, clock, { type: 'webhook.switched_off', v: 1, actor: { kind: 'system' }, details: { webhook: row.id, address: row.address, why, status: answered.status, code: answered.code } })
      await addTrouble(tx, { code: 'webhook.off', about: { webhook: row.id, address: row.address, why }, message: `${row.kind === 'host' ? 'The host' : 'The address'} ${row.address} is not called any more. ${why === 'gone' ? 'It has answered 410: nobody is there any more.' : 'It has taken no call for a day.'} What waited for it is kept for 30 days, and goes out when an administrator switches it on again on the page "For programs".`, at })
    }, 'webhooks.failed')
  }

  /** Null: there is nothing to say any more. */
  private async saidIn(areaId: string, call: TakenCall): Promise<(Omit<TaskCall, 'question'> & Partial<TaskCall>) | 'unread' | null> {
    if (call.taskRunId === null) {
      const body = await this.bodyOf(areaId, call)
      return body === null ? null : { body }
    }
    return await this.deps.taskCallOf(areaId, { taskRunId: call.taskRunId, callBack: call.callBack! }).catch((error: unknown) => {
      if (error instanceof SecretUnreadable) return 'unread' as const
      throw error
    })
  }

  /** Null: the record of the run is gone. */
  private async bodyOf(areaId: string, call: TakenCall): Promise<string | null> {
    const { store, record, address, outputOf, classes } = this.deps
    const { run, isKept } = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, call.runId!)
      return { run, isKept: run !== null && ((await classes?.whyNotIn(tx, run.caseId, WEBHOOKS)) ?? null) !== null }
    }, 'webhooks.run')
    const { events: [kept] } = await record.page({ areaId, runId: call.runId!, after: call.number! - 1, limit: 1, size: { ofOne: MOST_OUTPUT_BYTES, ofAll: Number.MAX_SAFE_INTEGER } })
    if (!run || kept?.number !== call.number) return null
    const more: JsonObject = {}
    if (call.withOutput) {
      if (!isKept) more.case = run.caseKey
      if (kept.event.type === 'run.finished') {
        const own = !isKept && kept.leftOutBytes === undefined && !kept.personalDataDeleted && !kept.isLost ? await outputOf({ areaId, runId: run.id }, kept) : null
        more.output = own?.output ?? null
        // the receiver asks for it, if its key may
        if (own === null) more.outputLeftOut = true
      }
    }
    return JSON.stringify({
      type: call.event,
      timestamp: kept.at,
      data: {
        area: areaId, run: run.id, number: kept.number, ...(run.repeats && { firstRun: run.repeats.origin.runId }), package: run.package, workflow: run.workflow, parent: run.parentRunId, isTest: run.isTest,
        ...saidBy(kept.event).says, ...more, link: `${address.replace(/\/+$/, '')}/areas/${encodeURIComponent(areaId)}/runs/${encodeURIComponent(run.id)}`,
      },
    })
  }
}
