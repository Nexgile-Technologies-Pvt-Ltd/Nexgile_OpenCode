/**
 * A day with the machines with a real model (LST-2, docs/cloud/walks.md). One person writes one message in everyday words: a report that counts wrong, a shop that should start from a container
 * image, a till with a wrong word on its button, and a basket that says nonsense while it is empty. Nobody says that each job has a machine of its own, where the database is, or that there is
 * a screen. Each job has to end with a pull request of its own that is right.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=… bun run test:walk real-machines      (in apps/web)
 *
 * What is right is tried on the files of each pull request, in containers without a network, and never read from what the model says. What it did with its tools, and what they answered, is in
 * `real-machines-tools.txt` beside the page of the walk, so that somebody can read where it lost its way.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { threadState } from '../../../../packages/shared/src/threads/state.ts'
import type { ThreadRecord } from '../../../../packages/shared/src/threads/types.ts'
import { messageText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { pricesOf } from '../specs/support/run-numbers.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expect, test, type RealModel } from '../support/fixtures.ts'
import { loadUntilShown } from '../support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { asOwner, deleteWorkspaces, onlySharedModels, shareModels, trustAndOpen } from '../support/workspace.ts'
import { spentWith, type Files } from './commit.ts'
import { builtAhead } from './machines.ts'
import { JOBS, MESSAGE, SHOP } from './real-jobs.ts'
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

test.describe('a day with the machines with a real model (LST-2) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    for (const flag of FLAGS) await setFlag(flag, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('four jobs in one message of everyday words, each on a machine of its own, and each pull request is right', async ({ page, org, fakeGithub, realModel, consoleGuard }, testInfo) => {
    test.setTimeout(60 * MINUTES)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    for (const flag of FLAGS) await setFlag(flag, '--allow-org', org.slug)
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', 'runners.running.max=8', '--operator', 'e2e'])
    const { input: inputPrice, cached: cachedInputPrice, output: outputPrice } = pricesOf(realModel.provider)!
    await shareModels(org, realModel, { [realModel.model]: { inputPrice, cachedInputPrice, outputPrice, contextWindow: realModel.contextWindow } }, realModel.model)
    const { repositories: [repository] } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    await fakeGithub.pushCommit(repository!.fullName, SHOP, 'The shop')

    const walk = new Walk('A day with the machines, with a real model', () => spentWith(realModel))
    walk.begin()
    try {
      await walk.step({ what: 'An environment is described and built', task: 'MCH-3' }, () => builtAhead(org, repository!.id))
      const workspace = await asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Shop', repositoryIds: [repository!.id], resourceClass: 'medium' } })).workspace)
      await expect.poll(async () => (await asOwner(org, client => client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } }))).workspace.state, { timeout: 3 * MINUTES }).toBe('running')
      const at = `/o/${org.slug}/agents/w/${workspace.id}`
      await loadUntilShown(page, () => page.goto(at), page.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first(), { timeout: MINUTES })
      const route = await trustAndOpen(page, realModel)
      await onlySharedModels(page)
      await startThreadsWithoutAsking(page, route, { threadsAtOnce: JOBS.length, worksOn: { own: true, size: 'medium' } })
      const threads = (): Promise<ThreadRecord[]> => page.evaluate(async (slug) => {
        const { electronAPI: api } = window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; threads: { getProject(id: string, slug: string): Promise<{ threads: ThreadRecord[] }> } } }
        const [open] = await api.getWorkspaces()
        return (await api.threads.getProject(open!.id, slug)).threads
      }, route.split('/').at(-1)!)

      await walk.step({ what: 'One message, and each job has a thread', task: 'MCH-2' }, async () => {
        const input = page.getByTestId('project-chat-input')
        await input.fill(MESSAGE)
        await input.press('Enter')
        await expect.poll(async () => (await threads()).length, { timeout: 5 * MINUTES, intervals: [1_000] }).toBe(JOBS.length)
      })
      await walk.step({ what: 'All are done or cannot go on', task: 'MCH-1' }, () =>
        expect.poll(async () => (await threads()).map(threadState).filter(state => state === 'queued' || state === 'working'), { timeout: 25 * MINUTES, intervals: [5_000] }).toEqual([]))

      for (const thread of await threads()) {
        const { summary, question } = thread.lastReport?.report ?? {}
        walk.fact(thread.title, `${threadState(thread)}, ${thread.machine ? 'on a machine of its own' : 'without a machine of its own'}${question ? `, asks: ${JSON.stringify(question)}` : ''}. ${summary ?? 'No report.'}`)
      }
      const main = await fakeGithub.readFiles(repository!.fullName, 'main')
      const requests = await Promise.all((await fakeGithub.pullRequests(repository!.fullName)).map(async pull => ({ pull, files: await fakeGithub.readFiles(repository!.fullName, pull.head.sha) })))
      const changed = (files: Files) => Object.keys({ ...main, ...files }).filter(path => files[path] !== main[path])
      for (const { pull, files } of requests) console.log(`[walk] Pull request #${pull.number}: ${pull.title}\n${`${pull.body ?? ''}\n${changed(files).join(', ')}`.replace(/^/gm, '  | ')}`)
      for (const { what, task, changes, isRight } of JOBS) {
        await walk.also({ what, task }, async () => {
          const its = requests.filter(({ files }) => changed(files).includes(changes))
          expect(its.map(({ pull }) => pull.title), `pull requests that change ${changes}`).toHaveLength(1)
          isRight(its[0]!.files)
        })
      }
      expect(requests).toHaveLength(JOBS.length)
      walk.counted({ 'threads that are not finished': (await threads()).filter(thread => threadState(thread) !== 'finished').map(({ title }) => title) })
      const { responses } = realModel.proxy
      walk.fact(`Questions to ${realModel.upstreamModel}`, `${responses.length}, ${responses.filter(one => one.status !== 200).length} without an answer, US$${spentWith(realModel).toFixed(3)}`)
    } finally {
      const tools = join(process.env.NEXGILE_E2E_PICTURES || testInfo.outputPath(), 'real-machines-tools.txt')
      await page.screenshot({ path: testInfo.outputPath('chat.png') }).catch(() => {})
      console.log(`[walk] its page: ${walk.write('real-machines')}`)
      writeFileSync(tools, toolsIn(realModel))
    }
    expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
  })
})
