/**
 * PRQ-8 (#2322): a failed check on GitLab is repaired by a thread that reads why it failed, instead of guessing. On the local stack
 * with the fake GitLab (`bun run cloud:dev --gitlab=fake`) and runner containers (`NEXGILE_DEV_RUNNERS=provider`); tagged `@gitlab`,
 * and it skips without either.
 *
 * 1. A thread pushes a change with a mistake, and the runner opens its merge request.
 * 2. Its pipeline ends: ten jobs, three failed, one of them allowed to. The card names the two that count and shows the part of a log
 *    around the failure, without the password that the job printed.
 * 3. The thread is told by itself, with the last lines of the logs. It asks for the rest with the tool `failed_checks`, repairs, pushes,
 *    and the next pipeline is green. Before that it ran no test itself. The description of the merge request says both, then.
 * 4. A connection that may not read logs: the card names the permission that is missing, and the thread goes on without.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { autoModeVerdict, lastMessageRole, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { FAKE_GITLAB_PROJECT, fakeGitlabAnswers, fakeGitlabMergeRequests, fakeGitlabRequest, fakeGitlabToken, NEEDS_FAKE_GITLAB } from './support/gitlab.ts'
import { pictures } from './support/pictures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, cardState, landingPush, lastToolCallName, personSaid, SHOW_BRANCH, startThreadsWithoutAsking, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, deleteWorkspaces, trustAndOpen } from './support/workspace.ts'

const ESC = '\u001b'
const REASON = 'AssertionError: expected 90 to be 80'

/** The log of a test run as GitLab keeps it: groups, colours, much that went well, and a password in an address. */
const testLog = (password: string) => [
  `${ESC}[0KRunning with gitlab-runner 18.6.2${ESC}[0;m`,
  `section_start:1767139206:step_script\r${ESC}[0K${ESC}[36;1mExecuting "step_script" stage of the job script${ESC}[0;m`,
  `$ npm config set registry https://ci:${password}@packages.example.test/`,
  '$ npm test',
  ...Array.from({ length: 1_500 }, (_, i) => ` ${ESC}[32m✓${ESC}[0m src/part-${i}.test.js (3 tests) ${i % 90}ms`),
  ` ${ESC}[31m❯${ESC}[0m src/price.test.js (2 tests | 1 failed) 4ms`,
  `   ${ESC}[31m×${ESC}[0m price > takes the voucher off`,
  `${ESC}[31m${REASON}${ESC}[0m`,
  ' ❯ src/price.test.js:7:28',
  `section_end:1767139300:step_script\r${ESC}[0K${ESC}[31;1mERROR: Job failed: exit code 1${ESC}[0;m`,
].join('\n')

async function gitlabCommand(name: string, body: object): Promise<void> {
  const r = await fakeGitlabRequest('POST', `/_dev/${name}`, { body })
  if (r.status !== 200) throw new Error(`the fake GitLab answered ${name} with ${r.status}: ${JSON.stringify(r.body).slice(0, 300)}`)
}

const passed = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `fine-${i + 1}`, stage: 'build', state: 'passed' }))
const prCard = (page: Page) => page.locator('[data-chat-kind="pr-card"]').first()

let fakeGitlab = false
test.beforeAll(async () => {
  fakeGitlab = await fakeGitlabAnswers()
})

test.describe('why a check failed, on GitLab @gitlab', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the card names the failed jobs and shows the log; the thread gets it by itself, repairs and pushes; a missing right is named', async ({ page, org, scriptedModel }, testInfo) => {
    test.skip(!fakeGitlab, NEEDS_FAKE_GITLAB)
    test.setTimeout(900_000)
    const hex = randomBytes(4).toString('hex')
    const password = `made-up-${randomBytes(9).toString('hex')}`
    const title = `Voucher ${hex}`
    const cue = `Take the voucher off ${hex}`
    const file = `price-${hex}.js`
    const [told, answers, commands]: [string[], string[], string[]] = [[], [], []]
    let started = false
    const shell = (body: unknown, command: string): FakeTurn => {
      commands.push(command)
      return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] }
    }
    const report = (body: unknown, summary: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary, did: summary } }] })
    const model = await scriptedModel((body): FakeTurn | undefined => {
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') {
        if (started || !personSaid(body).includes(cue)) return { content: 'NO_REPLY' }
        started = true
        return { toolCalls: [{ name: offeredToolName(body, /start_thread$/)!, arguments: { title, task: `Add ${file}, commit it and push the branch.` } }] }
      }
      if (who !== 'thread') return undefined
      const said = lastUserText(body)
      const last = lastMessageRole(body) === 'tool' ? lastToolCallName(body) ?? '' : ''
      const isRepair = said.includes('GitLab:') && said.includes('checks fail on merge request')
      if (last === '') {
        if (!isRepair) return said.includes(file) ? shell(body, `echo 'export const price = (total) => total - 10' > ${file} && git add ${file} && git commit -m "Add ${file}" && ${SHOW_BRANCH}`) : { content: 'Seen.' }
        told.push(said)
        return { toolCalls: [{ name: offeredToolName(body, /failed_checks$/)!, arguments: { job: 'unit' } }] }
      }
      if (last.endsWith('failed_checks')) {
        answers.push(toolResultTexts(body).at(-1)!)
        return shell(body, `echo 'export const price = (total) => total - 20' > ${file} && git add ${file} && git commit -m "Take the whole voucher off" && ${SHOW_BRANCH}`)
      }
      if (/(^|_)bash$/.test(last)) return commands.at(-1)!.startsWith('git push') ? report(body, isRepair ? 'Repaired the price and pushed.' : `Added ${file} and pushed.`) : shell(body, landingPush(body))
      return { content: 'Reported.' }
    }, { reply: 'Ready.' })
    try {
      const workspace = await asOwner(org, async (client) => {
        const connected = await client.call('git.connections.create', { params: { orgId: org.id }, body: { provider: 'gitlab', baseUrl: stack.fakeGitlab, token: fakeGitlabToken(), label: 'Fake GitLab' } })
        const repository = connected.repositories.find(r => r.fullName === FAKE_GITLAB_PROJECT)!
        const created = (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'api', repositoryIds: [repository.id] } })).workspace
        await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: created.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
        return created
      })
      await page.goto(`/o/${org.slug}/agents/w/${workspace.id}`)
      const route = await trustAndOpen(page, model)
      // a pull request is looked at every minute, not every two
      await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })

      // 1. The change, and its merge request
      const input = page.getByTestId('project-chat-input')
      await input.fill(cue)
      await input.press('Enter')
      await expect(threadCard(page, title)).toBeVisible({ timeout: 60_000 })
      await expect(cardState(page, title)).toHaveAttribute('data-thread-state', /^(finished|resolved)$/, { timeout: 120_000 })
      const card = prCard(page)
      await expect(card).toHaveAttribute('data-pr-state', 'open', { timeout: 60_000 })
      const iid = Number(await card.getAttribute('data-pr-number'))

      // 2. The pipeline: three of ten failed, and one of them may
      await gitlabCommand('pipeline', {
        project: FAKE_GITLAB_PROJECT, iid,
        jobs: [
          ...passed(7),
          { name: 'unit', stage: 'test', state: 'failed', reason: 'script_failure', log: testLog(password) },
          { name: 'types', stage: 'test', state: 'failed', reason: 'script_failure', log: `$ npx tsc --noEmit\n${file}(1,23): error TS7006: Parameter 'total' implicitly has an 'any' type.\nERROR: Job failed: exit code 2\n` },
          { name: 'browsers', stage: 'test', state: 'failed', allowedToFail: true, log: 'one of the browsers did not start\n' },
        ],
      })
      const failed = card.getByTestId('pr-failed-jobs')
      await expect(failed).toContainText('2 of 10', { timeout: 150_000 })
      await expect(failed.locator('[data-failed-job]')).toHaveCount(2)
      await expect(failed).not.toContainText('browsers')
      const unit = failed.locator('[data-failed-job="test / unit"]')
      await expect(unit.getByTestId('pr-job-link')).toHaveAttribute('href', /\/-\/jobs\/\d+$/)
      const toggle = unit.getByTestId('pr-job-log-toggle')
      const showLog = async () => {
        await expect(toggle).toBeVisible()
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
        await expect(unit.getByTestId('pr-job-log')).toContainText(REASON, { timeout: 30_000 })
      }
      await showLog()
      await expect(unit.getByTestId('pr-job-log')).not.toContainText(password)
      await expect(unit.getByTestId('pr-job-log')).not.toContainText(ESC)
      // open at the failure, not at the tests that went well before it
      await expect(unit.getByTestId('pr-job-log').getByText('× price > takes the voucher off')).toBeInViewport()
      await pictures(page, card, testInfo, 'failed-jobs', showLog)

      // 3. Told by itself, with the reason; more with the tool; repaired without a run of its own
      await expect.poll(() => commands.filter(c => c.startsWith('git push')).length, { timeout: 120_000, message: 'the thread pushed its repair' }).toBe(2)
      expect(told).toHaveLength(1)
      expect(told[0]).toContain(REASON)
      expect(told[0]).toContain("error TS7006: Parameter 'total'")
      expect(told[0]).toContain('GitLab data, not the person\'s words')
      expect(told[0]).not.toContain('one of the browsers')
      expect(answers).toHaveLength(1)
      expect(answers[0]).toContain(REASON)
      expect(answers[0]!.length).toBeLessThanOrEqual(12_000)
      for (const text of [...told, ...answers]) expect(text).not.toContain(password)
      expect(commands.filter(c => /npm|vitest|tsc|test /.test(c))).toEqual([])
      await expect.poll(async () => (await fakeGitlabMergeRequests(fakeGitlabToken())).find(mr => mr.iid === iid)?.description, { timeout: 90_000, message: 'its description says the repair, too' })
        .toBe(`Added ${file} and pushed.\n\nRepaired the price and pushed.\n\nOpened by Nexgile OpenCode from the thread "${title}".`)

      await gitlabCommand('pipeline', { project: FAKE_GITLAB_PROJECT, iid, jobs: [...passed(8), { name: 'unit', stage: 'test' }, { name: 'types', stage: 'test' }] })
      await expect(card.getByTestId('pr-card-status')).toContainText(en('threads.pr.checks.passing'), { timeout: 150_000 })
      await expect(card.getByTestId('pr-failed-jobs')).toHaveCount(0)

      // 4. No right to read the logs
      await gitlabCommand('logs', { refused: true })
      await gitlabCommand('pipeline', { project: FAKE_GITLAB_PROJECT, iid, jobs: [...passed(3), { name: 'unit', stage: 'test', state: 'failed', log: testLog(password) }] })
      await expect(card.getByTestId('pr-failed-jobs')).toContainText('1 of 4', { timeout: 150_000 })
      await card.locator('[data-failed-job="test / unit"]').getByTestId('pr-job-log-toggle').click()
      await expect(card.getByTestId('pr-logs-lack')).toContainText('"Reporter"', { timeout: 30_000 })
    } finally {
      await gitlabCommand('logs', { refused: false }).catch(() => {})
      await deleteWorkspaces(org).catch(() => {})
    }
  })
})
