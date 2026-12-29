/**
 * The tests of what an item is done when (WRK-3), as words, without React: the chip at each line, what a passed test offers, the lines
 * that the agent can draft a test for, and those that are named before somebody sets the item to Done. The numbers are the
 * platform's (`specs.lineTests.list`), the same as in the tests area and beside the criteria of the requirements.
 */
import { AGENT_CHAT_LIMITS, type LineTests, type LineTestState, type WorkItemDetail, type WorkItemLine, type WorkItemTick } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'

type T = (key: string, values?: Record<string, unknown>) => string

/** A line of Done when, as the item shows it. `text` is null for a criterion that its document no longer has. */
export interface ItemLine {
  criterion: string | null
  text: string | null
}

export function linesOfItem(item: Pick<WorkItemDetail, 'description' | 'criteria'>): ItemLine[] {
  return [...item.description.acceptance.map((text) => ({ criterion: null, text })), ...item.criteria.map(({ id, text }) => ({ criterion: id, text }))]
}

/** Changes when other lines are to be read. */
export const linesKey = (item: Pick<WorkItemDetail, 'description' | 'criteria'>): string => JSON.stringify(linesOfItem(item).map((line) => [line.criterion, line.text]))

/** What the tests of a line are found by, and which one is open. */
export const lineKey = (line: ItemLine): string => (line.criterion === null ? `own:${line.text}` : `criterion:${line.criterion}`)

/** The line's words as the platform wants them back: nothing is said about a line without words. */
export const lineToSend = ({ criterion, text }: ItemLine): WorkItemLine | null => (text?.trim() ? { criterion, text } : null)

export const tickOf = (item: Pick<WorkItemDetail, 'ticks'>, line: ItemLine): WorkItemTick | null => item.ticks?.find((tick) => tick.criterion === line.criterion && tick.text === line.text) ?? null

export type LineTone = 'good' | 'bad' | 'missing' | 'plain'
const TONES: Readonly<Record<LineTestState, LineTone>> = { none: 'missing', draft: 'plain', failed: 'bad', blocked: 'bad', to_check: 'missing', not_run: 'plain', passed: 'good', hidden: 'plain' }

/** What a run found of a line, and of a criterion that the item does only a part of. */
const TRIED_KEYS = {
  holds: ['specs.workItems.lines.triedHolds', 'specs.workItems.lines.triedPartHolds'],
  wrong: ['specs.workItems.lines.triedWrong', 'specs.workItems.lines.triedPartWrong'],
} as const

/** Cowork used the running application, and the line held (CWK-4). That is no test, but nobody has to be warned that nothing checked it. */
const held = ({ tried }: Pick<LineTests, 'tried'>): boolean => tried?.result === 'holds'

/** The chip: "1 test", "2 tests, 1 failed", "No test"; "Tried in the app" for a line without a test that a run tried. */
export function lineChip({ state, counts, tried }: Pick<LineTests, 'state' | 'counts' | 'tried'>, t: T, locale: string): { tone: LineTone; words: string } {
  const tone = state === 'none' && held({ tried }) ? 'plain' : TONES[state]
  // "No test" beside "Held when Cowork tried it", and beside a run whose tests in the code pass, reads like a contradiction
  if (state === 'none') return { tone, words: t(tried ? 'specs.workItems.lines.tried' : 'specs.tests.criterion.none') }
  if (state === 'draft') return { tone, words: t('specs.workItems.lines.drafts', { count: counts.drafts }) }
  const tests = t('specs.tests.criterion.count', { count: counts.active })
  const said = { failed: ['specs.workItems.lines.failed', counts.failed], blocked: ['specs.workItems.lines.blocked', counts.blocked], to_check: ['specs.tests.criterion.toCheck', counts.toCheck], not_run: ['specs.workItems.lines.notRun', counts.notRun] } as const
  if (state === 'passed' || state === 'hidden') return { tone, words: tests }
  const [key, n] = said[state]
  return { tone, words: t(key, { tests, n: formatNumber(n, { locale }) }) }
}

/** What a line says when all its tests passed and nobody ticked it: "Test passed today". Null for any other line. */
export function passedWords(line: Pick<LineTests, 'state' | 'tests' | 'counts'>, t: T, now: number, locale: string): string | null {
  if (line.state !== 'passed') return null
  const at = line.tests.flatMap((test) => (test.status === 'active' && test.last?.finishedAt ? [Date.parse(test.last.finishedAt)] : []))
  const count = line.counts.active
  if (at.length === 0) return t('specs.workItems.lines.passed', { count })
  const last = Math.max(...at)
  const isToday = new Date(last).toDateString() === new Date(now).toDateString()
  if (isToday) return t('specs.workItems.lines.passedToday', { count })
  return t('specs.workItems.lines.passedBefore', { count, when: relativeTime(new Date(last).toISOString(), now, locale) ?? '' })
}

/**
 * What a line says of the last time that Cowork tried it in the running application: that it held, while no test says so and nobody ticked
 * it, and always that it did not. `offersTick`: it held, and no test says otherwise.
 */
export function triedWords(line: Pick<LineTests, 'state' | 'tried'>, isTicked: boolean, t: T, now: number, locale: string): { holds: boolean; words: string; offersTick: boolean } | null {
  const { state, tried } = line
  if (!tried) return null
  const holds = held(line)
  if (holds && (isTicked || state === 'passed')) return null
  return { holds, words: t(TRIED_KEYS[holds ? 'holds' : 'wrong'][tried.part ? 1 : 0], { when: relativeTime(tried.at, now, locale) ?? '' }), offersTick: holds && state !== 'failed' && state !== 'blocked' }
}

/** The lines that nothing checks, no test, no draft and no run that found that they hold as a whole: those that **Draft tests for the rest** is for. */
export const linesToDraft = (lines: readonly LineTests[]): LineTests[] => lines.filter((line) => line.state === 'none' && line.text !== null && (!held(line) || line.tried?.part === true))

/** Letters of a line in the request: the agent reads the item itself. */
const LINE_CHARS = 160

/** The question to the agent for a draft of each line; a person reads and sends it. As many lines as one proposal takes. */
export function draftRequest(item: Pick<WorkItemDetail, 'key' | 'title'>, lines: readonly LineTests[], t: T): string {
  const named = lines.slice(0, AGENT_CHAT_LIMITS.testCasesPerProposal).map(({ criterion, text }) => {
    const words = (text ?? '').replace(/\s+/g, ' ').trim()
    const cut = [...words].length > LINE_CHARS ? `${[...words].slice(0, LINE_CHARS - 1).join('').trimEnd()}…` : words
    return `- ${criterion === null ? cut : `${criterion}: ${cut}`}`
  })
  return `${t('specs.workItems.lines.draftRequest', { count: named.length, key: item.key, title: item.title })}\n${named.join('\n')}`
}

/** A line that is named before the item is set to Done, and why. */
export interface OpenLine {
  text: string
  /** `wrong`: it did not hold when Cowork tried it. */
  why: 'none' | 'failed' | 'wrong'
}

/** The lines that no test and no run checked and that nobody ticked, and those with a failed test or that did not hold, ticked or not. */
export function openLinesOf(lines: readonly LineTests[]): OpenLine[] {
  return lines.flatMap((line) => {
    const isUnchecked = (line.state === 'none' || line.state === 'draft') && !line.ticked && line.text !== null && !held(line)
    const why = line.state === 'failed' ? 'failed' : line.tried?.result === 'does_not_hold' ? 'wrong' : isUnchecked ? 'none' : null
    return why ? [{ text: line.text ?? line.criterion ?? '', why }] : []
  })
}
