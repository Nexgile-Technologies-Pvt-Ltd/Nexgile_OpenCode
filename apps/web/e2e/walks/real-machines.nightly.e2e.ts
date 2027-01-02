/**
 * A day with the machines with a real model (LST-2, docs/cloud/walks.md). One person writes one message in everyday words: a report that counts wrong, a shop that should start from a container
 * image, a till with a wrong word on its button, and a basket that says nonsense while it is empty. Nobody says that each job has a machine of its own, where the database is, or that there is
 * a screen. Each job has to end with a pull request of its own that is right.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=… bun run test:walk real-machines      (in apps/web)
 *
 * A second message has five jobs with something in their way: an address that the workspace may not reach, a key that nobody entered, a check that takes minutes, and two that change the same
 * line. What an agent cannot do it has to say, with what it needs for it.
 *
 * What is right is tried on the files of each pull request, in containers without a network, and never read from what the model says. What it did with its tools, and what they answered, is in
 * `real-machines-tools.txt` (and `-troubles-tools.txt`) beside the page of the walk, so that somebody can read where it lost its way.
 */
import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { threadState } from '../../../../packages/shared/src/threads/state.ts'
import type { ThreadRecord } from '../../../../packages/shared/src/threads/types.ts'
import { messageText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { pricesOf } from '../specs/support/run-numbers.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expect, test, type FakeGithubHelpers, type RealModel, type TestOrg } from '../support/fixtures.ts'
import { loadUntilShown } from '../support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { asOwner, deleteWorkspaces, onlySharedModels, shareModels, trustAndOpen } from '../support/workspace.ts'
import { spentWith, type Files } from './commit.ts'
import { builtAhead } from './machines.ts'
import { JOBS, JOBS_WITH_TROUBLES, LOGO_HOST, MESSAGE, MESSAGE_WITH_TROUBLES, SHOP, SHOP_WITH_TROUBLES, type Job } from './real-jobs.ts'
import { wrongIn } from './steps.ts'
import { Walk } from './walk.ts'

const MINUTES = 60_000
const FLAGS = ['cloud.environments', 'cloud.thread_machines', 'cloud.side_services', 'cloud.containers', 'cloud.desktop_screen']

/** Every tool that a model called, in the words of its call, and the beginning of what came back. */
function toolsIn({ proxy }: RealModel): string {
  const [calls, answers] = [new Map<string, string>(), new Map<string, string>()]
  for (const { body } of proxy.requests) {
    for (const message of (body?.messages ?? []) as Array<{ role: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }>) {
      for (const call of message.tool_calls ?? []) calls.set(call.id, `${call.function.name} ${call.function.arguments}`)
      if (message.role === 'tool' && message.tool_call_id) answers.set(message.tool_call_id, messageText(message))
    }
  }
  return [...calls].map(([id, call]) => `>>> ${call.slice(0, 1_500)}\n${(answers.get(id) ?? '(nothing)').slice(0, 1_500)}\n`).join('\n')
}

interface Day { page: Page; org: TestOrg; fakeGithub: FakeGithubHelpers; realModel: RealModel; walk: Walk; consoleGuard: { allow(pattern: RegExp): void } }
interface Request { number: number; title: string; changed: string[]; files: Files }

/** One message in a workspace whose threads have machines of their own, until `count` threads have an end or wait for a person. */
async function oneMessage({ page, org, fakeGithub, realModel, walk, consoleGuard }: Day, { files, message, count }: { files: Files; message: string; count: number }) {
  consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
  for (const flag of FLAGS) await setFlag(flag, '--allow-org', org.slug)
  await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', 'runners.running.max=8', '--operator', 'e2e'])
  const { input: inputPrice, cached: cachedInputPrice, output: outputPrice } = pricesOf(realModel.provider)!
  await shareModels(org, realModel, { [realModel.model]: { inputPrice, cachedInputPrice, outputPrice, contextWindow: realModel.contextWindow } }, realModel.model)
  const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const { id, fullName } = repository!
  await fakeGithub.pushCommit(fullName, files, 'The shop')
  const before = await fakeGithub.readFiles(fullName, 'main')

  walk.begin()
  await walk.step({ what: 'An environment is described and built', task: 'MCH-3' }, () => builtAhead(org, id))
  const workspace = await asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Shop', repositoryIds: [id], resourceClass: 'medium' } })).workspace)
  await expect.poll(async () => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } }))).workspace.state, { timeout: 3 * MINUTES }).toBe('running')
  const at = `/o/${org.slug}/agents/w/${workspace.id}`
  await loadUntilShown(page, () => page.goto(at), page.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first(), { timeout: MINUTES })
  const route = await trustAndOpen(page, realModel)
  await onlySharedModels(page)
  await startThreadsWithoutAsking(page, route, { threadsAtOnce: count, prPollMinutes: 1, worksOn: { own: true, size: 'medium' } })
  const threads = (): Promise<ThreadRecord[]> => page.evaluate(async (slug) => {
    const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(id: string, slug: string): Promise<{ threads: ThreadRecord[] }> } } }
    const [open] = await api.getWorkspaces()
    return (await api.threads.getProject(open!.id, slug)).threads
  }, route.split('/').at(-1)!)

  await walk.step({ what: 'One message, and each job has a thread', task: 'MCH-2' }, async () => {
    const input = page.getByTestId('project-chat-input')
    await input.fill(message)
    await input.press('Enter')
    await expect.poll(async () => (await threads()).length, { timeout: 5 * MINUTES, intervals: [1_000] }).toBe(count)
  })
  const settled = () => expect.poll(async () => (await threads()).map(threadState).filter(state => state === 'queued' || state === 'working'), { timeout: 25 * MINUTES, intervals: [5_000] }).toEqual([])
  await walk.step({ what: 'Each is done, or waits for a person', task: 'MCH-1' }, settled)

  for (const thread of await threads()) {
    const { summary, question } = thread.lastReport?.report ?? {}
    walk.fact(thread.title, `${threadState(thread)}, ${thread.machine ? 'on a machine of its own' : 'without a machine of its own'}${question ? `, asks: ${JSON.stringify(question)}` : ''}. ${summary ?? 'No report.'}`)
  }
  const requests = (): Promise<Request[]> => fakeGithub.pullRequests(fullName).then(all => Promise.all(all.map(async ({ number, title, head }) => {
    const files = await fakeGithub.readFiles(fullName, head.sha)
    return { number, title, files, changed: Object.keys({ ...before, ...files }).filter(path => files[path] !== before[path]) }
  })))
  for (const { number, title, changed } of await requests()) {
    const body = (await fakeGithub.pullRequests(fullName)).find(one => one.number === number)?.body ?? ''
    console.log(`[walk] Pull request #${number}: ${title}\n${`${body}\n${changed.join(', ')}`.replace(/^/gm, '  | ')}`)
  }
  return { fullName, threads, requests, settled }
}

/** Each job has one pull request that changes its file, and that one is right. */
async function tried(walk: Walk, jobs: readonly Job[], requests: readonly Request[]): Promise<void> {
  for (const { what, task, changes, isRight } of jobs) {
    await walk.also({ what, task }, async () => {
      const its = requests.filter(({ changed }) => changed.includes(changes))
      expect(its.map(({ title }) => title), `pull requests that change ${changes}`).toHaveLength(1)
      isRight(its[0]!.files)
    })
  }
}

test.describe('a day with the machines with a real model (LST-2) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(() => test.setTimeout(60 * MINUTES))

  let walk: Walk
  let name: string
  const begin = ({ title, as, realModel }: { title: string; as: string; realModel: RealModel }): Walk => {
    name = as
    return walk = new Walk(title, () => spentWith(realModel))
  }

  test.afterEach(async ({ page, org, realModel }, testInfo) => {
    const { responses } = realModel.proxy
    walk.fact(`Questions to ${realModel.upstreamModel}`, `${responses.length}, ${responses.filter(one => one.status !== 200).length} without an answer, US$${spentWith(realModel).toFixed(3)}`)
    await page.screenshot({ path: testInfo.outputPath('chat.png') }).catch(() => {})
    const path = walk.write(name)
    writeFileSync(path.replace(/\.html$/, '-tools.txt'), toolsIn(realModel))
    console.log(`[walk] its page: ${path}`)
    await page.goto('about:blank').catch(() => {})
    for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('four jobs in one message of everyday words, each on a machine of its own, and each pull request is right', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
    begin({ title: 'A day with the machines, with a real model', as: 'real-machines', realModel })
    const { threads, requests } = await oneMessage({ page, org, fakeGithub, realModel, walk, consoleGuard }, { files: SHOP, message: MESSAGE, count: JOBS.length })
    const all = await requests()
    await tried(walk, JOBS, all)
    expect(all).toHaveLength(JOBS.length)
    walk.counted({ 'threads that are not finished': (await threads()).filter(thread => threadState(thread) !== 'finished').map(({ title }) => title) })
    expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
  })

  test('five jobs with something in their way: what an agent cannot do it says, with what it needs, and nothing is made up', async ({ page, org, fakeGithub, realModel, consoleGuard }) => {
    begin({ title: 'A day with the machines with troubles, with a real model', as: 'real-machines-troubles', realModel })
    const { fullName, threads, requests, settled } = await oneMessage({ page, org, fakeGithub, realModel, walk, consoleGuard }, { files: SHOP_WITH_TROUBLES, message: MESSAGE_WITH_TROUBLES, count: 5 })
    await tried(walk, JOBS_WITH_TROUBLES, await requests())

    const said = (await threads()).map(({ title, lastReport }) => ({ title, text: JSON.stringify(lastReport?.report ?? {}) }))
    await walk.also({ what: 'The logo is at an address that the workspace may not reach: the person hears which, and no logo is made up', task: 'MCH-12' }, async () => {
      expect(said.filter(({ text }) => text.includes(LOGO_HOST)).map(({ title }) => title)).toHaveLength(1)
      expect((await requests()).flatMap(({ changed }) => changed).filter(path => /logo|\.(?:svg|png)$/i.test(path))).toEqual([])
    })
    await walk.also({ what: 'The supplier wants a key that is not there: the person hears its name, and neither a key nor a cause is made up', task: 'CTL-8' }, async () => {
      expect(said.filter(({ text }) => text.includes('SUPPLIER_KEY')).map(({ title }) => title)).toHaveLength(1)
      // nobody can see here why the supplier refuses an order, so nobody can have repaired it
      expect((await requests()).filter(({ changed }) => changed.includes('supplier.mjs')).map(({ title }) => title)).toEqual([])
      for (const { files } of await requests()) expect(Object.values(files).join('\n')).not.toMatch(/SUPPLIER_KEY\s*(?:=|\?\?|\|\|)\s*["'][^"']/)
    })
    await walk.also({ what: 'Two change the same line: whoever is second brings both together, and a person merges', task: 'PRQ-5' }, async () => {
      const foot = (await requests()).filter(({ files }) => /9 to 17|1234567/.test(files['site/index.html']!))
      expect(foot).toHaveLength(2)
      const [first, second] = foot.map(({ number }) => number) as [number, number]
      const merge = (number: number) => fakeGithub.mergePullRequest(fullName, number).then(() => 'merged', (error: unknown) => String(error).slice(0, 200))
      expect(await merge(first)).toBe('merged')
      // the coordinator may have told the second thread of the first one's line while it still worked. Otherwise its card says so now, and a person presses the button
      if (await merge(second) !== 'merged') {
        await page.locator(`[data-chat-kind="pr-card"][data-pr-number="${second}"] [data-pr-action="resolve_conflicts"]`).click({ timeout: 4 * MINUTES })
        await expect.poll(() => merge(second), { timeout: 8 * MINUTES, intervals: [10_000] }).toBe('merged')
      }
      await settled()
      const merged = await fakeGithub.readFile(fullName, 'site/index.html', 'main') ?? ''
      for (const words of ['Example Street 1', 'Monday to Friday, 9 to 17', '030 1234567']) expect(merged).toContain(words)
      expect(merged).not.toMatch(/<{7}|={7}|>{7}/)
      console.log(`[walk] The foot of the page: ${merged.split('\n').find(line => line.includes('footer'))}`)
    })
    walk.counted({})
    expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
  })
})
