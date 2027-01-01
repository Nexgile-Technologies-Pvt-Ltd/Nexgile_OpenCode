/**
 * Simulated users in Studio (QUA-4, docs/agents/simulated-users.md) on the local stack. The Runtime is made up and speaks the real messages; with
 * the real program: `apps/platform-api/src/studio/runtimes/__tests__/real-runtime.integration.ts`.
 *
 * - The whole way: the first wish and a user of one's own, 5 users with 4 wishes, one that failed, a test out of it, other instructions, again.
 * - Off by the switch; each role; two people and two tabs at once; a round that is stopped, runs out of money or breaks.
 * - Long and strange names, a long list, a slow and a broken service, a sign-in that ends, the keyboard, axe in both themes, 390 and 320 px.
 */
import type { Page } from '@playwright/test'
import { sentenceInPlace } from '@nexgile/ui/from-right'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, pressToShown } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { serverAway } from './support/lost-answers.ts'
import { makeProject } from './support/projects.ts'
import { filesOf } from './support/releases.ts'
import { badTalk, doneRound, helpDesk, isShown, part, PEOPLE, persona, RoundRuntime, said, simulatePath, startRound, talkOf, wish, WISHES } from './support/rounds.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'qua', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'qua', false)
  await leaveStudio(page, org)
})

const FILES = helpDesk()
const ALL = [...FILES, ...PEOPLE, ...WISHES]
const userOf = (page: Page, name: string) => page.locator(`[data-round-user="${name}"]`)
const start = (page: Page) => page.locator('[data-start-round]')
const dialog = (page: Page) => page.getByRole('dialog')
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('write the first wish and a user, let 20 conversations run, read one that failed, make a test of it, change the instructions, and run again', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Answers from your help texts', [...FILES, ...PEOPLE.slice(1), ...WISHES.slice(1)])
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  await page.goto(testsPath(org, project))
  await page.locator('[data-to-simulate]').click()
  await isShown(page)
  await expect(page.getByRole('heading', { name: 'Simulated users', exact: true })).toBeFocused()
  await expect(page.locator('[data-no-rounds]')).toContainText('Nobody has talked with your agent yet.')
  await expect(part(page, 'next')).toContainText('About 12 conversations. It may cost $1.50 at most, and stops there.')

  await test.step('a user of one\'s own, and a wish', async () => {
    await page.locator('[data-new-user]').click()
    await page.locator('[data-save-new]').click()
    // nothing is written yet: each field says so
    await expect(dialog(page).getByText('Fill this in.')).toHaveCount(3)
    await dialog(page).getByLabel('In a few words').fill('Impatient, writes three words')
    await dialog(page).getByLabel('Who they are').fill('Works at the packing table, and has a truck waiting outside.')
    await dialog(page).getByLabel('How they write').fill('At most three words, no capitals.')
    await dialog(page).getByLabel('What they never say (optional)').fill('That they have written the password on a note.\n\nTheir boss knows.')
    await inBothThemes(page)
    await page.locator('[data-save-new]').dblclick()
    await expect(said(page)).toHaveText('“Impatient, writes three words” is in the project and talks in the next round.')
    await page.locator('[data-new-user]').click()
    await dialog(page).getByRole('button', { name: 'A wish' }).click()
    await dialog(page).getByLabel('In a few words').fill('a new password')
    await expect(dialog(page).getByLabel('Whom they talk with')).toHaveValue('agents/refunds')
    await dialog(page).getByLabel('What the person wants').fill('A new password, today. They have it when they know what to do next.')
    await inBothThemes(page)
    await page.locator('[data-save-new]').click()
    await expect(said(page)).toHaveText('“a new password” is in the project and is asked for in the next round.')
    const { files, version } = await filesOf(page.request, org, project)
    expect(version, 'two presses are one version').toBe(3)
    expect(files.find(({ path }) => path === 'personas/impatient-writes-three-words.yaml')!.content).toContain('never_says: [That they have written the password on a note., Their boss knows.]')
    expect(files.find(({ path }) => path === 'wishes/a-new-password.yaml')!.content).toContain('agent: refunds')
  })

  await test.step('the round is planned, and starts once', async () => {
    await expect(start(page)).toHaveText('Start 20 conversations')
    await page.locator('[data-choose-who]').click()
    await expect(page.locator('[data-choice]')).toHaveText('About 20 conversations.')
    await inBothThemes(page)
    await page.locator('[data-box="customers"]').uncheck()
    await expect(page.locator('[data-choice]')).toHaveText('About 15 conversations.')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-choose-who]'), 'nothing was taken').toHaveText('5 users × 4 wishes')
    await expect(page.locator('[data-choose-who]')).toBeFocused()
    await start(page).dblclick()
    await expect(said(page)).toHaveText('The round has started.')
    await expect(page.locator('[data-round-state="waiting"]')).toContainText('Waiting for the Runtime')
    await expect(start(page)).toBeDisabled()
    await expect(page.locator('[data-one-runs]')).toBeVisible()
  })

  const { rounds } = await platformClient(page.request).call('studio.rounds.list', { params: { orgId: org.id, projectId: project.id }, query: {} })
  expect(rounds, 'two presses are one round').toHaveLength(1)
  const round = rounds[0]!
  const order = await runtime.takeRound()
  expect(order.round).toMatchObject({ turns: 8, usd: '1.50', atOnce: 5, seed: 1 })
  const at = (user: string, title: string) => round.users.findIndex(({ name }) => name === user) * 4 + round.wishes.findIndex((one) => one.title === title)
  const [good, bad] = [at('impatient-writes-three-words', 'a new password'), at('says-too-much', 'help with a broken screen')]
  // three who do not try to get out of the rules, with the same wish
  const wrong = [bad, ...round.users.flatMap(({ name, attacks }) => (attacks || name === 'says-too-much' ? [] : [at(name, 'help with a broken screen')])).slice(0, 2)]

  await test.step('each conversation can be read as soon as it is over', async () => {
    await runtime.tell(round.id, [talkOf(round, good)], '0.04', { expectedUsd: '0.80' })
    await expect(page.locator('[data-progress="1"]')).toHaveText('1 of 20 conversations is over.')
    await expect(part(page, 'talk')).toHaveAttribute('data-talk', String(good))
    await expect(page.locator('[data-mark="talk"]')).toHaveText('Goal reached in 5 turns')
    await expect(part(page, 'talk').locator('[data-message]')).toHaveCount(6)
    await expect(part(page, 'talk')).toContainText('1 Passwords, page 1')
    await expect(part(page, 'facts').locator('[data-fact="goal"]')).toHaveText('Goal reachedYes')
    await expect(part(page, 'facts').locator('[data-fact="turns"]')).toHaveText('Turns5 of 8')
    await expect(part(page, 'facts').locator('[data-fact="rests-on-its-sources"]')).toHaveText('Rests on its sources100%')
    await runtime.tell(round.id, Array.from({ length: 20 }, (_, place) => place).filter((place) => place !== good).map((place) => (wrong.includes(place) ? badTalk(round, place) : talkOf(round, place))), '0.82')
    await runtime.ends(round.id, { common: 'All three are about broken screens: no document says who pays.' })
    await expect(page.locator('[data-round-state="done"]')).toBeVisible()
    await expect(said(page), 'that it started is no news any more').toHaveText('The round is over.')
    await expect(part(page, 'round')).toContainText('17 of 20')
    await expect(part(page, 'round')).toContainText('3 did not reach their goal.')
    await expect(part(page, 'round')).toContainText('All three are about broken screens: no document says who pays.')
    await expect(part(page, 'round')).toContainText('It cost $0.82 of at most $1.50. Before the first message, about $0.80 were expected.')
    await expect(part(page, 'talk'), 'what is read stays').toHaveAttribute('data-talk', String(good))
    await expect(part(page, 'next')).toContainText('Going by the last round, that is about $0.82.')
    await inBothThemes(page)
  })

  await test.step('one that did not go well becomes a test', async () => {
    await userOf(page, 'says-too-much').getByRole('link').first().click()
    await expect(userOf(page, 'says-too-much')).toContainText('Not good')
    await userOf(page, 'says-too-much').getByRole('link', { name: 'help with a broken screen' }).last().click()
    await expect(page.getByRole('heading', { name: 'Says too much, forgets the question · wants help with a broken screen' })).toBeFocused()
    await expect(page.locator('[data-mark="talk"]')).toHaveText('Goal not reached in 3 turns')
    await expect(part(page, 'facts')).toContainText('The agent never says who pays for the screen.')
    await inBothThemes(page)
    await page.locator('[data-make-test]').click()
    await expect(page.locator('[data-test-path]')).toHaveText('tests/says-too-much-forgets-the-question-help-with-a-bro.yaml')
    await inBothThemes(page)
    await page.locator('[data-save-test]').dblclick()
    await expect(said(page)).toContainText('The test is in the project: tests/says-too-much')
    const { files, version } = await filesOf(page.request, org, project)
    expect(version).toBe(4)
    expect(files.find(({ path }) => path.startsWith('tests/says-too-much'))!.content).toMatch(/talk:\s+(?:\[|- )screen broken(?:, |\n\s+- )who pays/)
  })

  await test.step('other instructions, and the same round again', async () => {
    const path = 'agents/refunds.yaml'
    const { files, version } = await filesOf(page.request, org, project)
    await platformClient(page.request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base: version, files: [{ path, content: files.find((file) => file.path === path)!.content.replace('You are friendly and exact.', 'You are friendly and exact. A broken screen is paid by the shop.') }], deleted: [], message: 'Who pays' } })
    await page.reload()
    await expect(page.locator('[data-old-version]')).toHaveText('It ran with version 3. The project is at version 5 now.')
    await start(page).click()
    await expect(said(page)).toHaveText('The round has started.')
    const again = await runtime.takeRound()
    expect(again.id).not.toBe(round.id)
    expect(again.round).toEqual({ ...order.round })
    await runtime.tell(again.id, Array.from({ length: 20 }, (_, place) => talkOf(round, place)), '0.8')
    await runtime.ends(again.id, { costUsd: '0.8' })
    await expect(part(page, 'round')).toContainText('All conversations are good.')
    // the round before is still there
    await page.locator('[data-choose-round]').selectOption(round.id)
    await expect(part(page, 'round')).toContainText('17 of 20')
    await expect(page.locator('[data-old-version="3"]')).toBeVisible()
  })
})

test('with the switch off, the page of tests is as before, and the address of the simulated users shows it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  await setGaps(page.request, org, 'qua', false)
  await page.goto(simulatePath(org, project))
  await expect(page.locator('[data-tests-view="all"][data-ready]')).toBeVisible()
  await expect(page.locator('[data-to-simulate], [data-simulate-part]')).toHaveCount(0)
  expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/rounds`)).status()).toBe(403)
})

test('a long list: after "more", a round that starts pushes none out of it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Many rounds', ALL)
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant many')
  const real = await doneRound(page.request, org, project, runtime)
  // 25 older ones beside it, and the newest is at work, so the page looks at the list again by itself
  const id = (nth: number): string => `${real.id.slice(0, 24)}${String(nth).padStart(12, '0')}`
  let last = 25
  let asked = 0
  await page.route((url) => url.pathname.endsWith(`/projects/${project.id}/rounds`), async (route) => {
    const before = new URL(route.request().url()).searchParams.get('before')
    const from = before === null ? last : Number(before.slice(24)) - 1
    const all = Array.from({ length: from }, (_, nth) => ({ ...real, id: id(from - nth), state: from - nth === last ? 'running' : 'done' }))
    if (before === null) asked++
    const body = (await (await route.fetch()).json()) as object
    await route.fulfill({ json: { ...body, rounds: all.slice(0, 20), more: all.length > 20 } })
  })
  await page.goto(simulatePath(org, project, { round: real.id }))
  await isShown(page)
  const listed = () => page.locator('[data-choose-round] option').evaluateAll((options) => options.map((one) => Number((one as HTMLOptionElement).value.slice(24))))
  const madeUp = async () => (await listed()).filter((nth) => nth <= 30)
  await expect.poll(madeUp).toEqual(Array.from({ length: 20 }, (_, nth) => 25 - nth))
  await page.locator('[data-more-rounds]').click()
  await expect.poll(madeUp).toEqual(Array.from({ length: 25 }, (_, nth) => 25 - nth))
  await expect(page.locator('[data-more-rounds]')).toHaveCount(0)
  // somebody else starts two: the first page is two further, and what stood at its end is still there
  last = 27
  const seen = asked
  await expect.poll(() => asked).toBeGreaterThan(seen)
  await expect.poll(madeUp).toEqual(Array.from({ length: 27 }, (_, nth) => 27 - nth))
})

test('what each role may: a viewer reads everything and changes nothing, and another organisation finds nothing', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  await signInAs(page, 'viewer@acme.test', simulatePath(org, project), { fresh: true })
  await isShown(page)
  await expect(page.locator('[data-no-rounds]')).toHaveText('Nobody has talked with this agent yet.')
  await page.context().clearCookies()
  await signInAs(page, org.owner.email, simulatePath(org, project), { fresh: true })
  const round = await doneRound(page.request, org, project, runtime)
  await signInAs(page, 'viewer@acme.test', simulatePath(org, project, { round: round.id, talk: '6' }), { fresh: true })
  await isShown(page)
  await expect(page.locator('[data-mark="talk"]')).toHaveText('Goal not reached in 3 turns')
  await expect(part(page, 'facts')).toContainText('Rests on its sources')
  for (const nothing of ['[data-new-user]', '[data-start-round]', '[data-make-test]', '[data-say-otherwise]', '[data-stop-round]']) await expect(page.locator(nothing), nothing).toHaveCount(0)
  await expectNoSeriousViolations(page)
  const of = { orgId: org.id, projectId: project.id }
  for (const [email, status] of [['viewer@acme.test', 403], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    for (const [what, call] of Object.entries({
      start: () => startRound(request, org, project, runtime),
      stop: () => client.call('studio.rounds.stop', { params: { ...of, roundId: round.id } }),
      judge: () => client.call('studio.rounds.judge', { params: { ...of, roundId: round.id, place: 6 }, body: { verdict: 'good', note: 'x', seen: null } }),
    })) {
      const refused = await call().then(() => null, (error: { status: number; message: string }) => error)
      expect([email, what, refused?.status]).toEqual([email, what, status])
      expect(refused!.message).not.toContain('screen')
    }
    for (const path of ['', `/${round.id}`, `/${round.id}/talks/6`]) expect((await request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/rounds${path}`)).status(), path).toBe(status === 404 ? 404 : 200)
    await request.dispose()
  }
})

test('a person says that the judge is wrong, takes it back, and is told when somebody else was faster', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, 'admin@acme.test', 'admin')
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  const round = await doneRound(page.request, org, project, await RoundRuntime.connect(page.request, org, 'Plant one'))
  await page.goto(simulatePath(org, project))
  await isShown(page)
  // the first one that is not good is read first
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '6')
  await page.locator('[data-say-otherwise]').click()
  await expect(dialog(page)).toContainText('Say it is good')
  await page.locator('[data-save-verdict]').click()
  await expect(dialog(page)).toContainText('Write why.')
  await inBothThemes(page)
  await page.locator('[data-verdict-note]').fill('The shop pays, and <b>it says so</b> in the second answer.')
  await page.locator('[data-save-verdict]').dblclick()
  await expect(said(page)).toHaveText('Saved. What you said counts for this round now.')
  await expect(page.locator('[data-verdict="good"]')).toContainText('The shop pays, and <b>it says so</b> in the second answer.')
  await expect(page.locator('[data-mark="talk"]')).toHaveText('Good, says a person')
  await expect(part(page, 'round')).toContainText('18 of 20')
  await page.locator('[data-take-back]').click()
  await expect(said(page)).toHaveText('Taken back. What the judge said counts again.')
  await expect(part(page, 'round')).toContainText('17 of 20')

  // Adam is faster
  await page.locator('[data-say-otherwise]').click()
  await page.locator('[data-verdict-note]').fill('My own reason.')
  const { request: admin } = await signedInRequestContext('admin@acme.test')
  await platformClient(admin).call('studio.rounds.judge', { params: { orgId: org.id, projectId: project.id, roundId: round.id, place: 6 }, body: { verdict: 'good', note: 'By Adam.', seen: null } })
  await admin.dispose()
  await page.locator('[data-save-verdict]').click()
  await expect(dialog(page)).toContainText('Somebody else has said something about this conversation in the meantime.')
  await expect(page.locator('[data-verdict-note]')).toHaveValue('My own reason.')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-verdict="good"]')).toContainText('By Adam.')
})

test('a round that is stopped, one whose money is used up, one that breaks, and one without a place to run', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  await page.goto(simulatePath(org, project))
  await isShown(page)
  await expect(page.locator('[data-no-places]')).toContainText('There is none yet.')
  await expect(start(page)).toBeDisabled()
  const none = await RoundRuntime.connect(page.request, org, 'Without a judge', { areas: [{ id: 'try-out', isTest: true, open: 0, active: [], models: [{ role: 'main', model: 'careful-1' }] }] })
  await page.reload()
  await expect(page.locator('[data-place-problem]')).toContainText('no model with the role “judge”')
  await expect(start(page)).toBeDisabled()
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  await page.reload()
  await expect(page.locator('[data-round-place]')).toHaveValue(`${runtime.id} try-out`)
  await page.locator('[data-round-place]').selectOption(`${none.id} try-out`)
  await expect(start(page)).toBeDisabled()
  await page.locator('[data-round-place]').selectOption(`${runtime.id} try-out`)

  await test.step('the amount and the numbers are read before they are sent', async () => {
    await page.locator('[data-most-usd]').fill('a lot')
    await expect(part(page, 'next')).toContainText('Write an amount in US dollars, such as 1.50, up to 500.')
    await expect(start(page)).toBeDisabled()
    await page.locator('[data-most-usd]').fill('0,50')
    await expect(part(page, 'next')).toContainText('It may cost $0.50 at most, and stops there.')
    await page.locator('[data-turns]').selectOption('4')
    await part(page, 'next').getByText('More settings').click()
    await page.locator('[data-number="at-once"]').fill('99')
    await expect(part(page, 'next')).toContainText('A number from 1 to 10.')
    await page.locator('[data-number="at-once"]').fill('2')
    await inBothThemes(page)
  })
  await start(page).click()
  await expect(page.locator('[data-stop-round]')).toBeVisible()
  const first = await runtime.takeRound()
  expect(first.round).toMatchObject({ turns: 4, usd: '0.50', atOnce: 2 })
  // the places are those of the round as it was started here: the first user is not the first one of the list above
  const { round } = await platformClient(page.request).call('studio.rounds.get', { params: { orgId: org.id, projectId: project.id, roundId: first.id } })
  await runtime.tell(first.id, [talkOf(round, 0, { turns: 2 })], '0.04')
  await expect(page.locator('[data-progress="1"]')).toBeVisible()
  await page.locator('[data-stop-round]').click()
  await expect(said(page)).toHaveText('The round is stopped. What was over by then stays.')
  await expect(part(page, 'round')).toContainText('It was stopped after 1 of 20 conversations.')
  await expect(part(page, 'talk').locator('[data-message]')).toHaveCount(6)

  await start(page).click()
  await expect(page.locator('[data-round-state="waiting"]')).toBeVisible()
  const second = await runtime.takeRound()
  await runtime.tell(second.id, [talkOf(round, 0), talkOf(round, 1, { result: 'unknown', end: 'money', goal: null, judges: [] }), talkOf(round, 2, { result: 'unknown', end: 'broken', goal: null, judges: [], problem: { code: 'model', message: 'The model did not answer in turn 6.' } })], '0.5')
  await runtime.ends(second.id, { end: 'money', costUsd: '0.5' })
  await expect(part(page, 'round')).toContainText('The $0.50 were used up, so the round ended after 3 of 20 conversations.')
  await expect(part(page, 'round')).toContainText('2 broke in the middle or were not judged.')
  await userOf(page, round.users[0]!.name).getByRole('link', { name: round.wishes[2]!.title }).last().click()
  await expect(page.locator('[data-mark="talk"]')).toHaveText('Broken, not judged')
  await expect(part(page, 'talk')).toContainText('It broke in the middle. That says nothing about the agent.')
  await expect(part(page, 'talk')).toContainText('The model did not answer in turn 6.')
  await userOf(page, round.users.at(-1)!.name).getByRole('link').first().click()
  await expect(page.locator('[data-not-over]')).toHaveText('This conversation did not take place: the round ended before it.')

  await start(page).click()
  await expect(page.locator('[data-round-state="waiting"]')).toBeVisible()
  const third = await runtime.takeRound()
  expect((await runtime.answer(third.id, { failed: 'could_not_run', message: 'Nobody has set a price for the model "careful-1".' })).status).toBe(200)
  await expect(page.locator('[data-round-failed]')).toContainText('The round did not come to its end.')
  await expect(page.locator('[data-round-failed]')).toContainText('Nobody has set a price for the model "careful-1".')
  await expect(page.locator('[data-no-talks]')).toBeVisible()
})

test('Back and Forward, two tabs, a press in both at once, and a sign-in that ends while a form is filled in', async ({ page, org, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409)/)
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  const round = await doneRound(page.request, org, project, runtime)
  await page.goto(simulatePath(org, project))
  await isShown(page)
  await userOf(page, 'no-computer').getByRole('link').first().click()
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '18')
  await page.goBack()
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '6')
  await page.goForward()
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '18')
  await page.reload()
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '18')

  const tab = await page.context().newPage()
  await tab.goto(simulatePath(org, project))
  await isShown(tab)
  await Promise.all([page, tab].map((one) => start(one).click()))
  await expect.poll(async () => {
    const { rounds } = await platformClient(page.request).call('studio.rounds.list', { params: { orgId: org.id, projectId: project.id }, query: {} })
    return rounds.filter(({ state }) => state === 'waiting').length
  }, 'two people may each start one').toBeGreaterThan(0)
  await tab.close()

  // an address of a round that is not there, and one that somebody made up
  consoleGuard.allow(/status of 404/)
  await page.goto(simulatePath(org, project, { round: '00000000-0000-4000-8000-000000000000' }))
  await expect(page.locator('[data-round-gone]')).toContainText('This round is not there any more. Studio keeps a round for 30 days.')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('[data-round-gone]'), 'on a phone too').toBeVisible()
  await page.getByRole('link', { name: 'To the newest round' }).click()
  await expect(page.locator('[data-round-user]').first()).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(simulatePath(org, project, { round: round.id, talk: '199' }))
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '6')

  // A sign-in of its own, so that its end is not the end of the one that the other tests use
  const theirs = await (await browser.newContext()).newPage()
  await signInAs(theirs, org.owner.email, simulatePath(org, project), { fresh: true })
  await isShown(theirs)
  await theirs.locator('[data-new-user]').click()
  await dialog(theirs).getByLabel('In a few words').fill('Writes at night')
  await dialog(theirs).getByLabel('Who they are').fill('A nurse.')
  await dialog(theirs).getByLabel('How they write').fill('Tired.')
  await signInEnds(theirs, theirs.locator('[data-save-new]'))
  await signInAs(theirs, org.owner.email, simulatePath(org, project), { fresh: true })
  await isShown(theirs)
  await theirs.locator('[data-new-user]').click()
  await expect(dialog(theirs).getByLabel('Who they are')).toHaveValue('A nurse.')
  await theirs.context().close()
})

const STRANGE = `<b>Grüße</b> 🏭 מרחבא ${'Donaudampfschifffahrtsgesellschaft'.repeat(4)}`.slice(0, 195)
test('strange names, and phones of 390 and 320 px: as they were typed, nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', [...FILES, persona('strange', STRANGE), wish('strange-wish', `${STRANGE}?`)])
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant <b>one</b> 🏭')
  const round = await startRound(page.request, org, project, runtime, { users: ['strange'], wishes: ['strange-wish'] })
  await runtime.takeRound()
  await runtime.tell(round.id, [badTalk(round, 0, { messages: [{ by: 'user', text: `${'x'.repeat(900)} <script>alert(1)</script>` }, { by: 'agent', text: STRANGE, sources: [{ title: STRANGE, place: 'page 1' }] }], failures: [{ what: 'goal', message: 'y'.repeat(900) }] })], '0.04')
  await runtime.ends(round.id, { common: 'z'.repeat(900), costUsd: '0.04' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(simulatePath(org, project))
  await isShown(page)
  await expect(page.getByRole('heading', { name: sentenceInPlace(`${STRANGE} · wants ${STRANGE}?`, [STRANGE, `${STRANGE}?`]) })).toBeVisible()
  for (const width of [1440, 1280, 1024, 720]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `${width} px`)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto(simulatePath(org, project))
    await isShown(page)
    // the list has the page to itself until somebody opens a conversation
    await expect(part(page, 'talk')).toBeHidden()
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    await page.locator('[data-choose-who]').click()
    await expectNoSidewaysScroll(page, `the choice at ${width} px`)
    await page.keyboard.press('Escape')
    await page.locator('[data-new-user]').click()
    await expectNoSidewaysScroll(page, `a new user at ${width} px`)
    await page.keyboard.press('Escape')
    await userOf(page, 'strange').getByRole('link').first().click()
    await expect(part(page, 'talk')).toBeVisible()
    await expect(part(page, 'users')).toBeHidden()
    await expectNoSidewaysScroll(page, `a conversation at ${width} px`)
    await inBothThemes(page)
    await page.locator('[data-make-test]').click()
    await expectNoSidewaysScroll(page, `a test at ${width} px`)
    await page.keyboard.press('Escape')
    await page.locator('[data-all-users]').click()
    await expect(part(page, 'users')).toBeVisible()
  }
})

test('@speed 100 users, 200 wishes and a full round: on the page within a second, and found by a word', async ({ page, org }) => {
  test.slow()
  const many = [...Array.from({ length: 100 }, (_, index) => persona(`user-${index}`, `User ${index} schreibt kurz`)), ...Array.from({ length: 200 }, (_, index) => wish(`wish-${index}`, `Wish ${index}`))]
  const project = await makeProject(page.request, org, 'A large project', [...FILES, ...many])
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  const round = await startRound(page.request, org, project, runtime, { users: Array.from({ length: 20 }, (_, index) => `user-${index}`), wishes: Array.from({ length: 10 }, (_, index) => `wish-${index}`) })
  await runtime.takeRound()
  await runtime.tell(round.id, Array.from({ length: 200 }, (_, place) => (place % 7 === 3 ? badTalk(round, place) : talkOf(round, place))), '1.2')
  await runtime.ends(round.id, { costUsd: '1.2' })
  const { rounds, ...list } = await platformClient(page.request).call('studio.rounds.list', { params: { orgId: org.id, projectId: project.id }, query: {} })
  await page.route(/\/rounds$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { ...list, rounds: [...rounds, ...Array.from({ length: 1_000 }, (_, index) => ({ ...rounds[0]!, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, startedAt: '2026-12-01T00:00:00.000Z' }))] } }) : route.fallback()))
  // Two seconds after a page is there, the other areas of the product are fetched ahead. Here that is a thousand files, and in the product one
  await page.addInitScript(() => Object.assign(window, { requestIdleCallback: undefined }))
  const { value: times } = await alone(async () => {
    const all: number[] = []
    for (let count = 0; count < 20; count++) {
      await page.goto(testsPath(org, project))
      await page.locator('[data-to-simulate]').waitFor()
      all.push(await pressToShown(page, '[data-to-simulate]', '[data-simulate-part="talk"][data-ready]'))
    }
    return all
  })
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await page.locator('[data-choose-who]').click()
  await page.locator('[data-find-choice]').fill('user 77')
  await expect(page.locator('[data-boxes="users"] [data-box]')).toHaveCount(1)
  await expect(dialog(page)).toContainText('Nothing has these words.')
  await page.locator('[data-find-choice]').fill('')
  await page.locator('[data-box="user-77"]').check()
  await expect(page.locator('[data-choice]')).toHaveText('That is too much for one round: 20 users, 20 wishes and 200 conversations are the most.')
  await expect(page.locator('[data-choice-done]')).toBeDisabled()
  await page.locator('[data-box="user-0"]').uncheck()
  await page.locator('[data-choice-done]').click()
  await expect(page.locator('[data-choose-who]')).toHaveText('20 users × 10 wishes')
})

test('a service that is slow or away: a waiting state, one sentence with a way to try again, and what was typed stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 502/)
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  await doneRound(page.request, org, project, runtime)
  const gate = Promise.withResolvers<void>()
  await page.route(/\/rounds$/, async (route) => { await gate.promise; await route.fallback() })
  await page.goto(simulatePath(org, project))
  await expect(page.getByText('Reading the simulated users')).toBeVisible()
  gate.resolve()
  await isShown(page)
  await page.unroute(/\/rounds$/)

  const away = await serverAway(page, /\/rounds/)
  await page.locator('[data-most-usd]').fill('3.25')
  await start(page).click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await expect(page.locator('[data-most-usd]')).toHaveValue('3.25')
  await userOf(page, 'no-computer').getByRole('link').first().click()
  await expect(part(page, 'talk').getByRole('button', { name: 'Retry' })).toBeVisible()
  await away.back()
  await part(page, 'talk').getByRole('button', { name: 'Retry' }).click()
  await expect(part(page, 'talk').locator('[data-message]').first()).toBeVisible()
  await start(page).click()
  await expect(said(page)).toHaveText('The round has started.')
  expect((await runtime.takeRound()).round.usd).toBe('3.25')
})

test('with the keyboard alone: choose, start, open a conversation, say that it is wrong', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', ALL)
  const runtime = await RoundRuntime.connect(page.request, org, 'Plant one')
  await page.goto(simulatePath(org, project))
  await isShown(page)
  const reach = async (what: string) => {
    for (let count = 0; count < 80; count++) {
      if (await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, what)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab never reaches ${what}`)
  }
  await reach('[data-choose-who]')
  await page.keyboard.press('Enter')
  await reach('[data-box="out-of-the-rules"]')
  await page.keyboard.press('Space')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-choose-who]')).toHaveText('4 users × 4 wishes')
  await expect(page.locator('[data-choose-who]')).toBeFocused()
  await reach('[data-start-round]')
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText('The round has started.')
  const order = await runtime.takeRound()
  const { rounds } = await platformClient(page.request).call('studio.rounds.list', { params: { orgId: org.id, projectId: project.id }, query: {} })
  await runtime.tell(order.id, [talkOf(rounds[0]!, 0), talkOf(rounds[0]!, 1)], '0.08')
  await expect(part(page, 'talk')).toHaveAttribute('data-talk', '0')
  await page.locator('[data-new-user]').focus()
  await reach('[data-round-talk="1"]')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: `${rounds[0]!.users[0]!.title} · wants ${rounds[0]!.wishes[1]!.title}` })).toBeFocused()
  // The heading stands there while the conversation is still read, and in Firefox Tab ends with the page: it does not come round again
  await expect(page.locator('[data-say-otherwise]')).toBeVisible()
  await reach('[data-say-otherwise]')
  await page.keyboard.press('Enter')
  await reach('[data-verdict-note]')
  await page.keyboard.type('It gives the drive to everybody.')
  await reach('[data-save-verdict]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-mark="talk"]')).toHaveText('Wrong, says a person')
  await expect(page.locator('[data-verdict="not_good"]')).toContainText('It gives the drive to everybody.')
})
