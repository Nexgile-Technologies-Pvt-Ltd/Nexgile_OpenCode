/**
 * The tool with which an agent has pictures made (FIL-6): "make-picture". Another model than its own draws them out of words, so these words leave for a
 * vendor, and each picture costs money. Like a file that the agent writes (`write-step.ts`), a picture belongs to the case and changes nothing outside, so
 * the tool does not go through the gateway. What holds for a call of a model and for a file holds for it here: the stops, the switch of the area, the checks
 * of the content, the limits of the agent, the budgets that it shares, and the record.
 *
 * Two rules are its own. The words name nobody: no picture of a real person is made by name, whatever the area does with names. And when the vendor refuses
 * the words, the agent hears it and says so. No other words are tried in their place, in the whole of its step.
 */
import {
  type Actor, type ContentAbout, type ContentAllowed, type ContentChecks, type ContentRequest, type DurableContext, type Json, type JsonObject, NotNow, notNowPauseMs, RunCanceled, type RunEvent, type RunRecord, type RunScope, type Stops,
} from '../contracts/index.ts'
import { type ContentNote, noteEvent, saysSomething } from '../content-checks/note.ts'
import { SIGN, signsIn } from '../content-checks/signs.ts'
import { LONGEST_TIMER_MS } from '../engine/settings.ts'
import { PICTURE_ROLE } from '../models/settings.ts'
import { type AsksForPictures, DOTS, PICTURE_SIZES, type PictureModel, type PictureModels, type PictureSize, type PicturesMade } from '../pictures/index.ts'
import { untilContinued } from '../stops/waiting.ts'
import type { FileRow } from '../store/index.ts'
import type { FileWritten, WrittenBy, WrittenFiles } from '../written-files/index.ts'
import { type Budgets, type SharedBudget, unweighable } from './budget.ts'
import { whyAnswerHeld, whyHeld } from './content-step.ts'
import { markAsData } from './data-text.ts'
import { asMoney, limitForModelCall, moneyToBillionths, outOfTime, type StepLimits, type StepUse } from './limits.ts'
import { CROWDED_MS, GRACE_MS, LONGEST_WATCHED_MS, plus } from './model-step.ts'
import type { CallsAtWork } from './calls-at-work.ts'
import { type CallRoom, roomSignal } from './room.ts'
import { RECORD_OPTIONS, TOOL_OPTIONS } from './steps.ts'
import type { ToolOutcome } from './tool-step.ts'
import { LONGEST_AWAY_MS, MOST_NAME, sizeOf, stepOf, type WroteFile } from './write-step.ts'

/** Enough to say what is to be seen, and less than every vendor takes. */
const MOST_WORDS = 4_000
/** More tokens than any vendor counts for one picture of these sizes. A budget of tokens holds so many of them free. */
const TOKENS_OF_ONE = 10_000
/** Somebody looks at the page and waits for the answer. */
const LONGEST_AWAY_IN_CHAT_MS = 20_000

export function pictureTool({ mostAtOnce }: Pick<PictureModel, 'mostAtOnce'>): { description: string; input: JsonObject } {
  return {
    description:
      `Has a model draw a picture from your words, such as an illustration or a sketch${mostAtOnce > 1 ? `, or up to ${mostAtOnce} proposals of it` : ''}. People get it with the case, marked as made by a model. ` +
      'A picture with the name of one that is there already is its next version. Each picture costs money. It changes nothing in any business system.',
    input: {
      type: 'object',
      properties: {
        name: { type: 'string', minLength: 1, maxLength: MOST_NAME, pattern: '\\S', description: 'What the picture is called, without an ending: words that say what is on it.' },
        words: {
          type: 'string', minLength: 1, maxLength: MOST_WORDS, pattern: '\\S',
          description: 'What is to be seen, in whole sentences: the things and what happens, how it is drawn, the colours, and each word that is to stand on it. The model that draws knows nothing but these words. Name no person, and describe no real one.',
        },
        size: { type: 'string', enum: [...PICTURE_SIZES], description: '"wide" for a page or a slide, "tall" for a poster, "square" for everything else.' },
        ...(mostAtOnce > 1 && { number: { type: 'integer', minimum: 1, maximum: mostAtOnce, description: 'How many proposals, when somebody is to choose one. Without it, one.' } }),
      },
      required: ['name', 'words', 'size'],
      additionalProperties: false,
    },
  }
}

export interface PictureCall {
  ctx: DurableContext
  pictures: PictureModels
  writtenFiles: WrittenFiles | undefined
  content: ContentChecks
  record: RunRecord
  stops: Stops
  limits: StepLimits
  budgets: Budgets
  shared: readonly SharedBudget[]
  /** The budgets of the area that are asked before each call. Left out: none is. */
  room?: CallRoom
  /** Keeps the call while it is on its way. Left out: nobody does. */
  callsAtWork?: CallsAtWork
  scope: RunScope
  actor: Actor
  workflowId: string
  agentId: string
  calledBy?: string
  /** The step that asks. */
  step: string
  /** Unique in the run, and the key of the durable steps. */
  key: string
  model: PictureModel
  input: JsonObject
  asks: AsksForPictures
  /** The kinds of values that a person let go to a model in this step. */
  allowed: readonly ContentAllowed[]
  forChecks: { about: ContentAbout } & Pick<ContentRequest, 'modelLabels'>
  until: Date | null
  /** A person waits for the answer at this moment. */
  isWatched: boolean
  /** Is changed by the call: what it used is added. */
  use: StepUse
}

export interface Drew {
  outcome: ToolOutcome
  files: WroteFile[]
  /** The vendor said no to the words. */
  isRefused: boolean
}

interface DrawnFile extends WroteFile {
  width: number
  height: number
}
type Saved = {
  ms: number
  /** Calls whose cost nobody told us, with the most that they can have used. */
  lost: { calls: number; cost: number; tokens: number }
  used: { cost: number; tokens: number }
  taken: Array<{ id: string; cost: number; tokens: number }>
} & (
  | { is: 'over'; files: DrawnFile[]; problem: string | null; leftOut: boolean; isRefused?: true }
  | { is: 'stopped'; stopId: string }
  /** Other agents have taken what is left of a shared budget, and may give some of it back. */
  | { is: 'crowded' }
  /** A budget of the area has no room now. */
  | { is: 'no_room'; until: string }
  | { is: 'away'; message: string }
)
/** What is not kept yet. Another attempt in the same program goes on with it, and neither asks nor pays once more. */
interface Held {
  made: Extract<PicturesMade, { kind: 'made' }> | null
  words: string
  leftOut: boolean
  /** Calls of the model that the record does not have yet, each with a key of its own. */
  calls: Map<string, RunEvent>
}

const wantedOf = ({ name, words, size, number }: JsonObject) => ({ name: name as string, words: words as string, size: size as PictureSize, number: (number as number | undefined) ?? 1 })

export async function makePicture(call: PictureCall): Promise<Drew> {
  const { ctx, key, until, use, isWatched } = call
  const held: Held = { made: null, words: '', leftOut: false, calls: new Map() }
  let awayMs = 0
  let crowded = 0
  let isAgain = false
  let hasWaitedForRoom = false
  const latest = (time: Date) => (until !== null && until < time ? until : time)
  for (let round = 1, away = 0; ; round++) {
    const name = round === 1 ? key : `${key}/again-${round}`
    const saved = await oneCall(call, name, held, { isAgain, hasWaitedForRoom })
    const { lost, used, taken } = saved
    Object.assign(use, plus({ ...use, unsaid: use.unsaid + lost.calls }, { calls: 0, cost: lost.cost + used.cost, tokens: lost.tokens + used.tokens, ms: 0 }))
    if (taken.length > 0) await settle(call, name, taken)
    if (saved.is === 'over') return { outcome: { kind: 'told', text: tell(call, saved), isError: saved.problem !== null, receipt: null, ms: saved.ms }, files: saved.files, isRefused: saved.isRefused === true }
    isAgain = saved.is === 'stopped'
    if (saved.is === 'stopped') await untilContinued(ctx, saved.stopId, key, until)
    else if (saved.is === 'no_room') {
      await ctx.waitFor(roomSignal(key), { until: latest(new Date(saved.until)) })
      hasWaitedForRoom = true
    } else if (saved.is === 'crowded') await ctx.sleepUntil(latest(new Date(ctx.now().getTime() + CROWDED_MS[Math.min(crowded++, CROWDED_MS.length - 1)]!)))
    else {
      if (awayMs >= (isWatched ? LONGEST_AWAY_IN_CHAT_MS : LONGEST_AWAY_MS)) return notDrawn(saved.message)
      const pauseMs = notNowPauseMs(++away)
      awayMs += pauseMs
      await ctx.sleepUntil(latest(new Date(ctx.now().getTime() + pauseMs)))
    }
    if (until !== null && ctx.now() >= until) return notDrawn('The time of the run was over.')
  }
}

export const notDrawn = (why: string): Drew => ({ outcome: { kind: 'told', text: `No picture was made. ${why}`, isError: true, receipt: null, ms: 0 }, files: [], isRefused: false })
/** For every other picture of a step in which the vendor has refused the words of one. */
export const NO_OTHER_WORDS = 'The provider of the model that draws has refused your words before, and no others are tried in their place. Say so in your answer. A person can change the words and start this again.'

/** All of it is one durable step. What it costs is counted also when the program stops in the middle, and what was kept is not drawn once more. */
async function oneCall(call: PictureCall, name: string, held: Held, before: Before): Promise<Saved> {
  const { ctx, use, limits } = call
  const leftMs = Math.max(0, limits.activeMs - use.activeMs)
  const most = mostOf(call)
  const spent = { lost: { calls: 0, cost: 0, tokens: 0 }, used: { cost: 0, tokens: 0 }, taken: [] as Saved['taken'] }
  const countAsLost = (calls: number) => {
    spent.lost.calls += calls
    spent.lost.cost += calls * most.cost
    spent.lost.tokens += calls * most.tokens
  }
  let interruptedBefore = 0
  return (await ctx.step(name, async (_attempt, signal, interrupted): Promise<Json> => {
    // a program that stopped in the middle may have asked, and could not write down what it cost
    if (interrupted > interruptedBefore) {
      countAsLost(interrupted - interruptedBefore)
      interruptedBefore = interrupted
    }
    const timer = new AbortController()
    const timeout = setTimeout(() => timer.abort(), Math.min(leftMs, LONGEST_TIMER_MS))
    const started = performance.now()
    const ended = (end: End): Json => ({ ...end, ...spent, ms: Math.round(performance.now() - started) }) as unknown as Json
    try {
      return ended(await once(call, name, held, before, { ...spent, countAsLost, wasCut: interrupted > 0 }, leftMs, { ends: signal, either: AbortSignal.any([signal, timer.signal]) }))
    } catch (error) {
      if (timer.signal.aborted && !signal.aborted) return ended({ is: 'over', files: [], problem: outOfTime(limits).message, leftOut: false })
      if (NotNow.is(error)) return ended({ is: 'away', message: (error as Error).message })
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }, TOOL_OPTIONS)) as unknown as Saved
}

function mostOf({ model, input }: PictureCall): { cost: number; tokens: number } {
  const { words, number } = wantedOf(input)
  return { cost: number * moneyToBillionths(model.usdOfOne, 'up'), tokens: number * TOKENS_OF_ONE + Math.ceil(Buffer.byteLength(words) / 2) }
}

const NOTHING = { cost: 0, tokens: 0 }
const NAMES_NOBODY = 'The words name a person, and no picture of a person is made by name here. Have it made without this person, or say in your answer that it cannot be made.'

type End = { is: 'over'; files: DrawnFile[]; problem: string | null; leftOut: boolean; isRefused?: true } | { is: 'stopped'; stopId: string } | { is: 'crowded' } | { is: 'no_room'; until: string } | { is: 'away'; message: string }
/** What this picture has waited for already. */
interface Before {
  isAgain: boolean
  hasWaitedForRoom: boolean
}

async function once(call: PictureCall, name: string, held: Held, { isAgain, hasWaitedForRoom }: Before, spent: Pick<Saved, 'used' | 'taken'> & { countAsLost(calls: number): void; wasCut: boolean }, leftMs: number, { ends, either: signal }: { /** The run is canceled. */ ends: AbortSignal; /** That, or the time of the agent is over. */ either: AbortSignal }): Promise<End> {
  const { writtenFiles, content, record, stops, scope, actor, workflowId, agentId, calledBy, key, input, pictures, asks, budgets, shared, room, callsAtWork, use, limits, allowed, forChecks, isWatched } = call
  const over = (problem: string | null, files: DrawnFile[] = []): End => ({ is: 'over', files, problem, leftOut: held.leftOut })
  /** A stop of the area, of what runs here, or of the model that draws. The run is written down as one that waits for its end. */
  const stopHere = async (again: boolean): Promise<End | null> => {
    const { connection, model } = (await pictures.of(asks)) ?? call.model
    for (const agent of [agentId, ...(calledBy === undefined ? [] : [calledBy])]) {
      const stop = await stops.covering({ areaId: scope.areaId, runId: scope.runId, workflowId, agentId: agent, connection, model }, { scope, step: key, again })
      if (stop) return { is: 'stopped', stopId: stop.stopId }
    }
    return null
  }
  const stopped = await stopHere(isAgain)
  if (stopped) return stopped
  if (!writtenFiles) return over('Files cannot be written on this server.')
  const wanted = wantedOf(input)
  const by: WrittenBy = { scope, by: { kind: 'agent', id: agentId }, step: stepOf(call.step), requestKey: key }
  const checked = await look()
  if ('problem' in checked) return over(checked.problem)
  Object.assign(held, { words: checked.words, leftOut: checked.leftOut })
  // the program stopped after they were kept, and before anybody knew of it
  const before = held.made ? [] : await writtenFiles.picturesOf(by)
  if (before.length > 0) return over(null, await tellRecord(before))
  if (!held.made) {
    const most = mostOf(call)
    // it is a call of a tool, and no answer of its model
    const hit = limitForModelCall({ ...use, modelCalls: 0 }, limits, most)
    if (hit) return over(hit.message)
    let own: Saved['taken'][number] | null = null
    if (shared.length > 0) {
      const blocked = unweighable(shared, most)
      if (blocked) return over(blocked.message)
      const taken = await budgets.take({ areaId: scope.areaId, budgets: shared, most, lastsMs: leftMs + GRACE_MS })
      if (taken.kind === 'reached') return over(taken.hit.message)
      if (taken.kind === 'wait') return { is: 'crowded' }
      own = { id: taken.id, ...most }
      spent.taken.push(own)
    }
    // the last thing before the call: from here on it counts as on its way
    const turn = { areaId: scope.areaId, runId: scope.runId, callKey: `${key}/picture` }
    const may = await room?.askCall({ ...turn, step: call.step, agentId, place: key, most: { usd: asMoney(most.cost), tokens: most.tokens }, lastsMs: leftMs + GRACE_MS, hasWaited: hasWaitedForRoom, ...(isWatched && { patienceMs: LONGEST_WATCHED_MS }) })
    if (may && may.kind !== 'goes') {
      if (own) Object.assign(own, NOTHING)
      return may.kind === 'waits' ? { is: 'no_room', until: may.until.toISOString() } : over(may.message)
    }
    const endTurn = async () => void (may?.isCounted && (await room!.endCall(turn)))
    const id = crypto.randomUUID()
    const eventKey = `model.called:${key}:${id}`
    const usage = { input: most.tokens - wanted.number * TOKENS_OF_ONE, output: wanted.number * TOKENS_OF_ONE, cacheRead: 0, cacheWrite: 0, estimated: true }
    /** Of a call that was cut off, nobody says what it cost. */
    const cut: RunEvent = { ...calledWith({ connection: call.model.connection, model: call.model.model, version: null }), v: 1, usage, costUsd: asMoney(most.cost), failure: 'canceled' }
    if (callsAtWork && !(await callsAtWork.begins(scope, { key: name, eventKey, actor, most: cut }))) {
      if (own) Object.assign(own, NOTHING)
      await endTurn().catch(() => {})
      throw new RunCanceled(scope.runId, 'The run is over.')
    }
    let made: PicturesMade
    try {
      made = await pictures.make(asks, { words: checked.words, size: wanted.size, number: wanted.number }, signal)
    } catch (error) {
      spent.countAsLost(1)
      // of a canceled run, its end writes the call down and gives back its place
      const isTold = ends.aborted && ((await callsAtWork?.tells(scope, name, [{ key: eventKey, event: cut }]).catch(() => true)) ?? false)
      if (!ends.aborted && signal.aborted) {
        held.calls.set(id, cut)
        await tellCalls()
      }
      // when this fails too, its place is free after its time
      if (!isTold) await endTurn().catch(() => {})
      throw error
    }
    if (made.kind === 'stopped') {
      if (own) Object.assign(own, NOTHING)
      await callsAtWork?.tells(scope, name, [])
      await endTurn()
      // it was set a moment ago, or is over by now
      return (await stopHere(false)) ?? { is: 'away', message: 'Somebody has stopped the model that makes pictures.' }
    }
    if (made.kind === 'failed' && made.mayHaveCost) spent.countAsLost(1)
    else {
      const used = made.kind === 'made' ? { cost: moneyToBillionths(made.costUsd, 'up'), tokens: made.usage.input + made.usage.output } : NOTHING
      spent.used.cost += used.cost
      spent.used.tokens += used.tokens
      if (own) Object.assign(own, used)
    }
    held.calls.set(id, calledOf(made))
    if (made.kind === 'made') held.made = made
    await tellCalls()
    await endTurn()
    // a program that ended while it kept them may have left bytes that no row names
    if (made.kind !== 'made' && spent.wasCut && !(made.kind === 'failed' && made.isAway)) await writtenFiles.keepPictures(by, { name: checked.name, pictures: [], wanted: wanted.number, by: made.model ?? call.model })
    if (made.kind === 'refused') return { is: 'over', files: [], problem: 'The provider of the model that draws refuses these words. Do not try others in their place: say so in your answer, and a person can decide.', leftOut: held.leftOut, isRefused: true }
    if (made.kind === 'failed') return made.isAway ? { is: 'away', message: made.message } : over(made.message)
  }
  // an attempt before this one could not write it down
  await tellCalls()
  const { pictures: drawn, model } = held.made!
  const kept = await writtenFiles.keepPictures(by, { name: checked.name, pictures: drawn, wanted: wanted.number, by: model }, signal)
  if (kept.kind === 'refused') return over(kept.message)
  return over(null, await tellRecord(kept.files))

  /** The words as they may leave, and the name as people may read it. */
  async function look(): Promise<{ name: string; words: string; leftOut: boolean } | { problem: string }> {
    const of = { areaId: scope.areaId, caseId: scope.caseId, ...forChecks }
    const { value: words, ...note } = await content.check({ ...of, place: 'to_model', value: wanted.words, refuses: ['name'], allowed }, signal)
    if (saysSomething(note)) {
      const { verdict, found, harms, checks, marks, gaps, raisesApproval } = note
      await record.append({ scope, actor, eventKey: `content.checked:${key}:to_model`, event: { type: 'content.checked', v: 1, step: key, requestKey: null, place: 'to_model', verdict, found, ...(harms && { harms }), ...(checks && { checks }), marks, gaps, raisesApproval } })
    }
    const signs = signsIn(words)
    // what stands for a name that the area hides is a name
    if (signs.some(({ kind }) => kind === 'name')) return { problem: NAMES_NOBODY }
    if (note.verdict !== 'pass') return { problem: `${whyHeld(note)} Write the words without that.` }
    const { value: name, ...noteOfName } = await content.check({ ...of, place: 'to_system', value: wanted.name, forPerson: true }, signal)
    if (saysSomething(noteOfName)) await record.append({ scope, actor, ...noteEvent(key, 'to_system', noteOfName) })
    const why = whyAnswerHeld(noteOfName, 'file')
    if (why !== null) return { problem: `${why} Give the picture another name.` }
    // a sign says nothing to a model that knows nothing of this case, and would stand on the picture
    return { name, words: words.replace(SIGN, '…'), leftOut: signs.length > 0 }
  }

  /** Before the pictures are kept: a call is paid also when that fails. */
  async function tellCalls(): Promise<void> {
    for (const [id, event] of held.calls) {
      await record.append({ scope, actor, eventKey: `model.called:${key}:${id}`, event })
      held.calls.delete(id)
    }
  }

  /** Nothing is measured of these calls, so their line is the first one there was. */
  function calledWith(model: Exclude<PicturesMade, { kind: 'stopped' }>['model']) {
    return { type: 'model.called', step: stepOf(call.step), role: PICTURE_ROLE, model } as const
  }
  function calledOf(made: Exclude<PicturesMade, { kind: 'stopped' }>): RunEvent {
    const of = calledWith(made.model)
    if (made.kind === 'made') return { ...of, v: 1, usage: made.usage, costUsd: made.costUsd, failure: null }
    return { ...of, v: 1, usage: null, costUsd: made.kind === 'failed' && made.mayHaveCost ? null : '0', failure: made.kind === 'refused' ? 'filtered' : made.code }
  }

  /** One after the other, so that the record has them in their order. */
  async function tellRecord(files: readonly FileWritten[]): Promise<DrawnFile[]> {
    const told: DrawnFile[] = []
    for (const one of files) told.push(await tellOne(one))
    return told
  }

  async function tellOne({ file, isNew }: FileWritten): Promise<DrawnFile> {
    const { id, name, type: mediaType, size, digest, lookedBy, version, template, madeFrom } = file as FileRow
    const { connection, model, width, height } = file.drawn!
    await record.append({
      scope, actor, eventKey: `file.written:${key}:${id}`,
      event: { type: 'file.written', v: 2, step: stepOf(call.step), file: id, name, mediaType, size, digest: digest!, lookedBy, version: version!, isNew, template, madeFrom, drawn: { connection, model, width, height, words: held.words } },
    })
    return { id, name, size, digest: digest!, version: version!, isNew, isTold: false, width, height }
  }
}

/** The shared budgets get back what the call did not need. A step of its own: when it fails, the paid pictures are not lost with it. */
async function settle({ ctx, budgets, scope }: PictureCall, name: string, taken: Saved['taken']): Promise<void> {
  await ctx.step(`${name}/settled`, async () => {
    for (const { id, cost, tokens } of taken) await budgets.settle(scope.areaId, id, { cost, tokens })
    return null
  }, RECORD_OPTIONS)
}

function tell({ input }: PictureCall, { files, problem, leftOut }: Extract<Saved, { is: 'over' }>): string {
  if (problem !== null) return `No picture was made. ${problem}`
  const { size, number } = wantedOf(input)
  const notes = [
    ...(files.length < number ? [`You have asked for ${number}, and the provider made ${files.length}.`] : []),
    ...(files.some((file) => !hasShape(file, size)) ? [`The provider made another shape than "${size}".`] : []),
    ...(leftOut ? ['What the area hides was left out of your words.'] : []),
  ]
  // their names can hold words of the case
  return [`${files.length === 1 ? 'The picture is' : `${files.length} pictures are`} made. Nobody has looked at ${files.length === 1 ? 'it' : 'them'} yet.`, ...notes].join(' ') + `\n${markAsData('pictures', files.map(lineOf).join('\n'))}`
}
const lineOf = ({ id, name, size, version, width, height }: DrawnFile): string => `${name} (${width} × ${height} dots, ${sizeOf(size)}): version ${version}. A tool that asks for a file takes it as ${id}.`

/** Whether it is as wide and as high as it was to be, whatever the number of its dots. */
function hasShape({ width, height }: DrawnFile, size: PictureSize): boolean {
  const wanted = DOTS[size]
  return Math.abs((width / height) / (wanted.width / wanted.height) - 1) < 0.06
}
