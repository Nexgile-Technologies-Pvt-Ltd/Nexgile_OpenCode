/** Threads, messages and steps as a person reads them in the terminal, and as a program reads them (`--json`). */
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import type { CoworkThreadAsk, CoworkThreadMessage } from '@nexgile/platform-client/schemas/cowork-threads-api'
import { EXIT, type ExitCode } from '../exit-codes'
import type { Tone } from '../screen/colors'
import { clean, cleanVisibly, fit, pad, plain, width, wrap, type Line, type Piece } from '../screen/text'
import { ago } from '../talk/chats'
import { dollars } from '../talk/money'
import { shortId, type Organisation } from './where'

type Snake<T> = T extends readonly (infer U)[] ? Snake<U>[] : T extends object ? { [K in keyof T & string as SnakeName<K>]: Snake<T[K]> } : T
type SnakeName<S extends string> = S extends `${infer A}${infer B}` ? `${A extends Lowercase<A> ? A : `_${Lowercase<A>}`}${SnakeName<B>}` : S

/** The fields of the API as the rest of this program writes them: `cost_usd`. */
export function snake<T>(value: T): Snake<T> {
  if (Array.isArray(value)) return value.map(snake) as Snake<T>
  if (typeof value !== 'object' || value === null) return value as Snake<T>
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`), snake(one)])) as Snake<T>
}

/** A thread for a program, with the organisation that the other commands find it in. */
export const threadJson = (organisation: Organisation, thread: CoworkThread) => ({ organisation: organisation.slug, ...snake(thread) })

const piece = (text: string, tone?: Tone): Piece => (tone ? { text, style: { tone } } : { text })

const WAITS = { question: 'waits for you', blocked: 'waits for you', approval: 'waits for your yes', folder: 'waits for its folder', budget: 'waits: its budget is spent', setup: 'waits for its setup', other_thread: 'waits for another thread', trust: 'waits for your trust' } as const

export function stateOf({ state, question, pause }: Pick<CoworkThread, 'state' | 'question' | 'pause'>): Piece {
  switch (state) {
    case 'queued': return piece('waits for a place', 'quiet')
    case 'starting': return piece('starts', 'quiet')
    case 'working': return piece(pause ? 'waits for the model' : 'works', 'accent')
    case 'needs_you': return piece(question ? WAITS[question.needs] : 'waits for you', 'warn')
    case 'finished': return piece('finished', 'good')
    case 'failed': return piece('failed', 'bad')
    case 'stopped': return piece('stopped', 'bad')
  }
}

const CHECKS = { none: '', pending: ', checks are running', passing: ', checks green', failing: ', checks red' } as const
const PULL_REQUEST = { open: '', draft: ' (a draft)', merged: ' (merged)', closed: ' (closed)' } as const
export const pullRequestOf = ({ pullRequest }: Pick<CoworkThread, 'pullRequest'>): string =>
  pullRequest ? `pull request #${pullRequest.number}${PULL_REQUEST[pullRequest.state]}${pullRequest.state === 'open' || pullRequest.state === 'draft' ? CHECKS[pullRequest.checks] : ''}` : ''

/** Nothing when nobody knows the price of its model. */
const cost = ({ costKnown, costUsd }: CoworkThread): string => (costKnown ? dollars(costUsd) : '')

/** One row for each thread; the title gives way when the window is narrow. */
export function rowsOf(threads: Array<{ organisation: Organisation; thread: CoworkThread }>, cells: number, now: number): Line[] {
  const hasSeveral = new Set(threads.map((one) => one.organisation.id)).size > 1
  const rows = threads.map(({ organisation, thread }) => ({
    id: shortId(thread.id), org: hasSeveral ? clean(organisation.slug) : '', title: clean(thread.title).replaceAll('\n', ' '), state: stateOf(thread), ago: ago(Date.parse(thread.updatedAt), now).replace(/ ago$/, ''), cost: cost(thread),
  }))
  const most = (of: (row: (typeof rows)[number]) => string) => Math.max(...rows.map((row) => width(of(row))))
  const [id, org, state, time, money] = [most((row) => row.id), most((row) => row.org), most((row) => row.state.text), most((row) => row.ago), most((row) => row.cost)]
  // One sign at the left and two between the columns
  const taken = 1 + id + 2 + (org ? org + 2 : 0) + 2 + state + 2 + time + 2 + money
  // What costs and when it changed can be left out; what it is about and how it stands cannot
  const isNarrow = cells - taken < 16
  const title = Math.max(8, Math.min(most((row) => row.title), cells - taken + (isNarrow ? time + money + 4 : 0)))
  return rows.map((row): Line => [
    { text: ' ' }, ...pad([piece(row.id, 'accent')], id + 2),
    ...(org ? pad([piece(row.org, 'quiet')], org + 2) : []),
    ...pad([{ text: fit(row.title, title) }], title + 2),
    ...(isNarrow ? [row.state] : [...pad([row.state], state + 2), piece(`${' '.repeat(time - width(row.ago))}${row.ago}${money > 0 ? `  ${' '.repeat(money - width(row.cost))}${row.cost}` : ''}`, 'quiet')]),
  ])
}

/** What a step did, in one line, without the folder inside the workspace that each command begins with. */
function stepLine(item: CoworkThreadMessage): string {
  const what = clean(item.text).replace(/\s*\n\s*/g, ' ').trim().replace(/^cd \/data\/\S+ (?:&&|;) /, '').replace(/\/data\/\S*?worktrees\/[\w.-]+(?:\/|(?=\s|$))/g, '').replace(/ · $/, '').trim()
  const tool = clean(item.tool ?? '')
  return what === '' ? tool : tool === '' ? what : `${tool}: ${what}`
}

/** Sentences break between two words. Code, tables and addresses wider than the window stay one line, so that they can be copied. */
function wrapped(rows: string[], cells: number, tone?: Tone, name: Line = [], first: Line = [], rest: Line = []): Line[] {
  let isCode = false
  return rows.flatMap((text, i): Line[] => {
    const before = i === 0 ? first : rest
    const line: Line = [piece(text, tone), ...(i === 0 ? name : [])]
    const isFence = /^\s*```/.test(text)
    if (isFence) isCode = !isCode
    const point = /^\s*(?:[-*]|\d+[.)]) +/.exec(text)?.[0] ?? ''
    const room = cells - width(plain(before)) - point.length
    if (isCode || isFence || /^(?: {4}|\t|\s*\|)/.test(text) || room < 20 || text.split(' ').some((word) => width(word) > room)) return [[...before, ...line]]
    return wrap(line, cells, before, point ? [...rest, { text: ' '.repeat(point.length) }] : rest)
  })
}

/** A text that stands by itself, such as a question or a report. */
export const sentences = (words: string, cells = Number.POSITIVE_INFINITY, tone?: Tone): Line[] => wrapped(clean(words).trimEnd().split('\n'), cells, tone)

/** `cells`: how wide the window is: a step stays one line, and words stay whole. */
export function linesOf(item: CoworkThreadMessage, cells = Number.POSITIVE_INFINITY): Line[] {
  if (item.from === 'step') {
    const end = item.step === 'failed' ? '   failed' : ''
    return [[piece(`▸ ${fit(stepLine(item), Math.max(20, cells - 2 - end.length))}${end}`, end ? 'bad' : 'quiet')]]
  }
  const rows = `${clean(item.text).trimEnd()}${item.cut ? ' …' : ''}`.split('\n')
  if (item.from === 'agent') return wrapped(rows, cells)
  return wrapped(rows, cells, undefined, item.name ? [piece(`   ${clean(item.name)}`, 'quiet')] : [], [piece('> ', 'accent')], [{ text: '  ' }])
}

export const messageJson = (item: CoworkThreadMessage) =>
  item.from === 'step'
    ? { type: 'step' as const, id: item.id, tool: item.tool ?? null, what: item.text, state: item.step ?? 'done', at: item.at }
    : { type: 'message' as const, id: item.id, from: item.from, name: item.name, text: item.text, cut: item.cut, interim: item.interim, at: item.at }

const MARK = { added: '+', removed: '-', same: ' ', gap: '…' } as const
const MARK_TONE = { added: 'good', removed: 'bad', same: undefined, gap: 'quiet' } as const
const MOST_LINES = 200

/** What the thread asks to be allowed, whole: what somebody says yes to must stand there, also signs that are not seen. */
export function askLines(ask: CoworkThreadAsk): Line[] {
  const head = { run: 'It wants to run', edit: 'It wants to change', use: 'It wants to use', other: 'It asks for' }[ask.action]
  const lines: Line[] = [[piece(`${head}:`, 'warn')], ...cleanVisibly(ask.what).split('\n').map((text): Line => [{ text: `  ${text}` }])]
  if (ask.edit) {
    if (ask.edit.replaces !== null) lines.push([piece(`  The file has ${ask.edit.replaces} lines now, and none of them stays.`, 'warn')])
    lines.push(...ask.edit.lines.map(({ kind, text }): Line => [piece(`  ${MARK[kind]} ${cleanVisibly(text)}`, MARK_TONE[kind])]))
  }
  if (ask.reason) lines.push([piece(`  ${clean(ask.reason).replaceAll('\n', ' ')}`, 'quiet')])
  return lines
}
/** Whether so much is to be read that a person who answers in the terminal would not see its beginning any more. */
export const isLong = (lines: Line[]): boolean => lines.length > MOST_LINES

/** How a thread ended, in one line. */
export function endLine(thread: CoworkThread): Line {
  const { state, error, stoppedBy, pullRequest } = thread
  if (state === 'finished') return [piece('✓', 'good'), { text: ` finished${pullRequest ? `, ${pullRequestOf(thread)}` : ''}` }, ...(thread.costKnown ? [piece(`   ${cost(thread)} US dollars`, 'quiet')] : [])]
  if (error?.code === 'budget_reached') return [piece('✗', 'bad'), { text: ` stopped: its budget of ${dollars(thread.budgetUsd)} US dollars is spent` }]
  if (state === 'stopped') return [piece('✗', 'bad'), { text: ` stopped${stoppedBy?.name ? ` by ${clean(stoppedBy.name)}` : ''}` }]
  return [piece('✗', 'bad'), { text: ` failed${error?.message ? `: ${clean(error.message)}` : ''}` }]
}

/** What the program ends with after a thread has ended. */
export function codeOf({ state, error }: Pick<CoworkThread, 'state' | 'error'>): ExitCode {
  if (error?.code === 'budget_reached') return EXIT.limit
  return state === 'finished' ? EXIT.done : EXIT.failed
}

export const text = (lines: Line[]): string => lines.map(plain).join('\n')
