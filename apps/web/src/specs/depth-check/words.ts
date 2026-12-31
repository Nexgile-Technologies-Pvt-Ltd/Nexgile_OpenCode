/**
 * DPH-5: what the check of depth says of itself (docs/specs/checks.md#is-it-complete): in one line under the answer whose pages it reads, and beside a
 * page. A second agent looks at the requirements that the first one wrote, adds what is missing, and asks people the rest.
 */
import type { AgentChatMessage, AgentChatProposal, DepthCheck, DepthCheckReason } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { costWords } from '../agent/model'
import type { RequirementCases } from '../depth/model'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export const isAtWork = ({ state }: Pick<DepthCheck, 'state'>): boolean => state === 'waiting' || state === 'working'
const counted = (count: number) => ({ count, number: formatNumber(count) })

const STATES: Readonly<Record<Exclude<DepthCheck['state'], 'failed'>, string>> = {
  waiting: 'specs.depthCheck.waiting', working: 'specs.depthCheck.working', done: 'specs.depthCheck.done', stopped: 'specs.depthCheck.stopped',
}
const ENDED: Readonly<Record<DepthCheckReason, string>> = {
  cost_limit: 'specs.depthCheck.ended.cost_limit', daily_limit: 'specs.depthCheck.ended.daily_limit', no_ai_connection: 'specs.depthCheck.ended.no_ai_connection',
  runner_unavailable: 'specs.depthCheck.ended.runner_unavailable', timeout: 'specs.depthCheck.ended.timeout', not_answered: 'specs.depthCheck.ended.not_answered',
  turned_off: 'specs.depthCheck.ended.turned_off', gone: 'specs.depthCheck.ended.gone', error: 'specs.depthCheck.ended.error',
}

/** Where it is, or why it ended before it was through. */
export const headWords = (check: DepthCheck, t: Translate): string =>
  check.state === 'failed' ? t(ENDED[check.reason ?? 'error']) : t(STATES[check.state], counted(check.requirements))

/** What came of it, one sentence for each kind; and that the page is as it was, for one that ended early. */
export function foundWords(check: DepthCheck, t: Translate): string[] {
  const asked = check.questions + check.told
  const words = [
    check.added > 0 && t('specs.depthCheck.found.added', counted(check.added)),
    check.changed > 0 && t('specs.depthCheck.found.changed', counted(check.changed)),
    asked > 0 && t('specs.depthCheck.found.questions', counted(asked)),
    check.missing > 0 && t('specs.depthCheck.found.missing', counted(check.missing)),
    check.notLooked > 0 && !isAtWork(check) && t('specs.depthCheck.found.notLooked', counted(check.notLooked)),
  ].filter((one) => one !== false)
  if (check.state === 'done' && words.length === 0) return [t('specs.depthCheck.found.nothing')]
  if ((check.state === 'stopped' || check.state === 'failed') && check.reason !== 'gone') words.push(t('specs.depthCheck.found.stays'))
  return words
}

export const costOf = (check: DepthCheck, t: Translate, locale: string): string | null => (check.costUsd ? t('specs.depthCheck.cost', { cost: costWords(check.costUsd, locale) }) : null)

const NO_WAY_ON: ReadonlySet<DepthCheckReason> = new Set(['turned_off', 'gone'])
/** Whether **Go on** can bring it further. */
export const mayGoOn = ({ state, reason, notLooked }: Pick<DepthCheck, 'state' | 'reason' | 'notLooked'>): boolean =>
  state === 'stopped' || (state === 'done' && notLooked > 0) || (state === 'failed' && !(reason !== null && NO_WAY_ON.has(reason)))

/** Whether this card becomes a page with requirements, which a second agent looks at. */
export const isLookedAt = (card: AgentChatProposal): boolean =>
  card.kind === 'document' && (card.documentType === 'feature' || (card.documentType === 'spec' && card.specType !== 'bugfix' && card.flow !== 'design-first'))

/** After an answer ended its check begins within seconds; for so long the chat looks for it. */
const BEGINS_WITHIN_MS = 60_000

export interface WantedLook {
  messageId: string
  /** The check at work; null: it is not known yet whether one begins. */
  checkId: string | null
}

/** What the chat waits for: the newest answer whose check is at work, or whose check is about to begin. */
export function wantedLook(messages: ReadonlyArray<Pick<AgentChatMessage, 'id' | 'role' | 'status' | 'depth' | 'proposals' | 'finishedAt'>>, now: number): WantedLook | null {
  const at = messages.findLast((m) => m.depth && isAtWork(m.depth))
  if (at) return { messageId: at.id, checkId: at.depth!.id }
  const last = messages.findLast((m) => m.role === 'agent')
  if (!last || last.depth || last.status === 'streaming' || !last.finishedAt || now - Date.parse(last.finishedAt) > BEGINS_WITHIN_MS) return null
  return last.proposals.some(isLookedAt) ? { messageId: last.id, checkId: null } : null
}

export interface CaseOnPage {
  id: string
  name: string
  /** `answered` of `of` requirements for which the case comes up; `asked`: those where a person was asked. */
  answered: number
  asked: number
  of: number
}

export interface PageLook {
  cases: CaseOnPage[]
  /** Cases that nothing answers and nobody was asked about; and those that nobody looked at. */
  gaps: number
  unchecked: number
}

/** The cases of a page added up, in the order of the project's list. One that comes up nowhere on it is left out. */
export function lookAtPage(requirements: ReadonlyArray<Pick<RequirementCases, 'cases'>>): PageLook {
  const cases = new Map<string, CaseOnPage>()
  let gaps = 0
  let unchecked = 0
  for (const requirement of requirements) {
    for (const { id, name, state } of requirement.cases) {
      const one = cases.get(id) ?? { id, name, answered: 0, asked: 0, of: 0 }
      cases.set(id, one)
      if (state === 'unchecked') unchecked++
      if (state === 'missing') gaps++
      if (state === 'unchecked' || state === 'not_needed') continue
      one.of++
      if (state === 'answered') one.answered++
      if (state === 'question') one.asked++
    }
  }
  return { cases: [...cases.values()].filter((one) => one.of > 0), gaps, unchecked }
}

/** So many lines the card has at first. */
export const LINES_AT_FIRST = 6
/** Those with something open first go in, then the others; they stand in the order of the list. */
export function linesAtFirst(cases: readonly CaseOnPage[]): readonly CaseOnPage[] {
  if (cases.length <= LINES_AT_FIRST) return cases
  const shown = new Set([...cases.filter((one) => one.answered < one.of), ...cases.filter((one) => one.answered === one.of)].slice(0, LINES_AT_FIRST))
  return cases.filter((one) => shown.has(one))
}
