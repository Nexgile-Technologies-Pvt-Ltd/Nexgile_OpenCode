/** What the platform answers for the first page, one entry of every kind. Each fixture is read by the route's own schema. */
import { OrgHomeResponse, OrgSetupResponse, type OrgHome, type OrgHomeWaitingEntry, type OrgSetup } from '@nexgile/platform-client'

export const NOW = Date.parse('2026-12-27T10:00:00.000Z')
export const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
export const id = (n: number): string => `0197a000-0000-7000-8000-${String(n).padStart(12, '0')}`

const PROJECT = { projectKey: 'CHK', projectName: 'Checkout revamp' }
const SPEC = { ...PROJECT, specSlug: 'loyalty', specName: 'Loyalty points' }
const CHAT = { workspaceId: id(9), runnerProjectId: 'p1', threadId: 't1' }

export const WAITING: Readonly<Record<OrgHomeWaitingEntry['kind'], OrgHomeWaitingEntry>> = {
  approval: { kind: 'approval', at: ago(130), ...SPEC, phase: 'design', askedBy: 'Marco Ruiz', standsInFor: null },
  release: { kind: 'release', at: ago(60), step: 'approve', studioProjectId: id(5), releaseId: id(6), name: 'Refund a customer', version: '1.2.0', askedBy: 'Lena Fischer' },
  pull_request: { kind: 'pull_request', at: ago(20), runId: id(7), title: 'The basket stays', itemKey: 'CHK-12', ...PROJECT, url: 'https://github.com/acme/shop/pull/1', checks: 'passing', review: 'approved' },
  run: { kind: 'run', at: ago(5), runId: id(8), title: 'Add an older basket', itemKey: 'CHK-13', ...PROJECT, ...CHAT },
  chat: { kind: 'chat', at: ago(15), title: 'Compare supplier contracts', ...CHAT },
  questions: { kind: 'questions', at: ago(500), ...PROJECT, setId: id(10), title: 'Delivery times', waiting: 3, dueOn: '2027-01-08' },
  automation: { kind: 'automation', at: ago(3), ...PROJECT, automationId: id(14), runId: id(15), name: 'Nightly check', tool: 'http_request', expiresAt: ago(-60) },
  join_requests: { kind: 'join_requests', at: ago(1440), people: 3, name: 'Priya Rao', email: 'priya@acme.test' },
  budget_requests: { kind: 'budget_requests', at: ago(1440), requests: 1, name: 'Mia Member', amountUsd: 20 },
  role_requests: { kind: 'role_requests', at: ago(1440), people: 1, name: 'Victor Viewer', email: 'viewer@acme.test' },
  comments: { kind: 'comments', at: ago(700), ...PROJECT, specSlug: 'loyalty', documentKind: 'design', documentName: null, title: 'Loyalty points', threads: 2, threadId: id(11) },
}

const EMPTY: OrgHome = { waiting: [], waitingTotal: 0, running: [], recent: [], today: [], facts: { aiModel: 'own', repositories: 12, taskLimitUsd: 5, withoutPrice: false, helper: 'Marco Ruiz' } }

export const home = (part: Partial<OrgHome> = {}): OrgHome => OrgHomeResponse.parse({ ...EMPTY, ...part })

export const RUNNING: OrgHome['running'] = [
  { runId: id(12), title: 'Add an older basket', itemKey: 'CHK-13', ...PROJECT, startedBy: 'Olivia Owner', mine: true, status: 'running', startedAt: ago(12), spentUsd: 1.4, limitUsd: 5, withoutPrice: false, mayOpen: true, ...CHAT },
  { runId: id(13), title: 'Show the delivery date', itemKey: 'CHK-14', ...PROJECT, startedBy: 'Marco Ruiz', mine: false, status: 'queued', startedAt: ago(2), spentUsd: 0, limitUsd: 5, withoutPrice: false, mayOpen: false, ...CHAT },
]

export const RECENT: OrgHome['recent'] = [
  { kind: 'chat', at: ago(900), title: 'Compare supplier contracts', workspaceId: id(9), sessionId: 's 1', runnerProjectId: null },
  { kind: 'spec', at: ago(1200), ...SPEC, document: 'requirements' },
  { kind: 'agent', at: ago(3000), studioProjectId: id(5), name: 'Refund a customer' },
]

export const TODAY: OrgHome['today'] = [
  { kind: 'approved', at: ago(40), userId: id(21), person: 'Marco Ruiz', ...SPEC, phase: 'design' },
  { kind: 'started', at: ago(50), userId: id(24), person: 'Ana', ...SPEC },
  { kind: 'wrote', at: ago(60), userId: id(25), person: 'Bo Berg', ...SPEC },
  { kind: 'commented', at: ago(70), userId: id(26), person: 'Cem Can', ...SPEC },
  { kind: 'changed_agent', at: ago(140), userId: id(22), person: 'Lena Fischer', studioProjectId: id(5), name: 'Refund a customer' },
  { kind: 'joined', at: ago(300), userId: id(23), person: 'Jonas Thiel' },
]

export const setup = (part: Partial<OrgSetup> = {}): OrgSetup => OrgSetupResponse.parse({
  aiModel: 'none', people: { members: 1, invited: 0 }, signIn: 'off', git: { connections: 0, repositories: 0 }, limits: { policySaved: false, taskLimitUsd: 5, dayLimitUsd: 200, withoutPrice: false }, handovers: [], ...part,
})
