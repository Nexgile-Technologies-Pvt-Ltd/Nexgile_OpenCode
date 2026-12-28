/**
 * Cloud runs as the platform answers them, for the tests of their screens (CWK-2): no workspace and no model, so a run of three hours, one
 * whose limit is spent and one whose Git host refused the branch are looked at in a second. That the platform answers so is
 * tested by `apps/platform-api/test/handoff-steps.integration.ts`, and with a real workspace by `../specs-run-in-cloud.e2e.ts`.
 */
import type { Page, Route } from '@playwright/test'
import type { CloudRun, CloudRunLeft, CloudRunStep, CloudRunStepName, CloudRunStepState, CloudRunTry, CloudRunTryLine, LabelStart } from '@nexgile/platform-client'

export const PULL_REQUEST = 'https://github.com/acme-dev/shop/pull/219'
/** `minutes` ago, by the clock of this machine (the platform's too, on the local stack). */
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

export function runStep(step: CloudRunStepName, state: CloudRunStepState, more: Partial<CloudRunStep> = {}): CloudRunStep {
  const hasBegun = state !== 'waits' && state !== 'not_possible'
  return { round: 1, step, state, reason: null, startedAt: hasBegun ? ago(18) : null, endedAt: hasBegun && state !== 'running' ? ago(5) : null, activeSince: null, seconds: 0, summary: null, numbers: {}, costUsd: null, ...more }
}

const plan = runStep('plan', 'done', { seconds: 240, numbers: { readers: 2, requirements: 1, designs: 1, meetings: 1, filesRead: 38 }, summary: 'The basket is saved for thirty days today. Sixty days need no new table.' })
const built = runStep('build', 'done', { seconds: 720, numbers: { files: 6, added: 180, removed: 32 } })

/** 18 minutes in, at its tests: the picture of the task. */
export const AT_TESTS = [plan, built, runStep('tests', 'running', { seconds: 120, numbers: { passed: 14, total: 22 } }), runStep('pull_request', 'waits')]
export const ALL_DONE = [plan, built, runStep('tests', 'done', { seconds: 360, numbers: { passed: 22, failed: 0, total: 22, newTests: 5 } }), runStep('pull_request', 'done', { seconds: 30 })]
export { plan as PLANNED, built as BUILT }

const LINES = ['Every item of both baskets is there', 'The higher number wins', 'A failed merge keeps this basket']
const SEEN = ['Signed in on a second device: the jacket and the lamp of the first one were in the basket.', 'Two socks here and one there became two.', 'Without a connection the basket stayed as it was.']
export const triedLine = (n: number, result: CloudRunTryLine['result'] = 'holds', more: Partial<CloudRunTryLine> = {}): CloudRunTryLine => ({ line: n, text: LINES[n - 1]!, result, sentence: SEEN[n - 1]!, second: [14, 38, 55][n - 1]!, ...more })
/** CWK-4: how the change was tried out, with the three lines of its picture. */
export const triedOut = (more: Partial<CloudRunTry> = {}): CloudRunTry => ({ round: 1, time: 1, state: 'tried', kind: 'web', why: null, lines: [triedLine(1), triedLine(2), triedLine(3)], extras: [], phone: true, refused: [], recordingSeconds: 72, at: ago(6), ...more })
/** The steps of a run in a workspace that tries out; `tried`: how that step stands. */
export const withTry = (tried: Partial<CloudRunStep> = {}): CloudRunStep[] => [...ALL_DONE.slice(0, 3), runStep('try', 'done', { seconds: 420, numbers: { lines: 3, held: 3, findings: 0 }, summary: 'Signed in on two devices.', ...tried }), ALL_DONE[3]!]

/** CWK-3: the step of the second agent, after two rounds, as in its picture; and the same steps with it after the build. */
export const checkedStep = (more: Partial<CloudRunStep> = {}): CloudRunStep =>
  runStep('check', 'done', { seconds: 300, numbers: { rounds: 2, findings: 1, left: 0, files: 6, filesRead: 6 }, summary: 'Found that a failed merge emptied the basket. The builder fixed it, then nothing was found.', ...more })
export const withCheck = (steps: readonly CloudRunStep[], check = checkedStep()): CloudRunStep[] => steps.flatMap((step) => (step.step === 'build' ? [step, check] : [step]))
/** What its checks left for the person. */
export const leftOver = (more: Partial<CloudRunLeft> = {}): CloudRunLeft => ({ at: ago(5), lines: [{ weight: 'note', place: 'src/basket/Note.tsx:12', text: 'The text of the note beside a lamp that is no longer sold.' }], ...more })

export interface RunPlace {
  orgSlug: string
  projectId: string
  itemKey: string
  /** Who started it. */
  userId: string
}

export function cloudRunAnswer(at: RunPlace, more: Partial<CloudRun> = {}): CloudRun {
  return {
    id: '01a2bb6e-0000-7000-8000-00000000cc01',
    workItemId: '01a2bb6e-0000-7000-8000-00000000dd01',
    itemKey: at.itemKey,
    taskTitle: null,
    story: null,
    itemKeys: [at.itemKey],
    waitsFor: [],
    heldBy: null,
    projectId: at.projectId,
    workspaceId: '01a2bb6e-0000-7000-8000-00000000aa01',
    workspaceName: 'Shop box',
    mayOpen: true,
    repositoryId: '01a2bb6e-0000-7000-8000-00000000bb01',
    repository: 'acme-dev/shop',
    baseBranch: null,
    requestedBy: at.userId,
    requestedByName: 'Olivia Owner',
    source: 'person',
    automationRunId: null,
    budgetUsd: 5,
    mode: 'code',
    status: 'running',
    statusSync: 'on',
    threadState: 'working',
    threadId: 'thread-1',
    runnerProjectId: 'proj-1',
    branch: 'nexgile/thread-1/keep-the-basket',
    prUrl: null,
    spentUsd: 1.4,
    seesCosts: true,
    startedByLabel: null,
    round: 1,
    steps: AT_TESTS,
    tries: [],
    left: null,
    changes: [],
    mayAskForChange: false,
    errorCode: null,
    errorMessage: null,
    createdAt: ago(20),
    startedAt: ago(18),
    finishedAt: null,
    updatedAt: ago(1),
    ...more,
  } as CloudRun
}

export const readyRun = (at: RunPlace, more: Partial<CloudRun> = {}) =>
  cloudRunAnswer(at, { status: 'finished', threadState: 'finished', steps: ALL_DONE, prUrl: PULL_REQUEST, finishedAt: ago(5), spentUsd: 2.9, mayAskForChange: true, ...more })

export interface RunAnswers {
  /** What the platform has now, newest first. */
  runs: CloudRun[]
  /** What came of the last label that asked for the agent (CWK-6). */
  labelStart: LabelStart | null
  /** Each request that changed something: `stop`, or the words of a change with its key. */
  asked: Array<{ what: 'stop' } | { what: 'change'; text: string; key: string | null }>
  /** Answers a request itself when it returns true. */
  instead?: (route: Route, what: 'read' | 'stop' | 'change') => Promise<boolean>
}

/** Answers the page's questions about cloud runs from `runs`, which a test changes as it likes. */
export async function answerCloudRuns(page: Page, runs: CloudRun[]): Promise<RunAnswers> {
  const state: RunAnswers = { runs, labelStart: null, asked: [] }
  await page.route(/\/api\/v1\/orgs\/[^/]+\/(work-items\/[^/]+\/cloud-runs|cloud-runs\/[^/]+(\/(stop|changes))?)(\?|$)/, async (route) => {
    const request = route.request()
    const { pathname } = new URL(request.url())
    const what = pathname.endsWith('/stop') ? 'stop' : pathname.endsWith('/changes') ? 'change' : 'read'
    if (what === 'stop') state.asked.push({ what })
    if (what === 'change') state.asked.push({ what, text: (request.postDataJSON() as { text: string }).text, key: request.headers()['idempotency-key'] ?? null })
    if (await state.instead?.(route, what)) return
    if (pathname.includes('/work-items/')) return route.fulfill({ json: { runs: state.runs, labelStart: state.labelStart } })
    const id = pathname.split('/cloud-runs/')[1]!.split('/')[0]
    const run = state.runs.find((r) => r.id === id)
    if (!run) return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'Not found.' } } })
    await route.fulfill({ status: what === 'change' ? 202 : 200, json: { run } })
  })
  return state
}
