/**
 * The numbers of a look back (WIS-6), out of the record of the chat alone: no model says any of them.
 *
 * - The time of a step goes from the end of the step before it to its own end, so what the model thought before it counts to it. Everything together is the time
 *   of the chat, without its breaks.
 * - The cost of a step is what the turn's requests had cost at its end, less what they had cost at the end of the step before it. What is left at the end of a
 *   turn belongs to its answer. All steps of a turn together are exactly what the turn added to the chat's totals, which Usage shows.
 */
import type { StepRecord } from '@nexgile/core/types'
import { classifyModeTool } from '../modes/tool-groups.ts'
import { RESPONSE_INTERRUPTED } from '../sessions/turn-stopped.ts'
import { stepMessages, type ThreadStepKind } from '../threads/pane.ts'
import { isDocumentPath, isTestCommand, isTestPath, readTestOutput } from '../threads/test-output.ts'
import { commandWork } from './command.ts'
import { saysNo } from './says-no.ts'
import {
  LOOK_BACK_LIMITS,
  STRETCH_KINDS,
  type Correction,
  type Detour,
  type GoodFact,
  type LookBackNumbers,
  type LookBackStep,
  type Place,
  type RecordMessage,
  type Stretch,
  type StretchKind,
} from './types.ts'

const L = LOOK_BACK_LIMITS
const ASKS = /(?:^|__)(?:ask_followup_question|ask_questions|askuserquestion|request_folder)$/i
const WRITES = /(?:^|__)(?:create_artifact|update_artifact|write_artifact_data|write_rows|export_artifact|project_memory_append|update_user_preferences|update_folder_instructions)$/i

export interface Step extends LookBackStep {
  message: RecordMessage
}

export const wordOf = (input: Record<string, unknown> | undefined, ...keys: string[]): string => {
  for (const key of keys) if (typeof input?.[key] === 'string' && (input[key] as string).trim()) return (input[key] as string).trim()
  return ''
}
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** A command without what does not change what it does: the folder it goes to first, and what only shortens its output. */
export function plainCommand(command: string): string {
  let text = oneLine(command)
  for (let before = ''; before !== text; ) {
    before = text
    text = text.replace(/^cd [^&;|]+(?:&&|;) ?/, '').replace(/ ?\| ?(?:tail|head|cat|less|tee)(?: [^|&;]*)?$/, '').replace(/ ?2>&1$/, '').replace(/ ?2>\/dev\/null$/, '')
  }
  return text
}

/** The words of a message; of the first one of a thread, the task without what the workstream puts around it. */
export function saidIn(content: string): string {
  const from = content.indexOf('<task>\n')
  const to = from < 0 ? -1 : content.indexOf('\n</task>', from)
  return to < 0 ? content : content.slice(from + 7, to)
}

/** A person reads it in a line: what is left out is three dots. */
const short = (text: string): string => (text.length <= L.stepChars ? text : `${text.slice(0, L.stepChars - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`)

/** Where a step stands in its chat. */
export const placeOf = ({ step, id, call }: Place): Place => ({ step, id, ...(call ? { call } : {}) })

/** What a step was asked to do, in a few words. */
export function whatOf(message: RecordMessage): string {
  if (message.role !== 'tool') return short(oneLine(saidIn(message.content)))
  const { toolInput: input } = message
  const command = wordOf(input, 'command')
  const said = command ? plainCommand(command) : [wordOf(input, 'pattern', 'query', 'question', 'prompt'), wordOf(input, 'file_path', 'notebook_path', 'path', 'url')].filter(Boolean).join(' · ')
  return short(oneLine(said || message.toolIntent || ''))
}

function doesOf(message: RecordMessage, kind: ThreadStepKind): StretchKind {
  const name = message.toolName ?? ''
  if (message.role !== 'tool') return kind === 'user' ? 'wait' : 'answer'
  if (ASKS.test(name)) return 'wait'
  if (WRITES.test(name)) return 'write'
  const command = wordOf(message.toolInput, 'command')
  switch (classifyModeTool(name)) {
    case 'read': return 'read'
    case 'edit': return 'write'
    case 'command': return commandWork(command).does
    case 'mcp': return 'run'
    default: return /(?:^|__)(?:task|agent|new_task|new_parallel_tasks|run_\w+|try_it_out)$/i.test(name) ? 'run' : 'answer'
  }
}

/** Whether it changed files: with a tool for that, or with a command. */
const isEdit = ({ does, message }: Step): boolean =>
  !message.isError && (does === 'write' || (does === 'run' && commandWork(wordOf(message.toolInput, 'command')).isEdit))

/** Whether a command did not do what it should, also where the shell says that all is well because only the end of the output was asked for. */
export const hasFailed = (message: RecordMessage): boolean =>
  !!message.isError || (readTestOutput(message.toolResult ?? '', wordOf(message.toolInput, 'command'))?.failed ?? 0) > 0

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
const TELLS = /error|fail|cannot|can't|not found|no such|refused|denied|exception|unable|missing|unknown|invalid|timed? ?out/i
/** The lines of an output that say why it failed. */
function reasonsIn(output: string): string[] {
  const lines = output.slice(-20_000).replace(ANSI, '').split('\n').map(line => oneLine(line.slice(0, 400))).filter(Boolean)
  const telling = lines.filter(line => TELLS.test(line)).slice(0, 5)
  return telling.length > 0 ? telling : lines.slice(-3)
}
/** Lines that name what failed and count it, without a reason. */
const ONLY_NAMES = /^(?:FAIL(?:ED)?\b|[✗✘×✕●❌]|\(fail\)|not ok\b|Tests?:|Test (?:Suites|Files):?)/
const whyOf = (reasons: readonly string[]): string | undefined => reasons.find(reason => !ONLY_NAMES.test(reason)) ?? reasons[0]
/** The same failure twice reads the same but for its numbers: times, ports of a moment, counts. */
const signOf = (reasons: readonly string[]): string => reasons.join('\n').replace(/0x[0-9a-f]+|\d+/gi, '#')

export interface Failure {
  step: Step
  edits: number
  reasons: string[]
}

/** Failures of one call in a row are a detour when nothing was changed in between, or it failed in the same way: then it was only tried again. */
function isDetour(failures: readonly Failure[]): boolean {
  if (failures.length >= 4) return true
  return failures.some((failure, index) => {
    const before = failures[index - 1]
    return !!before && (before.edits === failure.edits || signOf(before.reasons) === signOf(failure.reasons))
  })
}

export function detoursOf(steps: readonly Step[]): Failure[][] {
  const open = new Map<string, Failure[]>()
  const found: Failure[][] = []
  let edits = 0
  const close = (key: string) => {
    const failures = open.get(key)
    open.delete(key)
    if (failures && failures.length > 1 && isDetour(failures)) found.push(failures)
  }
  for (const step of steps) {
    const { message } = step
    if (message.role !== 'tool' || step.does === 'wait' || message.took?.refused) continue
    if (isEdit(step)) edits++
    const command = wordOf(message.toolInput, 'command')
    const key = command ? `$ ${plainCommand(command)}` : `${message.toolName} ${JSON.stringify(message.toolInput ?? {})}`
    if (hasFailed(message)) open.set(key, [...(open.get(key) ?? []), { step, edits, reasons: reasonsIn(message.toolResult ?? message.content) }])
    else close(key)
  }
  for (const key of [...open.keys()]) close(key)
  return found.sort((a, b) => a[0]!.step.step - b[0]!.step.step)
}

/** Gives what a turn cost to its steps; together they are exactly `turn`. */
function shareCost(steps: Step[], turn: { costUsd: number; toldUsd: number } | undefined, openUsd: number): void {
  if (steps.length === 0) return
  const told = turn ? turn.toldUsd : openUsd
  const factor = turn && told > 0 ? turn.costUsd / told : 1
  let before = 0
  let given = 0
  let same: Step[] = []
  const give = (point: number) => {
    const usd = Math.max(0, Math.min(point, told || point) - before) * factor
    for (const step of same) step.usd += usd / same.length
    given += usd
    before = Math.max(before, point)
    same = []
  }
  let point: number | undefined
  for (const step of steps) {
    const at = step.message.took?.spentUsd
    if (at === undefined) continue
    if (point !== undefined && at !== point) give(point)
    point = at
    same.push(step)
  }
  if (point !== undefined) give(point)
  steps.at(-1)!.usd += (turn ? turn.costUsd : openUsd) - given
}

/** The lines that a change added and took away. */
function linesOf({ toolName = '', toolInput: input, toolDiffStats: stats }: RecordMessage): { added: number; removed: number } {
  if (stats) return { added: stats.additions, removed: stats.deletions }
  const count = (text: string) => (text ? text.replace(/\n$/, '').split('\n').length : 0)
  const whole = wordOf(input, 'content')
  if (/^write$/i.test(toolName) && whole) return { added: count(whole), removed: 0 }
  const edits = (Array.isArray(input?.edits) ? input.edits : [input]) as (Record<string, unknown> | undefined)[]
  return edits.reduce((sum: { added: number; removed: number }, edit) => {
    const [old, next] = [edit?.old_string ?? edit?.oldText, edit?.new_string ?? edit?.newText].map(text => (typeof text === 'string' ? text.split('\n') : []))
    let start = 0
    while (start < old!.length && start < next!.length && old![start] === next![start]) start++
    let end = 0
    while (end < old!.length - start && end < next!.length - start && old!.at(-1 - end) === next!.at(-1 - end)) end++
    return { added: sum.added + next!.length - start - end, removed: sum.removed + old!.length - start - end }
  }, { added: 0, removed: 0 })
}

/** A change of more lines than this is not named as a small one. */
const SMALL = 60

function goodOf(steps: readonly Step[], { detours, corrections, isMerged }: { detours: number; corrections: number; isMerged: boolean }): GoodFact[] {
  const tools = steps.filter(({ message }) => message.role === 'tool')
  const pathOf = (step: Step) => wordOf(step.message.toolInput, 'file_path', 'notebook_path', 'path')
  const writes = tools.filter(step => step.does === 'write' && !step.message.isError && pathOf(step))
  const code = writes.filter(step => !isDocumentPath(pathOf(step)))
  const tests = tools.flatMap(step => {
    const command = wordOf(step.message.toolInput, 'command')
    return command && isTestCommand(command) ? [{ step, count: readTestOutput(step.message.toolResult ?? '', command), failed: hasFailed(step.message) }] : []
  })
  // What a command changed is not known line by line: nothing is said that this could make wrong
  const others = tools.filter(step => isEdit(step) && !pathOf(step))
  const good: GoodFact[] = isMerged ? [{ kind: 'merged' }] : []
  const first = code[0]
  const firstOther = code.find(step => !isTestPath(pathOf(step)))
  if (first && isTestPath(pathOf(first)) && firstOther && tests.some(({ step, failed }) => failed && step.step > first.step && step.step < firstOther.step) && !others.some(step => step.step < firstOther.step)) good.push({ kind: 'test_first' })
  const last = tests.at(-1)
  if (last && !last.failed && last.count && last.count.passed > 0 && ![...code, ...others].some(step => step.step > last.step.step)) good.push({ kind: 'tests_passed', total: last.count.passed })
  const lines = writes.reduce((sum, { message }) => {
    const { added, removed } = linesOf(message)
    return { added: sum.added + added, removed: sum.removed + removed }
  }, { added: 0, removed: 0 })
  if (code.length > 0 && others.length === 0 && lines.added + lines.removed <= SMALL && lines.added + lines.removed > 0) good.push({ kind: 'small_change', ...lines, files: new Set(writes.map(pathOf)).size })
  if (detours === 0 && corrections === 0 && tools.length >= L.fewSteps) good.push({ kind: 'straight' })
  return good
}

const correctionOf = (step: Step, index: number, steps: readonly Step[]): Correction | null => {
  const { message, kind, text } = step
  const at = { ...placeOf(step), text }
  if (message.took?.refused) return { kind: 'refused', ...at }
  if (message.planDecision === 'refine') return { kind: 'plan', ...at }
  if (message.role === 'info' && message.content === RESPONSE_INTERRUPTED) return { kind: 'stopped', ...at, text: short(steps[index - 1]?.text ?? '') }
  return kind === 'user' && saysNo(message.content) ? { kind: 'said', ...at } : null
}

/**
 * The line with at most `max` parts. A long one is cut into stretches of the same length, and in each of them what is of a kind stands together: the line still says
 * where in the chat it was, and each kind keeps its whole share of it.
 */
export function drawnLine(line: readonly Stretch[], max: number = L.drawn): Stretch[] {
  if (line.length <= max) return line.map(part => ({ ...part }))
  const pieces = Math.max(1, Math.floor(max / STRETCH_KINDS.length))
  const all = line.reduce((sum, { ms }) => sum + ms, 0)
  const drawn: Stretch[] = []
  let [index, taken] = [0, 0]
  for (let piece = 1, at = 0; piece <= pieces; piece++) {
    const end = Math.round((all * piece) / pieces)
    const here = new Map<StretchKind, Stretch>()
    while (index < line.length && (at < end || line[index]!.ms === 0)) {
      const part = line[index]!
      const ms = Math.min(part.ms - taken, end - at)
      const same = here.get(part.kind)
      if (same) Object.assign(same, { ms: same.ms + ms, to: part.to })
      else here.set(part.kind, { ...part, ms })
      at += ms
      taken += ms
      if (taken >= part.ms) [index, taken] = [index + 1, 0]
    }
    for (const part of here.values()) {
      const before = drawn.at(-1)
      if (before?.kind === part.kind) Object.assign(before, { ms: before.ms + part.ms, to: Math.max(before.to, part.to) })
      else drawn.push(part)
    }
  }
  return drawn
}

export interface Around {
  /** What the chat cost, as its totals say it; with the turn that runs. */
  usd: number
  /** What the turn that runs has cost so far; it is part of `usd`. */
  openUsd?: number
  isWorking: boolean
  isMerged?: boolean
  now: number
}

/** Every step of a chat with its time and its cost, and what the whole took. */
export function readRecord(messages: readonly RecordMessage[], { openUsd = 0, isWorking, now }: Pick<Around, 'openUsd' | 'isWorking' | 'now'>) {
  const steps: Step[] = []
  const numbers = new Map(stepMessages(messages).map(({ message, kind }, index) => [message, { kind, step: index + 1 }]))
  const parts: Stretch[] = []
  const breaks = { times: 0, ms: 0 }
  let turns = 0
  let countedUsd = 0

  let turn: { steps: Step[]; at: number; end: number; record?: NonNullable<StepRecord['turn']> } | null = null
  const add = (step: Step | undefined, kind: StretchKind, ms: number) => {
    if (ms <= 0) return
    const number = step?.step ?? steps.at(-1)?.step ?? 1
    if (step) {
      if (kind === 'wait') step.waitedMs += ms
      else step.ms += ms
    }
    parts.push({ kind, ms, from: number, to: number })
  }
  const endTurn = (isOpen: boolean) => {
    if (!turn) return
    const last = turn.steps.at(-1)
    const end = isOpen ? now : Math.max(turn.end, turn.record?.endedAt ?? 0)
    if (last) add(last, last.does === 'wait' ? 'answer' : last.message.role === 'tool' ? last.does : 'answer', end - turn.at)
    turn.at = Math.max(turn.at, end)
    shareCost(turn.steps, turn.record, isOpen ? openUsd : 0)
    // A turn that left no step has nobody to give its cost to: it stays in the rest
    if (last) countedUsd += turn.record?.costUsd ?? (isOpen ? openUsd : 0)
  }

  const own = messages.filter(({ took }) => took?.elsewhere !== 'chat')
  own.forEach((message, index) => {
    const known = numbers.get(message)
    const { took, timestamp } = message
    const step: Step | undefined = known && {
      ...known, id: message.id, ...(message.role === 'tool' && message.toolUseId ? { call: message.toolUseId } : {}), does: doesOf(message, known.kind), text: whatOf(message), ms: 0, waitedMs: 0, usd: 0, message,
      ...(message.role === 'tool' && (message.toolDisplayName || message.toolName) ? { tool: message.toolDisplayName || message.toolName } : {}),
    }
    if (!turn || (message.role === 'user' && !message.steered)) {
      const before = turn?.at
      endTurn(false)
      if (before !== undefined && turn) {
        const gap = timestamp - turn.at
        const isPerson = known?.kind === 'user'
        // Only a person is waited for, and nobody sits there for hours
        if (isPerson && gap <= L.breakMs) add(step, 'wait', gap)
        else if (gap > 60_000) Object.assign(breaks, { times: breaks.times + 1, ms: breaks.ms + gap })
      }
      turn = { steps: [], at: timestamp, end: timestamp }
      turns++
    }
    if (step) {
      steps.push(step)
      turn.steps.push(step)
    }
    if (took?.turn) {
      const { record } = turn
      turn.record = { costUsd: (record?.costUsd ?? 0) + took.turn.costUsd, toldUsd: (record?.toldUsd ?? 0) + took.turn.toldUsd, endedAt: took.turn.endedAt }
    }
    turn.end = Math.max(turn.end, timestamp)
    if (message.role !== 'tool' || !step) return
    const next = own[index + 1]
    const isRunning = isWorking && !next && message.toolStatus !== 'completed' && message.toolStatus !== 'error'
    const end = took?.ms !== undefined ? timestamp + took.ms : isRunning ? now : next && !(next.role === 'user' && !next.steered) ? next.timestamp : timestamp
    turn.end = Math.max(turn.end, end)
    if (end <= turn.at) return
    const begin = Math.max(turn.at, timestamp)
    const isAsk = step.does === 'wait'
    const waited = isAsk ? end - begin : Math.min(took?.waitedMs ?? 0, end - begin)
    add(step, isAsk ? 'answer' : step.does, begin - turn.at)
    add(step, 'wait', waited)
    add(step, step.does, end - begin - waited)
    turn.at = end
  })
  endTurn(isWorking)
  return { steps, parts, breaks, turns, countedUsd }
}

const zero = (): Record<StretchKind, number> => Object.fromEntries(STRETCH_KINDS.map(kind => [kind, 0])) as Record<StretchKind, number>

export function lookAt(messages: readonly RecordMessage[], around: Around): LookBackNumbers {
  const { steps, parts, breaks, turns, countedUsd } = readRecord(messages, around)
  const detours = detoursOf(steps)
  const again = new Set(detours.flatMap(failures => failures.map(({ step }) => step.step)))
  const sums = zero()
  const line: Stretch[] = []
  for (const part of parts) {
    const kind = part.kind !== 'wait' && again.has(part.from) ? 'again' : part.kind
    sums[kind] += part.ms
    const last = line.at(-1)
    if (last?.kind === kind) Object.assign(last, { ms: last.ms + part.ms, to: part.to })
    else line.push({ ...part, kind })
  }
  const corrections = steps.flatMap((step, index) => correctionOf(step, index, steps) ?? [])
  const seen = steps.map(({ message: _, ...step }): LookBackStep => ({ ...step, does: again.has(step.step) ? 'again' : step.does }))
  const byCost = [...seen].sort((a, b) => b.usd - a.usd || b.ms - a.ms || a.step - b.step)
  const others = byCost.slice(L.steps)
  const waitedMs = sums.wait
  const workedMs = STRETCH_KINDS.reduce((sum, kind) => (kind === 'wait' ? sum : sum + sums[kind]), 0)
  return {
    ms: workedMs + waitedMs, workedMs, waitedMs, breaks, turns, steps: steps.length,
    line: drawnLine(line), sums,
    usd: around.usd, restUsd: Math.abs(around.usd - countedUsd) < 1e-9 ? 0 : around.usd - countedUsd,
    dearest: byCost.slice(0, L.steps),
    others: { steps: others.length, usd: others.reduce((sum, { usd }) => sum + usd, 0), ms: others.reduce((sum, { ms }) => sum + ms, 0) },
    detours: detours.map((failures): Detour => {
      const [first, last] = [failures[0]!, failures.at(-1)!]
      const why = whyOf(last.reasons)
      return {
        kind: wordOf(first.step.message.toolInput, 'command') ? 'command' : 'call',
        ...(!wordOf(first.step.message.toolInput, 'command') && first.step.tool ? { tool: first.step.tool } : {}),
        text: first.step.text,
        times: failures.length, ...placeOf(last.step),
        ms: failures.reduce((sum, { step }) => sum + step.ms, 0), usd: failures.reduce((sum, { step }) => sum + step.usd, 0),
        ...(why ? { why: short(why) } : {}),
      }
    }).sort((a, b) => b.ms - a.ms).slice(0, L.detours),
    corrections: corrections.slice(0, L.corrections),
    good: goodOf(steps, { detours: detours.length, corrections: corrections.length, isMerged: !!around.isMerged }),
  }
}
