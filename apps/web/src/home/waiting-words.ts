/**
 * What the first page says of something that waits for the person: whose product it is, the question in one line, what
 * helps to decide, and the page where it is done. Without React, so that a test reads every kind.
 */
import type { OrgHomeWaitingEntry, SpecPhase } from '@nexgile/platform-client'
import { routes } from '@nexgile/app-ui/shared/routes'
import { workspacePath } from '../cloud/agents/agents-model'
import { formatDay, formatDollars, formatRelative } from '../format'
import { automationRunPath, isDocumentKind, ownDocPath, projectPath, specPath } from '../specs/paths'
import { studioProjectPath } from '../studio/paths'
import type { HomeProduct } from './suggest-product'

export interface Words {
  key: string
  values?: Record<string, string | number>
}

export interface WaitingWords {
  /** `people`: of no product, but of the organisation itself. */
  product: HomeProduct | 'people'
  title: Words
  /** `good` and `bad`: a check that passed, and one that did not. */
  lines: (Words & { mark?: 'good' | 'bad' })[]
  action: Words & { href: string; external?: true }
}

export const ANSWERS_ON: ReadonlyMap<string, string> = new Map([
  ['requirements', 'web.home.waiting.comments.requirements'],
  ['bugfix', 'web.home.waiting.comments.bugfix'],
  ['design', 'web.home.waiting.comments.design'],
  ['tasks', 'web.home.waiting.comments.tasks'],
])
const PHASE_TITLES: Readonly<Record<SpecPhase, string>> = {
  requirements: 'web.home.waiting.approval.requirements',
  bugfix: 'web.home.waiting.approval.bugfix',
  design: 'web.home.waiting.approval.design',
  tasks: 'web.home.waiting.approval.tasks',
}

const CHECKS = {
  passing: { key: 'web.home.waiting.pull.passing', mark: 'good' },
  failing: { key: 'web.home.waiting.pull.failing', mark: 'bad' },
  pending: { key: 'web.home.waiting.pull.pending' },
  none: { key: 'web.home.waiting.pull.none' },
} as const
const REVIEWS = {
  approved: { key: 'web.home.waiting.pull.approved', mark: 'good' },
  changes_requested: { key: 'web.home.waiting.pull.changes', mark: 'bad' },
  review_required: { key: 'web.home.waiting.pull.review' },
  none: null,
} as const

/** The chat in the workspace it belongs to; with a thread, that thread is open beside its project's chat. */
export function chatPath(orgSlug: string, chat: { workspaceId: string; runnerProjectId: string | null; threadId?: string | null; sessionId?: string | null }): string {
  const path = workspacePath(orgSlug, chat.workspaceId)
  if (chat.sessionId) return `${path}?route=${encodeURIComponent(routes.view.allSessions(chat.sessionId))}`
  if (!chat.runnerProjectId) return path
  return `${path}?route=${encodeURIComponent(`projects/project/${chat.runnerProjectId}`)}${chat.threadId ? `&thread=${encodeURIComponent(chat.threadId)}` : ''}`
}

export function waitingWords(entry: OrgHomeWaitingEntry, orgSlug: string, now: number): WaitingWords {
  const when = formatRelative(entry.at, now)
  switch (entry.kind) {
    case 'approval':
      return {
        product: 'specs',
        title: { key: PHASE_TITLES[entry.phase], values: { name: entry.specName } },
        lines: [
          entry.askedBy ? { key: 'web.home.waiting.askedBy', values: { person: entry.askedBy, when } } : { key: 'web.home.waiting.asked', values: { when } },
          ...(entry.standsInFor ? [{ key: 'web.home.waiting.standsIn', values: { person: entry.standsInFor } }] : []),
          { key: 'web.home.waiting.place', values: { place: entry.projectName } },
        ],
        action: { key: 'web.home.waiting.approval.action', href: specPath(orgSlug, entry.projectKey, entry.specSlug, entry.phase) },
      }
    case 'release':
      return {
        product: 'studio',
        title: { key: entry.step === 'approve' ? 'web.home.waiting.release.approve' : 'web.home.waiting.release.sign', values: { name: entry.name } },
        lines: [
          entry.askedBy && entry.step === 'approve' ? { key: 'web.home.waiting.askedBy', values: { person: entry.askedBy, when } } : { key: 'web.home.waiting.since', values: { when } },
          { key: 'web.home.waiting.release.version', values: { version: entry.version } },
        ],
        action: { key: entry.step === 'approve' ? 'web.home.waiting.release.look' : 'web.home.waiting.release.signAction', href: studioProjectPath(orgSlug, entry.studioProjectId, 'releases', { release: entry.releaseId }) },
      }
    case 'run':
      return {
        product: 'agents',
        title: { key: 'web.home.waiting.run.title', values: { title: entry.title } },
        lines: [{ key: 'web.home.waiting.run.stopped', values: { when } }, { key: 'web.home.waiting.place', values: { place: entry.projectName } }],
        action: { key: 'web.home.waiting.answer', href: chatPath(orgSlug, entry) },
      }
    case 'chat':
      return {
        product: 'agents',
        title: entry.title ? { key: 'web.home.waiting.chat.title', values: { title: entry.title } } : { key: 'web.home.waiting.chat.untitled' },
        lines: [{ key: 'web.home.waiting.run.stopped', values: { when } }],
        action: { key: 'web.home.waiting.answer', href: chatPath(orgSlug, entry) },
      }
    case 'pull_request': {
      const review = REVIEWS[entry.review ?? 'none']
      return {
        product: 'agents',
        title: { key: 'web.home.waiting.pull.title', values: { title: entry.title } },
        lines: [CHECKS[entry.checks ?? 'none'], ...(review ? [review] : []), { key: 'web.home.waiting.pull.finished', values: { place: entry.projectName, when } }],
        action: { key: 'web.home.waiting.pull.action', href: entry.url, external: true },
      }
    }
    case 'questions':
      return {
        product: 'specs',
        title: { key: 'web.home.waiting.questions.title', values: { title: entry.title } },
        lines: [{ key: 'web.home.waiting.questions.count', values: { count: entry.waiting } }, { key: 'web.home.waiting.questions.due', values: { date: formatDay(entry.dueOn) } }],
        action: { key: 'web.home.waiting.answer', href: `/answer/${encodeURIComponent(orgSlug)}/${entry.setId}` },
      }
    case 'automation':
      return {
        product: 'specs',
        title: { key: 'web.home.waiting.automation.title', values: { name: entry.name } },
        lines: [{ key: 'web.home.waiting.automation.tool', values: { tool: entry.tool } }, { key: 'web.home.waiting.automation.until', values: { when: formatRelative(entry.expiresAt, now) } }],
        action: { key: 'web.home.waiting.automation.action', href: automationRunPath(orgSlug, entry.projectKey, entry.runId) },
      }
    case 'join_requests':
      return {
        product: 'people',
        title: { key: entry.people > 1 ? 'web.home.waiting.join.many' : 'web.home.waiting.join.one', values: { name: entry.name ?? entry.email, count: entry.people - 1 } },
        lines: [{ key: 'web.home.waiting.since', values: { when } }, { key: 'web.home.waiting.join.domain' }],
        action: { key: 'web.home.waiting.join.action', href: `/o/${encodeURIComponent(orgSlug)}/settings/members` },
      }
    case 'role_requests':
      return {
        product: 'people',
        title: { key: entry.people > 1 ? 'web.home.waiting.role.many' : 'web.home.waiting.role.one', values: { name: entry.name ?? entry.email, count: entry.people - 1 } },
        lines: [{ key: 'web.home.waiting.since', values: { when } }, { key: 'web.home.waiting.role.now' }],
        action: { key: 'web.home.waiting.join.action', href: `/o/${encodeURIComponent(orgSlug)}/settings/members` },
      }
    case 'budget_requests':
      return {
        product: 'people',
        title: entry.name === null
          ? { key: 'web.home.waiting.budget.somebody', values: { amount: formatDollars(entry.amountUsd) } }
          : { key: 'web.home.waiting.budget.one', values: { name: entry.name, amount: formatDollars(entry.amountUsd) } },
        lines: [{ key: 'web.home.waiting.since', values: { when } }, entry.requests > 1 ? { key: 'web.home.waiting.budget.more', values: { count: entry.requests - 1 } } : { key: 'web.home.waiting.budget.wait' }],
        action: { key: 'web.home.waiting.budget.action', href: `/account/usage?space=${encodeURIComponent(orgSlug)}` },
      }
    case 'comments': {
      const { specSlug, documentKind: kind, documentName, projectKey, threadId } = entry
      const href = specSlug !== null
        ? specPath(orgSlug, projectKey, specSlug, isDocumentKind(kind) ? kind : null, threadId)
        : documentName !== null ? ownDocPath(orgSlug, projectKey, { kind, name: documentName }, threadId) : projectPath(orgSlug, projectKey)
      return {
        product: 'specs',
        // a spec has several documents of one name: two cards with the same title do not say which is which
        title: { key: (specSlug !== null && ANSWERS_ON.get(kind)) || 'web.home.waiting.comments.title', values: { title: entry.title } },
        lines: [{ key: 'web.home.waiting.comments.count', values: { count: entry.threads } }, { key: 'web.home.waiting.place', values: { place: entry.projectName } }],
        action: { key: 'web.home.waiting.comments.action', href },
      }
    }
  }
}
