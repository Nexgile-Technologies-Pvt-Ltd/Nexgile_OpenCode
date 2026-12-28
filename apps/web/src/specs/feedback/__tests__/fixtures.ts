/**
 * SAG-05's web test data: feedback items, themes, proposals and Suggest themes jobs as the platform client returns them,
 * a client that answers each route from a queue, and timers run by hand.
 */
import type { AgentJob, FeedbackAlarm, FeedbackItem, FeedbackSummary, Theme, ThemeDetail, ThemeOften, ThemeProposal } from '@nexgile/platform-client'

export const ORG = '01a2273d-97a2-7000-9e62-0000000000f1'
export const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
export const T0 = '2026-12-02T10:00:00.000Z'

export const uuid = (prefix: string, n: number) => `01a2273d-97a2-7000-${prefix}-${String(n).padStart(12, '0')}`

export function job(n: number, o: Partial<AgentJob> = {}): AgentJob {
  return {
    id: uuid('9e62', n),
    projectId: PROJECT,
    specId: null,
    documentId: null,
    kind: 'group_feedback',
    target: null,
    source: 'person',
    requestedBy: 'u1',
    requestedByName: 'Ann Owner',
    automationId: null,
    status: 'queued',
    instruction: null,
    hasSelection: false,
    model: null,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
    maxCostUsd: 1,
    suggestionCount: 0,
    guessCount: 0,
    skippedCount: 0,
    errorCode: null,
    errorDetail: null,
    createdAt: `2026-12-02T10:00:${String(n).padStart(2, '0')}.000Z`,
    startedAt: null,
    finishedAt: null,
    ...o,
  } as AgentJob
}

/** A theme nobody looked at yet (FDB-1). */
export const NO_LOOK: ThemeDetail['look'] = { verdict: null, pending: false, problem: null }
export const NOT_LIVE: ThemeDetail['live'] = { now: null, back: null, told: null, tell: null }

/** The last eight weeks up to `T0`, with these numbers of people in them (the oldest week first; FDB-2). */
export function often(people: number, weeks: readonly number[] = []): ThemeOften {
  const WEEK = 7 * 86_400_000
  const all = [...Array<number>(8 - weeks.length).fill(0), ...weeks]
  return {
    people,
    reports: all.reduce((a, b) => a + b, 0),
    weeks: all.map((n, i) => ({ from: new Date(Date.parse(T0) - (8 - i) * WEEK).toISOString(), to: new Date(Date.parse(T0) - (7 - i) * WEEK).toISOString(), people: n, reports: n })),
  }
}

/** A theme nobody decided about yet, and that nothing covers (FDB-2). */
export const NO_ANSWER: ThemeDetail['next'] = { current: null, workItem: null, fix: 'may', often: often(0) }

/** A theme whose work is in no release, and that nobody called live (FDB-3). */
export const NOT_LIVE: ThemeDetail['live'] = { now: null, back: null, told: null, tell: null }

export function theme(n: number, o: Partial<Theme> = {}): Theme {
  return {
    id: uuid('7e00', n),
    projectId: PROJECT,
    key: `THM-${n}`,
    number: n,
    title: `Theme ${n}`,
    description: null,
    status: 'open',
    type: null,
    priority: 'none',
    feature: null,
    assignee: null,
    labels: [],
    hasBrief: false,
    counts: { total: 0, new: 0, triaged: 0, planned: 0, done: 0, declined: 0, duplicate: 0 },
    quoteCount: 0,
    caseState: null,
    verdict: null,
    people: 0,
    peopleThisWeek: 0,
    alarms: null,
    cover: null,
    answered: null,
    createdAt: T0,
    updatedAt: T0,
    ...o,
  } as Theme
}

export function proposal(n: number, o: Partial<ThemeProposal> = {}): ThemeProposal {
  return {
    id: uuid('5050', n),
    jobId: job(1).id,
    projectId: PROJECT,
    item: { id: uuid('fb00', n), key: `FB-${n}`, title: `Item ${n}`, status: 'new' },
    theme: null,
    newTheme: null,
    state: 'open',
    decidedBy: null,
    decidedAt: null,
    createdAt: T0,
    ...o,
  }
}

export function summary(n: number, o: Partial<FeedbackSummary> = {}): FeedbackSummary {
  return {
    id: uuid('fb00', n),
    key: `FB-${n}`,
    number: n,
    projectId: PROJECT,
    title: `Item ${n}`,
    source: 'web_form',
    status: 'new',
    theme: null,
    kind: null,
    alarm: null,
    times: 1,
    lastAt: T0,
    createdAt: T0,
    updatedAt: T0,
    ...o,
  } as FeedbackSummary
}

export function item(n: number, o: Partial<FeedbackItem> = {}): FeedbackItem {
  return {
    ...summary(n),
    body: `Body of item ${n}`,
    submitter: { kind: 'external', name: null, email: null },
    metadata: {},
    duplicateOf: null,
    attachments: [],
    links: [],
    quotes: [],
    application: null,
    ...o,
  } as unknown as FeedbackItem
}

/** An alarm of twelve minutes ago that came 38 times (BTN-4). */
export const alarmOf = (o: Partial<FeedbackAlarm> = {}): FeedbackAlarm => ({
  tool: 'alertmanager',
  state: 'firing',
  service: 'payment-service',
  environment: 'production',
  severity: 'critical',
  text: null,
  link: 'https://alerts.example/graph',
  beganAt: '2026-12-02T09:48:00.000Z',
  resolvedAt: null,
  lastHour: [0, 0, 0, 0, 0, 0, 0, 0, 0, 20, 12, 6],
  follows: null,
  parts: [],
  merges: null,
  many: null,
  ...o,
})

export const alarmItem = (n: number, o: Partial<FeedbackItem> = {}, alarm: Partial<FeedbackAlarm> = {}): FeedbackItem =>
  item(n, { source: 'alarm', title: 'Payment service: 38 timeouts in 10 minutes', submitter: { kind: 'monitoring', tool: alarm.tool ?? 'alertmanager' }, times: 38, alarm: alarmOf(alarm), ...o })

export interface Call {
  id: string
  input: Record<string, unknown>
  opts?: { idempotencyKey?: string }
}

/** A client that answers each route from a queue of answers (a function may throw), and records each call. */
export function scripted(answers: Record<string, Array<unknown | (() => unknown)>>) {
  const calls: Call[] = []
  const client = {
    async call(id: string, input: Record<string, unknown>, opts?: { idempotencyKey?: string }) {
      calls.push({ id, input, ...(opts ? { opts } : {}) })
      const next = answers[id]?.shift()
      if (next === undefined) throw Object.assign(new Error(`no answer scripted for ${id}`), { code: 'internal', status: 500 })
      return typeof next === 'function' ? (next as () => unknown)() : next
    },
  }
  return { client: client as never, calls }
}

export const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

/** Timers run by hand. */
export function clock() {
  const timers: Array<{ fn: () => void; ms: number; id: number }> = []
  let ids = 0
  return {
    timers,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++ids
      timers.push({ fn, ms, id })
      return id
    },
    clearTimer: (id: unknown) => {
      const at = timers.findIndex((t) => t.id === id)
      if (at >= 0) timers.splice(at, 1)
    },
    async tick() {
      const next = timers.shift()
      if (!next) throw new Error('no timer')
      next.fn()
      await flush()
      return next.ms
    },
  }
}

export const refused = (code: string, status: number, details?: unknown) => () => {
  throw Object.assign(new Error(code), { code, status, details })
}
