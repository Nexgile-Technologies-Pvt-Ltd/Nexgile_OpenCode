/** A conversation as lines for a width: what the person said, what the agent did (folded, or step by step) and what it answered. */
import { isAbsolute, relative, resolve } from 'node:path'
import type { ActivityItem, AssistantTurn, Turn } from '@nexgile/ui/chat/turn-utils'
import { splitWorkByCommentary, stepWasStopped } from '@nexgile/ui/chat/turn-utils'
import { activityDiffStats } from '@nexgile/ui/chat/tool-display'
import { answeredQuestions } from '@nexgile/ui/chat/answered-questions'
import { countFailedActivities, currentActivity, describeActivityNow, describeStep, filePathOf, stepKind, summarizeWorkLog } from '@nexgile/ui/chat/work-log-summary'
import { asWritten } from '../talk/files'
import { t } from '../words'
import type { Tone } from './colors'
import { changedLines, partsOf } from './diff'
import { markdown } from './markdown'
import { clean, fit, fitLine, hardWrap, wrap, type Line, type Piece } from './text'

export interface ConversationOptions {
  cells: number
  /** Every step with what it did, instead of one line for a run of them */
  isUnfolded: boolean
  folder: string
  /** The text of a file now, for the numbers of changed lines; null when it cannot be read */
  readFile(path: string): string | null
}

const QUIET = { tone: 'quiet' } as const
const CHANGED_FOLDED = 12
const CHANGED_UNFOLDED = 400
const OUTPUT_LINES = 12
const OUTPUT_UNFOLDED = 40

/** A path as a person in the folder writes it. */
export function shownPath(path: string, folder: string): string {
  const full = resolve(folder, path)
  const inside = relative(folder, full)
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside : path
}

const isChange = (step: ActivityItem): boolean => {
  const kind = stepKind(step.toolName)
  return (kind === 'edit' || kind === 'write') && !!filePathOf(step)
}
const isDone = (step: ActivityItem): boolean => step.status === 'completed' || step.status === 'backgrounded'

function counted(additions: number, deletions: number): Piece[] {
  return [...(additions ? [{ text: ` +${additions}`, style: { tone: 'good' as const } }] : []), ...(deletions ? [{ text: ` −${deletions}`, style: { tone: 'bad' as const } }] : [])]
}

/** What went wrong, as words and not only as a colour. */
function chips(steps: ActivityItem[]): Piece[] {
  const failed = countFailedActivities(steps)
  const stopped = steps.filter(stepWasStopped).length
  return [
    ...(failed ? [{ text: `   ${t('turnCard.failedCount', { count: failed })}`, style: { tone: 'bad' as const } }] : []),
    ...(stopped ? [{ text: `   ${t('turnCard.stoppedCount', { count: stopped })}`, style: { tone: 'warn' as const } }] : []),
  ]
}

/** The end of what a step wrote: there stands how it went. */
function output(step: ActivityItem, cells: number, most: number): Line[] {
  const text = clean(step.error || step.content || '').trimEnd()
  if (!text) return []
  const lines = text.split('\n')
  const shown = lines.slice(-most)
  const left = lines.length - shown.length
  return [
    ...(left > 0 ? [[{ text: `… ${left.toLocaleString('en')} lines before`, style: QUIET }]] : []),
    ...shown.flatMap((line) => hardWrap(line, cells, step.status === 'error' ? { tone: 'bad' } : QUIET)),
  ].slice(-most - 1)
}

/** One edited or written file: its name, the lines that changed. */
export function changeBlock(step: ActivityItem, options: ConversationOptions): Line[] {
  const { cells, isUnfolded, folder } = options
  const path = filePathOf(step)!
  const stats = activityDiffStats(step)
  const name: Line = [{ text: clean(shownPath(path, folder)), style: { bold: true } }, ...(stats ? counted(stats.additions, stats.deletions) : [])]
  if (step.status === 'error') return [fitLine([...name, { text: `   ${describeStep(step).text}`, style: { tone: 'bad' } }], cells), ...output(step, cells - 2, 4).map((line): Line => [{ text: '  ' }, ...line])]
  if (!isDone(step)) return [fitLine([{ text: describeStep(step).text, style: QUIET }], cells)]
  const parts = partsOf(step.toolInput, options.readFile(resolve(folder, path)))
  return [fitLine(name, cells), ...changedLines(parts, cells - 2, isUnfolded ? CHANGED_UNFOLDED : CHANGED_FOLDED).map((line): Line => [{ text: '  ' }, ...line])]
}

function stepRow(step: ActivityItem, cells: number): Line {
  const sign = step.status === 'error' ? { text: '✗ ', style: { tone: 'bad' as Tone } } : step.status === 'running' || step.status === 'pending' ? { text: '· ', style: QUIET } : { text: '✓ ', style: { tone: 'good' as Tone } }
  const command = stepKind(step.toolName) === 'command' && typeof step.toolInput?.command === 'string' ? clean(step.toolInput.command).split('\n') : null
  const label = clean(describeStep(step).text)
  return fitLine([{ text: '  ' }, ...(step.parentId ? [{ text: '  ' }] : []), sign, { text: label }, ...(command && !label.includes(command[0]!) ? [{ text: `  $ ${command[0]}${command.length > 1 ? ' …' : ''}`, style: QUIET }] : [])], cells)
}

/** A run of steps: folded into one line, or all of them with what they wrote. */
function stepsBlock(steps: ActivityItem[], options: ConversationOptions): Line[] {
  const { cells, isUnfolded } = options
  const own = steps.filter((step) => !step.parentId)
  const only = own.length === 1 && own[0]!.type === 'tool' ? own[0]! : null
  const ran = only && stepKind(only.toolName) === 'command' && only.status !== 'running' && only.status !== 'pending' && typeof only.toolInput?.command === 'string' ? only.toolInput.command.trim().split('\n') : null
  const words = clean(ran ? `Ran ${ran[0]!}${ran.length > 1 ? ' …' : ''}` : only ? (only.status === 'running' || only.status === 'pending' ? describeActivityNow(only) : describeStep(only).text) : summarizeWorkLog(steps).text)
  const last = chips(steps)
  // The chip stays readable when the words are long: they give way
  const room = cells - 2 - last.reduce((sum, piece) => sum + piece.text.length, 0)
  const head: Line = [{ text: isUnfolded ? '▾ ' : '▸ ', style: QUIET }, { text: fit(words, room), style: QUIET }, ...last]
  if (!isUnfolded) return [head]
  return [head, ...steps.flatMap((step) => [stepRow(step, cells), ...(step.type === 'tool' && stepKind(step.toolName) !== 'read' ? output(step, cells - 6, step.status === 'error' ? OUTPUT_UNFOLDED : OUTPUT_LINES).map((line): Line => [{ text: '      ' }, ...line]) : [])])]
}

/** Steps in the order they were done, each changed file on its own between them. */
function steps(run: ActivityItem[], options: ConversationOptions): Line[][] {
  const out: Line[][] = []
  let others: ActivityItem[] = []
  const flush = () => { if (others.length) out.push(stepsBlock(others, options)); others = [] }
  for (const step of run) {
    if (step.type === 'status') continue
    if (!step.parentId && isChange(step) && step.type === 'tool') { flush(); out.push(changeBlock(step, options)) } else others.push(step)
  }
  flush()
  return out
}

function answered(step: ActivityItem, cells: number): Line[] {
  const found = answeredQuestions(step)
  return (found ?? []).flatMap((one) => [
    ...wrap([{ text: clean(one.question), style: { bold: true } }], cells, [{ text: '? ', style: { tone: 'accent' } }], [{ text: '  ' }]),
    ...wrap([{ text: clean(one.answer) }], cells, [{ text: '  ' }]),
  ])
}

export function todoLines(turn: AssistantTurn, cells: number): Line[] {
  return (turn.todos ?? []).flatMap((todo) => {
    const [sign, tone] = todo.status === 'completed' ? ['✓', 'good'] as const : todo.status === 'in_progress' ? ['✱', 'accent'] as const : ['○', 'quiet'] as const
    const words = clean(todo.status === 'in_progress' ? todo.activeForm ?? todo.content : todo.content)
    return wrap([{ text: words, ...(todo.status === 'completed' ? { style: QUIET } : {}) }], cells, [{ text: `${sign} `, style: { tone } }], [{ text: '  ' }])
  })
}

function assistant(turn: AssistantTurn, options: ConversationOptions): Line[] {
  const { cells } = options
  const parts: Line[][] = []
  const plans = turn.activities.filter((step) => step.type === 'plan' && step.content)
  for (const part of splitWorkByCommentary(turn.activities.filter((step) => step.type !== 'plan'), turn.response?.messageId)) {
    if (part.kind === 'steps') parts.push(...steps(part.activities, options))
    else if (part.kind === 'text') parts.push(markdown(part.activity.content ?? '', cells))
    else parts.push(answered(part.activity, cells))
  }
  for (const plan of plans) parts.push(planLines(plan.content!, cells))
  if (turn.todos?.length && !turn.isComplete) parts.push(todoLines(turn, cells))
  if (turn.response?.text) parts.push(turn.response.isPlan ? planLines(turn.response.text, cells) : markdown(turn.response.text, cells))
  return between(parts)
}

function planLines(text: string, cells: number): Line[] {
  return [[{ text: 'Plan', style: { bold: true, tone: 'accent' } }], ...markdown(text, cells - 2).map((line): Line => [{ text: '│ ', style: { tone: 'accent' } }, ...line])]
}

/** One empty line between the parts, none between steps that follow each other. */
function between(parts: Line[][]): Line[] {
  const isFolded = (part: Line[]) => part.length === 1 && part[0]![0]?.text === '▸ '
  return parts.filter((part) => part.length).flatMap((part, i, all) => (i > 0 && !(isFolded(part) && isFolded(all[i - 1]!)) ? [[], ...part] : part))
}

const LEVELS: Record<string, Tone | undefined> = { error: 'bad', warning: 'warn', success: 'good' }

export function turnLines(turn: Turn, options: ConversationOptions): Line[] {
  const { cells } = options
  if (turn.type === 'assistant') return assistant(turn, options)
  const { message } = turn
  if (turn.type === 'user') {
    const files = (message.attachments ?? []).map((file) => clean(file.name))
    return [
      ...wrap([{ text: clean(asWritten(message.shownAs ?? message.content)).trimEnd(), style: { bold: true } }, ...(message.isQueued ? [{ text: '  waits its turn', style: QUIET }] : [])], cells, [{ text: '> ', style: { tone: 'accent' } }], [{ text: '  ' }]),
      ...files.map((name): Line => fitLine([{ text: `  + ${name}`, style: QUIET }], cells)),
    ]
  }
  if (turn.type === 'auth-request') {
    return wrap([{ text: `${clean(message.authSourceName ?? message.authSourceSlug ?? '')}: `, style: { bold: true } }, { text: message.authStatus === 'completed' ? 'signed in.' : message.authStatus === 'pending' ? 'wants a sign-in.' : 'the sign-in did not work.' }], cells)
  }
  const tone = message.role === 'error' ? 'bad' : LEVELS[message.infoLevel ?? 'info']
  // The words of a failure begin with its title already
  const title = message.errorTitle && message.errorTitle !== message.content ? `${message.errorTitle}: ` : ''
  const words = title && message.content.startsWith(title) ? message.content.slice(title.length) : message.content
  const lines = wrap([...(title ? [{ text: clean(title), style: { bold: true as const, ...(tone ? { tone } : {}) } }] : []), { text: clean(words), style: tone ? { tone } : QUIET }], cells)
  return [...lines, ...(options.isUnfolded ? (message.errorDetails ?? []).flatMap((detail) => wrap([{ text: clean(detail), style: QUIET }], cells, [{ text: '  ' }])) : [])]
}

/** What the agent does at this moment, in words. */
export function workingWords(turn: Turn | undefined, status: string | undefined): string {
  if (status) return clean(status)
  const step = turn?.type === 'assistant' ? currentActivity(turn.activities) : undefined
  return step ? clean(describeActivityNow(step)) : 'Thinking'
}

/** The lines of a chat, turn by turn; a turn that did not change is not worked out again. */
export class Conversation {
  private readonly kept = new Map<number, { key: string; lines: Line[] }>()

  /** `from`: the place of the first of these turns in the chat */
  lines(turns: Turn[], options: ConversationOptions, from = 0): Line[] {
    const out: Line[] = []
    turns.forEach((turn, i) => {
      const key = keyOf(turn, options)
      const known = this.kept.get(from + i)
      const lines = known?.key === key ? known.lines : turnLines(turn, options)
      if (known?.key !== key) this.kept.set(from + i, { key, lines })
      if (lines.length) {
        if (out.length) out.push([])
        out.push(...lines)
      }
    })
    return out
  }
}

/** All that a turn's lines depend on, short. */
function keyOf(turn: Turn, { cells, isUnfolded, folder }: ConversationOptions): string {
  const base = `${turn.type}|${cells}|${isUnfolded}|${folder}|`
  if (turn.type !== 'assistant') {
    const { message } = turn
    return `${base}${message.id}|${message.isQueued}|${message.authStatus}|${message.content.length}|${message.infoLevel}`
  }
  const work = turn.activities.map((step) => `${step.id}:${step.status}:${step.content?.length ?? 0}:${step.type}:${step.isBackground ?? ''}`).join(',')
  return `${base}${turn.isComplete}|${work}|${turn.response?.messageId}:${turn.response?.text.length ?? 0}|${turn.todos?.map((todo) => todo.status[0]).join('') ?? ''}`
}
