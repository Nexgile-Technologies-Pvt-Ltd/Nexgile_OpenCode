/**
 * CWK-2 (#1916): the box "Cowork builds this" in an item, the page of a run and **Ask for a change**, in every state a run can be in. The
 * platform's answers are given by the test (`support/cloud-run-answers.ts`), so no workspace and no model is needed; a real run
 * from its start to its pull request is in `specs-run-in-cloud.e2e.ts`.
 *
 * - Every end a run can have, in the words of the item and of its page: at its tests, three hours long, at its limit, stopped, cut off,
 *   refused by the Git host, without a pull request, merged; light and dark, with axe.
 * - Answers that take seconds, that refuse and that never come; the same words sent twice are one request; a late answer
 *   does not bring a stopped run back.
 * - A run that ended because the AI did not answer: an owner connects a provider there or reads what the provider said, an editor reads who can.
 * - A run that waits to ask its AI model again: **Try now**, what is said until the run answers, a workspace that does not answer, and who has no button.
 * - A story of five items, the runs before, a run from before there were steps.
 * - 1440 to 320 pixels, the zoom of 200 %, a finger, the keyboard alone, less motion.
 */
import type { Locator, Page } from '@playwright/test'
import type { AgentReadiness, CloudRun } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { ago, ALL_DONE, answerCloudRuns, AT_TESTS, BUILT, checkedStep, cloudRunAnswer, leftOver, PLANNED, PULL_REQUEST, readyRun, runStep, triedLine, triedOut, withCheck, withTry, type RunPlace } from './support/cloud-run-answers.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const KEY = 'SHOP'
const box = (page: Page) => page.locator('section.run-box')
const bar = (page: Page, name: string) => box(page).locator(`[data-run-bar="${name}"]`)
const row = (page: Page, name: string) => page.locator(`[data-run-did] > .run-steps [data-run-step="${name}"]`)
const did = (page: Page) => page.locator('[data-run-did]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="ask-for-change"]')

async function anItem(browser: Parameters<SpecsTeamBuilder>[0], specsTeam: SpecsTeamBuilder, page: Page): Promise<{ team: SpecsTeam; at: RunPlace; item: string; pageOf(run: CloudRun): string }> {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: KEY })
  const client = clientOf(team)
  const made = await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Take a voucher code at the checkout', description: { purpose: 'People pay less with a voucher.' } } })
  await page.setViewportSize({ width: 1280, height: 900 })
  const item = specsPaths.item(team.orgSlug, KEY, made.key)
  return { team, at: { orgSlug: team.orgSlug, projectId: project.id, itemKey: made.key, userId: team.owner.userId }, item, pageOf: (run) => `${item}/runs/${run.id}` }
}

async function fits(page: Page, what: string): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${what} needs no scrolling to the side` }).toBeLessThanOrEqual(0)
}

test('what a run says, in the item and on its page, whatever became of it', async ({ page, browser, specsTeam }, testInfo) => {
  test.setTimeout(300_000)
  const { team, at, item, pageOf } = await anItem(browser, specsTeam, page)
  const answers = await answerCloudRuns(page, [])
  const stopped = { state: 'stopped' as const, reason: null }

  const cases: Array<{ what: string; run: CloudRun; title: string; chip: string; inBox: string[]; onPage: string[]; never?: string[]; at?: 'tests' | 'build'; still?: true }> = [
    {
      what: 'at its tests', run: cloudRunAnswer(at), title: 'Cowork builds this', chip: 'Running', at: 'tests',
      inBox: ['18 minutes, $1.40 of $5', 'Now: 14 of 22 tests pass', 'Watch', 'Stop'],
      onPage: ['What the agents do', 'started by Olivia Owner', '2 agents read first', 'The requirement, the design, 1 meeting, 38 files of code', '6 files changed, 212 lines, on a branch of its own', '14 of 22 pass', 'Only a person merges.'],
      never: ['Second agent', 'Tries it out', 'Ready for you'],
    },
    {
      what: 'three hours long', title: 'Cowork builds this', chip: 'Running', at: 'build',
      run: cloudRunAnswer(at, { createdAt: ago(200), startedAt: ago(190), spentUsd: 41.5, budgetUsd: 250, steps: [PLANNED, runStep('build', 'running', { startedAt: ago(181), seconds: 60, activeSince: ago(180), numbers: { files: 1204, added: 88_000, removed: 12_345 } }), runStep('tests', 'waits'), runStep('pull_request', 'waits')] }),
      inBox: ['3 hours, 5 minutes, $41.50 of $250', 'Now: 1,204 files changed so far'], onPage: ['1,204 files changed, 100,345 lines, on a branch of its own', '3 hr, 1 min'],
    },
    {
      what: 'ready', run: readyRun(at), title: 'Cowork built this', chip: 'Ready for you', inBox: ['22 minutes, $2.90 of $5', 'See what was done'],
      onPage: ['What the agents did', '22 of 22 pass, 5 of them new', en('specs.cloudRun.page.leftOrChange'), 'Merge it on GitHub', 'Merge it in its thread', 'Read pull request 219', 'Ask for a change'],
    },
    {
      what: 'tried out in the running application', run: readyRun(at, { steps: withTry(), tries: [triedOut()] }), title: 'Cowork built this', chip: 'Ready for you', inBox: ['29 minutes, $2.90 of $5'],
      onPage: ['Tried it out 7 min', 'All 3 "Done when" lines hold', 'Signed in on two devices.', '3 of 3 hold', 'Every item of both baskets is there', '0:14', 'The higher number wins', '0:38', 'A failed merge keeps this basket', '0:55', 'also in the window of a phone'],
      never: ['went back to the agent', 'did not get'],
    },
    {
      what: 'one line does not hold and is being repaired', title: 'Cowork builds this', chip: 'Running',
      run: cloudRunAnswer(at, { steps: [...withTry().slice(0, 1), runStep('build', 'running', { seconds: 900, numbers: { files: 6, added: 180, removed: 32 } }), runStep('tests', 'waits'), runStep('try', 'waits', { startedAt: ago(4), seconds: 200 }), runStep('pull_request', 'waits')], tries: [triedOut({ lines: [triedLine(1), triedLine(2, 'does_not_hold', { sentence: 'Two socks here and one there became three.' }), triedLine(3, 'could_not_try', { sentence: 'The connection could not be cut.', second: undefined })], extras: [{ what: 'Paying with an empty basket', result: 'holds', sentence: 'It said that the basket is empty.', second: 61 }], refused: ['cdn.example.com'] })] }),
      inBox: ['Now: 6 files changed so far'],
      onPage: ['1 of 3 hold', 'Two socks here and one there became three.', 'The connection could not be cut.', 'What does not hold went back to the agent that built it.', 'What a user can do wrong', 'Paying with an empty basket', '1:01', 'did not get it: cdn.example.com'],
    },
    {
      what: 'an application that could not be started', title: 'Cowork built this', chip: 'Ready for you',
      run: readyRun(at, { steps: withTry({ state: 'not_possible', reason: 'not_started', numbers: {}, startedAt: null, endedAt: null, seconds: 0, summary: 'The application could not be started: nobody has said how it starts: the workstream has no run command, and the repository has no .nexgile/start.json.' }), tries: [triedOut({ state: 'not_started', why: 'nobody has said how it starts', lines: [], phone: false, recordingSeconds: null })] }),
      inBox: ['See what was done'], onPage: ['The application could not be started: nobody has said how it starts', 'Read pull request 219'], never: ['Done when'],
    },
    {
      what: 'at its limit in the middle of the build', title: 'Cowork needs you', chip: 'Needs you',
      run: cloudRunAnswer(at, { status: 'needs_you', threadState: 'needs_you', spentUsd: 5.02, steps: [PLANNED, runStep('build', 'running', { seconds: 600, numbers: { files: 3, added: 20, removed: 2 } }), runStep('tests', 'waits'), runStep('pull_request', 'waits')] }),
      inBox: ['14 minutes, $5.02 of $5', en('specs.cloudRun.panel.needsYou'), 'Open thread', 'Stop'], onPage: [en('specs.cloudRun.panel.needsYou'), 'Open thread'], never: ['Now:'],
    },
    {
      what: 'stopped by a person', title: 'Cowork was stopped', chip: 'Stopped',
      run: cloudRunAnswer(at, { status: 'stopped', threadState: 'stopped', errorCode: 'stopped_by_person', errorMessage: 'A person stopped it.', finishedAt: ago(1), mayAskForChange: true, steps: [PLANNED, runStep('build', 'stopped', stopped), runStep('tests', 'waits'), runStep('pull_request', 'waits')] }),
      inBox: ['A person stopped it.', 'See what was done'], onPage: ['nexgile/thread-1/keep-the-basket', 'Ask for a change'], never: ['Now:', 'Read pull request'],
    },
    {
      what: 'cut off when its machine died in the tests', title: 'Cowork was stopped', chip: 'Stopped',
      run: cloudRunAnswer(at, { status: 'stopped', threadState: 'stopped', errorCode: 'thread_stopped', errorMessage: 'The workspace stopped.', finishedAt: ago(1), steps: [PLANNED, BUILT, runStep('tests', 'stopped', { ...stopped, numbers: { passed: 14, total: 22 } }), runStep('pull_request', 'waits')] }),
      inBox: ['The workspace stopped.'], onPage: ['14 of 22 pass'], 
    },
    {
      what: 'refused by the Git host, with tests that fail', title: 'Cowork is finished', chip: 'Finished',
      run: readyRun(at, { prUrl: null, steps: [PLANNED, BUILT, runStep('tests', 'failed', { reason: 'tests_failed', numbers: { passed: 20, failed: 2, total: 22 }, summary: 'Two tests of the old checkout fail.' }), runStep('pull_request', 'failed', { reason: 'push_refused' })] }),
      inBox: ['Tests: 2 of 22 tests failed.', 'Pull request: The Git host did not take the branch.', 'See what was done'], onPage: ['2 of 22 tests failed.', 'Two tests of the old checkout fail.', 'The Git host did not take the branch.'], never: ['Ready for you', 'Read pull request'],
    },
    {
      what: 'nobody read first, no tests here, no pull request wanted', title: 'Cowork is finished', chip: 'Finished',
      run: readyRun(at, { prUrl: null, steps: [runStep('plan', 'not_possible', { reason: 'no_plan' }), BUILT, runStep('tests', 'not_possible', { reason: 'no_tests', summary: 'This repository has no tests.' }), runStep('pull_request', 'not_possible', { reason: 'not_wanted' })] }),
      inBox: ['See what was done'], onPage: ['It built without the two agents having read first.', 'No test ran.', 'This repository has no tests.', 'Nobody asked for a pull request. The work is on its branch.'], never: ['agents read first '],
    },
    {
      what: 'waits for a free place', title: 'Cowork will build this', chip: 'Waits for its turn',
      run: cloudRunAnswer(at, { status: 'queued', heldBy: 'active_runs', threadState: null, threadId: null, startedAt: null, spentUsd: null, steps: ['plan', 'build', 'tests', 'pull_request'].map((name) => runStep(name as 'plan', 'waits')) }),
      inBox: ['Watch', 'Stop'], onPage: ['Plan', 'Builder'], never: ['nder a minute'],
    },
    {
      // QAL-1: it said "Cowork builds this" with a turning wheel until the bill was paid
      what: 'its AI model does not answer: it waits, and nothing turns', title: en('specs.cloudRun.box.aiWaits'), chip: en('specs.cloudRun.status.aiWaits'), at: 'build', still: true,
      run: cloudRunAnswer(at, { errorCode: 'ai_failed', errorMessage: 'Payment Required: add credit to go on.', steps: [PLANNED, runStep('build', 'running', { seconds: 30, activeSince: ago(1) }), runStep('tests', 'waits'), runStep('pull_request', 'waits')] }),
      inBox: ['Why it waits: Payment Required: add credit to go on.', 'Stop'], onPage: ['Why it waits: Payment Required: add credit to go on.'], never: ['Now:', 'Cowork builds this'],
    },
    {
      what: 'a second agent checks it for the second time', title: 'Cowork builds this', chip: 'Running',
      run: cloudRunAnswer(at, { steps: withCheck([PLANNED, BUILT, runStep('tests', 'waits'), runStep('pull_request', 'waits')], checkedStep({ state: 'running', endedAt: null, activeSince: ago(1), numbers: { rounds: 1, findings: 1, left: 1 }, summary: null })) }),
      inBox: ['Now: a second agent checks the work'], onPage: ['Now: a second agent checks the work', 'Second agent'], never: ['Left for you'],
    },
    {
      what: 'the builder puts right what the second agent found', title: 'Cowork builds this', chip: 'Running', at: 'build',
      run: cloudRunAnswer(at, { steps: withCheck([PLANNED, runStep('build', 'running', { seconds: 720, activeSince: ago(1), numbers: { files: 6, added: 180, removed: 32 } }), runStep('tests', 'waits'), runStep('pull_request', 'waits')], checkedStep({ state: 'waits', numbers: { rounds: 1, findings: 1, left: 1 }, summary: null })) }),
      inBox: ['Now: the builder puts right what the second agent found'], onPage: ['Now: the builder puts right what the second agent found'], never: ['Left for you'],
    },
    {
      what: 'three checks, and something that stops it is left', title: 'Cowork built this', chip: 'Ready for you',
      run: readyRun(at, {
        steps: withCheck(ALL_DONE, checkedStep({ state: 'failed', reason: 'findings_left', numbers: { rounds: 3, findings: 2, left: 1 }, summary: 'Found that a failed merge emptied the basket. After 3 checks one finding is left for you.' })),
        left: leftOver({ lines: [
          { weight: 'stops', criterion: 3, place: 'src/basket/merge.ts:41', text: 'The basket is emptied before the merge is known to have worked. The server answers 500: the basket is gone.' },
          { weight: 'should', rule: 'Names of days', text: 'A week is not named. <img src=x onerror=alert(1)>' },
        ], more: 2 }),
      }),
      inBox: ['Second agent checks: Something that the second agent found is left for you.', 'See what was done'],
      onPage: ['3 rounds', 'After 3 checks one finding is left for you.', 'Left for you', 'Put right before you merge, "Done when" line 3', 'The server answers 500: the basket is gone.', 'src/basket/merge.ts:41', 'Should be put right, Names of days', '<img src=x', '2 more had no room here.', 'Read pull request 219'],
    },
    {
      what: 'nobody checked it, and no pull request was wanted', title: 'Cowork is finished', chip: 'Finished',
      run: readyRun(at, { prUrl: null, steps: withCheck([...ALL_DONE.slice(0, 3), runStep('pull_request', 'not_possible', { reason: 'not_wanted' })], checkedStep({ state: 'not_possible', reason: 'check_budget', numbers: {}, summary: null })), left: leftOver({ notChecked: 'budget', lines: [] }) }),
      inBox: ['See what was done'], onPage: ['No second agent checked it: the budget was used up.', 'No second agent checked this change: the budget was used up before. Read it with more care.'],
    },
  ]
  await openShown(page, team, item, page.locator('[data-item-title]'))
  await expect(box(page)).toHaveCount(0)
  /** Whether something of this part turns or breathes without an end. */
  const moves = (part: Locator) => part.evaluate((element) => element.getAnimations({ subtree: true }).some((one) => one.playState === 'running' && one.effect?.getTiming().iterations === Infinity))
  for (const { what, run, title, chip, inBox, onPage, never = [], at: step, still } of cases) {
    await test.step(what, async () => {
      answers.runs = [run]
      await openShown(page, team, item, box(page))
      await expect(box(page).getByRole('heading')).toHaveText(title)
      for (const words of inBox) await expect(box(page), `${what}, in the item`).toContainText(words)
      for (const words of never) await expect(box(page), `${what}, in the item`).not.toContainText(words)
      const isActive = ['queued', 'starting', 'running', 'needs_you'].includes(run.status)
      await expect(box(page).locator('[data-run-stop]')).toHaveCount(isActive ? 1 : 0)
      if (step) await expect(bar(page, step)).toHaveAttribute('aria-current', 'step')
      if (step) await expect.poll(() => moves(box(page)), { message: `${what}, in the item` }).toBe(!still)
      await openShown(page, team, pageOf(run), did(page))
      await expect(page.locator('[data-run-stage]')).toHaveText(chip)
      if (step) await expect.poll(() => moves(page.locator('.run-page')), { message: `${what}, on its page` }).toBe(!still)
      await expect(page.locator('[data-run-stop]')).toHaveCount(isActive ? 1 : 0)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Take a voucher code at the checkout')
      for (const words of onPage) await expect(page.locator('.run-page'), `${what}, on its page`).toContainText(words)
      for (const words of never) await expect(page.locator('.run-page'), `${what}, on its page`).not.toContainText(words)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
      }
    })
  }
  // six bars, each in words, and no step said by its colour alone
  answers.runs = [cases[9]!.run]
  await openShown(page, team, item, box(page))
  expect(await box(page).locator('[data-run-bar] > .sr-only').allTextContents()).toEqual(['Step 1 of 4, Plan, done', 'Step 2 of 4, Build, done', 'Step 3 of 4, Tests, failed', 'Step 4 of 4, Pull request, failed'])
  await expect(bar(page, 'tests').locator('svg')).toHaveCount(1)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await box(page).screenshot({ path: testInfo.outputPath(`box-failed-${colorScheme}.png`) })
  }
  // the two pictures of the task
  answers.runs = [cases[0]!.run]
  await openShown(page, team, item, box(page))
  await page.screenshot({ path: testInfo.outputPath('item.png') })
  answers.runs = [cases[2]!.run]
  await openShown(page, team, pageOf(answers.runs[0]!), did(page))
  await page.screenshot({ path: testInfo.outputPath('page.png') })
  // and the one of CWK-4, as wide as it is there
  await page.setViewportSize({ width: 1440, height: 900 })
  answers.runs = [cases[3]!.run]
  await openShown(page, team, pageOf(answers.runs[0]!), page.locator('[data-run-done-when]'))
  expect(await page.locator('[data-run-done-when] [data-run-tried]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-run-tried')))).toEqual(['holds', 'holds', 'holds'])
  await page.screenshot({ path: testInfo.outputPath('page-tried.png') })
  // The one of CWK-3: what the second agent found, and under Done when what is left for the person
  answers.runs = [readyRun(at, { steps: withCheck(withTry()), tries: [triedOut()], left: leftOver() })]
  await openShown(page, team, pageOf(answers.runs[0]!), page.locator('[data-run-left-for-you]'))
  await expect(page.locator('[data-run-step=check]')).toContainText('Found that a failed merge emptied the basket. The builder fixed it, then nothing was found.')
  const [when, left] = await Promise.all(['[data-run-done-when]', '[data-run-left-for-you]'].map((part) => page.locator(part).boundingBox()))
  expect(left!.y).toBeGreaterThan(when!.y + when!.height)
  await page.screenshot({ path: testInfo.outputPath('page-checked.png') })
  // whoever reads the page finds the way back
  await page.locator('[data-run-item]').click()
  await expect(page).toHaveURL(new RegExp(`${item}$`))
})

test('a run that ended because the AI did not answer: the owner repairs the connection from there, an editor reads who can', async ({ page, browser, specsTeam, scriptedModel }) => {
  test.setTimeout(240_000)
  const EDITOR = 'editor@acme.test'
  const answering = await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' })
  const { team, at, item, pageOf } = await anItem(browser, async (engine) => specsTeam(engine, [{ email: EDITOR, orgRole: 'editor' }]), page)
  await addProjectMember(team, at.projectId, EDITOR, 'editor')
  const editor = team.people[EDITOR]!.page
  const refused = 'Its turn failed before it reported. Invalid Credentials: Your API key or OAuth token is missing or invalid.'
  const waits = (['tests', 'pull_request'] as const).map((name) => runStep(name, 'waits'))
  const failed = cloudRunAnswer(at, { status: 'failed', threadState: 'failed', errorCode: 'thread_failed', errorMessage: refused, finishedAt: ago(3), spentUsd: 0, steps: [runStep('plan', 'failed'), runStep('build', 'waits'), ...waits] })
  const inTheMiddle = { ...failed, steps: [PLANNED, runStep('build', 'failed'), ...waits] }
  const trouble = (of: Page) => of.locator('[data-run-ai-trouble]')
  const answers = await answerCloudRuns(page, [failed])
  const theirs = await answerCloudRuns(editor, [failed])
  const places: ReadonlyArray<[string, (of: Page) => Locator]> = [[item, box], [pageOf(failed), did]]

  await test.step('an editor reads who can connect one, in the item and on the page of the run', async () => {
    for (const [url, there] of places) {
      await openShown(editor, team, url, there(editor))
      await expect(there(editor)).toContainText(refused)
      await expect(trouble(editor)).toHaveText(en('specs.agent.errors.agentNotReady'))
      await expect(trouble(editor).getByRole('button')).toHaveCount(0)
      await expectNoSeriousViolations(editor)
    }
  })

  await test.step('a run whose first steps were done had answers, from a key of its own workspace: nothing is said of the organisation', async () => {
    answers.runs = [inTheMiddle]
    await openShown(page, team, item, box(page))
    await expect(box(page)).toContainText(refused)
    await holds(() => trouble(page).count(), 0, 1000, 'what is missing')
    answers.runs = [failed]
  })

  await test.step('the owner connects one there, from 1440 to 320 pixels; the words that say so have the focus, and stay', async () => {
    for (const [url, there] of places) {
      await openShown(page, team, url, there(page))
      await expect(trouble(page)).toContainText(en('specs.agent.missing.none'))
      for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await fits(page, `${url} at ${width} px`)
        await expectNoSeriousViolations(page)
      }
    }
    await openShown(page, team, item, box(page))
    await trouble(page).locator('[data-ai-connect]').click()
    const form = page.locator('[data-settings-dialog="add-ai-connection"]')
    const of = (name: string) => form.locator(`[data-ai-field="${name}"]`)
    await of('preset').selectOption('custom')
    await of('apiKey').fill('e2e-fake-model-key')
    await of('baseUrl').fill(answering.baseUrl)
    await of('models').fill(answering.model)
    await of('models').press('Tab')
    await form.locator('[data-ai-connection-save]').click()
    const done = trouble(page).locator('[data-ai-missing="done"]')
    await expect(done).toBeFocused({ timeout: 30_000 })
    await holds(() => done.count(), 1, 1000, 'the words that a provider is connected')
    // whoever opens the item next has nothing to repair
    for (const [of, state] of [[page, answers], [editor, theirs]] as const) {
      expect(state.runs).toHaveLength(1)
      await openShown(of, team, item, box(of))
      await expect(box(of)).toContainText(refused)
      await holds(() => trouble(of).count(), 0, 1000, 'what is missing')
    }
  })

  await test.step('the provider refused the key, or is out of credit: what it said, also in the middle of the work', async () => {
    const say = async (readiness: AgentReadiness) => {
      for (const of of [page, editor]) {
        await of.unroute(/\/agent-readiness$/)
        await of.route(/\/agent-readiness$/, (route) => route.fulfill({ json: { ...readiness, canFix: of === page } }))
      }
    }
    answers.runs = theirs.runs = [inTheMiddle]
    await say({ ready: false, reason: 'connection_failing', canFix: true, connection: { name: 'Our Claude', lastError: { code: 'invalid_api_key', at: ago(4) } } })
    await openShown(page, team, item, box(page))
    await expect(trouble(page)).toContainText(en('specs.agent.missing.failing'))
    await expect(trouble(page).locator('[data-ai-settings]')).toHaveAttribute('href', `/o/${team.orgSlug}/settings/ai`)
    await openShown(editor, team, item, box(editor))
    await expect(trouble(editor)).toHaveText(en('specs.agent.errors.agentConnectionFailing'))

    await say({ ready: true, reason: null, canFix: true, connection: { name: 'Our Claude', lastError: { code: 'billing_error', at: ago(4) } } })
    await openShown(page, team, pageOf(failed), did(page))
    await expect(page.locator('[data-connection-trouble]')).toContainText(en('web.settings.ai.lastErrorBilling'))
    await expectNoSeriousViolations(page)
    await page.locator('[data-connection-trouble-settings]').click()
    await expect(page).toHaveURL((url) => url.pathname === `/o/${team.orgSlug}/settings/ai`)
  })
})

test('answers that take seconds, that refuse and that never come', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, at, item, pageOf } = await anItem(browser, specsTeam, page)
  consoleGuard.allow(/cloud-runs|Failed to load resource/)
  const run = cloudRunAnswer(at)
  const answers = await answerCloudRuns(page, [run])
  const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
  const json = (code: string, message: string, more: object = {}) => ({ json: { error: { code, message, requestId: 'req_e2e', ...more } } })

  // The item cannot read its runs: it says so, and shows them after Try again
  answers.instead = async (route) => { await route.fulfill({ status: 503, ...json('unavailable', 'Not now.') }); return true }
  await page.goto(item)
  const unread = page.locator('main [data-specs-problem]')
  await expect(unread).toBeVisible({ timeout: 45_000 })
  await expect(box(page)).toHaveCount(0)
  answers.instead = undefined
  await unread.getByRole('button', { name: en('specs.project.retry') }).click()
  await expect(box(page)).toBeVisible()
  await expect(unread).toHaveCount(0)

  // Reading takes three seconds: the page says that it reads, and then shows it
  answers.instead = async () => { await wait(3_000); return false }
  await page.goto(pageOf(run))
  await expect(page.getByText('Reading the run…')).toBeAttached()
  await expect(did(page)).toBeVisible({ timeout: 20_000 })

  // Stop pressed twice while its answer is on its way is one request; a read that began before it does not bring the run back
  const over = { ...run, status: 'stopped' as const, threadState: 'stopped', errorCode: 'stopped_by_person', finishedAt: ago(0), mayAskForChange: true, steps: [PLANNED, BUILT, runStep('tests', 'stopped'), runStep('pull_request', 'waits')] }
  let readBefore: (() => void) | undefined
  answers.instead = async (route, what) => {
    if (what === 'stop') { await wait(1_500); answers.runs = [over]; return false }
    if (readBefore) return false
    // the read that is on its way when Stop is pressed: it answers last, with the run at work
    await new Promise<void>((resolve) => { readBefore = resolve })
    await route.fulfill({ json: { run } }).catch(() => {})
    return true
  }
  await expect.poll(() => readBefore !== undefined, { timeout: 10_000 }).toBe(true)
  await page.locator('[data-run-stop]').dblclick()
  await expect(page.locator('[data-run-stop]')).toBeDisabled()
  await expect(page.locator('[data-run-stop]')).toHaveText(en('specs.cloudRun.panel.stopping'))
  await expect(page.locator('[data-run-stage="stopped"]')).toBeVisible()
  readBefore!()
  await wait(1_000)
  await expect(page.locator('[data-run-stage="stopped"]')).toBeVisible()
  expect(answers.asked).toEqual([{ what: 'stop' }])

  // A change: refused, lost on the way, and taken; the words stay, and the same words are one change
  const ready = readyRun(at, { spentUsd: 4.2 })
  answers.runs = [ready]
  answers.asked.length = 0
  delete answers.instead
  await openShown(page, team, pageOf(ready), did(page))
  await page.locator('[data-run-ask-change]').click()
  await expect(dialog(page).locator('[data-run-change-limit]')).toContainText('This run has spent $4.20 of its $5.')
  const text = dialog(page).locator('[data-run-change-text]')
  const send = dialog(page).locator('[data-run-change-send]')
  await text.fill('   ')
  await expect(send).toBeDisabled()
  await text.fill('x'.repeat(4_001))
  await expect(dialog(page).getByRole('alert')).toContainText('1 character too many.')
  await expect(send).toBeDisabled()
  await text.fill('Say which vouchers are over.')
  for (const [answer, words] of [
    [{ status: 409, ...json('run_active', 'It runs.') }, 'A run of this item has not ended yet. Ask again when it has.'],
    [{ status: 409, ...json('run_takes_no_change', 'Merged.', { details: { reason: 'merged' } }) }, 'The pull request is merged. Start a new run for what is still to change.'],
    [{ status: 422, ...json('secret_in_comment', 'A key.') }, 'This looks like it holds a password or a key, so it was not sent.'],
    [null, en('specs.project.errors.offline')],
  ] as const) {
    answers.instead = async (route, what) => {
      if (what !== 'change') return false
      await (answer ? route.fulfill(answer) : route.abort())
      return true
    }
    await send.click()
    await expect(dialog(page)).toContainText(words)
    await expect(text).toHaveValue('Say which vouchers are over.')
  }
  const round = { ...ready, status: 'running' as const, threadState: 'working', finishedAt: null, round: 2, mayAskForChange: false, changes: [{ round: 2, text: 'Say which vouchers are over.', askedBy: at.userId, askedByName: 'Olivia Owner', at: ago(0) }], steps: [...ALL_DONE, runStep('build', 'running', { round: 2 }), runStep('tests', 'waits', { round: 2 }), runStep('pull_request', 'waits', { round: 2 })] }
  answers.instead = async (_route, what) => {
    if (what === 'change') { await wait(3_000); answers.runs = [round as CloudRun] }
    return false
  }
  answers.asked.length = 0
  await send.dblclick()
  await expect(send).toHaveText('Sending…')
  await expect(send).toBeDisabled()
  await expect(dialog(page)).toBeHidden({ timeout: 20_000 })
  expect(answers.asked).toEqual([{ what: 'change', text: 'Say which vouchers are over.', key: expect.any(String) }])
  await expect(page.locator('[data-run-round="2"]')).toContainText('Round 2: Olivia Owner asked for a change')
  await expect(page.locator('[data-run-ask-change]')).toHaveCount(0)
  await expect(row(page, 'plan')).toHaveCount(0)
  await page.locator('[data-run-round-before="1"] > summary').click()
  await expect(page.locator('[data-run-round-before="1"] [data-run-step="plan"]')).toContainText('2 agents read first')

  // The connection goes while it runs: what was read stays, the page says so, and goes on by itself when it is back
  answers.instead = async (route) => { await route.abort(); return true }
  await expect(page.locator('.run-page')).toContainText(en('specs.project.errors.offline'), { timeout: 15_000 })
  await expect(row(page, 'build')).toHaveAttribute('data-state', 'running')
  delete answers.instead
  await expect(page.locator('.run-page')).not.toContainText(en('specs.project.errors.offline'), { timeout: 15_000 })

  // A run that is not there, and one of another item
  await page.goto(`${item}/runs/01a2bb6e-0000-7000-8000-0000000000ff`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  answers.runs = [{ ...run, itemKey: `${KEY}-77`, itemKeys: [`${KEY}-77`] }]
  await page.goto(pageOf(run))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
})

test('a story of five items, the runs before, a run without steps', async ({ page, browser, specsTeam }) => {
  test.setTimeout(180_000)
  const { team, at, item, pageOf } = await anItem(browser, specsTeam, page)
  const client = clientOf(team)
  const keys = [at.itemKey]
  for (const title of ['Check the code', 'Say when it is over', 'Take it off the sum', 'Print it on the bill']) {
    keys.push((await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: at.projectId }, body: { title } })).key)
  }
  const story = cloudRunAnswer(at, { story: { id: '01a2bb6e-0000-7000-8000-00000000ee01', title: 'Vouchers at the checkout' } as CloudRun['story'], itemKeys: keys })
  const before = readyRun(at, { id: '01a2bb6e-0000-7000-8000-00000000cc02', createdAt: ago(3_000), finishedAt: ago(2_900) })
  // An item that says nothing (its words were taken away after the run began): its run is there all the same
  const wordless = keys[4]!
  const old = readyRun(at, { id: '01a2bb6e-0000-7000-8000-00000000cc03', createdAt: ago(9_000), finishedAt: ago(8_900), steps: [], mayAskForChange: false })
  const answers = await answerCloudRuns(page, [story, before, old])

  await openShown(page, team, item, box(page))
  await expect(box(page)).toHaveCount(1)
  await expect(box(page).locator('[data-run-story]')).toContainText('Vouchers at the checkout')
  for (const key of keys) await expect(box(page).locator('[data-run-story]').getByRole('link', { name: key, exact: true })).toBeVisible()
  await box(page).locator('[data-run-history] > summary').click()
  await expect(box(page).locator('[data-run-history-row]')).toHaveCount(2)
  await expectNoSeriousViolations(page)
  await box(page).locator('[data-run-watch]').click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Vouchers at the checkout')
  await expect(page.locator('.run-page [data-run-story]')).toContainText('It builds the whole story, 5 items:')

  // The run is one, from each of its items; a run from before there were steps has a page too, with what is known of it
  await openShown(page, team, `${specsPaths.item(team.orgSlug, KEY, wordless)}/runs/${story.id}`, did(page))
  await expect(page.locator('[data-run-item]')).toHaveText(wordless)
  await openShown(page, team, specsPaths.item(team.orgSlug, KEY, wordless), box(page))
  await expect(page.locator('[data-run-in-cloud="run"]')).toHaveCount(0)
  await openShown(page, team, pageOf(old), page.locator('.run-page [data-cloud-run]'))
  await expect(did(page)).toHaveCount(0)
  await expect(page.getByRole('link', { name: /pull request/i })).toHaveAttribute('href', PULL_REQUEST)
  await expectNoSeriousViolations(page)

  // QAL (#1865): an item with 26 runs: the newest twenty are read, the box does not call them all, and a press shows the others
  answers.runs = [story, ...Array.from({ length: 25 }, (_, i) => readyRun(at, { id: `01a2bb6e-0000-7000-8000-00000000d1${10 + i}`, createdAt: ago(3_000 + i), finishedAt: ago(2_900 + i) }))]
  await openShown(page, team, item, box(page))
  const earlier = box(page).locator('[data-run-history]')
  await expect(earlier.locator('summary')).toHaveText('Earlier runs (19+)')
  await earlier.locator('summary').click()
  await expect(earlier.locator('[data-run-history-row]')).toHaveCount(19)
  await expectNoSeriousViolations(page)
  await earlier.locator('[data-run-history-older]').press('Enter')
  await expect(earlier.locator('[data-run-history-row]')).toHaveCount(25)
  await expect(earlier.locator('summary')).toHaveText('Earlier runs (25)')
  await expect(earlier.locator('[data-run-history-older]')).toHaveCount(0)
  await expect(earlier.locator('summary')).toBeFocused()

  // The newest run has no steps: the item shows it as it always did
  answers.runs = [old]
  await openShown(page, team, item, page.locator('[data-cloud-run]'))
  await expect(box(page)).toHaveCount(0)
})

test('every width, the zoom of 200 %, a finger, the keyboard alone and less motion', async ({ page, browser, specsTeam }, testInfo) => {
  test.setTimeout(240_000)
  const { team, at, item, pageOf } = await anItem(browser, specsTeam, page)
  const long = 'Reisekostenabrechnungsgenehmigungsverfahren'.repeat(3)
  const run = cloudRunAnswer(at, { branch: `nexgile/${long}`, workspaceName: long, repository: `acme-dev/${'very-long-name-'.repeat(6)}`, steps: AT_TESTS.map((s) => (s.step === 'plan' ? { ...s, summary: long } : s)) })
  const ready = readyRun(at, { round: 2, changes: [{ round: 2, text: long, askedBy: at.userId, askedByName: long.slice(0, 80), at: ago(30) }], steps: [...ALL_DONE, ...withTry({ state: 'failed', reason: 'does_not_hold', numbers: { lines: 2, held: 1, findings: 1 }, summary: long }).slice(1).map((s) => ({ ...s, round: 2 }))], left: leftOver({ lines: [{ weight: 'stops', rule: long, place: `src/${long}.ts:41`, text: long }, { weight: 'note', text: 'A word.' }], more: 3 }), tries: [triedOut({ round: 2, lines: [triedLine(1), triedLine(2, 'does_not_hold', { text: long, sentence: long, second: 3725 })], extras: [{ what: long, result: 'holds', sentence: long, second: 61 }], refused: [`${'very-long-name-'.repeat(4)}.example.com`, 'cdn.example.com'] })] })
  const answers = await answerCloudRuns(page, [run])
  // 640 is what 1280 pixels are at the zoom of 200 %
  for (const width of [1440, 1280, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    answers.runs = [run]
    await openShown(page, team, item, box(page))
    await fits(page, `the item at ${width} px`)
    if (width <= 390) {
      await expect(box(page).locator('.run-bar-name').first()).toBeHidden()
      await expect(box(page).locator('.run-bars-now')).toHaveText('Step 3 of 4: Tests')
    }
    await page.screenshot({ path: testInfo.outputPath(`item-${width}.png`), fullPage: true })
    for (const [name, one] of [['works', run], ['ready', ready]] as const) {
      answers.runs = [one]
      await openShown(page, team, pageOf(one), did(page))
      await fits(page, `the page of a run at ${width} px (${name})`)
      await expectNoSeriousViolations(page)
      await page.screenshot({ path: testInfo.outputPath(`page-${name}-${width}.png`), fullPage: true })
    }
    await page.locator('[data-run-ask-change]').click()
    await fits(page, `the window at ${width} px`)
    await expect(dialog(page).locator('[data-run-change-send]')).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toBeHidden()
  }

  // The keyboard alone: from the item to the page, to the window and back to the button that opened it
  await page.setViewportSize({ width: 1280, height: 900 })
  answers.runs = [ready]
  await openShown(page, team, item, box(page))
  await box(page).locator('[data-run-watch]').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page.locator('[data-run-ask-change]')).toBeVisible() // the heading is there before what the run did
  await expect(page.locator('[data-run-title]')).toBeFocused() // the page's bar had it until the run came
  await page.keyboard.press('Tab') // the link that leaps over the menus
  await page.keyboard.press('Enter')
  const names: string[] = []
  for (let i = 0; i < 40 && names.at(-1) !== 'Read pull request 219'; i++) {
    await page.keyboard.press('Tab')
    names.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''))
  }
  expect(names.slice(-3)).toEqual([at.itemKey, 'Ask for a change', 'Read pull request 219'])
  await page.locator('[data-run-ask-change]').focus()
  await page.keyboard.press('Enter')
  await expect(dialog(page).locator('[data-run-change-text]')).toBeFocused()
  await page.keyboard.type('Shorter words.')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-run-ask-change]')).toBeFocused()

  // Less motion: nothing turns and nothing breathes
  answers.runs = [run]
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await reloadShown(page, team, did(page))
  await openShown(page, team, item, box(page))
  expect(await box(page).evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)

  // A finger: every button is big enough for it
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true })
  try {
    const small = await phone.newPage()
    const theirs = await answerCloudRuns(small, [run])
    for (const [address, one, part] of [[item, run, '.run-box'], [pageOf(run), run, '.run-page'], [pageOf(ready), ready, '.run-page']] as const) {
      theirs.runs = [one]
      await openShown(small, team, address, small.locator(part))
      await fits(small, `a phone at ${address}`)
      const missed = await small.locator(part).evaluate((el) =>
        [...el.querySelectorAll('button, summary, a[data-run-watch], a[data-run-pr], a[data-run-open-thread]')].map((b) => ({ b, r: b.getBoundingClientRect() })).filter(({ r }) => r.height > 0 && r.height < 44).map(({ b, r }) => `${b.textContent}: ${Math.round(r.height)}`))
      expect(missed, 'buttons that a thumb misses').toEqual([])
    }
  } finally {
    await phone.close()
  }
})

test('a run waits because its AI model did not answer: Try now has it asked at once', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(180_000)
  const { team, at, item, pageOf } = await anItem(browser, specsTeam, page)
  const waits = cloudRunAnswer(at, { errorCode: 'ai_failed', errorMessage: '402 Payment Required: add credit to go on.', mayTryNow: true })
  const works = { ...waits, errorCode: null, errorMessage: null, mayTryNow: false, updatedAt: ago(0) }
  const answers = await answerCloudRuns(page, [waits])
  const button = page.locator('[data-run-try-now]')
  const said = page.locator('[data-run-tries-again] [role="status"]')

  for (const [url, there] of [[item, box(page)], [pageOf(waits), did(page)]] as const) {
    await test.step(`${url}: it says that the model is asked, once for two presses, until the run goes on`, async () => {
      answers.runs = [waits]
      answers.asked = []
      await openShown(page, team, url, there)
      await expect(there).toContainText('402 Payment Required')
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await fits(page, `${url} at ${width} px`)
      }
      await expectNoSeriousViolations(page)
      await button.focus()
      await page.keyboard.press('Enter')
      await expect(said).toHaveText(en('specs.cloudRun.waits.askedNow'))
      await expect(button).toBeDisabled()
      await page.keyboard.press('Enter')
      await expectNoSeriousViolations(page)
      // the same run read again is no answer to it
      await holds(() => said.textContent(), en('specs.cloudRun.waits.askedNow'), 3000, 'what is said')
      expect(answers.asked).toEqual([{ what: 'try' }])

      // the model refused again: it waits again, and can be asked again
      answers.runs = [{ ...waits, updatedAt: ago(0) }]
      await expect(button).toBeEnabled()
      await expect(said).toHaveText('')
      await button.click()
      await expect(said).toHaveText(en('specs.cloudRun.waits.askedNow'))
      answers.runs = [works]
      await expect(there.locator('[data-run-now]')).toBeVisible()
      await expect(page.locator('[data-run-tries-again]')).toHaveCount(0)
      // whoever pressed it stays at the run
      await expect.poll(() => there.evaluate((el) => el.contains(document.activeElement))).toBe(true)
      expect(answers.asked).toHaveLength(2)
    })
  }

  await test.step('a workspace that does not answer, and a right that is gone: said in words, and the button stays', async () => {
    answers.runs = [waits]
    consoleGuard.allow(/status of (503|403)/)
    await openShown(page, team, item, box(page))
    for (const [status, code, words] of [[503, 'unavailable', en('specs.cloudRun.waits.notReached')], [403, 'forbidden', en('specs.project.errors.forbidden')]] as const) {
      answers.instead = async (route, what) => {
        if (what !== 'try') return false
        await route.fulfill({ status, json: { error: { code, message: 'No.' } } })
        return true
      }
      await button.click()
      await expect(said).toHaveText(words)
      await expect(button).toBeEnabled()
    }
    answers.instead = undefined
  })

  await test.step('no button for who may not, and at a limit for who may', async () => {
    answers.runs = [{ ...waits, mayTryNow: false }]
    await openShown(page, team, item, box(page))
    await expect(box(page)).toContainText(en('specs.cloudRun.waits.aiFailed'))
    await expect(button).toHaveCount(0)
    answers.runs = [{ ...waits, errorCode: 'ai_limit' }]
    await openShown(page, team, item, box(page))
    await expect(button).toBeVisible()
  })

  await test.step('it asked often enough and failed: a new run is one press away', async () => {
    answers.runs = [{ ...waits, status: 'failed', threadState: 'failed', errorCode: 'thread_failed', finishedAt: ago(0), mayTryNow: false }]
    await openShown(page, team, pageOf(waits), did(page))
    await expect(button).toHaveCount(0)
    await page.locator('[data-run-try-again]').click()
    await expect(page.locator('dialog[data-settings-dialog="run-in-cloud"]')).toBeVisible({ timeout: 30_000 })
  })
})
