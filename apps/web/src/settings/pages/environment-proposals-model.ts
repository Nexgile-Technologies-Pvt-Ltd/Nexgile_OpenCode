/**
 * "Write it for me" on the page of environments (MCH-4, docs/cloud/environments.md#write-it-for-me), apart from React so that it can be tested alone:
 * what the agent does now or why it ended, in words, and the refusals of the routes.
 */
import { isActiveProposal, type EnvironmentProposalFailure, type EnvironmentProposalTry, type EnvironmentProposalView } from '@nexgile/platform-client'
import { detailNumber, detailString, reasonOf } from '../../shell/errors'
import { activeWords, environmentProblem, type EnvironmentProblemWords, type Tone } from './environments-model'

/** The one that the address names: a message about its end links to it. */
export const SHOW_PROPOSAL = 'proposal'

type Said = { key: string; values?: Record<string, string | number> }

/** "shop-demo · apps/shop": the repository as the table names it. */
export const proposalName = (p: Pick<EnvironmentProposalView, 'repository' | 'folder'>): string => p.repository.fullName + (p.folder ? ` · ${p.folder}` : '')

/** Its state in a few words. */
export function proposalState(p: Pick<EnvironmentProposalView, 'state' | 'stopping' | 'pullRequest'>): Said & { tone: Tone } {
  if (p.stopping) return { tone: 'busy', key: 'web.settings.environments.write.state.stopping' }
  if (p.state === 'writing') return { tone: 'busy', key: 'web.settings.environments.write.state.writing' }
  if (p.state === 'building') return { tone: 'busy', key: 'web.settings.environments.write.state.building' }
  if (p.state === 'opening') return { tone: 'busy', key: 'web.settings.environments.write.state.opening' }
  if (p.state === 'stopped') return { tone: 'quiet', key: 'web.settings.environments.write.state.stopped' }
  if (p.state === 'failed') return { tone: 'bad', key: 'web.settings.environments.write.state.failed' }
  if (p.pullRequest?.state === 'merged') return { tone: 'good', key: 'web.settings.environments.write.state.merged' }
  if (p.pullRequest?.state === 'closed') return { tone: 'quiet', key: 'web.settings.environments.write.state.closed' }
  return { tone: 'good', key: 'web.settings.environments.write.state.proposed' }
}

/** What happens now, or what came of it, in a sentence. `at`: a time in the person's words. A failure has its own words (`proposalFailure`). */
export function proposalSaid(p: Pick<EnvironmentProposalView, 'state' | 'stopping' | 'waitsUntil' | 'tries' | 'build' | 'pullRequest' | 'addedId'>, at: (iso: string) => string): Array<Said> {
  const said = (key: string, values?: Said['values']): Said[] => [{ key, ...(values ? { values } : {}) }]
  if (p.stopping) return said('web.settings.environments.write.now.stopping')
  if (p.waitsUntil && isActiveProposal(p.state)) return said('web.settings.environments.write.now.waits', { time: at(p.waitsUntil) })
  if (p.state === 'writing') return said(p.tries.length > 0 ? 'web.settings.environments.write.now.again' : 'web.settings.environments.write.now.writing')
  if (p.state === 'building') return [...said('web.settings.environments.write.now.building', { number: Math.max(1, p.tries.length) }), ...(p.build ? [activeWords(p.build)] : [])]
  if (p.state === 'opening') return said('web.settings.environments.write.now.opening')
  if (p.state === 'stopped') return said('web.settings.environments.wasStopped')
  if (p.state === 'failed') return []
  if (p.pullRequest?.state === 'closed') return said('web.settings.environments.write.now.closed')
  if (p.pullRequest?.state === 'merged') return said(p.addedId ? 'web.settings.environments.write.now.added' : 'web.settings.environments.write.now.merged')
  return said('web.settings.environments.write.now.proposed')
}

const FAILURES: Readonly<Record<EnvironmentProposalFailure, string>> = {
  no_model: 'web.settings.environments.write.failure.noModel',
  model: 'web.settings.environments.write.failure.model',
  budget: 'web.settings.environments.write.failure.budget',
  cost: 'web.settings.environments.write.failure.cost',
  answer: 'web.settings.environments.write.failure.answer',
  nothing: 'web.settings.environments.write.failure.nothing',
  hosts: 'web.settings.environments.write.failure.hosts',
  tries: 'web.settings.environments.write.failure.tries',
  build: 'web.settings.environments.write.failure.build',
  repository: 'web.settings.environments.write.failure.repository',
  pull_request: 'web.settings.environments.write.failure.pullRequest',
  internal: 'web.settings.environments.failure.internal',
}
export const proposalFailure = (failure: EnvironmentProposalFailure): string => FAILURES[failure]

const RESULTS: Readonly<Record<EnvironmentProposalTry['result'], { tone: Tone; key: string }>> = {
  building: { tone: 'busy', key: 'web.settings.environments.pill.building' },
  good: { tone: 'good', key: 'web.settings.environments.write.try.good' },
  failed: { tone: 'bad', key: 'web.settings.environments.pill.failed' },
  stopped: { tone: 'quiet', key: 'web.settings.environments.pill.stopped' },
}
export const tryResult = (result: EnvironmentProposalTry['result']): { tone: Tone; key: string } => RESULTS[result]

/** Another one for the same repository makes sense: nothing of this one is still to come, and it did not say that nothing is needed. */
export const mayTryAgain = (p: Pick<EnvironmentProposalView, 'state' | 'failure' | 'pullRequest' | 'repository'>): boolean =>
  !p.repository.removed && ((p.state === 'failed' && p.failure !== 'nothing') || p.state === 'stopped' || (p.state === 'proposed' && p.pullRequest?.state === 'closed'))

/** Which one stands open: the one of the address, else one that is worked on. The others are opened by a click. */
export const openProposal = (items: readonly EnvironmentProposalView[], asked: string | null): string | null => items.find(p => p.id === asked)?.id ?? (asked === null ? (items.find(p => isActiveProposal(p.state))?.id ?? null) : null)

const REASONS: Readonly<Record<string, string>> = {
  plain_server: 'web.settings.environments.write.problem.plainServer',
  host_off: 'web.settings.environments.write.problem.hostOff',
  own_machines_only: 'web.settings.environments.failure.own_machines_only',
  no_model: 'web.settings.environments.write.failure.noModel',
  already_writing: 'web.settings.environments.write.problem.alreadyWriting',
  too_many: 'web.settings.environments.write.problem.tooMany',
  too_many_today: 'web.settings.environments.write.problem.tooManyToday',
  over: 'web.settings.environments.write.problem.over',
  active: 'web.settings.environments.write.problem.active',
}

/** The words of a refusal. `there`: the one of the same repository that is worked on. */
export function proposalProblem(error: unknown): EnvironmentProblemWords {
  const reason = reasonOf(error)
  if (!reason || !Object.hasOwn(REASONS, reason)) return environmentProblem(error)
  const there = detailString(error, 'proposalId')
  const max = detailNumber(error, 'max')
  return { key: REASONS[reason]!, ...(max === undefined ? {} : { values: { count: max } }), ...(there ? { there } : {}) }
}
