/** CWK-2 test data: a cloud run with steps, as the platform answers it. */
import type { CloudRun, CloudRunFilm, CloudRunFilmNote, CloudRunStep, CloudRunStepName, CloudRunStepState, CloudRunTry, CloudRunTryLine, LabelStart } from '@nexgile/platform-client'
import { ME } from '../../__tests__/fixtures'

export const NOW = Date.parse('2026-12-28T12:00:00.000Z')
export const RUN_ID = '00000000-0000-4000-8000-00000000cc01'
export const PR_URL = 'https://github.com/acme-dev/shop/pull/219'
export const before = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

export function step(name: CloudRunStepName, state: CloudRunStepState, overrides: Partial<CloudRunStep> = {}): CloudRunStep {
  const hasBegun = state !== 'waits' && state !== 'not_possible'
  return {
    round: 1,
    step: name,
    state,
    reason: null,
    startedAt: hasBegun ? before(18) : null,
    endedAt: hasBegun && state !== 'running' ? before(10) : null,
    activeSince: null,
    seconds: 0,
    summary: null,
    numbers: {},
    costUsd: null,
    models: [],
    ...overrides,
  }
}

/** A step that does not exist here yet: it is never shown. */
export const notSetUp = (name: CloudRunStepName, round = 1) => step(name, 'not_possible', { reason: 'not_set_up', round })

/** In the middle of its tests, after 18 minutes, as in the picture of the task. */
export const AT_TESTS: CloudRunStep[] = [
  step('plan', 'done', { seconds: 4 * 60, numbers: { readers: 2, requirements: 1, designs: 1, meetings: 1, filesRead: 38 } }),
  step('build', 'done', { seconds: 10 * 60, numbers: { files: 6, added: 180, removed: 32 } }),
  notSetUp('check'),
  step('tests', 'running', { seconds: 60, activeSince: before(3), numbers: { passed: 14, total: 22 } }),
  notSetUp('try'),
  step('pull_request', 'waits'),
]

export const FINISHED: CloudRunStep[] = [
  step('plan', 'done', { seconds: 240, numbers: { readers: 2, requirements: 1, designs: 1, meetings: 1, filesRead: 38 }, summary: 'The basket keeps items in the session today.' }),
  step('build', 'done', { seconds: 21 * 60, numbers: { files: 6, added: 180, removed: 32 } }),
  notSetUp('check'),
  step('tests', 'done', { seconds: 6 * 60, numbers: { passed: 22, failed: 0, total: 22, newTests: 5 } }),
  notSetUp('try'),
  step('pull_request', 'done', { seconds: 30 }),
]

const TRIED = ['Every item of both baskets is there', 'The higher number wins', 'A failed merge keeps this basket']
export const triedLine = (n: number, result: CloudRunTryLine['result'] = 'holds', overrides: Partial<CloudRunTryLine> = {}): CloudRunTryLine => ({ line: n, text: TRIED[n - 1] ?? `Line ${n}`, result, sentence: `I tried line ${n} and saw it.`, second: [14, 38, 55][n - 1] ?? 60 + n, ...overrides })

/** The three lines of the picture of the task, tried in the browser. */
export const triedOut = (overrides: Partial<CloudRunTry> = {}): CloudRunTry => ({
  round: 1, time: 1, state: 'tried', kind: 'web', why: null, lines: [triedLine(1), triedLine(2), triedLine(3)], extras: [], phone: false, refused: [], recordingSeconds: 72, at: before(6), ...overrides,
})
/** CWK-5: what the run says of the film of that try, and the film. */
export const FILM_ID = '00000000-0000-4000-8000-00000000ee01'
export const filmNote = (overrides: Partial<CloudRunFilmNote> = {}): CloudRunFilmNote => ({ id: FILM_ID, video: 'there', noRoom: false, until: new Date(NOW + 90 * 86_400_000).toISOString(), pictures: 3, ...overrides })
export const film = (overrides: Partial<CloudRunFilm> = {}): CloudRunFilm => {
  const { pictures: _, ...note } = filmNote()
  return {
    ...note, id: FILM_ID, runId: RUN_ID, round: 1, width: 1280, height: 800, seconds: 72,
    pictures: [1, 2, 3].map((line, place) => ({ place, line, extra: null })),
    steps: [{ second: 2, did: 'open', what: '/sign-in' }, { second: 14, did: 'open', what: '/basket' }, { second: 16, did: 'click', what: 'Merge' }, { second: 40, did: 'fill', what: 'Number' }],
    ...overrides,
  }
}
/** The step of a try. */
export const TRIED_STEP = step('try', 'done', { seconds: 7 * 60, numbers: { lines: 3, held: 3, findings: 0 }, summary: 'Signed in on two devices.' })

export function cloudRun(overrides: Partial<CloudRun> = {}): CloudRun {
  return {
    id: RUN_ID,
    workItemId: '00000000-0000-4000-8000-00000000dd01',
    itemKey: 'SHOP-2',
    taskTitle: null,
    story: null,
    itemKeys: ['SHOP-2'],
    waitsFor: [],
    heldBy: null,
    projectId: '00000000-0000-4000-8000-000000000501',
    workspaceId: '00000000-0000-4000-8000-00000000aa01',
    workspaceName: 'Shop box',
    mayOpen: true,
    repositoryId: '00000000-0000-4000-8000-00000000bb01',
    repository: 'acme-dev/shop',
    baseBranch: null,
    requestedBy: ME,
    requestedByName: 'Olivia Owner',
    source: 'person',
    automationRunId: null,
    budgetUsd: 5,
    mode: 'code',
    model: 'recommended',
    replacedModels: [],
    status: 'running',
    statusSync: 'on',
    threadState: 'working',
    threadId: 'thread-1',
    runnerProjectId: 'proj-1',
    branch: 'shop-2-keep-the-basket',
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
    createdAt: before(20),
    startedAt: before(18),
    finishedAt: null,
    updatedAt: before(1),
    ...overrides,
  }
}

export const finishedRun = (overrides: Partial<CloudRun> = {}): CloudRun =>
  cloudRun({ status: 'finished', threadState: 'review', steps: FINISHED, prUrl: PR_URL, finishedAt: before(5), spentUsd: 2.9, mayAskForChange: true, ...overrides })

/** CWK-6: the label "build it" of Olivia Owner, waiting behind the items of the moment. */
export const labelStart = (over: Partial<LabelStart> = {}): LabelStart => ({
  id: '0190a1b2-0000-7000-8000-0000000000e1',
  state: 'waiting',
  label: 'build it',
  automationId: '0190a1b2-0000-7000-8000-0000000000e2',
  automationName: 'Build it',
  askedBy: { id: '0190a1b2-0000-7000-8000-0000000000e3', name: 'Olivia Owner' },
  askedIn: null,
  askedAt: before(2),
  waitsFor: 'at_once',
  limit: { used: 2, max: 2 },
  roomAt: null,
  before: 0,
  refusal: null,
  missing: [],
  mayStart: { roles: ['owner', 'admin', 'editor'], people: [] },
  runId: null,
  ...over,
})
