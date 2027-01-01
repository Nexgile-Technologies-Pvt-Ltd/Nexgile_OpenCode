/**
 * A workstream's goal for the tests of its page (AUT-7): a workspace whose workstreams can have one, with a scripted coordinator, and goals of many weeks that
 * are written into the runner's files as the runner itself writes them.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import type { AiModelDetails, Workspace } from '@nexgile/platform-client'
import { dayIn, mondayOf, type GoalFile, type GoalTry, type GoalValue } from '@nexgile/shared/threads/goals'
import { autoModeVerdict, type FakeResponder } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { deleteOrg, expect, fakeGithubHelpers, signInAs, startScriptedModel, type TestOrg } from './fixtures.ts'
import { containerOf } from './killed-runner.ts'
import { recordOrg } from './people.ts'
import { platformClient } from './platform.ts'
import { askedBy } from './scripted.ts'
import { createAndOpen, deleteWorkspaces, shareModels } from './workspace.ts'

export const GOAL_FLAG = 'cloud.workstream_goal'
/** The address of an app's own page in the workspace. */
export const goalAddress = ({ org, workspace }: Pick<GoalWorkspace, 'org' | 'workspace'>, slug: string, isGoal = true): string =>
  `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(`projects/project/${slug}`)}${isGoal ? '&show=goal' : ''}`

export const inRunner = (workspaceId: string, script: string, input = ''): string =>
  execFileSync('docker', ['exec', '-i', '--user', '10001:10001', containerOf(workspaceId), 'bash', '-c', script], { encoding: 'utf8', input }).trim()

export interface GoalWorkspace {
  org: TestOrg
  workspace: Workspace
  /** `projects/project/<slug>` of the repository's own workstream. */
  route: string
  /** `owner/name` */
  repository: string
  script(respond: FakeResponder): void
  github: ReturnType<typeof fakeGithubHelpers>['helpers']
}

/** Everything a file of tests needs, once for each worker. `files` stand in the repository before it is cloned; a list of them is one commit after the other, and null deletes a file. `real`: a model that nobody scripts. */
export async function withGoalWorkspace(browser: Browser, web: string, worker: number, files: Record<string, string> | readonly Record<string, string | null>[], use: (workspace: GoalWorkspace) => Promise<void>, isOn = true, flag = GOAL_FLAG, prices: AiModelDetails = {}, real?: { baseUrl: string; model: string }): Promise<void> {
  let respond: FakeResponder = () => undefined
  const model = real ? { ...real, close: async () => {} } : await startScriptedModel(body => (askedBy(body) === 'reviewer' ? { content: autoModeVerdict('allow') } : respond(body)), { reply: 'I looked at it.' })
  const fake = fakeGithubHelpers()
  const context = await browser.newContext({ baseURL: web })
  const page = await context.newPage()
  const owner = await signInAs(page, 'owner@acme.test')
  const hex = randomBytes(4).toString('hex')
  const made = (await platformClient(page.request).call('orgs.create', { body: { name: `E2E ${worker} goals ${hex}`, slug: `e2e-${worker}-goals-${hex}` } })).org
  const org: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: owner.email, userId: owner.id } }
  recordOrg(org)
  try {
    if (isOn) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
    await shareModels(org, model, { [model.model]: prices }, model.model)
    const installed = await fake.helpers.installApp(org, { repositories: ['hello-world'] })
    const repository = installed.repositories[0]!
    for (const commit of Array.isArray(files) ? files : [files]) await fake.helpers.pushCommit(repository.fullName, commit, 'Files for these tests')
    const { workspace, route } = await createAndOpen(page, org, { model }, { name: 'shop-demo', repositoryIds: [repository.id] })
    // A connection of the workspace's own has no prices: the organisation's one takes its place
    if (Object.keys(prices).length > 0) {
      await page.evaluate(async () => {
        await (window as unknown as { electronAPI: { deleteLlmConnection(slug: string): Promise<unknown> } }).electronAPI.deleteLlmConnection('pi-api-key')
      })
    }
    await context.close()
    await use({ org, workspace, route, repository: repository.fullName, script: next => { respond = next }, github: fake.helpers })
  } finally {
    await context.close().catch(() => {})
    await setFlag(flag, '--remove-allow-org', org.slug).catch(() => '')
    await deleteWorkspaces(org).catch(() => {})
    await deleteOrg(org).catch((error: unknown) => console.warn(`[goals] organisation ${org.slug} not deleted:`, error))
    await fake.dispose()
    await model.close()
  }
}

/** A workstream of its own on the same repository; resolves with its slug. The page has the workspace open. */
export async function makeWorkstream(page: Page, name: string): Promise<string> {
  const slug = await page.evaluate(async (projectName) => {
    const { electronAPI: api } = window as unknown as { electronAPI: {
      getWorkspaces(): Promise<Array<{ id: string }>>
      getProjects(id: string): Promise<Array<{ config: { workingDirectory?: string } }>>
      createProject(id: string, input: object): Promise<{ config?: { slug: string }; slug?: string }>
    } }
    const [workspace] = await api.getWorkspaces()
    const folder = (await api.getProjects(workspace!.id)).map(({ config }) => config.workingDirectory).find(Boolean)
    const made = await api.createProject(workspace!.id, { name: projectName, workingDirectory: folder })
    return made.config?.slug ?? made.slug ?? ''
  }, name)
  expect(slug, 'the new workstream has an address').not.toBe('')
  return slug
}

const DAY = 86_400_000
const iso = (at: number) => new Date(at).toISOString()

export interface Week {
  value: number
  /** What was merged in it. */
  work?: Pick<GoalTry, 'title' | 'verdict' | 'takenBack' | 'files' | 'guard'> & { pr?: number }
  not?: GoalValue['not']
}

/** A goal as the runner keeps it after these weeks, of which the last ended yesterday. */
export function goalOf(weeks: readonly Week[], more: { goal?: Partial<GoalFile['goal']>; tries?: GoalTry[]; now?: number; everyMs?: number; spentUsd?: number } = {}): GoalFile {
  const { now = Date.now(), everyMs = 7 * DAY } = more
  const at = (index: number) => now - DAY - (weeks.length - 1 - index) * everyMs
  const commit = (index: number) => `${(index + 1).toString(16).padStart(8, 'c')}${'0'.repeat(32)}`
  const pull = (number: number) => ({ number, url: `https://github.example.test/acme/shop-demo/pull/${number}` })
  const tries = weeks.flatMap(({ work }, index): GoalTry[] => (work
    ? [{
        threadId: `thr_${index}`, title: work.title, round: index + 1, at: iso(at(index)), state: 'merged', ...(work.pr ? { pr: pull(work.pr) } : {}), commit: commit(index), knownAt: iso(at(index)),
        before: weeks.slice(0, index).findLast(({ not }) => !not)?.value ?? weeks[index]!.value, after: weeks[index]!.value, verdict: work.verdict, takenBack: work.takenBack, files: work.files, guard: work.guard,
      }]
    : []))
  return {
    version: 1,
    goal: {
      id: 'goal_seeded', state: 'active', version: 1, stillSince: 0, setAt: iso(at(0)), setBy: { id: 'somebody', name: 'Olivia Owner' },
      title: 'The build of main takes under 10 minutes', measure: { kind: 'command', command: 'ci/duration.sh' }, runs: 3, unit: 'min', way: 'under', target: 10, until: iso(now + 90 * DAY).slice(0, 10),
      guards: [{ name: 'the number of tests', measure: { kind: 'command', command: 'ci/count.sh' }, way: 'not_below' }], measuredBy: [],
      every: 'week', day: 1, at: '08:00', timeZone: 'UTC', weeklyUsd: 20, ...more.goal,
    },
    values: weeks.map(({ value, work, not }, index) => ({
      id: `val_${index}`, at: iso(at(index)), commit: commit(index), committedAt: iso(at(index) - 3_600_000), value, all: [value, value + 0.1, value - 0.1], measured: '`ci/duration.sh`, the middle of 3', round: index + 1,
      ...(work?.pr ? { pr: pull(work.pr) } : {}), ...(not ? { not } : {}),
    })),
    rounds: weeks.map((_, index) => ({ n: index + 1, at: iso(at(index)), doneAt: iso(at(index) + 60_000), state: 'done', value: `val_${index}`, usd: 0.4, isBetter: index % 2 === 1, report: 'It is better.' })),
    tries: [...tries, ...more.tries ?? []],
    week: { start: mondayOf(dayIn('UTC', now)), before: {}, rounds: more.spentUsd ?? 0 },
    stepUsd: 0,
  }
}

/** Writes it where the runner keeps it; `planned`: what the coordinator suggests for it, and what waits for a person. */
export function writeGoal(workspaceId: string, slug: string, file: GoalFile, planned: readonly string[] = []): void {
  const folder = inRunner(workspaceId, `find /data -type d -path '*/projects/${slug}' -not -path '*/node_modules/*' | head -1`)
  expect(folder, 'the workstream has a folder').not.toBe('')
  inRunner(workspaceId, `mkdir -p '${folder}/threads' && cat > '${folder}/threads/goal.json'`, JSON.stringify(file))
  if (planned.length === 0) return
  const threads = planned.map((title, index) => ({ key: `next-${index}`, title, task: `${title}.` }))
  inRunner(workspaceId, `cat >> '${folder}/threads/chat.jsonl'`, `${JSON.stringify({ id: `msg_${slug}`, at: iso(Date.now()), kind: 'suggested_threads', threads, goal: { id: file.goal.id, round: 9 } })}\n`)
}

/** Eight weeks, as in the picture of the task. */
export const EIGHT_WEEKS: Week[] = [
  { value: 18.4 },
  { value: 18.6 },
  { value: 16.1, work: { title: 'Keep the compiler warm', pr: 204, verdict: 'better' } },
  { value: 9.1, work: { title: 'A test changed its own clock', verdict: 'changed_measure', files: ['ci/duration.sh'] }, not: { why: 'changed_measure', files: ['ci/duration.sh'] } },
  { value: 16, work: { title: 'Newer bundler', pr: 212, verdict: 'nothing', takenBack: true } },
  { value: 13.2, work: { title: 'Keep packages between runs', pr: 219, verdict: 'better' } },
  { value: 13.2 },
  { value: 11.2, work: { title: 'Browser tests in four parts', pr: 231, verdict: 'better' } },
]
