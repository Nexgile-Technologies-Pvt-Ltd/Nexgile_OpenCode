/**
 * One tool call of an answer (RTM-4). It goes to the gateway and nowhere else, and its result is saved as a durable
 * step. When the gateway waits for a person, to approve the call or to connect their account, or for an action worker, the run waits in the
 * engine.
 *
 * A stop of the run, of its agent or of all of them holds the call back until the stop is over: the model hears nothing of it. A stop
 * of the tool or of its connection is a refusal that the model reads, because it can go on with other tools. When that stop is a pause
 * that ends by itself before the run does, and no person sits before the answer, the call waits for its end: a system that is down for
 * the night is there again in the morning. In the same way it waits when its message would make a telephone ring at night.
 */

import type { Lists } from '@nexgile/agent-spec/schema'
import { type ActionGateway, type ActionRequest, type ActionResult, againSignal, approvalSignal, busyPauseMs, callersOf, DAY_USED_UP, IN_USE, morningSignal, waitsUntilThen, isBusy, isWaitedFor, longestBusyMs, type DurableContext, type Json, type JsonObject, NOBODY_ANSWERED, NotNow, notNowPauseMs, type PapersLeft, questionSignal, type SourceDocument, type Stop, type StopQuestion, type Stops, workerSignal, type Refusal, type ToldFirst } from '../contracts/index.ts'
import { untilContinued } from '../stops/index.ts'
import type { AnswerFile } from './calculate-step.ts'
import { markAsData, MAX_TOOL_TEXT, shorten } from './data-text.ts'
import { isNothing } from './nothing-found.ts'
import { fitsShort } from './short-lists.ts'
import { TOOL_OPTIONS } from './steps.ts'
import { afterFailure, afterRefusal } from './what-next.ts'

/** How often one call may go to a person, for example when the data changed after each approval. */
const MOST_APPROVALS = 5
/** For so long the model hears nothing of a system that does not answer. No `retry` of the package holds for a call that an agent has thought of. */
const LONGEST_AWAY_MS = 300_000
/** In a conversation a person sits before the answer. After this time they hear that it could not be looked up, and can ask again. */
const LONGEST_IN_A_TALK_MS = 60_000
/** What a check needs can be missing for days, such as a line of the settings, and each look is a saved step. After an hour, a pause is a twentieth of the time so far. */
const pauseWhileAway = (times: number, awayMs: number): number => (awayMs < 3_600_000 ? notNowPauseMs(times) : Math.min(Math.round(awayMs / 20), 1_800_000))

/** How long a call waits for its system, all its pauses together. Another failure, and a no, will not pass by themselves. */
function longestWaitMs(result: ActionResult): number {
  if (result.kind === 'refused') return result.isSilent ? LONGEST_AWAY_MS : 0
  if (result.kind !== 'failed') return 0
  return isBusy(result.code) ? longestBusyMs(result.code) : NOBODY_ANSWERED.has(result.code) ? LONGEST_AWAY_MS : 0
}
/** The same for a read of a conversation. Of a day whose calls are used up they hear at once: it is not over in a minute. */
const longestInTalkMs = (result: ActionResult): number => (result.kind === 'failed' && result.code === DAY_USED_UP ? 0 : Math.min(longestWaitMs(result), LONGEST_IN_A_TALK_MS))
/** And for what somebody has open over there, also a change: the person in the conversation can have it open themselves, or can ask who has. */
const isHeardInTalk = (result: ActionResult, kind: ActionRequest['tool']['kind']): boolean => kind === 'read' || (result.kind === 'failed' && result.code === IN_USE)

const OF_ADDRESSES: ReadonlySet<string> = new Set(['address_not_read', 'odd_phone', 'strangers'] satisfies Refusal[])
/** Of what the agent has heard with these codes, when the gateway has to know at the next time that it has. The rest it finds in the record itself. */
export function heardOf(all: ReadonlyArray<Omit<ToldFirst, 'message'>>): Pick<Extract<ToolOutcome, { kind: 'told' }>, 'ofAddresses' | 'ofLanguage' | 'ofPapers'> {
  const papers = all.find(({ code }) => code === 'mixed_papers')
  return {
    ...(all.some(({ code }) => OF_ADDRESSES.has(code)) && { ofAddresses: true }), ...(all.some(({ code }) => code === 'other_language') && { ofLanguage: true }),
    ...(papers && { ofPapers: Array.isArray(papers.details?.paths) ? papers.details.paths.map(String) : [] }),
  }
}

/** What the model is told, and what the step needs to know about it. */
export type ToolOutcome =
  | { kind: 'told'; text: string; /** Of the pile out of which it took its values: what nothing was done with yet. */ papers?: PapersLeft; /** It was refused because of the language of its text. Who stays with it sends it once more, and then a person decides. */ ofLanguage?: true; /** It was refused because of its addresses. Who stays with them sends it once more, and then a person decides. */ ofAddresses?: true; /** The same with values out of several papers of one scan: where they stand in the input. */ ofPapers?: string[]; /** A person has said no to it, and the text has their words. */ byPerson?: true; /** What the model hears behind it, and what is no source: it quotes the agent itself. */ aside?: string; isError: boolean; receipt: string | null; ms: number; /** What it was about, when nobody knew that before: the name of a file. */ title?: string; /** What stands beside the chat because of it. */ sheet?: { sheet: number; version: number }; /** What was read for that which it gives, long before this call. */ rests?: string[]; /** Of a program that has printed something and left no file. */ onlyPrints?: true; /** With `keepsFile`. */ file?: AnswerFile; /** Of a search for a decision. */ documents?: SourceDocument[]; /** Of a search for a decision that nobody may do for this case (KBS-4): why, without a value of the case. */ notForCase?: string; /** An action of the package did it for a tool of the workbench: with this input. */ acts?: JsonObject; /** With `keepsOutput`. */ output?: Json; /** With `keepsOutput`: why there is none, for a person. */ problem?: string; /** Of a read: its system has nothing for what was asked. */ isNothing?: true }
  /** `attemptId`: null when it was done for an agent of another package, whose record has it. `message` says so then. */
  | { kind: 'unknown'; attemptId: string | null; message?: string; ms: number }

type SavedAct =
  | ToolOutcome
  | { kind: 'waiting'; approvalId: string; ms: number }
  | { kind: 'needs_access'; questionId: string; ms: number }
  | { kind: 'needs_worker'; waitId: string; isAtWork?: true; broken?: string; attemptId?: string; ms: number }
  /** `at`: the tool or the connection, when only that is paused, and not the run or its agent. */
  | { kind: 'stopped'; stopId: string; at?: Held; ms: number }
  /** What the gateway needs for its checks is away. The model hears nothing of it: without what it wanted to read, it would decide with less. */
  | { kind: 'away'; ms: number }
  /** The same for a system that takes no more calls for now, or that does not answer. `isNamed`: its wait has a name, for the page of the run. A run of an older version has slept here, and does so again. */
  | { kind: 'later'; ms: number; code?: string; isNamed?: true }
  /** It may go out at `until`, and at no time before. */
  | { kind: 'morning'; until: string; ms: number }

/** What a pause covers besides the run and the agent. */
type Held = Pick<StopQuestion, 'toolId' | 'connection'>

/** Something waits until a person has approved it or has answered a question, or no longer. The same again is told once. */
export type HearsWaits = (kind: 'approval' | 'question', id: string, state: 'open' | 'over') => Promise<void>

export interface ToolStepInput {
  ctx: DurableContext
  gateway: ActionGateway
  stops: Stops
  workflowId: string
  /** `requestKey` is also the key of the durable step. */
  request: ActionRequest
  /** The step needs the documents that a read has found, and not only its answer. */
  keepsDocuments?: boolean
  /** The step needs the answer itself, and not only the text for the model. */
  keepsOutput?: boolean
  /** How the model reads the answer. Left out: as JSON. */
  tells?: (output: Json) => string
  /** How the agent wants its lists: a long answer that is short enough in that form is told whole. */
  lists?: Lists
  /** The programs of the step get the whole answer as a file, and what this says about it. */
  keepsFile?: (output: Json) => Promise<AnswerFile>
  /** When the time of the run is over: a person is not waited for any longer. */
  until?: Date | null
  /** Hears when the call begins to wait for a person, and when it no longer does. */
  onWait?: HearsWaits
  /** Only in a conversation. Whoever asked has stopped the answer: a read that runs ends then. */
  enough?: AbortSignal
  /** Whether a person has ended the work of this agent alone. Then nothing begins any more, and what waits for a person begins nothing either. */
  isEnded?: () => Promise<boolean>
}

/** Whoever can be ended alone looks so often whether that has happened while the call waits for a worker or a connection. */
const LOOK_FOR_END_MS = 60_000
/** And so often while it waits for a morning, which is hours away. */
const LOOK_AT_NIGHT_MS = 600_000

export async function callTool(input: ToolStepInput): Promise<ToolOutcome> {
  const { ctx, until = null, onWait } = input
  const limit = until?.toISOString() ?? null
  const request: ActionRequest = { ...input.request, ...(input.request.tool.kind === 'action' && { waitsUntil: limit, written: { at: ctx.now().toISOString() } }), ...(!input.enough && { waitsForPause: limit, waitsForHour: limit }) }
  const key = request.requestKey
  let asked = request
  let ms = 0
  let last: string | null = null
  // what has begun in another system comes to its end, whoever wants no more
  let hasBegun = false
  for (let round = 0, times = 0; times <= MOST_APPROVALS; round++) {
    const roundKey = round === 0 ? key : `${key}/approval-${round}`
    let saved = await act(input, asked, roundKey, null, 0, hasBegun)
    ms += saved.ms
    for (let wait = 1, away = 0, awayMs = 0, later = 0, laterMs = 0; saved.kind === 'stopped' || saved.kind === 'away' || saved.kind === 'later' || saved.kind === 'morning'; wait++) {
      const isStopped = saved.kind === 'stopped'
      if (saved.kind === 'stopped') await untilContinued(ctx, saved.stopId, key, until)
      else if (saved.kind === 'morning') {
        const then = new Date(saved.until)
        const look = new Date(ctx.now().getTime() + LOOK_AT_NIGHT_MS)
        await ctx.waitFor(morningSignal(key), { until: input.isEnded && look < then ? look : then })
      } else {
        const pauseMs = saved.kind === 'later' ? busyPauseMs(++later, `${request.scope.runId}/${key}`, saved.code) : pauseWhileAway(++away, awayMs)
        if (saved.kind === 'later') laterMs += pauseMs
        else awayMs += pauseMs
        const next = new Date(ctx.now().getTime() + pauseMs)
        const then = until !== null && until < next ? until : next
        if (saved.kind === 'later' && saved.isNamed && saved.code !== undefined) await ctx.waitFor(againSignal(saved.code, key), { until: then })
        else await ctx.sleepUntil(then)
      }
      if (until !== null && ctx.now() >= until) return { kind: 'told', text: `The time of the run was over while ${isStopped ? 'a person had stopped it' : saved.kind === 'morning' ? 'it waited for an hour at which it may go out' : saved.kind === 'later' ? 'the system could not be asked' : 'a check could not be made'}. Nothing happened.`, isError: true, receipt: null, ms }
      saved = await act(input, asked, `${roundKey}/after-${isStopped ? 'stop' : saved.kind === 'morning' ? 'night' : 'away'}-${wait}`, saved.kind === 'stopped' ? (saved.at ?? {}) : null, laterMs, hasBegun)
      ms += saved.ms
    }
    if (saved.kind === 'needs_worker') {
      // no person is asked, so this may take as many rounds as it needs
      hasBegun ||= saved.attemptId !== undefined
      const look = input.isEnded && !hasBegun ? new Date(ctx.now().getTime() + LOOK_FOR_END_MS) : null
      const first = look !== null && (until === null || look < until) ? look : until
      const free = await ctx.waitFor(workerSignal(saved.waitId), first ? { until: first } : {})
      if (free.kind === 'deadline' && first === until) {
        if (saved.attemptId !== undefined) return { kind: 'unknown', attemptId: saved.attemptId, ms }
        const text = saved.broken !== undefined ? `The time of the run was over before somebody had repaired the connection "${saved.broken}". Nothing happened.` : !saved.isAtWork ? 'The time of the run was over before an action worker was there. Nothing happened.' : request.tool.kind === 'read' ? 'The time of the run was over before the other agent was done, so there is no answer.' : 'The time of the run was over before the other agent was done. Nobody knows yet what it did.'
        return { kind: 'told', text, isError: true, receipt: null, ms }
      }
      continue
    }
    if (saved.kind !== 'waiting' && saved.kind !== 'needs_access') return { ...saved, ms }
    // It is still the one that we waited for: the signal was wrong, and nobody was asked again
    const [waitsFor, kind, id] = saved.kind === 'waiting' ? ([approvalSignal(saved.approvalId), 'approval', saved.approvalId] as const) : ([questionSignal(saved.questionId), 'question', saved.questionId] as const)
    if (waitsFor !== last) times++
    last = waitsFor
    // What the person decided is read by the gateway and not taken from the signal: only the gateway may allow.
    // Another step of the run may wait for the same approval
    await onWait?.(kind, id, 'open')
    const decided = await ctx.waitFor(waitsFor, { ...(until && { until }), ...(saved.kind === 'waiting' && { as: key }) })
    await onWait?.(kind, id, 'over')
    if (decided.kind === 'deadline') return { kind: 'told', text: 'The time of the run was over before a person decided. Nothing happened.', isError: true, receipt: null, ms }
    // who had asked first was ended by a person, and took this back. Whoever waited for the same asks anew. Somebody has said yes: in a conversation too it waits
    // for the morning then, because nobody would say yes to it again
    if (saved.kind === 'waiting') asked = decided.value === 'withdrawn' ? request : { ...request, approvalId: saved.approvalId, waitsForHour: limit }
  }
  const text = `Refused (approval_refused): people were asked ${MOST_APPROVALS} times and it could still not start.`
  return { kind: 'told', text, isError: true, receipt: null, ms }
}

/** `again`: the call was held back here, by a stop of the run or of this, and the stop may be over. Null: it was not. `waitedMs`: for its system. `hasBegun`: the other system is at it already. */
async function act({ ctx, gateway, stops, workflowId, keepsDocuments = false, keepsOutput = false, keepsFile, tells, lists, enough, isEnded }: ToolStepInput, request: ActionRequest, key: string, again: Held | null, waitedMs = 0, hasBegun = false): Promise<SavedAct> {
  const { scope, requestKey, agentId } = request
  // Only what stops the whole run is asked here: the gateway knows the tool, and asks before each call. A stop of an agent that asked holds its helper too
  const agents = agentId === null ? [] : [agentId, ...callersOf(request)].map((id) => ({ agentId: id }))
  const holding = async (at: Held = {}) => {
    for (const about of agents.length === 0 ? [{}] : agents) {
      const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId, ...about, ...at }, { scope, step: requestKey, again: again !== null })
      if (stop) return stop
    }
    return null
  }
  /** The tool or its connection, when its pause is worth the wait: nobody sits before the answer, and it is over before the run is. */
  const pausedAt = ({ covers, id, until: ends }: Pick<Stop, 'covers' | 'id' | 'until'>): Held | null => {
    if (ends == null || id === null || !isWaitedFor({ covers, id, until: ends }, request.waitsForPause)) return null
    return covers === 'tool' ? { toolId: id } : { connection: id }
  }
  // somebody can have taken its end away, or moved it behind that of the run. Then the model hears of it like of any other
  const holds = (stop: Stop): boolean => (stop.covers !== 'tool' && stop.covers !== 'connection') || pausedAt(stop) !== null
  const saved = await ctx.step(
    key,
    async (attempt, signal, interrupted): Promise<Json> => {
      // An earlier try may have sent it. Then only the ledger knows what became of it
      const isFirst = request.tool.kind !== 'action' || (attempt === 1 && interrupted === 0)
      if (isFirst && !hasBegun && (await isEnded?.())) return { kind: 'told', text: 'A person has ended this work. Nothing happened.', isError: true, receipt: null, ms: 0 }
      const before = again ? await holding(again) : null
      if (before && holds(before)) return { kind: 'stopped', stopId: before.stopId, ...(again && { at: { ...again } }), ms: 0 }
      const started = performance.now()
      const result = await gateway.act(request, signal, enough)
      const ms = Math.round(performance.now() - started)
      // An earlier try of this call may have sent it, and a gateway that can check nothing does not know that. "Nothing happened" could be wrong
      if (attempt > 1 && request.tool.kind === 'action' && result.kind === 'refused' && result.code === 'unavailable') throw new (result.isAway ? NotNow : Error)(`[${result.code}] ${result.message}`)
      if (result.kind === 'refused' && result.isAway) return { kind: 'away', ms: 0 }
      if (result.kind === 'refused' && result.until !== undefined && waitsUntilThen(result.until, request.waitsForHour)) return { kind: 'morning', until: result.until, ms }
      if (waitedMs < (enough && isHeardInTalk(result, request.tool.kind) ? longestInTalkMs(result) : longestWaitMs(result))) return { kind: 'later', ms, ...(result.kind === 'failed' && isBusy(result.code) && { code: result.code, isNamed: true as const }) }
      if (result.kind === 'refused' && result.code === 'stopped') {
        const at = result.pause ? pausedAt(result.pause) : null
        const stop = await holding(at ?? {})
        if (stop) return { kind: 'stopped', stopId: stop.stopId, ...(at && { at: { ...at } }), ms }
      }
      if (result.kind === 'unknown' || result.kind === 'waiting' || result.kind === 'needs_access' || result.kind === 'needs_worker') return { ...result, ms }
      const receipt = result.kind === 'done' ? result.receipt : null
      const documents = !keepsDocuments ? {} : result.kind === 'done' ? { documents: result.documents ?? [] } : result.code === 'not_for_case' ? { notForCase: result.message } : {}
      const output = !keepsOutput ? {} : result.kind === 'done' ? { output: result.output } : { problem: `${result.message} (${result.code})` }
      return { kind: 'told', text: tell(result, request, tells, lists), ...(result.kind === 'done' && result.papers && { papers: result.papers }), ...(result.kind === 'refused' && heardOf(result.hears ?? [{ code: result.code }])), ...(result.kind === 'refused' && result.code === 'approval_refused' && { byPerson: true as const }), isError: result.kind !== 'done', receipt, ms, ...documents, ...output, ...(isNothing(request.tool, result) && { isNothing: true }), ...(keepsFile && result.kind === 'done' && { file: await keepsFile(result.output) }) } satisfies ToolOutcome as unknown as Json
    },
    TOOL_OPTIONS,
  )
  return saved as SavedAct
}

/** The result as the model reads it. Whatever a business system wrote is marked as data. */
function tell(result: Exclude<ActionResult, { kind: 'unknown' | 'waiting' | 'needs_access' | 'needs_worker' }>, request: ActionRequest, tells?: ToolStepInput['tells'], lists?: Lists): string {
  const source = `${request.tool.kind} ${request.tool.id}`
  switch (result.kind) {
    case 'done': {
      const text = tells ? tells(result.output) : typeof result.output === 'string' ? result.output : JSON.stringify(result.output, null, 2)
      const keptAs = `${request.tool.kind === 'read' ? 'observation' : 'receipt'} ${result.receipt}`
      const isWhole = text.length > MAX_TOOL_TEXT && !tells && fitsShort(result.output, lists)
      const data = markAsData(source, isWhole ? text : shorten(text, `The full text is kept as ${keptAs}.`).text)
      // the words are ours, and the names in them are not: a file, a label or a page is called what somebody has written
      return result.notes ? `${data}\nAbout this answer, and to be taken into account:\n${markAsData('notes on the answer', result.notes.map((note) => `- ${note}`).join('\n'))}` : data
    }
    case 'refused': {
      const { code, message, said } = result
      if (!said) {
        const next = afterRefusal(code)
        return `Refused (${code}): ${message}\nNothing happened.${next === undefined ? '' : ` ${next}`}`
      }
      // an advice between the marks is none that counts, so this one stands behind them
      const ours = message.slice(said.words.length).trim() || (code === 'version_changed' ? 'Read it again and decide again.' : said.by === 'system' ? afterFailure(code, request.tool.kind).says : '')
      return `Refused (${code}). Nothing happened. What the ${said.by} said:\n${markAsData(said.by === 'system' ? source : 'the person who said no', shorten(said.words).text)}${ours === '' ? '' : `\n${ours}`}`
    }
    case 'failed': {
      // these words are those of the system, or ours about it, and nobody can tell them apart here. So they are data, and what the agent can do stands behind them
      const { says, hasWords } = afterFailure(result.code, request.tool.kind)
      return `Failed (${result.code}). Nothing happened.${hasWords ? ` Why:\n${markAsData(source, shorten(result.message).text)}\n` : ' '}${says}`
    }
  }
}
