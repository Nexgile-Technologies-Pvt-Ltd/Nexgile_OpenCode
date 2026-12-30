/** RPO-7.3 test data: a run and its areas as the platform answers them. */
import type { RecoveryArea, RecoveryDocument, RecoveryRepository, RecoveryRun } from '@nexgile/platform-client'
import { EDDIE, OLIVIA, uid } from '../../parity/__tests__/fixtures'

export const AT = '2026-12-22T09:00:00.000Z'
export const RUN = uid(1)
export const SHOP = { id: uid(50), fullName: 'acme/shop' }
export const BANK = { id: uid(51), fullName: 'acme/bank' }

export const area = (n: number, over: Partial<RecoveryArea> = {}): RecoveryArea => ({
  id: uid(100 + n),
  position: n,
  repository: SHOP,
  name: `src/area${n}`,
  paths: [{ path: `src/area${n}/`, files: 20 }],
  files: 20,
  state: 'waiting',
  reason: null,
  costUsd: 0,
  tries: 0,
  lastError: null,
  documents: 0,
  created: 0,
  questions: 0,
  chatId: null,
  chatOf: null,
  commitSha: 'a'.repeat(40),
  changedFiles: null,
  startedAt: null,
  finishedAt: null,
  version: 1,
  ...over,
})
/** An area that ended, with two proposals in Eddie's chat. */
export const done = (n: number, over: Partial<RecoveryArea> = {}): RecoveryArea => area(n, { state: 'done', costUsd: 1.5, tries: 1, documents: 2, questions: 1, chatId: uid(300 + n), chatOf: EDDIE, startedAt: AT, finishedAt: AT, ...over })

export const repository = (over: Partial<RecoveryRepository> = {}): RecoveryRepository => ({ ...SHOP, commitSha: 'a'.repeat(40), files: 100, planned: 80, leftOut: [], truncated: false, error: null, ...over })

export const run = (over: Partial<RecoveryRun> = {}): RecoveryRun => ({
  id: RUN,
  state: 'running',
  pause: null,
  error: null,
  areas: { waiting: 2, running: 1, done: 3, failed: 0, left_out: 1 },
  files: 120,
  filesDone: 60,
  budgetUsd: 40,
  spentUsd: 4.5,
  createdBy: OLIVIA,
  startedBy: EDDIE,
  createdAt: AT,
  startedAt: AT,
  endedAt: null,
  filesPerArea: 100,
  withCovered: false,
  withUnused: false,
  withTests: false,
  repositories: [repository()],
  estimate: { lowUsd: 7, highUsd: 12.5, basis: 'measured', areas: 3 },
  timeLeft: { lowMinutes: 20, highMinutes: 45, areas: 3, dailyLimitUsd: null },
  room: null,
  noMachine: false,
  documents: 6,
  created: 2,
  questions: 3,
  toReview: { areas: 2, documents: 4 },
  merges: [],
  areasMark: '1',
  allowed: ['plan', 'pause', 'stop'],
  enabled: true,
  ...over,
})

export const document = (n: number, over: Partial<RecoveryDocument> = {}): RecoveryDocument => ({
  kind: 'feature',
  name: `feature-${n}`,
  title: `Feature ${n}`,
  parent: null,
  created: false,
  sameAs: null,
  rulesOpen: 0,
  chatId: uid(301),
  chatOf: EDDIE,
  messageId: uid(400),
  proposalId: `p${n}`,
  ...over,
})
