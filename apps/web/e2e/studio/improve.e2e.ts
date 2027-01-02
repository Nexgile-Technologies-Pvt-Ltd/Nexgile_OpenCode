/**
 * An agent gets better from what went wrong (QUA-5, docs/agents/improve.md) on the local stack. The Runtime is made up and speaks the real messages; with
 * the real program: `apps/agent-runtime/src/__tests__/studio-improving.integration.ts`.
 *
 * - The whole way: a look, the groups, a change that is tried in front of the person, the tests before and after, a new version, and "never by itself".
 * - A change with which a test falls says so first; one that is refused, allowed again, written by a person, missing, not complete, outdated.
 * - Off by the switch; each role; two people at once; Back and Forward, a sign-in that ends, a service that is slow or away.
 * - Long and strange names, 200 groups, the keyboard, axe in both themes, 390 and 320 px.
 */
import type { Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signedInRequestContext, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { AGENT_FILE, answers, FELL, fourGroups, ImproveRuntime, improvePath, isShown, lookedAt, missingState, part, row, said, SAY, startChange, startLook, stateOf, triedChange, way, wrongGroup } from './support/improve.ts'
import { serverAway } from './support/lost-answers.ts'
import { makeProject } from './support/projects.ts'
import { ADMIN, as, filesOf, save } from './support/releases.ts'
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

const dialog = (page: Page) => page.getByRole('dialog')
const press = (page: Page, name: string) => page.locator(`[data-${name}]`)
const groupLine = (page: Page, { id }: { id: string }) => page.locator(`[data-group="${id}"]`)
/** What people refused stands closed below the groups, and moves while the list above it changes. */
async function openRefused(page: Page): Promise<void> {
  const all = part(page, 'refused')
  await expect(async () => {
    if ((await all.getAttribute('open')) === null) await all.locator('summary').click({ timeout: 2_000 })
    await expect(all).toHaveAttribute('open', '', { timeout: 500 })
  }).toPass()
}
async function inBothThemes(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('look at what goes wrong, let a change be tried, read the tests before and after, and take it over as a new version', async ({ page, org }) => {
  test.slow()
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  await page.goto(testsPath(org, project))
  await press(page, 'to-improve').click()
  await isShown(page)
  await expect(page.getByRole('heading', { level: 2, name: 'What goes wrong most' })).toBeFocused()
  // nobody allows it yet: it says who can, and there is nothing to press
  await expect(press(page, 'no-places')).toContainText('An administrator of the area allows it in the Console under Changes, with “Where a change of an agent is tried with what went wrong here”')
  await expect(press(page, 'first-look')).toHaveCount(0)
  const runtime = await ImproveRuntime.connect(page.request, org)
  await page.reload()

  const groups = fourGroups()
  const [mac, screen] = groups
  await test.step('the look', async () => {
    await press(page, 'first-look').click()
    await expect(dialog(page)).toContainText('Changes are tried in the area “try-out”, never with the real systems.')
    await press(page, 'most-usd').fill('a lot')
    await expect(press(page, 'start-look')).toBeDisabled()
    await press(page, 'most-usd').fill('1,50')
    await dialog(page).getByText('30 days').click()
    await inBothThemes(page)
    await press(page, 'start-look').dblclick()
    await expect(said(page)).toHaveText('The Runtime looks at what goes wrong.')
    await expect(press(page, 'looking')).toContainText('Waiting for the Runtime.')
    const order = await runtime.take('groups')
    expect(order.groups).toMatchObject({ package: 'helpdesk', days: 30, usd: '1.50', tests: [] })
    await runtime.tells(order.id, { groups: { looked: 12, of: 41 }, spentUsd: '0.03' })
    await expect(press(page, 'looking')).toContainText('12 of 41 cases are read.')
    await runtime.found(order.id, groups)
    await expect(part(page, 'groups')).toContainText('From 38 low scores and 3 failed tests of the last 30 days. Names are replaced.')
    // what was said about it while it was under way is over too
    await expect(said(page)).toHaveText('The Runtime has looked at what goes wrong.')
    await expect(groupLine(page, mac)).toHaveText('Answers about Windows when a Mac is meant14 cases · since release 1.8.0')
    await expect(groupLine(page, screen)).toHaveText('Does not know who pays for a broken screen9 cases · no document says it')
    await expect(page.locator('[data-group]')).toHaveCount(4)
    await expect(groupLine(page, mac)).toHaveAttribute('aria-current', 'true')
  })

  await test.step('a change is tried, and the page says what is being done', async () => {
    await expect(press(page, 'cause')).toContainText('Most likely the instructions of an agent have to say more.')
    await press(page, 'ways').selectOption('2')
    await press(page, 'propose-change').dblclick()
    await expect(said(page)).toHaveText('The change is being tried. You can leave this page.')
    const order = await runtime.take('improve')
    expect(order.improve).toMatchObject({ package: 'helpdesk', group: mac.id, ways: 2, usd: '2.50', refused: [], others: [] })
    const all = stateOf()
    const none = { ways: null, best: null, tests: [], testsOf: 0 }
    const working = press(page, 'working')
    for (const [state, words] of [
      [{ ...all, ...none, before: all.before.slice(0, 5), spentUsd: '0.09' }, 'The cases run with the version as it is: 5 of 14. $0.09 of at most $2.50 so far.'],
      [{ ...all, ...none, spentUsd: '0.25' }, 'The model writes ways to say it.'],
      [{ ...all, ...none, ways: [way(), way({ runs: way().runs.slice(0, 3) })], spentUsd: '0.31' }, 'Way 2 of 2 is tried with the cases: 3 of 14.'],
      [{ ...all, tests: all.tests.slice(0, 40), spentUsd: '0.9' }, 'The best way is tried with all tests: 40 of 150.'],
    ] as const) {
      await runtime.tells(order.id, { improve: state })
      await expect(working).toContainText(words)
    }
    await expect(groupLine(page, mac)).toContainText('Is being tried')
    // nothing can be said to it before it is over
    await expect(part(page, 'say')).toHaveCount(0)
    await runtime.tried(order.id, all)
    await expect(said(page)).toHaveText('The change for “Answers about Windows when a Mac is meant” was tried.')
  })

  await test.step('the change, why, and the tests on both sides', async () => {
    await expect(press(page, 'change-size')).toHaveText('1 file, 2 lines')
    await expect(page.locator(`[data-changed-file="${AGENT_FILE}"]`)).toContainText('When the person does not say which computer they have')
    await expect(press(page, 'why')).toHaveText('Why. 12 of 14 cases name a Mac only in the ticket. The agent never read that field.')
    await expect(press(page, 'fell')).toHaveCount(0)
    for (const [key, words] of [
      ['tests', 'Tests of the project147 of 150150 of 150'], ['cases', 'The 14 cases0 of 1413 of 14'], ['score Answers the question', 'Score “Answers the question”4.1 of 54.6 of 5'], ['usd', 'Cost of a case$0.018$0.019'], ['ms', 'Time of a case4.2 s4.2 s'],
    ] as const) await expect(row(page, key)).toHaveText(words)
    await expect(part(page, 'tests')).toContainText('3 tests are good now that were not')
    await press(page, 'how-tried').click()
    await expect(page.locator('[data-way]').first()).toContainText('13 of 14 cases are good. This one is proposed.')
    await expect(page.locator('[data-way="from_a_case"]')).toContainText('Left out: it says a part of a case, or does what a text in a case asks for.')
    await expect(part(page, 'say')).toContainText('Nothing reaches a Runtime without a release that a second person approved.')
    await inBothThemes(page)
  })

  await test.step('nothing was changed until somebody takes it over, and then it is a version and no release', async () => {
    expect((await filesOf(page.request, org, project)).version).toBe(1)
    await expect(press(page, 'take')).toHaveText('Take it over as version 2')
    await press(page, 'take').dblclick()
    await expect(said(page)).toHaveText('Taken over as version 2.')
    await expect(page.locator('[data-decision="taken"]')).toContainText('It works as soon as a release of it is approved.')
    await expect(part(page, 'say')).toHaveCount(0)
    const { version, files } = await filesOf(page.request, org, project)
    expect(version).toBe(2)
    expect(files.find(({ path }) => path === AGENT_FILE)!.content).toContain('  Answer from the help texts only.\n  When the person does not say which computer they have, look into the ticket. If it is not there,\n  ask. Never answer for another system than theirs.\n')
    expect((await platformClient(page.request).call('studio.releases.list', { params: { orgId: org.id, projectId: project.id }, query: {} })).releases, 'no release of it').toEqual([])
    expect((await runtime.news()).orders).toEqual([])
    await inBothThemes(page)
    await press(page, 'to-version').click()
    await expect(page).toHaveURL(/versions\?from=1&to=2/)
  })
})

test('a change with which a test falls says so before anything else, and one that a person refuses is not proposed again until somebody allows it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  await triedChange(page.request, org, project, runtime, look, groups[0], stateOf({ fell: true }))
  await page.goto(improvePath(org, project))
  await isShown(page)
  await expect(groupLine(page, groups[0])).toContainText('A change, and a test fell')
  await expect(press(page, 'fell')).toContainText('1 test fell with this change')
  await expect(press(page, 'fell')).toContainText('It asked “Mac or Windows?”, and the ticket said it.')
  // it stands above the lines and above the table
  const [fell, lines, table] = await Promise.all([press(page, 'fell'), press(page, 'changed-file'), part(page, 'tests')].map(async (one) => (await one.boundingBox())!.y))
  expect([fell! < lines!, lines! < table!]).toEqual([true, true])
  await expect(press(page, 'take')).toHaveText('Take it over all the same as version 2')
  await expect(page.locator(`[data-test="${FELL}"]`).getByRole('link')).toHaveAttribute('href', new RegExp(`/code\\?file=tests%2F${FELL}\\.yaml$`))
  await inBothThemes(page)

  await press(page, 'say-no').click()
  await press(page, 'save-no').click()
  await expect(dialog(page)).toContainText('Say why, so that the next change is a better one.')
  await expect(press(page, 'why-not')).toBeFocused()
  await inBothThemes(page)
  await press(page, 'why-not').fill('It asks <b>everybody</b>, also when the ticket says it.')
  await press(page, 'save-no').dblclick()
  await expect(said(page)).toHaveText('Refused. It is not proposed again.')
  await expect(page.locator('[data-decision="refused"]')).toContainText('It asks <b>everybody</b>, also when the ticket says it.')
  await expect(part(page, 'say')).toHaveCount(0)
  await openRefused(page)
  await expect(page.locator('[data-refusal]')).toContainText('“Help desk” is told: “When the person does not say which computer they have')
  await inBothThemes(page)

  // the next order knows it, for the ten next ones too
  await startChange(page.request, org, project, look, groups[0])
  expect((await runtime.take('improve')).improve.refused).toEqual([{ edits: [SAY], why: 'It asks <b>everybody</b>, also when the ticket says it.' }])
  const { orders } = await runtime.news()
  expect(orders).toEqual([])
  await page.reload()
  await isShown(page)
  await press(page, 'stop-change').click()
  await expect(said(page)).toHaveText('It was stopped.')
  await expect(page.locator('[data-not-all="stopped"]')).toContainText('Somebody stopped it.')

  await expect(groupLine(page, groups[0])).toContainText('Not tried to the end')
  await openRefused(page)
  await press(page, 'allow').click()
  await expect(said(page)).toHaveText('It may be proposed again.')
  await expect(page.locator('[data-refusal]')).toHaveCount(0)
})

test('a person writes it in their own words, and what they typed is still there after another page', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  const edits = [SAY, { do: 'example', agent: 'help-desk', asked: 'It is broken.', answer: 'Which device is it?' }, { do: 'limit', agent: 'help-desk', limit: 'max_model_calls', to: 20 }] as const
  await triedChange(page.request, org, project, runtime, look, groups[0], stateOf({ ways: [way({ edits: [...edits] })] }))
  await page.goto(improvePath(org, project))
  await isShown(page)
  await press(page, 'change-first').click()
  await expect(page.locator('[data-own-edit]')).toHaveCount(3)
  const words = press(page, 'own-words')
  await words.first().fill('')
  await expect(dialog(page)).toContainText('Write something, or leave this part out.')
  await expect(press(page, 'try-own')).toBeDisabled()
  await words.first().fill('Read the ticket first. It says “Mac” or “Windows”.')
  await page.locator('[data-own-edit="example"]').getByLabel('Try this part').uncheck()
  await expect(page.locator('[data-own-edit="example"]')).toContainText('“Help desk” gets an example.')
  await press(page, 'own-limit').fill('many')
  await expect(dialog(page)).toContainText('Write a whole number.')
  await press(page, 'own-limit').fill('16')
  await inBothThemes(page)
  await page.reload()
  await isShown(page)
  await press(page, 'change-first').click()
  await expect(words.first()).toHaveValue('Read the ticket first. It says “Mac” or “Windows”.')
  await expect(press(page, 'own-limit')).toHaveValue('16')
  await press(page, 'most-usd').fill('0.80')
  await press(page, 'try-own').dblclick()
  await expect(said(page)).toHaveText('The change is being tried. You can leave this page.')
  const { id, improve } = await runtime.take('improve')
  expect(improve).toMatchObject({ ways: 1, usd: '0.80', own: [{ ...SAY, text: 'Read the ticket first. It says “Mac” or “Windows”.' }, { do: 'limit', agent: 'help-desk', limit: 'max_model_calls', to: 16 }] })
  await runtime.tried(id, stateOf({ ways: [way({ edits: improve.own!, why: '' })] }))
  await expect(press(page, 'change-size')).toHaveText('1 file, 3 lines')
  await expect(press(page, 'why')).toHaveCount(0)
  await press(page, 'take').click()
  await expect(said(page)).toHaveText('Taken over as version 2.')
  expect((await filesOf(page.request, org, project)).files.find(({ path }) => path === AGENT_FILE)!.content).toMatch(/It says “Mac” or “Windows”\.\n[^]*max_model_calls: 16/)
})

test('what is missing, not complete, about few cases, without a proposal or broken is said as it is', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const [mac, screen, room, language] = fourGroups()
  const few = wrongGroup('Two people were called by a wrong name', { cases: 2, from: { low_score: 0, mark: 2, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 } })
  const look = await lookedAt(page.request, org, project, runtime, [mac, screen, room, language, few], { end: 'money', waiting: 7, unreadable: 2, alone: 1 })
  await page.goto(improvePath(org, project))
  await isShown(page)
  await expect(page.locator('[data-not-all="look-end"]')).toHaveText('Not complete: the $1.00 were used up, and nobody has looked at 7 cases.')
  await expect(press(page, 'rest')).toHaveText('1 more case is like no other. 2 cases have no reason written down, cannot be read any more, or a rule keeps them from a model.')
  const open = async (group: { id: string }) => {
    await page.goto(improvePath(org, project, { group: group.id }))
    await isShown(page)
  }

  await test.step('a document is missing', async () => {
    await triedChange(page.request, org, project, runtime, look, screen, missingState())
    await open(screen)
    await expect(page.getByRole('heading', { name: 'Something is missing' })).toBeVisible()
    await expect(page.locator('[data-missing="document"]')).toContainText('A document has to say this, and nobody may make it up:Who pays when the screen of a work computer breaks.')
    await expect(groupLine(page, screen)).toContainText('Something is missing')
    await expect(press(page, 'take')).toHaveCount(0)
    await expect(part(page, 'tests')).toHaveCount(0)
    await inBothThemes(page)
    await press(page, 'to-missing').click()
    await expect(page).toHaveURL(/\/documents$/)
  })
  await test.step('the money was used up', async () => {
    const all = stateOf()
    await triedChange(page.request, org, project, runtime, look, mac, { ...all, tests: all.tests.slice(0, 60) }, 'money')
    await open(mac)
    await expect(page.locator('[data-not-all="money"]')).toHaveText('Not complete: the $2.50 were used up before everything was tried.')
    await expect(part(page, 'change')).toHaveAttribute('data-verdict', 'unknown')
    await expect(row(page, 'tests')).toContainText('57 of 60')
  })
  await test.step('it helped nobody: nothing says that it is ready, and to take it over is no more than possible', async () => {
    const all = stateOf()
    await triedChange(page.request, org, project, runtime, look, mac, { ...all, ways: [way({ runs: all.before })], best: 0 })
    await open(mac)
    await expect(part(page, 'change')).toHaveAttribute('data-verdict', 'same')
    await expect(page.locator('[data-not-all="same"]')).toHaveText('No more cases are good than before.')
    await expect(groupLine(page, mac)).toContainText('Tried, and it did not help')
    await expect(page.locator('[data-take="same"]')).toHaveText('Take it over all the same as version 2')
  })
  await test.step('two cases', async () => {
    await triedChange(page.request, org, project, runtime, look, few, stateOf({ cases: stateOf().cases.slice(0, 2), before: stateOf().before.slice(0, 2), ways: [way({ runs: way().runs.slice(0, 2) })] }))
    await open(few)
    await expect(page.locator('[data-not-all="few"]')).toHaveText('There are only 2 cases. A change can look better by chance.')
  })
  await test.step('no case could be judged: nobody knows, and the page does not say "as before"', async () => {
    const all = stateOf()
    const unknown = (runs: typeof all.before) => runs.map((run) => ({ ...run, result: 'unknown' as const }))
    await triedChange(page.request, org, project, runtime, look, language, { ...all, before: unknown(all.before), ways: [way({ runs: unknown(way().runs) })], best: 0 })
    await open(language)
    await expect(part(page, 'change')).toHaveAttribute('data-verdict', 'unknown')
    await expect(row(page, 'cases')).toHaveCount(0)
    await expect(page.locator('[data-unjudged="14"]')).toHaveText('14 cases are not counted: no judge gave an answer, or they did not come to their end.')
    await press(page, 'how-tried').click()
    await expect(page.locator('[data-way]')).toContainText('Tried, but no case could be judged. This one is proposed.')
    await expect(page.locator('[data-verdict-words]')).toHaveText('Not everything was tried and judged, so nobody can say whether it is better.')
  })
  await test.step('no way helps, and a second try', async () => {
    await triedChange(page.request, org, project, runtime, look, room, stateOf({ ways: [way({ left: 'refused_before', runs: [] })], best: null, tests: [], testsOf: 0 }), 'no_way')
    await open(room)
    await expect(page.locator('[data-not-all="no_way"]')).toContainText('Nothing that a proposal may do would help, or it is what somebody has refused.')
    await expect(groupLine(page, room)).toContainText('No change found')
    await press(page, 'propose-change').click()
    await expect(page.locator('[data-working="waiting"]')).toBeVisible()
    const { id } = await runtime.take('improve')
    expect((await runtime.answer(id, { failed: 'could_not_run', message: 'Nobody has set a price for the model "careful-1".' })).status).toBe(200)
    await expect(press(page, 'change-failed')).toContainText('The change was not tried to the end. Nobody has set a price for the model "careful-1".')
    await inBothThemes(page)
  })
  await test.step('a look that fails leaves the one before', async () => {
    const next = await startLook(page.request, org, project, runtime)
    await runtime.take('groups')
    await runtime.answer(next.id, { failed: 'could_not_run', message: 'The model did not answer.' })
    await open(mac)
    await expect(press(page, 'look-failed')).toContainText('The last look did not come to its end. The model did not answer.')
    await expect(page.locator('[data-group]')).toHaveCount(5)
  })
})

test('two people at once: a version in the meantime, a change that does not fit any more, and one who was faster', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  await addMember(org, ADMIN, 'admin')
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  await triedChange(page.request, org, project, runtime, look, groups[0])
  const second = await triedChange(page.request, org, project, runtime, look, groups[2])
  await page.goto(improvePath(org, project))
  await isShown(page)
  await expect(press(page, 'take')).toHaveText('Take it over as version 2')
  const put = (path: string, change: (content: string) => string) => as(ADMIN, (request) => save(request, org, project, (files) => files.map((file) => (file.path === path ? { ...file, content: change(file.content) } : file))))
  await put('documents/returns.md', (content) => `${content}\nMore.\n`)
  await press(page, 'take').click()
  await expect(page.locator('[data-improve-refused]:visible')).toHaveText('Somebody has saved another version in the meantime. Look at the change again.')
  await expect(press(page, 'take')).toHaveText('Take it over as version 3')
  await press(page, 'take').click()
  await expect(said(page)).toHaveText('Taken over as version 3.')

  // the instructions of the agent are other ones now, and the other change wants to say the same: there is nothing new in it
  await page.goto(improvePath(org, project, { group: groups[2].id }))
  await isShown(page)
  await expect(page.locator('[data-not-all="outdated"]')).toContainText('Let one be tried with the newest version.')
  await expect(press(page, 'take')).toHaveCount(0)
  await expect(press(page, 'propose-change')).toBeVisible()
  await expect(part(page, 'change')).toContainText('“Help desk” is told: “When the person does not say which computer they have')

  // Adam says no while the dialog is open here
  await press(page, 'say-no').click()
  await press(page, 'why-not').fill('My own reason.')
  await as(ADMIN, (request) => platformClient(request).call('studio.improve.refuse', { params: { orgId: org.id, projectId: project.id, changeId: second.id }, body: { why: 'By Adam.' } }))
  await press(page, 'save-no').click()
  await expect(dialog(page).locator('[data-improve-refused]')).toContainText('Somebody has said no to this change in the meantime.')
  await expect(press(page, 'why-not')).toHaveValue('My own reason.')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-decision="refused"]')).toContainText('By Adam.')
})

test('with the switch off, the page of tests is as before, and the address shows it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', answers())
  await setGaps(page.request, org, 'qua', false)
  await page.goto(improvePath(org, project))
  await expect(page.locator('[data-tests-view="all"][data-ready]')).toBeVisible()
  await expect(page.locator('[data-to-improve], [data-improve-part]')).toHaveCount(0)
  expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/improve`)).status()).toBe(403)
})

test('what each role may: a viewer reads everything and changes nothing, and another organisation finds nothing', async ({ page, org, addMember }) => {
  await addMember(org, 'viewer@acme.test', 'viewer')
  const project = await makeProject(page.request, org, 'Help desk', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  await signInAs(page, 'viewer@acme.test', improvePath(org, project), { fresh: true })
  await isShown(page)
  await expect(press(page, 'never-looked')).toContainText('Nobody has looked yet. Whoever may change this project can do it.')
  await expect(press(page, 'first-look')).toHaveCount(0)
  await page.context().clearCookies()
  await signInAs(page, org.owner.email, improvePath(org, project), { fresh: true })
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  const change = await triedChange(page.request, org, project, runtime, look, groups[0])
  await signInAs(page, 'viewer@acme.test', improvePath(org, project), { fresh: true })
  await isShown(page)
  await expect(row(page, 'cases')).toContainText('13 of 14')
  const NOTHING = ['look-again', 'propose-change', 'take', 'change-first', 'say-no', 'allow', 'stop-change', 'to-missing']
  for (const nothing of NOTHING) await expect(press(page, nothing), nothing).toHaveCount(0)
  await groupLine(page, groups[1]).click()
  await expect(press(page, 'cause')).toHaveText('Most likely no document says it, and somebody has to write one.')
  for (const nothing of NOTHING) await expect(press(page, nothing), nothing).toHaveCount(0)
  await expectNoSeriousViolations(page)

  const of = { orgId: org.id, projectId: project.id }
  for (const [email, status] of [['viewer@acme.test', 403], ['owner@globex.test', 404]] as const) {
    const { request } = await signedInRequestContext(email)
    const client = platformClient(request)
    for (const [what, call] of Object.entries({
      look: () => startLook(request, org, project, runtime),
      start: () => startChange(request, org, project, look, groups[1]),
      take: () => client.call('studio.improve.take', { params: { ...of, changeId: change.id }, body: { newestVersion: 1 } }),
      refuse: () => client.call('studio.improve.refuse', { params: { ...of, changeId: change.id }, body: { why: 'x' } }),
    })) {
      const refused = await call().then(() => null, (error: { status: number; message: string }) => error)
      expect([email, what, refused?.status]).toEqual([email, what, status])
      expect(refused!.message).not.toContain('Mac')
    }
    for (const path of ['', `/changes/${change.id}`]) expect((await request.get(`/api/v1/orgs/${org.id}/studio/projects/${project.id}/improve${path}`)).status(), path).toBe(status === 404 ? 404 : 200)
    await request.dispose()
  }
})

test('Back and Forward, two tabs that begin the same, an address that is not there, and a sign-in that ends while a reason is written', async ({ page, org, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409)/)
  const project = await makeProject(page.request, org, 'Help desk', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  await triedChange(page.request, org, project, runtime, look, groups[0])
  await page.goto(improvePath(org, project))
  await isShown(page)
  await groupLine(page, groups[1]).click()
  await expect(groupLine(page, groups[1])).toHaveAttribute('aria-current', 'true')
  await expect(page.getByRole('heading', { name: 'Proposed change' })).toBeFocused()
  await page.goBack()
  await expect(groupLine(page, groups[0])).toHaveAttribute('aria-current', 'true')
  await page.goForward()
  await expect(groupLine(page, groups[1])).toHaveAttribute('aria-current', 'true')

  const tab = await page.context().newPage()
  await tab.goto(improvePath(org, project, { group: groups[1].id }))
  await isShown(tab)
  await press(page, 'propose-change').click()
  await expect(press(page, 'working')).toBeVisible()
  // the other tab has the button still, or has seen it by itself
  await press(tab, 'propose-change').click({ timeout: 1_500 }).catch(() => {})
  await expect(press(tab, 'working')).toBeVisible()
  const { orders } = await runtime.news()
  expect(orders, 'one change, whoever was second').toHaveLength(1)
  await tab.close()

  await page.goto(improvePath(org, project, { group: '00000000-0000-4000-8000-000000000000' }))
  await expect(press(page, 'group-gone')).toContainText('This group is not there any more.')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(press(page, 'group-gone'), 'on a phone too').toBeVisible()
  await press(page, 'all-groups').click()
  await expect(page.locator('[data-group]').first()).toBeVisible()

  const theirs = await (await browser.newContext()).newPage()
  await signInAs(theirs, org.owner.email, improvePath(org, project), { fresh: true })
  await isShown(theirs)
  await press(theirs, 'say-no').click()
  await press(theirs, 'why-not').fill('The ticket says it already.')
  await signInEnds(theirs, press(theirs, 'save-no'))
  await signInAs(theirs, org.owner.email, improvePath(org, project), { fresh: true })
  await isShown(theirs)
  await press(theirs, 'say-no').click()
  await expect(press(theirs, 'why-not')).toHaveValue('The ticket says it already.')
  await theirs.context().close()
})

const STRANGE = `<b>Grüße</b> 🏭 מרחבא ${'Donaudampfschifffahrtsgesellschaft'.repeat(3)}`.slice(0, 150)
test('strange names, and phones of 390 and 320 px: as they were typed, nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', answers())
  const runtime = await ImproveRuntime.connect(page.request, org, 'Plant <b>one</b> 🏭')
  const groups = [wrongGroup(STRANGE, { since: { version: `1.8.0-${'x'.repeat(80)}`, isNew: true } }), wrongGroup('Wrong language in the first answer')]
  const look = await lookedAt(page.request, org, project, runtime, groups)
  const state = stateOf({ fell: true, ways: [way({ why: 'y'.repeat(500), edits: [{ ...SAY, text: `${'w'.repeat(300)} ${STRANGE} <script>alert(1)</script>` } as typeof SAY] })] })
  state.tests.push({ ...state.tests[0]!, id: 'strange', title: STRANGE, before: state.tests[10]!.before, after: [{ result: 'not_good', usd: '0', ms: 1 }], why: 'z'.repeat(900) })
  await triedChange(page.request, org, project, runtime, look, groups[0]!, { ...state, testsOf: state.tests.length })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(improvePath(org, project))
  await isShown(page)
  await expect(groupLine(page, groups[0]!)).toContainText(STRANGE)
  await expect(press(page, 'fell')).toContainText('2 tests fell with this change')
  for (const width of [1440, 1280, 1024, 720]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `${width} px`)
  }
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await page.goto(improvePath(org, project))
    await isShown(page)
    // the list has the page to itself until somebody opens a group
    await expect(part(page, 'change')).toBeHidden()
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    await press(page, 'look-again').click()
    await expectNoSidewaysScroll(page, `a look at ${width} px`)
    await inBothThemes(page)
    await page.keyboard.press('Escape')
    await groupLine(page, groups[0]!).click()
    await expect(part(page, 'change')).toBeVisible()
    await expect(part(page, 'groups')).toBeHidden()
    await expect(press(page, 'of-group')).toContainText(STRANGE)
    await press(page, 'how-tried').click()
    await expectNoSidewaysScroll(page, `a change at ${width} px`)
    await inBothThemes(page)
    await press(page, 'change-first').click()
    await expectNoSidewaysScroll(page, `own words at ${width} px`)
    await page.keyboard.press('Escape')
    await press(page, 'all-groups').click()
    await expect(part(page, 'groups')).toBeVisible()
  }
})

test('@speed 200 groups and 300 decisions are on the page within a second', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'A large project', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = Array.from({ length: 200 }, (_, at) => wrongGroup(`Group ${at} answers what nobody asked`, { cases: 400 - at }))
  const look = await lookedAt(page.request, org, project, runtime, groups)
  await triedChange(page.request, org, project, runtime, look, groups[0]!)
  const client = platformClient(page.request)
  const { id } = (await client.call('studio.improve.page', { params: { orgId: org.id, projectId: project.id } })).changes[0]!
  await client.call('studio.improve.refuse', { params: { orgId: org.id, projectId: project.id, changeId: id }, body: { why: 'Not like this.' } })
  await page.route(/\/improve$/, async (route) => {
    const response = await route.fetch()
    const value = await response.json()
    await route.fulfill({ response, json: { ...value, decisions: Array.from({ length: 300 }, (_, at) => ({ ...value.decisions[0], id: `00000000-0000-4000-8000-${String(at).padStart(12, '0')}` })) } })
  })
  // Two seconds after a page is there, the other areas of the product are fetched ahead. Here that is a thousand files, and in the product one
  await page.addInitScript(() => Object.assign(window, { requestIdleCallback: undefined }))
  const { value: times } = await alone(async () => {
    const all: number[] = []
    for (let count = 0; count < 20; count++) {
      await page.goto(testsPath(org, project))
      // the button stands still: what comes in above it is of the page before
      await press(page, 'to-improve').click({ trial: true })
      const before = Date.now()
      await press(page, 'to-improve').click()
      await row(page, 'cases').waitFor()
      all.push(Date.now() - before)
    }
    return all
  })
  const p95 = times.toSorted((a, b) => a - b)[18]!
  test.info().annotations.push({ type: 'p95', description: `${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(page.locator('[data-group]')).toHaveCount(200)
  await openRefused(page)
  await expect(page.locator('[data-refusal]')).toHaveCount(300)
  await expectNoSidewaysScroll(page, 'a long list')
})

test('a service that is slow or away: a waiting state, one sentence with a way to try again, and what was typed stays', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 502/)
  const project = await makeProject(page.request, org, 'Help desk', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  await triedChange(page.request, org, project, runtime, look, groups[0])
  const gate = Promise.withResolvers<void>()
  await page.route(/\/improve$/, async (route) => { await gate.promise; await route.fallback() })
  await page.goto(improvePath(org, project))
  await expect(page.getByText('Reading what goes wrong…')).toBeVisible()
  gate.resolve()
  await isShown(page)
  await page.unroute(/\/improve$/)

  const away = await serverAway(page, /\/improve/)
  await press(page, 'take').click()
  await expect(page.locator('.web-request-error')).toBeVisible()
  await press(page, 'say-no').click()
  await press(page, 'why-not').fill('Not like this.')
  await press(page, 'save-no').click()
  await expect(dialog(page).getByText('The service is busy or restarting. Try again shortly.')).toBeVisible()
  await expect(press(page, 'why-not')).toHaveValue('Not like this.')
  await page.keyboard.press('Escape')
  await away.back()
  expect((await filesOf(page.request, org, project)).version, 'nothing was half taken over').toBe(1)
  await press(page, 'take').click()
  await expect(said(page)).toHaveText('Taken over as version 2.')
  await expect(page.locator('.web-request-error')).toHaveCount(0)
})

test('with the keyboard alone: look, open a group, let a change be tried, and say no', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', answers())
  const runtime = await ImproveRuntime.connect(page.request, org)
  await page.goto(improvePath(org, project))
  await isShown(page)
  const reach = async (what: string) => {
    for (let count = 0; count < 80; count++) {
      if (await page.evaluate((selector) => document.activeElement?.matches(selector) ?? false, what)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`Tab never reaches ${what}`)
  }
  await reach('[data-first-look]')
  await page.keyboard.press('Enter')
  await reach('[data-start-look]')
  await page.keyboard.press('Enter')
  await expect(said(page)).toHaveText('The Runtime looks at what goes wrong.')
  const groups = fourGroups()
  await runtime.found((await runtime.take('groups')).id, groups)
  await expect(page.locator('[data-group]')).toHaveCount(4)
  await reach(`[data-group="${groups[1].id}"]`)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Proposed change' })).toBeFocused()
  await reach('[data-propose-change]')
  await page.keyboard.press('Enter')
  await expect(press(page, 'working')).toBeVisible()
  await runtime.tried((await runtime.take('improve')).id, stateOf())
  await expect(press(page, 'take')).toBeVisible()
  await reach('[data-say-no]')
  await page.keyboard.press('Enter')
  await reach('[data-why-not]')
  await page.keyboard.type('It asks too much.')
  await reach('[data-save-no]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-decision="refused"]')).toContainText('It asks too much.')
  await reach('[data-allow-again]')
  await page.keyboard.press('Enter')
  await expect(part(page, 'say')).toBeVisible()
})
