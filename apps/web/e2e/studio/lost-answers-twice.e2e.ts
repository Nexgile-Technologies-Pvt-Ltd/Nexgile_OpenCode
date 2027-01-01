/**
 * What is pressed once more after an answer that got lost (#1979), on the local stack. The service has done it the first time, and the second press
 * finishes what the first one began: nothing is there twice, nobody else is blamed, and no page says that something is missing.
 *
 * Every request of Studio that changes something was sent twice to the service to find these. The others: `lost-answers.e2e.ts`, and the tests of each page.
 */
import type { Browser, Locator, Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { found, working } from './support/all-findings.ts'
import { ABOUT, addLetters, casesNow, letterFiles, part as scoresPart, told } from './support/classes.ts'
import { rulesNow, rulesPath } from './support/content-rules.ts'
import { card as findingCard, findingOf, findingPath, isOpen as isFindingOpen, mistake } from './support/findings.ts'
import { inOwnStore, sendToNexgile, setGiven, saysYes } from './support/given.ts'
import { answers, fourGroups, ImproveRuntime, improvePath, isShown as isImproveShown, lookedAt, said as improveSaid, triedChange } from './support/improve.ts'
import { COMPLETE, isShown as isJudgesShown, judgesPath, makeJudge, markLetters, part as judgesPart, said as judgesSaid } from './support/judges.ts'
import { lineBreaks } from './support/lost-answers.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { EDITOR, save } from './support/releases.ts'
import { doneRound, helpDesk, isShown as isRoundShown, part as roundPart, PEOPLE, RoundRuntime, said as roundSaid, simulatePath, WISHES } from './support/rounds.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { testsPath } from './support/tests.ts'

const AREAS = ['qua', 'flw', 'org', 'saf'] as const

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  // 403: a right that is given up already. 404: what is deleted already
  consoleGuard.allow(/status of 40[34]|net::ERR_FAILED/)
  await openStudio(page.request, org)
  for (const area of AREAS) await setGaps(page.request, org, area, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const area of AREAS) await setGaps(page.request, org, area, false)
  await leaveStudio(page, org)
})

const dialog = (page: Page) => page.getByRole('dialog')

/** Presses, hears nothing although it was done, reads that the server cannot be reached, and presses the same once more. */
async function pressedTwice(page: Page, path: RegExp, button: Locator): Promise<void> {
  const line = await lineBreaks(page, path)
  await button.click()
  await expect(page.getByText(en('cloud.common.offline')).first()).toBeVisible()
  expect(line.done()).toBe(1)
  // The line is back with the second press, not before it: a page that asks again by itself learns that it was done, and has no button any more
  await page.route((url) => path.test(url.pathname), async (route) => {
    if (route.request().method() === 'GET') return route.fallback()
    await line.back()
    await route.continue()
  })
  const answer = page.waitForResponse((response) => response.request().method() !== 'GET' && path.test(new URL(response.url()).pathname))
  await button.click()
  await answer
}

test('a judge and an answer to it are deleted', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const { judge } = await makeJudge(page.request, org)
  await markLetters(page.request, org, judge, [1, 2, 3])
  await page.goto(judgesPath(org, project, { judge: judge.id }))
  await isJudgesShown(page)

  await judgesPart(page, 'as-people').getByRole('button', { name: 'letter-2' }).click()
  await dialog(page).locator('[data-delete-answer=""]').click()
  await pressedTwice(page, /\/answers\/[^/]+$/, dialog(page).locator('[data-delete-answer="yes"]'))
  await expect(dialog(page)).toHaveCount(0)
  await expect(judgesPart(page, 'as-people').locator('[data-answer]')).toHaveCount(2)

  await page.locator('[data-delete-judge]').click()
  await pressedTwice(page, /\/judges\/[^/]+$/, dialog(page).getByRole('button', { name: en('studio.judges.delete.button') }))
  await expect(judgesSaid(page)).toHaveText(en('studio.judges.did.deleted', { title: COMPLETE.title }))
  await expect(dialog(page)).toHaveCount(0)
})

test('what a person says of a conversation stands there once, and is taken back', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Help desk', [...helpDesk(), ...PEOPLE, ...WISHES])
  await doneRound(page.request, org, project, await RoundRuntime.connect(page.request, org, 'Plant one'))
  await page.goto(simulatePath(org, project))
  await isRoundShown(page)
  await page.locator('[data-say-otherwise]').click()
  await page.locator('[data-verdict-note]').fill('  The shop pays, and it says so. ')
  await pressedTwice(page, /\/verdict$/, page.locator('[data-save-verdict]'))
  await expect(dialog(page)).toHaveCount(0)
  await expect(roundSaid(page)).toHaveText(en('studio.rounds.did.said'))
  await expect(page.locator('[data-verdict="good"]')).toContainText('The shop pays, and it says so.')
  await expect(roundPart(page, 'round')).toContainText('18 of 20')

  await pressedTwice(page, /\/verdict$/, page.locator('[data-take-back]'))
  await expect(roundSaid(page)).toHaveText(en('studio.rounds.did.takenBack'))
  await expect(roundPart(page, 'round')).toContainText('17 of 20')
})

test('a change that was refused may be proposed again', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Answers from your help texts', answers())
  const params = { orgId: org.id, projectId: project.id }
  const runtime = await ImproveRuntime.connect(page.request, org)
  const groups = fourGroups()
  const look = await lookedAt(page.request, org, project, runtime, groups)
  const change = await triedChange(page.request, org, project, runtime, look, groups[0])
  await platformClient(page.request).call('studio.improve.refuse', { params: { ...params, changeId: change.id }, body: { why: 'It asks everybody.' } })
  await page.goto(improvePath(org, project))
  await isImproveShown(page)
  await page.locator('[data-improve-part="refused"] summary').click()
  await pressedTwice(page, /\/improve\/decisions\/[^/]+$/, page.locator('[data-allow-again]'))
  await expect(improveSaid(page)).toHaveText(en('studio.improve.did.allowed'))
  await expect(page.locator('[data-refusal]')).toHaveCount(0)
})

test('a step takes over the cases of the one that it was before', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Mailbox', letterFiles())
  await addLetters(page.request, org, project, 3)
  expect((await casesNow(page.request, org, project)).cases).toHaveLength(3)
  await save(page.request, org, project, () => letterFiles({}, 'what-is-it'))
  await page.goto(testsPath(org, project, { page: 'scores' }))
  await expect(scoresPart(page, 'gone')).toBeVisible()
  await page.locator('[data-class-step="what-is-it"] a').click()
  await pressedTwice(page, /\/classes\/mailbox\/what-is-it\/take$/, page.locator(`[data-take-cases="${ABOUT}"]`))
  await expect(told(page)).toHaveText('3 cases are here now.')
  await expect(page.locator('[data-cases-count="3"]')).toBeVisible()
})

/** Eddie, an editor, in a window of their own. */
async function asEddie(browser: Browser, use: (page: Page, eddie: string) => Promise<void>): Promise<void> {
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await use(theirs, (await signInAs(theirs, EDITOR)).id)
  } finally {
    await context.close()
  }
}

test('somebody takes themselves out of a project that only its people see', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Salaries of 2028', example('refund'))
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  await client.call('studio.access.open', { params, body: { access: 'people', was: 'everyone' } })
  await asEddie(browser, async (theirs, eddie) => {
    await client.call('studio.access.add', { params, body: { kind: 'person', id: eddie, may: 'manage' } })
    await theirs.goto(`${projectPath(org, project)}/members`)
    await theirs.locator('[data-access-entry]').filter({ hasText: 'Eddie Editor' }).getByRole('button').click()
    await expect(dialog(theirs)).toContainText(en('studio.access.self.gone'))
    await pressedTwice(theirs, /\/access\/people\/[^/]+$/, dialog(theirs).getByRole('button', { name: en('studio.access.self.button') }))
    await expect(theirs.locator('[data-studio-home][data-ready]')).toBeVisible()
    await expect(theirs.getByText('Salaries of 2028')).toHaveCount(0)
    expect((await client.call('studio.access.get', { params })).entries.map(({ who }) => who.id)).not.toContain(eddie)
  })
})

test('somebody gives up the right to manage a project, and then their place in it', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  await asEddie(browser, async (theirs, eddie) => {
    const row = theirs.locator('[data-access-entry]').filter({ hasText: 'Eddie Editor' })
    const mine = async () => (await client.call('studio.access.get', { params })).entries.find(({ who }) => who.id === eddie)
    const [said, yes] = [theirs.locator('[data-access-said]'), dialog(theirs).getByRole('button', { name: en('studio.access.self.button') })]
    await client.call('studio.access.add', { params, body: { kind: 'person', id: eddie, may: 'manage' } })
    await theirs.goto(`${projectPath(org, project)}/members`)
    await row.locator('select').selectOption('change')
    await pressedTwice(theirs, /\/access\/people\/[^/]+$/, yes)
    await expect(dialog(theirs)).toHaveCount(0)
    await expect(said).toContainText('Eddie Editor')
    await expect(row.locator('select')).toHaveCount(0)
    const { id, may } = (await mine())!
    expect(may).toBe('change')

    await client.call('studio.access.change', { params: { ...params, entryId: id }, body: { may: 'manage', was: 'change' } })
    await theirs.reload()
    await row.getByRole('button').click()
    await pressedTwice(theirs, /\/access\/people\/[^/]+$/, yes)
    await expect(dialog(theirs)).toHaveCount(0)
    await expect(said).toContainText('Eddie Editor')
    await expect(row).toHaveCount(0)
    expect(await mine()).toBeUndefined()
  })
})

test('somebody gives up the right to look after a unit, and then their place in it', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const client = platformClient(page.request)
  const { unit } = await client.call('studio.units.create', { params: { orgId: org.id }, body: { name: 'Finance', parentId: null } })
  const params = { orgId: org.id, unitId: unit.id }
  await asEddie(browser, async (theirs, eddie) => {
    const [run, others] = (['administrators', 'others'] as const).map((which) => theirs.locator(`[data-unit-people="${which}"]`)) as [Locator, Locator]
    const mine = (card: Locator) => card.locator('[data-unit-entry]').filter({ hasText: 'Eddie Editor' })
    const yes = dialog(theirs).getByRole('button', { name: en('studio.unit.people.self.button') })
    const { id: entryId } = await client.call('studio.units.addPerson', { params, body: { kind: 'person', id: eddie, may: 'manage' } })
    await theirs.goto(`/o/${org.slug}/studio/units/${unit.id}`)
    await mine(run).locator('select').selectOption('change')
    await pressedTwice(theirs, /\/units\/[^/]+\/people\/[^/]+$/, yes)
    await expect(dialog(theirs)).toHaveCount(0)
    await expect(run.locator('[data-unit-people-said]')).toContainText('Eddie Editor')
    await expect(mine(run)).toHaveCount(0)
    await expect(mine(others)).toHaveAttribute('data-may', 'change')

    await client.call('studio.units.changePerson', { params: { ...params, entryId }, body: { may: 'manage', was: 'change' } })
    await theirs.reload()
    await mine(run).locator('[data-unit-take]').click()
    await pressedTwice(theirs, /\/units\/[^/]+\/people\/[^/]+$/, yes)
    // the unit itself is nothing that they see any more
    await expect(theirs.locator('[data-unit-gone]')).toBeVisible()
    await expect(dialog(theirs)).toHaveCount(0)
    const read = await Promise.all((['administrators', 'others'] as const).map((which) => client.call('studio.units.people', { params, query: { which } })))
    expect(read.flatMap(({ entries }) => entries.map(({ id }) => id))).not.toContain(entryId)
  })
})

test('the rules of a unit about data, and then its budget by somebody who only looks after its people', async ({ page, org, addMember, browser }) => {
  await addMember(org, EDITOR, 'editor')
  const client = platformClient(page.request)
  const { unit } = await client.call('studio.units.create', { params: { orgId: org.id }, body: { name: 'Finance', parentId: null } })
  const params = { orgId: org.id, unitId: unit.id }
  const address = `/o/${org.slug}/studio/units/${unit.id}`
  const numbers = async () => (await client.call('studio.units.rules', { params: { orgId: org.id, place: unit.id } })).sets.map(({ layer, number }) => [layer, number])
  await page.goto(address)
  await page.locator('[data-rule-change="content"]').click()
  await page.locator('[data-content-add]').click()
  await pressedTwice(page, /\/rules$/, page.locator('[data-rule-save]'))
  await expect(page.locator('[data-rule-said="content"]')).toBeVisible()
  expect(await numbers()).toEqual([['given', 1], ['own', 0]])

  await asEddie(browser, async (theirs, eddie) => {
    await client.call('studio.units.addPerson', { params, body: { kind: 'person', id: eddie, may: 'manage' } })
    const { entries } = await client.call('studio.units.people', { params, query: { which: 'administrators' } })
    await theirs.goto(address)
    await theirs.locator('[data-rule-change="content"]').click()
    if ((await theirs.locator('[data-rule-content]').count()) === 0) await theirs.locator('[data-content-add]').click()
    await theirs.locator('[data-rule-save]').click()
    await expect(theirs.locator('[data-rule-said="content"]')).toBeVisible()

    await client.call('studio.units.changePerson', { params: { ...params, entryId: entries.find(({ who }) => who.id === eddie)!.id }, body: { may: 'people', was: 'manage' } })
    await theirs.reload()
    await expect(theirs.locator('[data-rule-change]')).toHaveCount(1)
    await theirs.locator('[data-rule-change="monthUsd"]').click()
    await theirs.locator('[data-rule-budget]').fill('250')
    await pressedTwice(theirs, /\/rules$/, theirs.locator('[data-rule-save]'))
    await expect(theirs.locator('[data-rule-said="monthUsd"]')).toBeVisible()
    expect(await numbers()).toEqual([['given', 1], ['own', 2]])
  })
})

test('the rules of the organisation begin with those of a shop, and nobody else has begun them', async ({ page, org }) => {
  await page.goto(`${rulesPath(org)}/try`)
  await expect(page.locator('[data-try-rules][data-ready]')).toBeVisible()
  await page.locator('[data-rules-beginning="shop"]').click()
  await pressedTwice(page, /\/beginnings\/shop$/, page.locator('[data-rules-begin-now]'))
  await expect(dialog(page)).toHaveCount(0)
  const { draft } = await rulesNow(page.request, org)
  expect(draft!.version).toMatchObject({ number: 1, revision: 1 })
})

test('a project that was given to others is taken back, before somebody has looked at it and after', async ({ page, org }) => {
  await setGiven(page.request, org, true)
  try {
    const { entry } = await inOwnStore(page.request, org)
    await sendToNexgile(page.request, org, entry)
    const open = async () => {
      await page.goto(`/o/${org.slug}/studio/store/giving`)
      await expect(page.locator('[data-studio-giving][data-ready]')).toBeVisible()
    }
    await open()
    await page.locator('[data-giving-do="takeBackOpen"]').click()
    await pressedTwice(page, /\/take-back$/, dialog(page).getByRole('button', { name: en('studio.gift.takeBack.button') }))
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('[data-giving-none]')).toBeVisible()

    const { id } = await sendToNexgile(page.request, org, entry)
    await saysYes(id, 1)
    await open()
    await page.locator('[data-giving-do="takeBack"]').click()
    await dialog(page).locator('[data-release-words="given-reason"]').fill('We do this in another way now.')
    await pressedTwice(page, /\/take-back$/, dialog(page).locator('button[type="submit"]'))
    await expect(dialog(page)).toHaveCount(0)
    await page.locator('[data-giving-ended] summary').click()
    await expect(page.locator(`[data-giving-project="${id}"] [data-given-state="ended"]`)).toBeVisible()
  } finally {
    await page.goto('about:blank').catch(() => {})
    await setGiven(page.request, org, false)
  }
})

test('a note to a finding is written once, also when the page knows by then that something has changed', async ({ page, org }) => {
  const { runtime, placed: [desk] } = await working(page.request, org, [{ name: 'helpdesk', title: 'IT', agents: [{ id: 'help-desk', title: 'Help desk' }] }])
  const name = 'Asks for the room twice'
  await found(page.request, org, desk!, runtime, [mistake(name, [1, 2], { agent: 'help-desk' }, { kind: 'tone', worst: 'medium', isMoney: false })])
  const { finding } = await findingOf(page.request, org, desk!.project, name)
  await page.goto(findingPath(org, desk!.project, finding.id))
  await isFindingOpen(page)

  const [give, notes] = [page.locator('[data-give]'), findingCard(page, 'history').locator('blockquote')]
  await give.locator('[data-give-note]').fill('asked the owner of the base to split it')
  await pressedTwice(page, /\/findings\/[^/]+\/give$/, give.locator('[data-give-save]'))
  await expect(give.locator('[data-give-saved]')).toBeVisible()
  await expect(notes).toHaveText(['asked the owner of the base to split it'])

  // the same words again are a second note, when somebody means them
  await give.locator('[data-give-note]').fill('asked the owner of the base to split it')
  await give.locator('[data-give-save]').click()
  await expect(notes).toHaveCount(2)
})
