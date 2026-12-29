/**
 * The tools with which an agent works on its computer (SBX-4). One call is one act, or several for a form with several fields. Each try is a durable
 * step: while a person is asked, has taken the computer over or has stopped the work, the run waits in the engine, and after a restart it goes on
 * from there. What was pressed is not pressed again, because every try of a call has the same name in the box.
 */
import type { ComputerStep } from '@nexgile/agent-spec/schema'
import type { OwnOutcome, OwnTool } from '../agent-step/types.ts'
import type { WroteFile } from '../agent-step/write-step.ts'
import { type Actor, approvalSignal, busyPauseMs, type DurableContext, type Json, type JsonObject, LONGEST_BUSY_MS, notNowPauseMs, type Question, questionSignal, type RunScope, type StepOptions } from '../contracts/index.ts'
import { untilContinued } from '../stops/index.ts'
import { type ActCall, type Acted, handSignal, type StoredComputers } from './desk.ts'
import { type HandAnswer, toolsOf, toolWords, type Wanted, wantedOf } from './words.ts'

/** How often one press may go to a person, for example when the page is another one after each yes. */
const MOST_APPROVALS = 5
/** So long an agent waits for a service that does not answer. */
const LONGEST_AWAY_MS = 300_000
/** Whoever has taken a computer over says when it goes on. For the case that the word was lost, the agent looks by itself. */
const LOOK_AGAIN_MS = 5 * 60_000
/** A browser that ends again each time: something on the page ends it. */
const MOST_GONE = 3
/** No page is to blame for that, and no other way around helps. */
const OTHER_VERSION = 'The browser gives answers that this Runtime cannot read. Its image is probably of another version than the Runtime. An operator installs both of the same version.'

/** The same act may be asked for again after an error or a restart: the box knows it by its name. */
const ACT_OPTIONS: StepOptions = { timeoutMs: 600_000, attempts: 5, backoffMs: 1_000, retryOn: 'any_error' }

export interface ComputerTools {
  ctx: DurableContext
  desk: Pick<StoredComputers, 'act' | 'listsOf'>
  scope: RunScope
  /** The step of the run. */
  step: string
  actor: Actor
  of: Pick<ComputerStep, 'browser' | 'files' | 'ask'>
  /** When the time of the run is over. */
  until: Date | null
  /** Hears when the step waits for people, and when it no longer does. */
  waits(): Promise<unknown>
  works(): Promise<unknown>
}

export function computerTools(tools: ComputerTools): OwnTool[] {
  return toolsOf(tools.of).map((name) => {
    const { title, description, input } = toolWords(name)
    return {
      name, title, description, input,
      call: async (key: string, given: JsonObject): Promise<OwnOutcome> => {
        // which of the fields are lists, only the page as it was read last knows
        const lists = name === 'fill-in' ? ((await tools.ctx.step(`${key}/lists`, async (): Promise<Json> => tools.desk.listsOf(tools.scope, tools.step), ACT_OPTIONS)) as string[]) : []
        const all = wantedOf(name, given, lists)
        let [ms, files] = [0, [] as WroteFile[]]
        const before: string[] = []
        for (const [nth, wanted] of all.entries()) {
          const did = await doOne(tools, all.length === 1 ? key : `${key}/${nth + 1}`, wanted)
          ms += did.ms
          if (did.kind === 'unknown') return { ...did, ms }
          files = [...files, ...did.files]
          // of a form with several fields, the page after the last one says everything
          if (nth < all.length - 1 && !did.isError) continue
          if (did.isError && nth > 0) before.push(`${nth} of ${all.length} fields were filled in. The next one was not:`)
          return { kind: 'told', text: [...before, did.text].join('\n'), isError: did.isError, receipt: null, ms, files }
        }
        return { kind: 'told', text: 'There was nothing to do.', isError: true, receipt: null, ms, files }
      },
    }
  })
}
type Did = { kind: 'told'; text: string; isError: boolean; ms: number; files: WroteFile[] } | Extract<OwnOutcome, { kind: 'unknown' }>

async function doOne({ ctx, desk, scope, step, actor, until, waits, works }: ComputerTools, key: string, wanted: Wanted): Promise<Did> {
  let ms = 0
  const over = (text: string): Did => ({ kind: 'told', text, isError: true, ms, files: [] })
  let more: Pick<ActCall, 'isAgain' | 'approvalId' | 'question' | 'wasTaken'> = {}
  let [round, awayMs, away, busyMs, busy, gone, asked] = [0, 0, 0, 0, 0, 0, 0]
  for (let nth = 0; ; nth++) {
    const call: ActCall = { scope, step, key, round, actor, wanted, ...more }
    const did = (await ctx.step(nth === 0 ? key : `${key}/again-${nth}`, async (_, signal) => (await desk.act(call, signal)) as unknown as Json, ACT_OPTIONS)) as unknown as Acted
    ms += did.ms
    const timeIsOver = () => until !== null && ctx.now() >= until
    switch (did.is) {
      case 'over':
        return { kind: 'told', text: did.text, isError: did.isError, ms, files: did.files }
      case 'unknown':
        return { kind: 'unknown', attemptId: null, message: did.message, ms }
      case 'failed':
        throw new ComputerGone(did.code, did.message)
      case 'stopped':
        await untilContinued(ctx, did.stopId, key, until)
        if (timeIsOver()) return over('The time of the run was over while a person had stopped it. Nothing happened.')
        more = { ...more, isAgain: true }
        continue
      case 'taken': {
        await waits()
        const look = new Date(ctx.now().getTime() + LOOK_AGAIN_MS)
        await ctx.waitFor(handSignal(step), { until: until !== null && until < look ? until : look })
        await works()
        if (timeIsOver()) return over('The time of the run was over while a person worked on the computer.')
        more = { ...more, isAgain: false, wasTaken: true }
        continue
      }
      case 'later': {
        if (did.why === 'gone') {
          if (++gone >= MOST_GONE && did.isUnclear) throw new ComputerGone('no_computer', OTHER_VERSION)
          if (gone >= MOST_GONE) return over('The browser ended again each time. Something on this page ends it, so go another way.')
          round++
          continue
        }
        const isBusy = did.why === 'busy'
        if (isBusy ? busyMs >= LONGEST_BUSY_MS : awayMs >= LONGEST_AWAY_MS) throw new ComputerGone('no_computer', `${isBusy ? 'No computer was free for a long time' : 'The service of the sealed boxes does not answer'}: ${did.message}`)
        const pauseMs = isBusy ? busyPauseMs(++busy, `${scope.runId}/${key}`) : notNowPauseMs(++away)
        if (isBusy) busyMs += pauseMs
        else awayMs += pauseMs
        const next = new Date(ctx.now().getTime() + pauseMs)
        await ctx.sleepUntil(until !== null && until < next ? until : next)
        if (timeIsOver()) return over('The time of the run was over before a computer was there. Nothing happened.')
        continue
      }
      case 'asks': {
        if (++asked > MOST_APPROVALS) return over(`People were asked ${MOST_APPROVALS} times, and the page was another one each time. Nothing was sent.`)
        await waits()
        const decided = await ctx.waitFor(approvalSignal(did.approvalId), { ...(until && { until }), as: `${key}/${asked}` })
        await works()
        if (decided.kind === 'deadline') return over('The time of the run was over before a person decided. Nothing was sent.')
        round++
        // the desk reads what was decided, and does not take it from the signal
        more = { approvalId: did.approvalId }
        continue
      }
      case 'operators': {
        await waits()
        const said = await ctx.waitFor(questionSignal(did.questionId), until ? { until } : {})
        await works()
        if (said.kind === 'deadline') return over('The time of the run was over before an operator had said whether this was done already. Nothing was sent.')
        // the desk reads the answer, and the yes of before still holds
        continue
      }
      case 'person': {
        await waits()
        const said = await ctx.waitFor(questionSignal(did.questionId), until ? { until } : {})
        await works()
        if (said.kind === 'deadline') return over('The time of the run was over before a person had done this.')
        const { state, answer } = said.value as unknown as Pick<Question, 'state' | 'answer'>
        round++
        more = { question: { for: did.for, answer: state === 'answered' ? (answer as unknown as HandAnswer) : null } }
      }
    }
  }
}

/** There is no computer any more. The step fails, and a person can let it go again when there is one. */
export class ComputerGone extends Error {
  override readonly name = 'ComputerGone'
  constructor(readonly code: 'no_computer' | 'data_deleted', readonly says: string) {
    super(`[${code}] ${says}`)
  }
}
