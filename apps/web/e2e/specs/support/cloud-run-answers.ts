/**
 * Cloud runs as the platform answers them, for the tests of their screens (CWK-2): no workspace and no model, so a run of three hours, one
 * whose limit is spent and one whose Git host refused the branch are looked at in a second. That the platform answers so is
 * tested by `apps/platform-api/test/handoff-steps.integration.ts`, and with a real workspace by `../specs-run-in-cloud.e2e.ts`.
 */
import type { Page, Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CloudRun, CloudRunFilm, CloudRunFilmNote, CloudRunLeft, CloudRunStep, CloudRunStepName, CloudRunStepState, CloudRunTry, CloudRunTryLine, LabelStart } from '@nexgile/platform-client'

export const PULL_REQUEST = 'https://github.com/acme-dev/shop/pull/219'
/** `minutes` ago, by the clock of this machine (the platform's too, on the local stack). */
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

export function runStep(step: CloudRunStepName, state: CloudRunStepState, more: Partial<CloudRunStep> = {}): CloudRunStep {
  const hasBegun = state !== 'waits' && state !== 'not_possible'
  return { round: 1, step, state, reason: null, startedAt: hasBegun ? ago(18) : null, endedAt: hasBegun && state !== 'running' ? ago(5) : null, activeSince: null, seconds: 0, summary: null, numbers: {}, costUsd: null, models: [], ...more }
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
    model: 'recommended',
    replacedModels: [],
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
  /** Each request that changed something: `stop`, `try` (Try now), or the words of a change with its key. */
  asked: Array<{ what: 'stop' | 'try' } | { what: 'change'; text: string; key: string | null }>
  /** Answers a request itself when it returns true. */
  instead?: (route: Route, what: 'read' | 'stop' | 'try' | 'change') => Promise<boolean>
}

/** Answers the page's questions about cloud runs from `runs`, which a test changes as it likes. */
export async function answerCloudRuns(page: Page, runs: CloudRun[]): Promise<RunAnswers> {
  const state: RunAnswers = { runs, labelStart: null, asked: [] }
  await page.route(/\/api\/v1\/orgs\/[^/]+\/(work-items\/[^/]+\/cloud-runs|cloud-runs\/[^/]+(\/(stop|changes|try-now))?)(\?|$)/, async (route) => {
    const request = route.request()
    const { pathname, searchParams } = new URL(request.url())
    const what = pathname.endsWith('/stop') ? 'stop' : pathname.endsWith('/try-now') ? 'try' : pathname.endsWith('/changes') ? 'change' : 'read'
    if (what === 'stop' || what === 'try') state.asked.push({ what })
    if (what === 'change') state.asked.push({ what, text: (request.postDataJSON() as { text: string }).text, key: request.headers()['idempotency-key'] ?? null })
    if (await state.instead?.(route, what)) return
    if (pathname.includes('/work-items/')) return route.fulfill({ json: { runs: state.runs.slice(0, Number(searchParams.get('limit') ?? 20)), labelStart: state.labelStart } })
    const id = pathname.split('/cloud-runs/')[1]!.split('/')[0]
    const run = state.runs.find((r) => r.id === id)
    if (!run) return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'Not found.' } } })
    await route.fulfill({ status: what === 'change' ? 202 : 200, json: { run } })
  })
  return state
}

// ── The film of how it was tried out (CWK-5) ───────────────────────────────────────────────────────────────────

export const FILM_ID = '01a2bb6e-0000-7000-8000-00000000ff01'
export const filmNote = (more: Partial<CloudRunFilmNote> = {}): CloudRunFilmNote => ({ id: FILM_ID, video: 'there', noRoom: false, until: new Date(Date.now() + 90 * 86_400_000).toISOString(), pictures: 3, ...more })
const filmOf = (run: CloudRun, note: CloudRunFilmNote): CloudRunFilm => {
  const { pictures: _, ...rest } = note
  return {
    ...rest, id: note.id ?? FILM_ID, runId: run.id, round: 1, width: 960, height: 440, seconds: note.video === 'none' ? null : 72,
    pictures: Array.from({ length: note.pictures }, (_value, place) => ({ place, line: place + 1, extra: null })),
    steps: [
      { second: 2, did: 'open', what: '/basket' }, { second: 14, did: 'click', what: 'Sign in' }, { second: 15, did: 'fill', what: 'Password' }, { second: 30, did: 'phone' },
      { second: 38, did: 'click', what: 'Pay', browser: 'phone' }, { second: 55, did: 'press', what: 'Enter' },
    ],
  }
}

const fixture = (name: string) => readFileSync(join(import.meta.dirname, '../fixtures', name))
/** 72 seconds of a basket, one picture a second; its lower edge holds the second in bits (`secondOnScreen`). */
const VIDEO = fixture('film-72s.webm')
const PICTURES = ['film-014.jpg', 'film-038.jpg', 'film-055.jpg'].map(fixture)

export interface FilmAnswers {
  /** How often the video was asked for at its address, not at the storage it leads to. */
  videoLinks: number
  /** Answers instead when it returns true. */
  instead?: (route: Route, what: 'film' | 'video' | 'bytes' | 'picture') => Promise<boolean>
}

/** The film of the runs of `answers`: what was done, its pictures, and its video behind a link, in ranges, as object storage gives it. */
export async function answerFilms(page: Page, answers: RunAnswers): Promise<FilmAnswers> {
  const state: FilmAnswers = { videoLinks: 0 }
  await page.route(/\/api\/v1\/orgs\/[^/]+\/cloud-runs\/[^/]+\/films\//, async (route) => {
    const [, runId, , rest = ''] = /\/cloud-runs\/([^/]+)\/films\/([^/?]+)\/?([^?]*)/.exec(route.request().url())!
    const run = answers.runs.find((r) => r.id === runId)
    const note = run?.tries.find((tried) => tried.film?.id)?.film
    const what = rest === 'video' ? 'video' : rest.startsWith('pictures/') ? 'picture' : rest === 'bytes' ? 'bytes' : 'film'
    if (what === 'video') state.videoLinks++
    if (await state.instead?.(route, what)) return
    if (!run || !note || ((what === 'video' || what === 'bytes') && note.video !== 'there')) return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'Not found.' } } })
    if (what === 'film') return route.fulfill({ json: filmOf(run, note) })
    if (what === 'picture') return route.fulfill({ contentType: 'image/jpeg', body: PICTURES[Number(rest.split('/')[1]) % PICTURES.length]! })
    const [, from = '0', to = ''] = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '') ?? []
    const [start, end] = [Number(from), to ? Math.min(Number(to), VIDEO.length - 1) : VIDEO.length - 1]
    // As the server sends it: without it Firefox plays what it kept, and asks for no other link
    await route.fulfill({ status: 206, headers: { 'cache-control': 'private, no-store', 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${VIDEO.length}` }, body: VIDEO.subarray(start, end + 1) })
  })
  return state
}

/** The second that the picture of the player shows now, read from the picture itself. */
export const secondOnScreen = (page: Page): Promise<number | null> =>
  page.locator('[data-run-film-video]').evaluate((video: HTMLVideoElement) => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return null
    const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 440 })
    const pen = canvas.getContext('2d')!
    pen.drawImage(video, 0, 0, 960, 440)
    return Array.from({ length: 7 }, (_value, bit) => (pen.getImageData(34 + bit * 24, 420, 1, 1).data[0]! > 128 ? 2 ** bit : 0)).reduce((sum, value) => sum + value, 0)
  })
