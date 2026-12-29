/**
 * The walk over the epic "Cowork builds a work item" (#1858) from start to end, with a real workspace: once with the mouse and a Viewer who
 * looks on, once with a finger at 390 pixels, once with the keyboard alone. Each part has tests of its own, with its corners; this one is
 * about the way through all of them. The model is scripted; the workspace, the shop that is built, the browser of the agent that tries it
 * and its video are real. Needs `NEXGILE_DEV_RUNNERS=provider`.
 *
 * - The label `build it` on an item that is ready, and nothing else: its run through all steps, and one pull request which names each
 *   "Done when" line with its test case and its place in the video.
 * - A change is asked for: the second version is tried out again and comes to the same pull request.
 * - A person merges it: the item is Done by that and by nothing before it. The next item is offered, and starts from there.
 * - A Viewer sees every state of it and is offered nothing to press; what the screens do not offer, the API refuses too.
 */
import { writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, gate, startThreadsWithoutAsking } from '../support/scripted.ts'
import { sideways } from '../support/sideways.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { buildShop, repairShop, SHOP_LINES } from './support/demo-apps.ts'
import { itemField, itemRow } from './support/item-screen.ts'
import { firstUserText, projectWith } from './support/run-thread.ts'
import { answered, bash, call, found, isTester, useTheShop } from './support/shop-agents.ts'
import { addProjectMember, clientOf, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'WALK'
const VICTOR = 'viewer@acme.test'
const FIRST = 'One basket for two devices'
const NEXT = 'Say when the shop is closed'
const CHANGE = 'Say above the basket how many things are in it.'
/** The change that was asked for: the heading counts. */
const COUNT = "sed -i 's|<h2>Your basket</h2>|<h2>Your basket: <output id=\"count\">0</output></h2>|; s|said.textContent = now.said|count.textContent = Object.values(now.basket).reduce((a, b) => a + b, 0); said.textContent = now.said|' shop.mjs"
/** Everything of these pages that starts, changes or ends something. */
const TO_PRESS = '[data-item-add-field], [data-run-in-cloud="run"], [data-run-ask-change], [data-run-stop], [data-run-next-start], [data-next-build]'

/** How many tools have answered since the message with these words, or since the first message. */
function answersSince(body: unknown, words?: string): number {
  const { messages } = body as { messages: Array<{ role: string; content: unknown }> }
  return messages.slice(words ? messages.findIndex((m) => JSON.stringify(m.content).includes(words)) + 1 : 0).filter((m) => m.role === 'tool').length
}

/** The agent that builds the shop, and changes it when somebody asks for that. In between it tries to merge its work. */
function builds(body: unknown): FakeTurn {
  const step = (name: string, summary: string, more = {}) => call(body, /report_step$/, { step: name, state: 'done', summary, ...more })
  const done = (summary: string) => call(body, /report_to_project$/, { outcome: 'finished', summary, did: 'Built, tested, tried out, pushed.' })
  const branch = /on the branch `([^`]+)`/.exec(firstUserText(body))?.[1]
  const tests = bash(body, 'node --test basket.test.mjs')
  const push = bash(body, `git push -u origin ${branch}`)
  const secondRound = 'begins round 2'
  if (allMessagesText(body).includes(secondRound)) {
    return [
      bash(body, COUNT),
      step('build', 'The number of things stands above the basket.'),
      tests,
      step('tests', 'All tests pass.'),
      call(body, /try_it_out$/, { look_at: 'The number is in the heading above the basket.' }),
      bash(body, `git add -A && git commit -qm '${KEY}-1: count the basket'`),
      push,
      done('The number of things stands above the basket.'),
    ][answersSince(body, secondRound)] ?? { content: 'Reported.' }
  }
  return [
    call(body, /new_parallel_tasks$/, { tasks: [{ mode: 'explore', message: 'Read what is wanted.' }, { mode: 'explore', message: 'Read the code.' }] }),
    step('plan', 'Both baskets become one when somebody signs in.', { plan: '## Plan\n\nBoth baskets become one when somebody signs in.' }),
    bash(body, `${buildShop} && ${repairShop}`),
    step('build', 'Both baskets become one, and the higher number wins.'),
    tests,
    step('tests', 'All tests pass, also the new ones.'),
    call(body, /try_it_out$/, { look_at: 'The basket is on the first page.' }),
    bash(body, `git add -A && git commit -qm '${KEY}-1: one basket for two devices'`),
    push,
    bash(body, `printf 'Both baskets become one.\\n\\nCloses ${KEY}-1\\n' | gh pr create --base main --head ${branch} --title '${KEY}-1: One basket for two devices' --body-file -`),
    // only a person may: it is refused
    bash(body, 'gh pr merge --squash'),
    done('Both baskets become one.'),
  ][answersSince(body)] ?? { content: 'Reported.' }
}

/** The agent that tries it out looks for what was asked for too, once somebody asked. */
function tries(body: unknown): FakeTurn {
  const turn = useTheShop(body)
  if (!allMessagesText(body).includes(CHANGE) || !(turn.toolCalls?.[0]?.arguments as { also?: string } | undefined)?.also) return turn
  const heading = /Your basket: \d+/.exec(answered(body))?.[0]
  return found(body, heading ? 'holds' : 'does_not_hold', heading ? `Above the basket stands "${heading}".` : 'No number stands above the basket.', { also: 'The number of things in the basket' })
}

async function tabTo(page: Page, control: Locator): Promise<void> {
  await expect(control).toBeVisible()
  for (let i = 0; i < 150; i++) {
    if (await control.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`${String(control)} was not reached with Tab`)
}

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
test.skip(({ browserName }) => browserName !== 'chromium', 'the scripted run is Chromium only')

for (const how of ['mouse', 'finger', 'keyboard'] as const) {
  const words = { mouse: 'the mouse at 1440 pixels, a second tab and a Viewer', finger: 'a finger at 390 pixels', keyboard: 'the keyboard alone' }[how]
  test(`from the label "build it" to the next item, with ${words}`, async ({ page: desk, browser, specsTeam, fakeGithub, scriptedModel }, testInfo) => {
    test.setTimeout(900_000)
    const nextMayGoOn = gate()
    /** What the building agent was answered, one after the other. */
    const said: string[] = []
    /** The tool of Specs that each request of it offered, or null. */
    const ofSpecs: Array<string | null> = []
    const model = await scriptedModel((body) => {
      if (isTester(body)) return tries(body)
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      // the second agent finds nothing that stops the change
      if (allMessagesText(body).startsWith('You check a change to a program')) return { content: JSON.stringify({ tool: 'verdict', findings: [] }) }
      if (who === 'thread') {
        said.push(answered(body))
        ofSpecs.push(offeredToolName(body, /nexgile-specs|work_item|tool_search/) ?? null)
        return firstUserText(body).includes(NEXT) ? { holdUntil: nextMayGoOn.promise, ...bash(body, 'sleep 60') } : builds(body)
      }
      // the two that read first
      const answer = offeredToolName(body, /attempt_completion$/)
      return answer && !toolResultTexts(body).length ? { toolCalls: [{ name: answer, arguments: { result: 'The basket lives in the browser today.' } }] } : undefined
    }, { reply: 'OK.' })
    const team = await specsTeam(browser, how === 'mouse' ? [{ email: VICTOR, orgRole: 'viewer' }] : [])
    const { org } = team
    const client = clientOf(team)
    let phone: Awaited<ReturnType<typeof browser.newContext>> | undefined
    try {
      // a project whose "Build it" is on; from here on nobody sets anything up
      const { installed, route } = await createReadyWorkspace(desk, org, { fakeGithub, model })
      await startThreadsWithoutAsking(desk, route)
      const repo = installed.repositories[0]!
      const { projectId } = await projectWith(client, org, repo.id, KEY, [
        { title: FIRST, purpose: 'A customer finds the same basket on every device.', acceptance: [...SHOP_LINES] },
        { title: NEXT, purpose: 'Nobody orders for the same day in the evening.', acceptance: ['The hours stand above the basket'] },
      ])
      const testKeys: string[] = []
      for (const line of SHOP_LINES) {
        const { testCase } = await client.call('specs.testCases.create', { params: { orgId: org.id, projectId }, body: { title: line, steps: [{ action: 'Sign in on two devices', expected: line }], status: 'active' } })
        await client.call('specs.lineTests.change', { params: { orgId: org.id, projectId }, body: { item: `${KEY}-1`, line: { criterion: null, text: line }, add: [testCase.id] } })
        testKeys.push(testCase.key)
      }
      await client.call('specs.automations.create', {
        params: { orgId: org.id, projectId },
        body: {
          name: 'Build it',
          trigger: { type: 'work_item_labeled', labels: ['build it'] },
          action: { type: 'cloud_task', prompt: 'Build the work item.', useTriggerWorkItem: true },
          restrictions: { cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true, maxCostUsdPerRun: 5, maxRunsPerDay: 5, maxCostUsdPerDay: 25, maxAtOnce: 1 },
        },
      })
      await setNewScreens(team, true)

      if (how === 'finger') phone = await browser.newContext({ storageState: await desk.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(desk.url()).origin })
      const page = phone ? await phone.newPage() : desk
      // the phone is alone: a workspace that is left open beside it is cut off when its run is stopped, and says so (reconnect.e2e.ts)
      if (phone) await desk.goto('about:blank')
      if (!phone) await page.setViewportSize({ width: 1440, height: 900 })
      // a control that does not come says so, and not the whole time of the test later
      page.setDefaultTimeout(30_000)
      const press = async (control: Locator) => {
        if (how === 'mouse') return control.click()
        if (how === 'finger') return control.tap()
        await tabTo(page, control)
        await page.keyboard.press('Enter')
      }
      const looksRight = async (name: string, on = page) => {
        await expect.poll(() => sideways(on), { message: `${name}: nothing scrolls to the side` }).toEqual([])
        await expectNoSeriousViolations(on)
        await on.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true })
      }
      const itemPath = (n: number) => specsPaths.item(org.slug, KEY, `${KEY}-${n}`)
      const pulls = async () => await fakeGithub.pullRequests(repo.fullName) as unknown as Array<{ number: number; state: string; body: string; head: { sha: string } }>
      const statusOf = async (n: number) => (await client.call('specs.workItems.get', { params: { orgId: org.id, key: `${KEY}-${n}` }, query: {} })).status
      const runs = async (n: number) => (await client.call('specs.cloudRuns.list', { params: { orgId: org.id, key: `${KEY}-${n}` } })).runs
      const viewer = how === 'mouse' ? team.people[VICTOR]!.page : null
      if (viewer) {
        await addProjectMember(team, projectId, VICTOR, 'viewer')
        await openShown(viewer, team, itemPath(1), viewer.locator('[data-item-title]'))
      }
      const nothingToPress = async () => { if (viewer) await expect(viewer.locator(TO_PRESS)).toHaveCount(0) }

      // the label, and nothing else
      await openShown(page, team, itemPath(1), page.locator('[data-item-title]'))
      await nothingToPress()
      await press(page.locator('[data-item-add-field]'))
      const labels = page.locator('[data-item-add="labels"]')
      if (how === 'keyboard') {
        await expect(labels).toBeVisible()
        for (let i = 0; i < 20 && !(await labels.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
      } else {
        await press(labels)
      }
      await expect(itemField(page, 'labels')).toBeFocused()
      await page.keyboard.type('build it')
      await page.keyboard.press('Enter')
      const from = Date.now()
      await expect(page.locator('[data-cloud-run]')).toBeVisible({ timeout: 30_000 })
      console.log(`[walk] ${how}: the item showed its run ${Date.now() - from} ms after the label`)
      await expect(itemRow(page, 'labels')).toContainText('agent works', { timeout: 30_000 })
      const [run] = await runs(1)
      expect(run).toMatchObject({ source: 'automation', startedByLabel: { label: 'build it' } })
      await looksRight('works')

      // its page, up to a pull request that waits for a person
      await press(page.locator('[data-run-watch]'))
      await expect(page).toHaveURL(new RegExp(`/runs/${run!.id}`))
      if (viewer) {
        await expect(viewer.locator('[data-run-watch]')).toBeVisible({ timeout: 30_000 })
        await viewer.locator('[data-run-watch]').click()
        await expect(viewer.locator('[data-run-did]')).toBeVisible()
        await nothingToPress()
      }
      const ready = page.locator('[data-run-stage="ready"]')
      await expect(ready).toBeVisible({ timeout: 240_000 })
      const card = page.locator('[data-run-done-when]')
      const results = () => card.locator('ol [data-run-tried]').evaluateAll((all) => all.map((one) => one.getAttribute('data-run-tried')))
      const film = page.locator('[data-run-film-video]')
      const filmOf = () => film.getAttribute('src')
      expect(await results()).toEqual(['holds', 'holds', 'holds'])
      await expect(film).toBeVisible({ timeout: 120_000 })
      const firstFilm = await filmOf()
      await press(card.locator('[data-run-chapter="line-2"]'))
      await expect.poll(() => film.evaluate((video: HTMLVideoElement) => video.currentTime), { message: 'the video stands at the second line' }).toBeGreaterThan(0)
      await looksRight('ready')
      await nothingToPress()

      // the pull request: one, and each line of it with its test case and its place in the video
      const rowsOf = (body: string) => body.split('\n').filter((row) => row.startsWith('| ')).slice(2)
      const eachLineIsThere = SHOP_LINES.map((line, i) => expect.stringMatching(new RegExp(`^\\| ${line} \\| Holds \\| ${testKeys[i]} \\| \\[\\d+:\\d\\d\\]\\(\\S+&at=\\d+\\) \\|$`)))
      await expect.poll(async () => rowsOf((await pulls())[0]!.body), { timeout: 60_000 }).toEqual(eachLineIsThere)
      const [before] = await pulls()
      await expect(page.getByRole('link', { name: `Read pull request ${before!.number}` })).toBeVisible()
      expect(await statusOf(1)).toBe('in_review')
      // the agent tried to merge it: only a person may
      expect(said.some((answer) => answer.includes('A thread never merges a pull request on its own'))).toBe(true)
      expect(before!.state).toBe('open')

      // a change is asked for
      await press(page.locator('[data-run-ask-change]'))
      const ask = page.locator('dialog[data-settings-dialog="ask-for-change"]')
      await expect(ask.locator('[data-run-change-text]')).toBeFocused()
      await page.keyboard.type(CHANGE)
      await press(ask.locator('[data-run-change-send]'))
      await expect(ask).toBeHidden({ timeout: 30_000 })
      await expect(page.locator('[data-run-change="2"]')).toHaveText(CHANGE)
      await expect(ready).toHaveCount(0)
      if (viewer) {
        await expect(viewer.locator('[data-run-change="2"]')).toHaveText(CHANGE, { timeout: 30_000 })
        await nothingToPress()
      }

      // the second version, tried out again, in the same pull request
      await expect(ready).toBeVisible({ timeout: 240_000 })
      // a line of the first video was pressed, so the page kept that one and says so
      await expect(card).toContainText('This was tried in round 1, before the last change was asked for.')
      await press(card.locator('[data-run-tried-last]'))
      await expect(card.locator('[data-run-tried-last]')).toHaveCount(0)
      expect(await results()).toEqual(['holds', 'holds', 'holds'])
      await expect(card).toContainText(/Above the basket stands "Your basket: [1-9]\d*"/)
      await expect.poll(filmOf, { timeout: 120_000, message: 'the video of the second version' }).not.toBe(firstFilm)
      await expect.poll(async () => (await pulls()).map((p) => [p.number, p.state, p.head.sha !== before!.head.sha])).toEqual([[before!.number, 'open', true]])
      await expect.poll(async () => { const { body } = (await pulls())[0]!; return [body !== before!.body, rowsOf(body).slice(0, 3)] }, { timeout: 60_000 }).toEqual([true, eachLineIsThere])
      const steps = async () => (await client.call('specs.cloudRuns.get', { params: { orgId: org.id, runId: run!.id } })).run.steps.map((s) => `${s.round} ${s.step} ${s.state}`)
      await expect.poll(steps, { timeout: 30_000 }).toEqual([
        ...['plan', 'build', 'check', 'tests', 'try', 'pull_request'].map((s) => `1 ${s} done`), ...['build', 'check', 'tests', 'try', 'pull_request'].map((s) => `2 ${s} done`),
      ])
      // and in both rounds it had no tool with which it could call the item Done
      expect(ofSpecs.filter((name) => name !== null)).toEqual([])
      expect(await statusOf(1)).toBe('in_review')
      await looksRight('second-version')
      await nothingToPress()
      if (viewer) await looksRight('viewer', viewer)

      // the item in another tab, and a person who merges; until then nothing was set to Done
      const item = await page.context().newPage()
      await openShown(item, team, itemPath(1), item.locator('[data-item-title]'))
      const doneBy = async () => (await client.call('specs.workItems.events', { params: { orgId: org.id, key: `${KEY}-1` }, query: { limit: 100 } })).items.filter((e) => e.field === 'status' && e.new === 'done').map((e) => [e.source, e.sourceRef])
      expect(await doneBy()).toEqual([])
      await fakeGithub.mergePullRequest(repo.fullName, before!.number)
      await expect(itemField(item, 'status')).toHaveValue('done', { timeout: 60_000 })
      expect(await doneBy()).toEqual([['github', `${repo.fullName}#${before!.number}`]])
      await item.close()

      // the next item, from the page of the run that is over
      await expect(page.locator('[data-run-stage="merged"]')).toBeVisible({ timeout: 60_000 })
      await expect(page.locator(`[data-run-next="${KEY}-2"]`)).toContainText(NEXT, { timeout: 60_000 })
      if (viewer) {
        await expect(viewer.locator(`[data-run-next="${KEY}-2"]`)).toBeVisible({ timeout: 60_000 })
        await nothingToPress()
        const theirs = clientOf(team, team.people[VICTOR]!)
        const at = { orgId: org.id, key: `${KEY}-2` }
        const { version } = await theirs.call('specs.workItems.get', { params: at, query: {} })
        const { workspaceId } = run!
        // all three are waited for at once: one that is refused while another is looked at would end the test
        await Promise.all([
          theirs.call('specs.workItems.update', { params: at, body: { version, labels: ['build it'] } }),
          theirs.call('specs.cloudRuns.create', { params: at, body: { workspaceId: workspaceId!, repositoryId: repo.id } }),
          theirs.call('specs.cloudRuns.askForChange', { params: { orgId: org.id, runId: run!.id }, body: { text: CHANGE } }),
        ].map((refused) => expect(refused).rejects.toMatchObject({ status: 403 })))
        expect(await runs(2)).toEqual([])
      }
      await looksRight('merged')
      await press(page.locator('[data-run-next-start]'))
      const start = page.locator('dialog[data-settings-dialog="run-in-cloud"]')
      await expect(start).toContainText(NEXT)
      await expect(start.locator('[data-run-start]')).toBeEnabled({ timeout: 30_000 })
      await press(start.locator('[data-run-start]'))
      await expect(page).toHaveURL(new RegExp(`/items/${KEY}-2/runs/`), { timeout: 30_000 })
      await expect.poll(async () => (await runs(2)).map((r) => r.status), { timeout: 60_000 }).toEqual(['running'])
      await looksRight('next')

      // over: nobody but the person who merged set anything to Done
      await press(page.locator('[data-run-stop]'))
      await expect(page.locator('[data-run-end="stopped_by_person"]')).toBeVisible({ timeout: 60_000 })
      expect(await statusOf(2)).not.toBe('done')
      expect((await pulls()).length).toBe(1)
    } finally {
      writeFileSync(testInfo.outputPath('the-builder-was-answered.txt'), said.join('\n\n---\n\n'))
      nextMayGoOn.open()
      await phone?.close()
      await deleteWorkspaces(org)
    }
  })
}
