/**
 * A repository gets another name on GitHub, and then its main branch does, while Cowork works in it (LST, #2305, docs/cloud/github-app.md "In the workspaces that
 * have the repository"), with a real workspace, the fake GitHub and a scripted model.
 *
 * - The folder stays, with what nobody had committed, and no second copy appears beside it. A thread that was in the middle of its work pushes and opens its pull
 *   request in the renamed repository; the pull request of one that had reported is followed there.
 * - The main branch is `trunk` from then on: a new thread starts from it, the earlier ones belong to it, and "Merge when ready" merges into it.
 * - Archived: what is pushed or merged is refused by GitHub, and both say why. Deleted: the workspace stops and says why, and started again it has what was there.
 *
 * Needs runner containers (`NEEDS_RUNNER_CONTAINERS`).
 */
import type { Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts } from '../../electron/e2e/support/fake-llm-server.ts'
import { inContainer } from './support/door.ts'
import { expect, test, type StartScriptedModel } from './support/fixtures.ts'
import { gotoReady } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, hasTools, landingPush, lastToolCallName, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadBranchIn, threadCard } from './support/scripted.ts'
import { CONNECTION_LOST, en } from './support/session-checks.ts'
import { onThread, threadsOf } from './support/stacks.ts'
import { allowFakeGithubFavicon, createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank')
  await deleteWorkspaces(org)
})

const bash = (body: unknown, command: string) => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] })

async function begin(page: Page, title: string): Promise<void> {
  await page.getByTestId('project-chat-input').fill(`Begin ${title}`)
  await page.getByTestId('project-chat-input').press('Enter')
  await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
}

/** Threads that do one command after the other; `Early` and `Late` open a pull request with what the first one wrote. Answers what each command said. */
async function threadsThatWork(scriptedModel: StartScriptedModel) {
  const begun = new Set<string>()
  const answers = new Map<string, string[]>()
  const until = (isSo: string, then: string) => `for i in $(seq 1 110); do ${isSo} && break; sleep 1; done; ${then}`
  const steps = (title: string, results: string[], body: unknown): string | undefined => {
    const write = `echo ${title} > ${title}.txt && git add ${title}.txt && git commit -qm ${title} && ${SHOW_BRANCH}`
    const open = `gh pr create --head ${threadBranchIn(results)} --title ${title} --body 'One file.' 2>&1`
    const all: Record<string, Array<() => string>> = {
      Early: [() => write, () => landingPush(body), () => open],
      Late: [() => write, () => until('git remote get-url origin | grep -q /webshop.git', 'echo FOLLOWED'), () => landingPush(body), () => open],
      Fresh: [() => 'git log -1 --format=%D origin/trunk; git merge-base --is-ancestor origin/trunk HEAD && echo FROM_TRUNK; git rev-parse --abbrev-ref origin/HEAD'],
      Archived: [() => write, () => landingPush(body), () => open],
      Gone: [() => write, () => 'git fetch origin 2>&1 | tail -n 3'],
    }
    return all[title]![results.length]?.()
  }
  const model = await scriptedModel((body) => {
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { content: 'A chat' }
    if (who === 'coordinator') {
      const title = /Begin (\w+)/.exec(personSaid(body))?.[1]
      if (!title || begun.has(title)) return { content: 'NO_REPLY' }
      begun.add(title)
      return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: `Work on ${title}.` } }] }
    }
    const title = /Work on (\w+)\./.exec(allMessagesText(body))?.[1]
    if (who !== 'thread' || !title || lastToolCallName(body)?.endsWith('report_to_project')) return { content: 'Good.' }
    const results = toolResultTexts(body)
    answers.set(title, results)
    const next = steps(title, results, body)
    return next ? bash(body, next) : { toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary: `${title} is done.`, did: 'It.' } }] }
  })
  return { model, answers }
}

test('a repository that gets another name, and then another name for its main branch: threads go on where they stood', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  consoleGuard.allow(CONNECTION_LOST)
  // Until the workspace has heard of the other name, its page asks for the review of a pull request at the earlier address
  consoleGuard.allow(/review\/pull-request/)
  const { model, answers } = await threadsThatWork(scriptedModel)
  const { route, installed, workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const before = installed.repositories[0]!.fullName
  const folder = before.split('/')[1]!
  const now = before.replace(/[^/]+$/, 'webshop')
  const thread = async (title: string) => (await threadsOf(page, route)).find(one => one.title === title)!
  await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })

  await test.step('another name: a thread in the middle of its work goes on in its folder and opens its pull request there', async () => {
    await begin(page, 'Early')
    await expect.poll(async () => (await fakeGithub.pullRequests(before)).length, { timeout: 120_000 }).toBe(1)
    await expect(cardState(page, 'Early')).toHaveAttribute('data-thread-state', 'finished', { timeout: 60_000 })
    await begin(page, 'Late')
    await expect.poll(() => answers.get('Late')?.length ?? 0, { timeout: 60_000 }).toBe(1)
    inContainer(workspace.id, `echo unfinished > /data/workspace/${before}/not-committed.txt`)
    await fakeGithub.renameRepository(before, now)
    await expect.poll(async () => (await fakeGithub.pullRequests(now)).map(one => one.title).sort(), { timeout: 180_000 }).toEqual(['Early', 'Late'])
    expect(answers.get('Late')![1]).toContain('FOLLOWED')
    expect(inContainer(workspace.id, `cd /data/workspace/${before}/.. && ls && cat ${folder}/not-committed.txt && git -C ${folder} remote get-url origin`).split('\n')).toEqual([folder, 'unfinished', expect.stringContaining(`/${now}.git`), ''])
    for (const title of ['Early', 'Late']) await expect.poll(async () => (await thread(title)).pr?.repo, { timeout: 90_000 }).toBe(now)
    await page.screenshot({ path: test.info().outputPath('another-name.png') })
  })

  await test.step('another name for the main branch: a new thread starts from it, the earlier ones belong to it, and Merge when ready merges into it', async () => {
    await fakeGithub.changePullRequest(now, 1, 'checks', { conclusion: 'failure' })
    expect(await onThread(page, route, 'Early', 'setPrSwitch', 'mergeWhenReady', true)).toBe('')
    await fakeGithub.renameDefaultBranch(now, 'trunk')
    await expect.poll(async () => (await Promise.all(['Early', 'Late'].map(thread))).map(one => one.base), { timeout: 180_000 }).toEqual(['origin/trunk', 'origin/trunk'])
    await begin(page, 'Fresh')
    await expect.poll(() => answers.get('Fresh')?.[0] ?? '', { timeout: 90_000 }).toMatch(/FROM_TRUNK\s+origin\/trunk/)
    expect((await thread('Fresh')).base).toBe('origin/trunk')
    await fakeGithub.changePullRequest(now, 1, 'checks', { conclusion: 'success' })
    await expect.poll(async () => (await fakeGithub.pullRequests(now)).find(one => one.title === 'Early')?.state, { timeout: 180_000 }).toBe('closed')
    await expect(cardState(page, 'Early')).toHaveAttribute('data-thread-state', 'resolved', { timeout: 90_000 })
    await page.screenshot({ path: test.info().outputPath('another-main-branch.png') })
  })
})

test('a repository that is archived, and then deleted: each says what does not work any more, and what was checked out stays', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
  test.setTimeout(600_000)
  allowFakeGithubFavicon(consoleGuard)
  consoleGuard.allow(CONNECTION_LOST)
  const { model, answers } = await threadsThatWork(scriptedModel)
  const { route, installed, workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard })
  const name = installed.repositories[0]!.fullName
  await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })

  await test.step('archived: a thread hears it from GitHub when it pushes, and Merge when ready says why it did not merge', async () => {
    await begin(page, 'Early')
    await expect.poll(async () => (await fakeGithub.pullRequests(name)).length, { timeout: 120_000 }).toBe(1)
    await fakeGithub.changePullRequest(name, 1, 'checks', { conclusion: 'failure' })
    await expect.poll(() => onThread(page, route, 'Early', 'setPrSwitch', 'mergeWhenReady', true), { timeout: 60_000 }).toBe('')
    await fakeGithub.archiveRepository(name)
    await fakeGithub.changePullRequest(name, 1, 'checks', { conclusion: 'success' })
    await expect(page.getByText(/pull request #1 was not merged: .*archived so is read-only/)).toBeVisible({ timeout: 180_000 })
    await begin(page, 'Archived')
    await expect.poll(() => answers.get('Archived')?.join('\n') ?? '', { timeout: 90_000 }).toMatch(/archived so it is read-only[\s\S]*archived so is read-only/)
    await page.screenshot({ path: test.info().outputPath('archived.png') })
  })

  await test.step('deleted: the workspace stops and says why; started again it has the files, and a thread works in them', async () => {
    await fakeGithub.deleteRepository(name)
    await expect(page.getByText(en('cloud.workspace.reason.repository_removed'), { exact: false })).toBeVisible({ timeout: 120_000 })
    await page.screenshot({ path: test.info().outputPath('deleted.png') })
    await page.getByRole('button', { name: en('cloud.agents.action.start'), exact: true }).click()
    await expect(page.getByText(en('cloud.workspace.startup.disconnected'))).toBeVisible({ timeout: 180_000 })
    await page.screenshot({ path: test.info().outputPath('deleted-and-started.png') })
    await page.getByRole('button', { name: en('cloud.workspace.startup.open') }).click()
    await gotoReady(page, `/o/${org.slug}/agents/w/${workspace.id}?route=${encodeURIComponent(route)}`, () => expect(page.getByTestId('project-chat-input')).toBeVisible())
    await begin(page, 'Gone')
    await expect.poll(() => answers.get('Gone')?.length ?? 0, { timeout: 120_000 }).toBe(2)
    expect(inContainer(workspace.id, `ls /data/workspace/${name}`)).toContain('README.md')
    await page.screenshot({ path: test.info().outputPath('deleted-thread.png') })
    console.log(answers.get('Gone'))
  })
})
