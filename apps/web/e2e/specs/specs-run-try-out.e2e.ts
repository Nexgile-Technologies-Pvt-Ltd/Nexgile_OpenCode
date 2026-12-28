/**
 * CWK-4 (#1918) with a real workspace: a cloud run starts the application that it changed, an agent that knows nothing of the change uses it
 * in a recorded browser, and what does not hold goes back. The model is scripted, but the agent that tries reads the real page and says what
 * it finds there: when the shop adds two baskets up, the test sees "Walking socks: 3" and records that the line does not hold. Needs
 * `NEXGILE_DEV_RUNNERS=provider`; every state of the page without a workspace is in `specs-run-page.e2e.ts`.
 *
 * - The shop: signs in on two devices with a test account; its second line does not hold, is repaired and holds; the page of the run, the
 *   API, the test cases of its lines and the first lines of the pull request say the same; the first message of the agent that tries has nothing of the
 *   change; no password is in any request; the picture from another host is refused and named.
 * - The three demo applications with a start file, two of them without one, and one that ends at once.
 * - What goes wrong in the middle: the application ends, its page hangs, it needs three minutes, its account is not approved, the agent
 *   that tries says nothing or has no model.
 */
import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { CloudRun, PlatformClient } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { signInAs, type TestOrg } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { askedBy, gate, startThreadsWithoutAsking } from '../support/scripted.ts'
import { createReadyWorkspace, deleteWorkspaces } from '../support/workspace.ts'
import { buildShop, DEMO_APPLICATIONS, repairShop, SECRET_ACCOUNT, SHOP_LINES, SHOP_SECRETS, startFile, TILL, writeFile } from './support/demo-apps.ts'
import { firstUserText, projectWith, stepOf } from './support/run-thread.ts'
import { clientOf, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

const KEY = 'TRY'
const userTexts = (body: unknown): string[] => ((body as { messages?: Array<{ role: string; content: unknown }> }).messages ?? []).filter((m) => m.role === 'user').map((m) => firstUserText({ messages: [m] }))
/** What a password that is made for a test account looks like (`madePasswords`, server-core threads/try-out.ts). */
const MADE_PASSWORD = /Nx-[A-Za-z0-9_-]{16}9!/

const isTester = (body: unknown) => !!offeredToolName(body, /try_result$/)
const answered = (body: unknown) => toolResultTexts(body).at(-1) ?? ''
const call = (body: unknown, tool: RegExp, args: Record<string, unknown>, more: Partial<FakeTurn> = {}): FakeTurn => ({ ...more, toolCalls: [{ name: offeredToolName(body, tool) ?? `missing ${tool}`, arguments: args }] })
const bash = (body: unknown, command: string, more?: Partial<FakeTurn>) => call(body, /(^|_)bash$/, { command }, more)
const useBrowser = (body: unknown, command: string | string[], session?: string) => call(body, /(^|_)browser_tool$/, { command, ...(session ? { session } : {}) })
const found = (body: unknown, result: string, sentence: string, of: { line: number } | { also: string }) => call(body, /try_result$/, { ...of, result, sentence })
/** What the page says, as the agent that tries reads it. */
const READ_PAGE = ['evaluate', 'document.body.innerText']
/** The mark of the element with this name in the last picture of the page's elements that one of the browsers gave. */
const markOf = (body: unknown, name: string) => toolResultTexts(body).map((text) => new RegExp(`(@e\\d+) \\[\\w+\\] "${name}"`).exec(text)?.[1]).filter(Boolean).at(-1) ?? '@missing'

async function runOf(client: PlatformClient, org: TestOrg, runId: string): Promise<CloudRun> {
  return (await client.call('specs.cloudRuns.get', { params: { orgId: org.id, runId } })).run
}

/** What the agent that tries does, one after the other: it gets the last answer and the whole conversation. */
type Step = (said: string, body: unknown) => FakeTurn

/** Puts things into the basket and signs in, in the browser of this name. A click ends a batch, so each one is a step. */
const signIn = (add: string[], password: string, session?: string): Step[] => [
  ...[...add, 'Sign in'].flatMap((name): Step[] => [
    ...(name === 'Sign in' ? [((_said, body) => useBrowser(body, `fill ${markOf(body, 'Email')} lea@shop.test; fill ${markOf(body, 'Password')} ${password}`, session)) as Step] : []),
    (_said, body) => useBrowser(body, `click ${markOf(body, name)}`, session),
  ]),
]
const open = (session: string): Step => (_said, body) => useBrowser(body, `navigate ${/The application runs at (http:\/\/\S+?)\. /.exec(firstUserText(body))?.[1] ?? 'missing'}`, session)
const look = (session?: string): Step => (_said, body) => useBrowser(body, 'snapshot', session)
const read = (session?: string): Step => (_said, body) => useBrowser(body, READ_PAGE, session)

/** Uses the shop as a person with two devices would, and says what it sees. */
const USE_THE_SHOP: Step[] = [
  look(),
  ...signIn(['Add a rain jacket', 'Add walking socks'], 'LOCAL_LEA_PASSWORD'),
  (_said, body) => useBrowser(body, 'wait text "Signed in as" 5000'),
  open('phone'),
  look('phone'),
  ...signIn(['Add a lamp', 'Add walking socks', 'Add walking socks'], 'LOCAL_LEA_PASSWORD', 'phone'),
  (_said, body) => useBrowser(body, 'wait text "Signed in as" 5000', 'phone'),
  read('phone'),
  (said, body) => {
    const all = ['Rain jacket: 1', 'Lamp: 1', 'Walking socks'].every((thing) => said.includes(thing))
    return found(body, all ? 'holds' : 'does_not_hold', all ? 'Signed in on a second device: the jacket and the lamp are both in the basket.' : 'Signed in on a second device, and something is missing in the basket.', { line: 1 })
  },
  read('phone'),
  (said, body) => {
    const socks = /Walking socks: \d+/.exec(said)?.[0] ?? 'no socks'
    return found(body, socks === 'Walking socks: 2' ? 'holds' : 'does_not_hold', `One pair here and two on the other device: the basket says "${socks}".`, { line: 2 })
  },
  open('guest'),
  look('guest'),
  ...signIn(['Add a lamp'], 'not-the-password', 'guest'),
  (_said, body) => useBrowser(body, 'wait text "do not fit together" 5000', 'guest'),
  read('guest'),
  (said, body) => found(body, said.includes('Lamp: 1') && said.includes('do not fit together') ? 'holds' : 'does_not_hold', 'Signed in with a wrong password: the lamp is still in the basket.', { line: 3 }),
  (_said, body) => useBrowser(body, 'window-resize 390 844'),
  read(),
  (said, body) => found(body, said.includes('Your basket') ? 'holds' : 'does_not_hold', 'The basket is there in the window of a phone.', { also: 'Looking at the basket on a phone' }),
  (_said, body) => call(body, /attempt_completion$/, { result: 'Signed in on two devices and once with a wrong password.' }),
]
const useTheShop = (body: unknown): FakeTurn => USE_THE_SHOP[stepOf(body)]?.(answered(body), body) ?? { content: 'Done.' }

test('a shop is tried out by an agent that does not know the change: what does not hold goes back, is repaired and holds', async ({ page, browser: engine, specsTeam, fakeGithub, scriptedModel }, testInfo) => {
  test.setTimeout(900_000)
  const repaired = gate()
  const answersOfTry: string[] = []
  const firstOfTester: string[] = []
  const talk: string[] = []
  const model = await scriptedModel((body) => {
    if (isTester(body)) {
      if (stepOf(body) === 0) firstOfTester.push(allMessagesText(body))
      const turn = useTheShop(body)
      talk.push(`${answered(body)}\n> ${JSON.stringify(turn.toolCalls?.[0]?.arguments ?? turn.content)}`)
      return turn
    }
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') return { content: 'NO_REPLY' }
    if (who !== 'thread') return undefined
    const branch = /on the branch `([^`]+)`/.exec(firstUserText(body))?.[1]
    const tested = (summary: string) => call(body, /report_step$/, { step: 'tests', state: 'done', summary })
    if (stepOf(body) === 0) talk.push(`The thread was told: ${userTexts(body).at(-1)}`)
    // counted over the whole conversation: a message of the app in the middle does not begin the work again
    switch (toolResultTexts(body).length) {
      case 0: return bash(body, buildShop)
      case 1: return bash(body, 'node --test basket.test.mjs')
      case 2: return tested('The tests pass.')
      case 3: return call(body, /try_it_out$/, { look_at: 'The basket is on the first page. basket.mjs:3 adds both[name] up. ```js\nboth[name] = a[name] + b[name]\n```' })
      case 4:
        answersOfTry.push(answered(body))
        return bash(body, repairShop, { holdUntil: repaired.promise })
      case 5: return bash(body, 'node --test basket.test.mjs')
      case 6: return tested('The tests pass, also the new one.')
      case 7: return call(body, /try_it_out$/, {})
      case 8:
        answersOfTry.push(answered(body))
        return bash(body, `git add -A && git commit -qm '${KEY}-1: one basket for two devices'`)
      case 9: return bash(body, `git push -u origin ${branch}`)
      case 10: return bash(body, `printf 'Both baskets become one.\\n\\nCloses ${KEY}-1\\n' | gh pr create --base main --head ${branch} --title '${KEY}-1: One basket for two devices' --body-file -`)
      case 11: return call(body, /report_to_project$/, { outcome: 'finished', summary: 'Both baskets become one.', did: 'Built, tested, tried out, opened the pull request.' })
      default: return { content: 'Reported.' }
    }
  }, { reply: 'OK.' })
  const team = await specsTeam(engine, [])
  const { org } = team
  try {
    // the second agent that checks the code is another step (CWK-3)
    await setFlag('specs.run_check', '--deny-org', org.slug)
    const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    const repo = installed.repositories[0]!
    const client = clientOf(team)
    const { projectId, items } = await projectWith(client, org, repo.id, KEY, [{ title: 'One basket for two devices', purpose: 'A customer finds the same basket on every device.', acceptance: [...SHOP_LINES] }])
    const item = items[0]!
    // a test case for the first two lines, and one for the third
    const cases = await Promise.all([[SHOP_LINES[0], SHOP_LINES[1]], [SHOP_LINES[2]]].map(async (lines, i) => {
      const { testCase } = await client.call('specs.testCases.create', { params: { orgId: org.id, projectId }, body: { title: `Baskets ${i + 1}`, steps: [{ action: 'Sign in on two devices', expected: 'One basket' }], status: 'active' } })
      for (const text of lines) await client.call('specs.lineTests.change', { params: { orgId: org.id, projectId }, body: { item: item.key, line: { criterion: null, text }, add: [testCase.id] } })
      return testCase
    }))
    await setNewScreens(team, true)
    const { run: asked } = await client.call('specs.cloudRuns.create', { params: { orgId: org.id, key: item.key }, body: { workspaceId: workspace.id, repositoryId: repo.id } })
    const card = (on: Page) => on.locator('[data-run-done-when]')
    const results = () => card(page).locator('ol [data-run-tried]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-run-tried')))
    await openShown(page, team, `${specsPaths.item(org.slug, KEY, item.key)}/runs/${asked.id}`, page.locator('[data-run-did]'))

    // The first time: the second line does not hold, and the page says that it is being repaired
    await expect(card(page)).toBeVisible({ timeout: 240_000 })
    expect(await results()).toEqual(['holds', 'does_not_hold', 'holds'])
    await expect(card(page)).toContainText('One pair here and two on the other device: the basket says "Walking socks: 3".')
    await expect(card(page).locator('[data-run-tried-repair]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: testInfo.outputPath('repaired.png'), fullPage: true })
    expect(answersOfTry[0]).toContain(`- Line 2, "${SHOP_LINES[1]}": One pair here and two on the other device: the basket says "Walking socks: 3".`)
    expect(answersOfTry[0]).not.toContain('Line 1,')
    repaired.open()

    // The second time all of them hold, each with its time in the recording
    await expect(page.locator('[data-run-stage="ready"]')).toBeVisible({ timeout: 240_000 })
    expect(await results()).toEqual(['holds', 'holds', 'holds'])
    await expect(card(page).locator('[data-run-tried-repair]')).toHaveCount(0)
    const step = page.locator('[data-run-did] > .run-steps [data-run-step="try"]')
    await expect(step).toHaveAttribute('data-state', 'done')
    await expect(step).toContainText('All 3 "Done when" lines hold')
    await expect(step).toContainText('Signed in on two devices and once with a wrong password.')
    // the words of the agent stand there as it wrote them: "password: the lamp" names no password
    await expect(card(page)).toContainText('Signed in with a wrong password: the lamp is still in the basket.')
    await expect(card(page).locator('[data-run-tried-refused]')).toContainText('cdn.example.com')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: testInfo.outputPath('page.png'), fullPage: true })
    const run = await runOf(client, org, asked.id)
    expect(run.tries).toHaveLength(1)
    const tried = run.tries[0]!
    expect(tried).toMatchObject({ round: 1, time: 2, state: 'tried', kind: 'web', phone: true, refused: ['cdn.example.com'] })
    const seconds = tried.lines.map((line) => line.second!)
    expect(seconds).toEqual([...seconds].sort((a, b) => a - b))
    expect(tried.recordingSeconds!).toBeGreaterThanOrEqual(seconds.at(-1)!)
    testInfo.annotations.push({ type: 'the recording', description: `${tried.recordingSeconds} s, the lines at ${seconds.join(', ')} s` })
    expect(answersOfTry[1]).toContain('all 3 lines hold')

    // The agent that tried it got the lines, the address and the names of the account, and nothing of the change; nobody got the password
    expect(firstOfTester).toHaveLength(2)
    for (const message of firstOfTester) {
      for (const part of [...SHOP_LINES, 'LOCAL_LEA_PASSWORD', 'The basket is on the first page.', 'http://localhost:']) expect(message).toContain(part)
      for (const secret of SHOP_SECRETS) expect(message).not.toContain(secret)
    }
    expect(model.requests.filter((request) => MADE_PASSWORD.test(JSON.stringify(request)))).toEqual([])

    // CWK-5: its video comes by itself, without the waiting times, and each line leads to its place in it
    const film = page.locator('[data-run-film-video]')
    await expect(film).toBeVisible({ timeout: 120_000 })
    const [, minutes, rest] = /^Watch the agent use it, (\d+):(\d\d)$/.exec(await page.locator('[data-run-film] h2').innerText())!
    const length = Number(minutes) * 60 + Number(rest)
    expect(length).toBeLessThan(90)
    const seenAt: string[] = []
    for (const [i, key] of ['line-2', 'line-1', 'line-3', 'extra-0'].entries()) {
      const chapter = card(page).locator(`[data-run-chapter="${key}"]`)
      const second = [seconds[1]!, seconds[0]!, seconds[2]!, tried.extras[0]!.second!][i]!
      await chapter.click()
      await expect.poll(() => film.evaluate((video: HTMLVideoElement) => !video.seeking && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)).toBe(true)
      const at = await film.evaluate((video: HTMLVideoElement) => { video.pause(); return video.currentTime })
      expect(Math.abs(at - second)).toBeLessThan(1)
      seenAt.push(`${key} at ${second} s: ${at.toFixed(2)} s`)
      await page.locator('[data-run-film-screen]').screenshot({ path: testInfo.outputPath(`at-${key}.png`) })
    }
    const videoOf = (org: string) => `/api/v1/orgs/${org}/cloud-runs/${run.id}/films/${tried.film!.id}/video`
    const kept = await page.request.get(videoOf(org.id))
    expect(kept.status()).toBe(200)
    const bytes = await kept.body()
    writeFileSync(testInfo.outputPath('film.webm'), bytes)
    expect(bytes.byteLength * 120 / length).toBeLessThan(20_000_000)
    testInfo.annotations.push({ type: 'the video', description: `${length} s, ${(bytes.byteLength / 1_000_000).toFixed(1)} MB; pressed: ${seenAt.join(', ')}` })

    // The pull request says it first, with each line's test case and its place in the video, then what its writer said, and proposes how the shop starts
    const bodyOf = async () => ((await fakeGithub.pullRequests(repo.fullName))[0] as unknown as { body: string }).body
    await expect.poll(bodyOf, { timeout: 60_000 }).toContain('In the video')
    const body = await bodyOf()
    const [, link] = /^<!-- nexgile:tried-out -->\n\*\*Tried out\*\* in the running application, also in the window of a phone: 3 of 3 "Done when" lines hold\. \[Watch the agent use it\]\((\S+)\)\n/.exec(body) ?? []
    const clock = (second: number) => `${Math.floor(second / 60)}:${String(second % 60).padStart(2, '0')}`
    expect(body.split('\n').filter((row) => row.startsWith('| ')).slice(2)).toEqual(SHOP_LINES.map((line, i) => `| ${line} | Holds | ${cases[i < 2 ? 0 : 1]!.key} | [${clock(seconds[i]!)}](${link}&at=${seconds[i]}) |`))
    expect(body).toMatch(/<!-- \/nexgile:tried-out -->\n\nBoth baskets become one\./)
    // GitHub fetches the picture without a sign-in; the video it does not get, and nobody of another organisation either
    const [, picture] = /\[!\[[^\]]*\]\((\S+)\)\]/.exec(body) ?? []
    const shown = await fetch(picture!)
    expect([shown.status, shown.headers.get('content-type')]).toEqual([200, 'image/jpeg'])
    writeFileSync(testInfo.outputPath('picture.jpg'), new Uint8Array(await shown.arrayBuffer()))
    const { origin, pathname, search } = new URL(link!)
    expect((await fetch(`${origin}${videoOf(org.id)}`, { redirect: 'manual' })).status).toBe(401)
    const gus = await engine.newPage()
    try {
      await signInAs(gus, 'member@globex.test')
      expect((await gus.request.get(videoOf(org.id))).status()).toBe(404)
      await gus.goto(`${pathname}${search}`)
      await expect(gus.getByRole('heading', { level: 1 })).toHaveText('You cannot open this')
      expect(await gus.locator('main').innerText()).not.toMatch(/basket|TRY/)
    } finally {
      await gus.close()
    }
    // From the pull request to the second line, as somebody who may see it
    await page.goto(`${pathname}${search}&at=${seconds[1]}`)
    await expect(film).toBeVisible()
    await expect.poll(() => film.evaluate((video: HTMLVideoElement) => video.currentTime)).toBe(seconds[1]!)
    await expect(card(page).locator('[data-run-chapter="line-2"]')).toHaveAttribute('aria-current', 'true')
    await page.screenshot({ path: testInfo.outputPath('from-the-pull-request.png'), fullPage: true })

    const [pr] = await fakeGithub.pullRequests(repo.fullName)
    expect((await fakeGithub.pullRequestFiles(repo.fullName, pr!.number)).map((file) => file.filename)).toContain('.nexgile/start.json')

    // The lines' test cases have their results, in one run of the branch
    await expect.poll(async () => (await client.call('specs.testRuns.list', { params: { orgId: org.id, projectId }, query: {} })).items.map((r) => [r.name, r.environment, r.status]), { timeout: 60_000 }).toEqual([[`Cloud run of ${item.key}`, `Branch ${run.branch}`, 'completed']])
    const { items: [lines] } = await client.call('specs.lineTests.list', { params: { orgId: org.id, projectId }, query: { item: [item.key] } })
    expect(lines!.lines.map((line) => [line.state, line.tests[0]?.id, line.tests[0]?.last?.result])).toEqual([['passed', cases[0]!.id, 'pass'], ['passed', cases[0]!.id, 'pass'], ['passed', cases[1]!.id, 'pass']])
    // Nobody but a person sets the item to Done
    expect((await client.call('specs.workItems.get', { params: { orgId: org.id, key: item.key }, query: {} })).status).toBe('in_review')
  } finally {
    repaired.open()
    const file = testInfo.outputPath('tried.txt')
    writeFileSync(file, [...talk, ...answersOfTry].join('\n\n'))
    await testInfo.attach('what the agent that tried it did', { path: file, contentType: 'text/plain' })
    await setFlag('specs.run_check', '--remove-deny-org', org.slug)
    await page.close()
    await deleteWorkspaces(org)
  }
})

interface TriedRun {
  title: string
  lines: readonly string[]
  /** The command that builds it, and what the building agent says about how it starts. */
  write: string
  says?: Record<string, unknown>
  /** What the agent that tries it does. */
  steps: readonly Step[]
}

/** Runs of one workspace beside each other, each of which builds an application, has it tried out and reports. Answers them when all have ended. */
async function runAll({ page, browser: engine, specsTeam, fakeGithub, scriptedModel }: Pick<Parameters<Parameters<typeof test>[2]>[0], 'page' | 'browser' | 'specsTeam' | 'fakeGithub' | 'scriptedModel'>, runs: readonly TriedRun[], look: (ended: CloudRun[], open: (i: number) => Promise<void>) => Promise<void>): Promise<void> {
  const keyOf = (i: number) => `${KEY}-${i + 1}`
  const model = await scriptedModel((body) => {
    const first = firstUserText(body)
    const i = runs.findIndex(({ title }) => first.includes(title))
    // counted over the whole conversation: a message of the app in the middle does not begin the work again
    const done = toolResultTexts(body).length
    if (isTester(body)) return runs[i]!.steps[done]?.(answered(body), body) ?? { content: 'Looks good to me!' }
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (who === 'coordinator') return { content: 'NO_REPLY' }
    if (who !== 'thread') return undefined
    switch (done) {
      case 0: return bash(body, runs[i]!.write)
      case 1: return call(body, /report_step$/, { step: 'tests', state: 'not_possible', summary: 'There are no tests here.' })
      case 2: return call(body, /try_it_out$/, runs[i]!.says ?? {})
      case 3: return bash(body, `git add -A && git commit -qm '${keyOf(i)}: ${runs[i]!.title}'`)
      case 4: return call(body, /report_to_project$/, { outcome: 'finished', summary: 'Built.', did: 'Built and tried out.' })
      default: return { content: 'Reported.' }
    }
  }, { reply: 'OK.' })
  const team = await specsTeam(engine, [])
  const { org } = team
  try {
    await setFlag('specs.run_check', '--deny-org', org.slug)
    const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model })
    await startThreadsWithoutAsking(page, route)
    const repo = installed.repositories[0]!
    const client = clientOf(team)
    await projectWith(client, org, repo.id, KEY, runs.map(({ title, lines }) => ({ title, purpose: 'To see it tried out.', acceptance: [...lines] })))
    const ids: string[] = []
    for (const i of runs.keys()) ids.push((await client.call('specs.cloudRuns.create', { params: { orgId: org.id, key: keyOf(i) }, body: { workspaceId: workspace.id, repositoryId: repo.id, openPullRequest: false } })).run.id)
    const now = () => Promise.all(ids.map((id) => runOf(client, org, id)))
    await expect.poll(async () => (await now()).filter((run) => run.status !== 'finished').map((run) => `${run.itemKey} ${run.status}`), { timeout: 780_000, intervals: [3_000] }).toEqual([])
    const ended = await now()
    for (const [i, run] of ended.entries()) test.info().annotations.push({ type: runs[i]!.title, description: `${run.tries[0]?.state}, ${tryStep(run).seconds} s: ${tryStep(run).summary}` })
    await setNewScreens(team, true)
    await look(ended, (i) => openShown(page, team, `${specsPaths.item(org.slug, KEY, keyOf(i))}/runs/${ids[i]}`, page.locator('[data-run-did]')))
    expect(model.requests.filter((request) => MADE_PASSWORD.test(JSON.stringify(request)))).toEqual([])
  } finally {
    await setFlag('specs.run_check', '--remove-deny-org', org.slug)
    await page.close()
    await deleteWorkspaces(org)
  }
}
const tryStep = (run: CloudRun) => run.steps.find((s) => s.step === 'try')!
const ends = (result: string): Step => (_said, body) => call(body, /attempt_completion$/, { result })

test('a shop, an admin page and an API are started, with a start file and without; one that ends at once does not hold the run up', async ({ page, browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(900_000)
  const [shop, admin, orders] = DEMO_APPLICATIONS as [typeof DEMO_APPLICATIONS[number], typeof DEMO_APPLICATIONS[number], typeof DEMO_APPLICATIONS[number]]
  // without a start file: the shop's package.json says it, the agent read the API's README, and nobody knows that the admin page needs data first
  const runs = [
    ...DEMO_APPLICATIONS.map((app) => ({ app, write: `${app.build} && ${app.start}`, says: {}, isStarted: true })),
    { app: shop, write: shop.build, says: {}, isStarted: true },
    { app: orders, write: orders.build, says: { start: 'node orders.mjs', kind: 'api', path: '/orders' }, isStarted: true },
    { app: admin, write: admin.build, says: { start: 'node admin.mjs', port: 4517 }, isStarted: false },
    { app: { ...shop, name: 'nothing that starts' }, write: writeFile('notes.txt', 'Nothing starts here.'), says: {}, isStarted: false },
  ].map((run, i) => ({
    ...run,
    title: `${run.app.name} ${i + 1}`,
    lines: [run.app.line],
    steps: [
      (_said, body) => useBrowser(body, [...run.app.use]),
      (said, body) => found(body, said.includes(run.app.sees) ? 'holds' : 'does_not_hold', `It answered with ${run.app.sees.replaceAll('"', '')}.`, { line: 1 }),
      ends('Looked at it once.'), ends('Looked at it once.'),
    ] as Step[],
  }))
  await runAll({ page, browser, specsTeam, fakeGithub, scriptedModel }, runs, async (ended, open) => {
    expect(ended.map((run, i) => [runs[i]!.title, run.tries[0]?.state, tryStep(run).state, tryStep(run).reason])).toEqual(
      runs.map(({ title, isStarted }) => [title, isStarted ? 'tried' : 'not_started', isStarted ? 'done' : 'not_possible', isStarted ? null : 'not_started']))
    expect(ended.filter((run) => run.tries[0]?.state === 'tried').map((run) => run.tries[0]!.kind)).toEqual(['web', 'web', 'api', 'web', 'api'])
    expect(tryStep(ended[5]!).summary).toMatch(/^The application could not be started: `node admin\.mjs` ended with exit code 1 before it answered \(.*ENOENT/)
    expect(tryStep(ended[6]!).summary).toBe('The application could not be started: nobody has said how it starts: the workstream has no run command, and the repository has no .nexgile/start.json.')
    // an API has no pages, so nothing of it was recorded and nobody looked for a phone
    expect(ended[2]!.tries[0]).toMatchObject({ recordingSeconds: null, phone: false })
    // each says it on its page
    for (const i of [2, 5]) {
      await open(i)
      await expect(page.locator('[data-run-done-when]')).toHaveCount(i === 2 ? 1 : 0)
      await expect(page.locator('.run-page')).toContainText(i === 2 ? 'Tried with requests to the running application' : 'The application could not be started: ')
    }
  })
})

test('what goes wrong in the middle is said, and holds no run up: an application that ends, a page that hangs, one that starts late, a sign-in that is not possible, an agent that says nothing', async ({ page, browser, specsTeam, fakeGithub, scriptedModel }) => {
  test.setTimeout(900_000)
  const files = writeFile('till.mjs', TILL)
  const till = `${files} && ${startFile({ start: 'node till.mjs' })}`
  const press = (name: string): Step => (_said, body) => useBrowser(body, `click ${markOf(body, name)}`)
  const couldNot = (line: number, sentence: string): Step => (_said, body) => found(body, 'could_not_try', sentence, { line })
  const runs: TriedRun[] = [
    { title: 'It ends when somebody pays', lines: ['Paying is confirmed', 'The till counts what was paid'], write: till, steps: [
      look(), press('Pay'), (_said, body) => useBrowser(body, ['evaluate', 'fetch("/").then(() => "open", () => "closed")']), (_said, body) => found(body, 'does_not_hold', 'Pressed Pay, and nothing answered any more.', { line: 1 }), ends('Paid once.'), ends('Paid once.'),
    ] },
    { title: 'Its page hangs', lines: ['Counting shows a sum', 'The job runs at 03:10'], write: till, steps: [
      look(), press('Count'), couldNot(1, 'Pressed Count, and the page did not answer any more.'), couldNot(2, 'No page shows when a job runs.'), ends('Pressed Count once.'), ends('Pressed Count once.'),
    ] },
    { title: 'It needs three minutes', lines: ['The till opens'], write: `${files} && ${startFile({ start: 'sleep 180 && exec node till.mjs', waitSeconds: 300 })}`, steps: [
      look(), (said, body) => found(body, said.includes('Till') ? 'holds' : 'does_not_hold', 'The till is open.', { line: 1 }), ends('Opened the till.'), ends('Opened the till.'),
    ] },
    { title: 'Its account is not approved', lines: ['Max finds the till after signing in'], write: `${till} && ${SECRET_ACCOUNT}`, steps: [
      look(), (_said, body) => useBrowser(body, 'type LOCAL_MAX_PASSWORD'), (said, body) => found(body, 'could_not_try', said.includes('nobody approved') ? 'The test account is not approved.' : `It was typed: ${said}`, { line: 1 }), ends('Tried to sign in.'), ends('Tried to sign in.'),
    ] },
    { title: 'Nobody says anything', lines: ['The till opens'], write: till, steps: [] },
    { title: 'The model refuses', lines: ['The till opens'], write: till, steps: [() => ({ error: { status: 401, message: 'You have reached your limit for today.' } })] },
  ]
  await runAll({ page, browser, specsTeam, fakeGithub, scriptedModel }, runs, async (ended, open) => {
    const [endsEarly, hangs, late, notApproved, silent, refused] = ended.map((run) => run.tries[0]!) as [CloudRun['tries'][number], CloudRun['tries'][number], CloudRun['tries'][number], CloudRun['tries'][number], CloudRun['tries'][number], CloudRun['tries'][number]]
    const said = (tried: CloudRun['tries'][number]) => [tried.state, ...tried.lines.map((line) => `${line.result}: ${line.sentence}`)]
    expect(said(endsEarly)).toEqual(['tried', 'does_not_hold: Pressed Pay, and nothing answered any more.', 'could_not_try: The application ended before this was tried.'])
    expect(said(hangs)).toEqual(['tried', 'could_not_try: Pressed Count, and the page did not answer any more.', 'could_not_try: No page shows when a job runs.'])
    expect(said(late)).toEqual(['tried', 'holds: The till is open.'])
    expect(tryStep(ended[2]!).seconds!).toBeGreaterThanOrEqual(180)
    expect(said(notApproved)).toEqual(['tried', 'could_not_try: The test account is not approved.'])
    expect(silent).toMatchObject({ state: 'not_tried', why: 'the agent that tries it out said nothing about any line' })
    expect(refused).toMatchObject({ state: 'not_tried', why: expect.stringContaining('the agent that tries it out could not work') })
    // what the page tells an agent opens nothing: nothing outside was asked for
    expect(ended.flatMap((run) => run.tries[0]!.refused)).toEqual([])
    await open(0)
    await expect(page.locator('[data-run-done-when]')).toContainText('Pressed Pay, and nothing answered any more.')
    await page.screenshot({ path: test.info().outputPath('ended.png'), fullPage: true })
    await open(5)
    await expect(page.locator('[data-run-step="try"]').first()).toContainText('could not work')
    await page.screenshot({ path: test.info().outputPath('refused.png'), fullPage: true })
  })
})
