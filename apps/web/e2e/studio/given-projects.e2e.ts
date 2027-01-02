/**
 * Projects that one organisation gives to all others (LIB-4, `studio.given_projects`) on the local stack:
 *
 * - The whole way: an owner allows it, a version of the own store is sent, somebody at Nexgile reads it and says yes, another organisation finds it, works with it, gets a newer version, reports
 *   something and reads the answer, and learns that it was taken back. Nobody outside sees anything before the yes.
 * - What the program finds stands in the form with the way to the place, and what was typed stays.
 * - Who may do what: owner, admin, editor, viewer, another organisation, and somebody who does not check at Nexgile.
 * - Long names with other scripts, 390 and 320 px, both themes, the keyboard, slow and broken answers, a session that ends while a form is filled, two people at once, and the switch.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInNew, test as base } from '../support/fixtures.ts'
import { ConsoleGuard } from '../support/guards.ts'
import { orgsGoneElsewhere, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { approvedVersion, asChecker, CHECKER, givenProject, inOwnStore, otherOrg, saysYes, sendToNexgile, setGiven } from './support/given.ts'
import { loseAnswers, slowAnswer } from './support/lost-answers.ts'
import { projectPath } from './support/projects.ts'
import { save } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

type Other = Awaited<ReturnType<typeof otherOrg>>
/** `other`: Globex, with its owner. `theirs`: a page of somebody else than `page`, signed in by the test. */
const test = base.extend<{ other: Other }>({
  other: async ({ org }, use) => {
    const other = await otherOrg()
    expect(other.org.id).not.toBe(org.id)
    await use(other)
    await other.close()
  },
})

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.slow()
  await openStudio(page.request, org)
  await setGiven(page.request, org, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await setGiven(page.request, org, false)
  await leaveStudio(page, org)
})

const TITLE = 'Claims at the harbour'
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const storePath = (org: StudioOrg, rest = '') => `/o/${org.slug}/studio/store${rest}`
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const giveCard = (page: Page) => page.locator('[data-give-card]')
const others = (page: Page) => page.locator('[data-store-shelf="others"]')
async function openStore(page: Page, org: StudioOrg, rest = '') {
  await page.goto(storePath(org, rest))
  await expect(page.locator('[data-studio-store="all"][data-ready]')).toBeVisible()
  await expect(others(page).or(page.locator('[data-store-from]')).first()).toBeVisible()
}
async function openGiving(page: Page, org: StudioOrg, rest = '') {
  await page.goto(storePath(org, `/giving${rest}`))
  await expect(page.locator('[data-studio-giving][data-ready]')).toBeVisible()
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** A page of its own for somebody else. */
async function as<T>(browser: Browser, email: string, act: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  context.setDefaultTimeout(20_000)
  const theirs = await context.newPage()
  // The page of the second person is watched like the first one
  const guard = new ConsoleGuard(orgsGoneElsewhere).attach(theirs)
  guard.allow(/status of 404/)
  try {
    await (email === CHECKER ? signInNew(theirs, email) : signInAs(theirs, email))
    const answer = await act(theirs)
    guard.check()
    return answer
  } catch (error) {
    guard.check()
    throw error
  } finally {
    await context.close()
  }
}

test('from the own store to another organisation: allowed, sent, read by Nexgile, used, renewed, reported and taken back', async ({ page, org, other, browser }) => {
  test.setTimeout(300_000)
  const { entry, projectId } = await inOwnStore(page.request, org)
  await openStore(page, org)
  await expect(giveCard(page).locator('[data-give-badge]')).toHaveText(en('studio.gift.card.off'))
  await expect(others(page)).toBeVisible()

  // Without the yes of an owner nothing can be sent
  await giveCard(page).locator('[data-give-allow]').click()
  const allow = dialog(page, 'studio-given-allow')
  await expect(allow).toContainText(org.name)
  await expectNoSeriousViolations(page)
  await allow.getByRole('button', { name: en('studio.gift.allow.button') }).click()
  await expect(allow).toHaveCount(0)
  await expect(giveCard(page).locator('[data-give-badge]')).toHaveText(en('studio.gift.card.on'))

  // From the entry of the own store to the form, only with the keyboard
  await page.goto(storePath(org, `/${entry.id}`))
  await page.locator('[data-give-entry]').focus()
  await page.keyboard.press('Enter')
  const send = dialog(page, 'studio-given-send')
  await expect(send.locator('[data-send-entry]')).toHaveValue(entry.id)
  await expect(page).toHaveURL(new RegExp(`${storePath(org, '/giving')}$`))
  await send.locator('button[type="submit"]').focus()
  await page.keyboard.press('Enter')
  for (const field of ['industry', 'licence', 'confirmed']) await expect(send.locator(`[data-send-missing="${field}"]`)).toBeVisible()
  await expect(send.locator('[data-send-industry]')).toBeFocused()
  await expectAccessible(page)
  await shot(page, 'send-missing')
  await send.locator('[data-send-industry]').selectOption('insurance')
  await send.getByRole('radio', { name: /^MIT/ }).check()
  await send.locator('[data-send-confirmed]').check()
  await shot(page, 'send')
  await send.locator('button[type="submit"]').click()
  await expect(send).toHaveCount(0)
  await expect(page.locator('[data-giving-said]')).toContainText(TITLE)
  await expect(page.locator('[data-given-state="waiting"]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'giving-waits')

  await openStore(page, org)
  await expect(giveCard(page)).toContainText(en('studio.gift.card.waiting', { number: '1', title: TITLE, name: org.name }))
  await expect(giveCard(page).locator('[data-give-take-back]')).toBeVisible()
  await expectAccessible(page)
  await shot(page, 'store-waits')

  // Nobody outside sees it before the yes
  const { projects: [sent] } = await platformClient(page.request).call('studio.giving.get', { params: { orgId: org.id } })
  const givenId = sent!.id
  const before = await platformClient(other.request).call('studio.given.list', { params: { orgId: other.org.id }, query: { find: TITLE } })
  expect(before.projects.filter(({ id }) => id === givenId)).toEqual([])
  await expect(platformClient(other.request).call('studio.given.get', { params: { orgId: other.org.id, givenId } })).rejects.toMatchObject({ status: 404 })

  // Somebody at Nexgile reads it
  await as(browser, CHECKER, async (theirs) => {
    await theirs.goto('/given-projects')
    await expect(theirs.locator('[data-given-check="waiting"][data-ready]')).toBeVisible()
    await expectAccessible(theirs)
    await theirs.locator(`[data-given-row="${givenId}"] a`).click()
    await expect(theirs.getByRole('heading', { level: 1, name: TITLE })).toBeFocused()
    await expect(theirs.locator('[data-given-to-check="waiting"]')).toContainText(org.name)
    await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
    // Nobody ran its tests in Studio, and that is said
    await expect(theirs.locator('[data-given-place="tests_not_run"]')).toBeVisible()
    await expectAccessible(theirs)
    await shot(theirs, 'check')
    await theirs.locator('[data-given-do="approve"]').click()
    await dialog(theirs, 'given-approve').getByRole('button', { name: en('studio.gift.check.approve.button') }).click()
    await expect(theirs.locator('[data-given-said]')).toHaveText(en('studio.gift.check.approve.done'))
    await expect(theirs.locator('[data-given-to-check="approved"]')).toBeVisible()
  })

  // Another organisation finds it with the words of people, looks at it and works with it
  const copy = await as(browser, 'owner@globex.test', async (theirs) => {
    await openStore(theirs, other.org)
    await theirs.locator('[data-find-store]').fill('harbour')
    const card = others(theirs).locator(`[data-store-card="${givenId}"]`)
    await expect(card).toContainText(org.name)
    await theirs.locator('[data-store-from]').selectOption('others')
    await expect(theirs.locator('[data-store-shelf="all"]')).toHaveCount(0)
    await expect(card).toBeVisible()
    await expectAccessible(theirs)
    await shot(theirs, 'others')
    await card.locator('[data-store-look-inside]').click()
    await expect(theirs.getByRole('heading', { level: 1, name: TITLE })).toBeFocused()
    await expect(theirs.locator('[data-given-maker]')).toContainText(org.name)
    await expect(theirs.locator('[data-given-licence="MIT"]')).toBeVisible()
    await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
    await expectAccessible(theirs)
    await shot(theirs, 'given')
    await theirs.locator('[data-store-use]').first().click()
    await dialog(theirs, 'studio-store-use').getByLabel(en('studio.projects.title')).fill('Our claims')
    await theirs.keyboard.press('Enter')
    await expect(theirs).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
    await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
    await expect(theirs.locator('[data-package-findings]')).toHaveCount(0)
    return { id: /projects\/([0-9a-f-]{36})/.exec(theirs.url())![1]! }
  })

  // A newer version: the copy says so, and takes what is new
  await save(page.request, org, { id: projectId }, (files) => files.map((file) => (file.path === 'agent-package.yaml' ? { ...file, content: file.content.replace(/^description: .*$/m, 'description: Reads claims of the harbour, faster than before.') } : file)))
  const newer = await approvedVersion(page.request, org, projectId, { entryId: entry.id })
  await openGiving(page, org)
  await expect(page.locator(`[data-giving-project="${givenId}"] [data-given-uses="1"]`)).toBeVisible()
  await page.locator('[data-giving-do="sendNewer"]').click()
  await expect(send.locator('[data-send-industry]')).toHaveValue('insurance')
  await expect(send.getByRole('radio', { name: /^MIT/ })).toBeChecked()
  await send.locator('[data-release-words="given-note"]').fill('It reads faster.')
  await send.locator('[data-send-confirmed]').check()
  await send.locator('button[type="submit"]').click()
  await expect(send).toHaveCount(0)
  expect(newer.newest!.number).toBe(2)
  await saysYes(givenId, 2)

  await as(browser, 'owner@globex.test', async (theirs) => {
    await theirs.goto(projectPath(other.org, copy))
    const note = theirs.locator('[data-store-newer="2"]')
    await expect(note).toContainText('It reads faster.')
    await note.locator('[data-store-newer-look]').click()
    await expect(theirs.locator('[data-store-part="different"]')).toBeVisible()
    await expect(theirs.locator('[data-given-versions="2"]')).toBeVisible()
    await expect(theirs.locator('[data-store-part="different"]')).toContainText('faster than before')
    await shot(theirs, 'different')
    await theirs.goBack()
    await note.locator('[data-store-take="ask"]').click()
    await expect(note).toHaveCount(0)

    // Something is wrong with it
    await theirs.goto(storePath(other.org, `/given/${givenId}`))
    await theirs.locator('[data-given-report]').click()
    const report = dialog(theirs, 'studio-given-report')
    await report.locator('button[type="submit"]').click()
    await expect(report.locator('[data-given-report-kind]')).toBeFocused()
    await report.locator('[data-given-report-kind]').selectOption('wrong')
    await report.locator('[data-release-words="given-report"]').fill('The limit in the rule is far too high for a small company.')
    await expectAccessible(theirs)
    await report.locator('button[type="submit"]').click()
    await expect(theirs.locator('[data-given-reported]')).toBeVisible()
    await expect(theirs.locator('[data-given-own-report="open"]')).toContainText('far too high')
  })

  await as(browser, CHECKER, async (theirs) => {
    await theirs.goto('/given-projects?list=reported')
    await theirs.locator(`[data-given-row="${givenId}"] a`).click()
    const report = theirs.locator('[data-given-report-of="open"]')
    await expect(report).toContainText(other.org.name)
    await report.locator('[data-given-do="answer"]').click()
    const answer = dialog(theirs, 'given-answer')
    await answer.locator('button[type="submit"]').click()
    await expect(answer.locator('[data-words-missing]')).toBeVisible()
    await answer.locator('[data-release-words="given-check"]').fill('It is an example. Write your own limit into the rule.')
    await answer.locator('button[type="submit"]').click()
    await expect(theirs.locator('[data-given-report-of="answered"]')).toBeVisible()
    await expectAccessible(theirs)
    await shot(theirs, 'check-reported')
  })

  // Its maker takes it back. The copy stays, and says why
  await openGiving(page, org)
  await page.locator('[data-giving-do="takeBack"]').click()
  const back = dialog(page, 'studio-given-end')
  await expect(back.locator('[data-given-uses="1"]')).toBeVisible()
  await back.locator('[data-release-words="given-reason"]').fill('We do this in another way now.')
  await expectAccessible(page)
  await back.locator('button[type="submit"]').click()
  await expect(back).toHaveCount(0)
  await page.locator('[data-giving-ended] summary').click()
  await expect(page.locator(`[data-giving-project="${givenId}"] [data-given-state="ended"]`)).toBeVisible()
  await shot(page, 'giving-ended')

  await as(browser, 'owner@globex.test', async (theirs) => {
    await theirs.goto(projectPath(other.org, copy))
    const ended = theirs.locator('[data-origin-ended="maker"]')
    await expect(ended.locator('[data-origin-reason]')).toHaveText('We do this in another way now.')
    await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
    await expectNoSeriousViolations(theirs)
    await shot(theirs, 'copy-ended')
    await theirs.goto(storePath(other.org, `/given/${givenId}`))
    await expect(theirs.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
    // The answer is still there for whoever reported it
    await openGiving(theirs, other.org, '?part=reported')
    await expect(theirs.locator('[data-given-own-report="answered"]')).toContainText('It is an example.')
    await shot(theirs, 'reported')
  })
})

test('a real address in a document stays here: the form names the file and the line, and keeps what was typed', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  const { entry } = await inOwnStore(page.request, org, {
    change: (files) => {
      const at = files.findIndex(({ path }) => path.startsWith('documents/') && path.endsWith('.md'))
      return files.map((file, index) => (index === at ? { ...file, content: `${file.content.trimEnd()}\n\nQuestions? Write to jo.hansen@harbour-insurance.com.\n` } : file))
    },
  })
  await platformClient(page.request).call('studio.giving.allow', { params: { orgId: org.id }, body: { allowed: true } })
  await openGiving(page, org)
  await page.locator('[data-giving-send]').click()
  const send = dialog(page, 'studio-given-send')
  // The only one that there is
  await expect(send.locator('[data-send-entry]')).toHaveValue(entry.id)
  await send.locator('[data-send-industry]').selectOption('every')
  await send.getByRole('radio', { name: /^CC BY/ }).check()
  await send.locator('[data-release-words="given-note"]').fill('The first one.')
  await send.locator('[data-send-confirmed]').check()
  await send.locator('button[type="submit"]').click()
  const place = send.locator('[data-given-place="person"]')
  await expect(place).toContainText('jo.hansen@harbour-insurance.com')
  await expect(send.locator('[data-store-refused="studio.gift.refused.found"]')).toBeVisible()
  await expect(send.locator('[data-release-words="given-note"]')).toHaveValue('The first one.')
  await expect(send.getByRole('radio', { name: /^CC BY/ })).toBeChecked()
  await expectAccessible(page)
  await shot(page, 'found')
  await place.getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`${entry.id}\\?file=documents`))
  await expect(page.locator('[data-store-fold^="documents/"][open]')).toContainText('jo.hansen@harbour-insurance.com')
  const { projects } = await platformClient(page.request).call('studio.giving.get', { params: { orgId: org.id } })
  expect(projects, 'nothing of it is kept').toEqual([])
})

test('who may do what: an admin sends and does not allow, an editor and a viewer look, another organisation and a stranger find nothing', async ({ page, org, other, addMember, browser }) => {
  test.setTimeout(240_000)
  const { entry } = await inOwnStore(page.request, org)
  for (const [email, role] of [['admin@acme.test', 'admin'], ['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) await addMember(org, email, role)
  await as(browser, 'admin@acme.test', async (theirs) => {
    await openStore(theirs, org)
    await expect(giveCard(theirs)).toContainText(en('studio.gift.allow.onlyOwner'))
    await expect(giveCard(theirs).locator('[data-give-allow]')).toHaveCount(0)
    await openGiving(theirs, org)
    await expect(theirs.locator('[data-giving-send]')).toHaveCount(0)
  })
  const { id: givenId } = await sendToNexgile(page.request, org, entry)
  await as(browser, 'admin@acme.test', async (theirs) => {
    await openGiving(theirs, org)
    await expect(theirs.locator('[data-giving-send]')).toBeVisible()
    await expect(theirs.locator('[data-give-forbid]')).toHaveCount(0)
    await expect(theirs.locator('[data-giving-do="takeBackOpen"]')).toBeVisible()
  })
  for (const email of ['editor@acme.test', 'viewer@acme.test']) {
    await as(browser, email, async (theirs) => {
      await openGiving(theirs, org)
      // What waits is known to those who can send
      await expect(theirs.locator('[data-giving-none]')).toBeVisible()
      await expect(theirs.locator('[data-giving-send], [data-giving-do], [data-give-allow], [data-give-forbid]')).toHaveCount(0)
      await openStore(theirs, org)
      await expect(giveCard(theirs).locator('[data-give-take-back]')).toHaveCount(0)
    })
  }
  await saysYes(givenId)
  await as(browser, 'viewer@acme.test', async (theirs) => {
    await theirs.goto(storePath(org, `/given/${givenId}`))
    await expect(theirs.locator('[data-given-maker]')).toContainText(en('studio.gift.madeByUs', { name: org.name }))
    await expect(theirs.locator('[data-store-use], [data-given-report]')).toHaveCount(0)
  })
  await as(browser, 'owner@globex.test', async (theirs) => {
    await theirs.goto(storePath(org, '/giving'))
    await expect(theirs.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
    await openGiving(theirs, other.org)
    await expect(theirs.locator('[data-giving-none]')).toBeVisible()
    await expect(theirs.locator('[data-give-check]')).toHaveCount(0)
    // The page of Nexgile's own people is no page for anybody else
    await theirs.goto(`/given-projects?project=${givenId}&version=1`)
    await expect(theirs.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
    await theirs.goto('/given-projects')
    await expect(theirs.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
  })
})

test('Nexgile says no with a reason, and later takes one down: the maker and whoever has a copy read why', async ({ page, org, other, browser }) => {
  test.setTimeout(240_000)
  const { entry } = await inOwnStore(page.request, org)
  const { id: givenId } = await sendToNexgile(page.request, org, entry)
  await as(browser, CHECKER, async (theirs) => {
    await theirs.goto(`/given-projects?project=${givenId}&version=1`)
    await theirs.locator('[data-given-do="refuse"]').click()
    const refuse = dialog(theirs, 'given-refuse')
    await refuse.locator('button[type="submit"]').click()
    await expect(refuse.locator('[data-words-missing]')).toBeVisible()
    await refuse.locator('[data-release-words="given-check"]').fill('The second rule names a street that is real.')
    await refuse.locator('button[type="submit"]').click()
    await expect(theirs.locator('[data-given-to-check="refused"]')).toBeVisible()
    await expect(theirs.locator('[data-given-do]')).toHaveCount(0)
  })
  await openGiving(page, org)
  await expect(page.locator('[data-given-state="refused"]')).toBeVisible()
  await expect(page.locator('[data-giving-reason]')).toHaveText('The second rule names a street that is real.')
  await shot(page, 'giving-refused')
  await page.locator('[data-giving-do="takeBackOpen"]').click()
  await dialog(page, 'studio-given-take-back').getByRole('button', { name: en('studio.gift.takeBack.button') }).click()
  await expect(page.locator('[data-giving-none]')).toBeVisible()

  const { id: again } = await sendToNexgile(page.request, org, entry)
  await saysYes(again)
  const copy = await platformClient(other.request).call('studio.store.use', { params: { orgId: other.org.id }, body: { from: { givenId: again, number: 1 }, title: 'A copy' } })
  await as(browser, CHECKER, async (theirs) => {
    await theirs.goto(`/given-projects?list=there&project=${again}&version=1`)
    await theirs.locator('[data-given-do="takeDown"]').click()
    const down = dialog(theirs, 'given-takeDown')
    await down.locator('[data-release-words="given-check"]').fill('Somebody told us of a real name in it.')
    await expectNoSeriousViolations(theirs)
    await down.locator('button[type="submit"]').click()
    await expect(theirs.locator('[data-given-to-check="ended"]')).toBeVisible()
    await expect(theirs.locator('[data-given-reason]')).toHaveText('Somebody told us of a real name in it.')
  })
  await as(browser, 'owner@globex.test', async (theirs) => {
    await theirs.goto(projectPath(other.org, copy))
    await expect(theirs.locator('[data-origin-ended="nexgile"] [data-origin-reason]')).toHaveText('Somebody told us of a real name in it.')
  })
})

test('long names in other scripts, on small screens and zoomed', async ({ page, org, other, browser }) => {
  test.setTimeout(240_000)
  const long = `Übergroße Prüfung <b>für</b> 🚢 مطالبات الميناء ${'Schadensmeldungsbearbeitungsverfahren'.repeat(4)}`.slice(0, 200)
  const { givenId, entry } = await givenProject(page.request, org, { title: long })
  await as(browser, 'owner@globex.test', async (theirs) => {
    for (const [width, height] of [[390, 844], [320, 640]] as const) {
      await theirs.setViewportSize({ width, height })
      await openStore(theirs, other.org, '?from=others&search=mein%20مطالبات')
      const card = others(theirs).locator(`[data-store-card="${givenId}"]`)
      await expect(card.locator('h3')).toHaveText(long)
      await expect(card.locator('b')).toHaveCount(0)
      await expectNoSidewaysScroll(theirs, `the store at ${width} px`)
      await expectAccessible(theirs)
      await shot(theirs, `others-${width}`)
      await theirs.goto(storePath(other.org, `/given/${givenId}`))
      await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
      await expectNoSidewaysScroll(theirs, `a given project at ${width} px`)
      await theirs.locator('[data-given-report]').click()
      await expectNoSidewaysScroll(theirs, `the report at ${width} px`)
      await expectAccessible(theirs)
      await shot(theirs, `report-${width}`)
    }
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await openGiving(page, org)
  await expect(page.locator(`[data-giving-project="${givenId}"]`)).toBeVisible()
  await expectNoSidewaysScroll(page, 'what we give at 320 px')
  await expectAccessible(page)
  await page.locator('[data-giving-send]').click()
  await expect(dialog(page, 'studio-given-send').locator('[data-send-entry]')).toHaveValue(entry.id)
  await expectNoSidewaysScroll(page, 'the form at 320 px')
  await expectAccessible(page)
  await shot(page, 'send-320')
  await as(browser, CHECKER, async (theirs) => {
    await theirs.setViewportSize({ width: 320, height: 640 })
    await theirs.goto('/given-projects?list=there')
    await expect(theirs.locator('[data-given-check="there"][data-ready]')).toBeVisible()
    await expectNoSidewaysScroll(theirs, 'the check at 320 px')
    await expectAccessible(theirs)
    await theirs.goto(`/given-projects?list=there&project=${givenId}&version=1`)
    await expect(theirs.locator('[data-workflow-canvas]')).toBeVisible()
    await expectNoSidewaysScroll(theirs, 'one to check at 320 px')
    await expectAccessible(theirs)
    await shot(theirs, 'check-320')
  })
})

test('slow and broken answers: the rest of the store is there, "Retry" brings the others, a second press sends nothing twice, and typed words outlast a session', async ({ page, org, other, consoleGuard }) => {
  test.setTimeout(240_000)
  consoleGuard.allow(/500|Failed to fetch|ERR_FAILED/)
  const { givenId } = await givenProject(other.request, other.org)
  let isBroken = true
  await page.route('**/studio/given?*', async (route) => (isBroken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r"}}' }) : route.continue()))
  await page.goto(storePath(org, '?search=harbour'))
  await expect(others(page).locator('[data-studio-problem]')).toBeVisible()
  await expect(giveCard(page)).toBeVisible()
  await expectNoSeriousViolations(page)
  isBroken = false
  await others(page).getByRole('button', { name: en('common.retry') }).click()
  await expect(others(page).locator(`[data-store-card="${givenId}"]`)).toBeVisible()

  // A report that needs its time: the button is locked, and one report arrives
  await page.goto(storePath(org, `/given/${givenId}`))
  const slow = await slowAnswer(page, /\/reports$/)
  await page.locator('[data-given-report]').click()
  const report = dialog(page, 'studio-given-report')
  await report.locator('[data-given-report-kind]').selectOption('licence')
  await report.locator('[data-release-words="given-report"]').fill('This was made by us.')
  await report.locator('button[type="submit"]').dblclick()
  await expect(report.locator('button[type="submit"]')).toBeDisabled()
  await slow.reached
  await slow.arrive()
  await expect(report).toHaveCount(0)
  await expect(page.locator('[data-given-own-reports="1"]')).toBeVisible()

  // The answer gets lost after the service has written it down: the same report again is not a second one
  const lost = await loseAnswers(page, /\/reports$/, 1)
  await page.locator('[data-given-report]').click()
  await report.locator('[data-given-report-kind]').selectOption('wrong')
  await report.locator('[data-release-words="given-report"]').fill('Nobody answers a letter in ten minutes.')
  await report.locator('button[type="submit"]').click()
  await expect(report, 'it is sent again by itself').toHaveCount(0)
  expect(lost.lost()).toBe(1)
  await lost.arrive()
  await page.reload()
  await expect(page.locator('[data-given-own-reports="2"]')).toBeVisible()

  // The connection breaks: the words stay in the form, and in the tab
  await page.route('**/reports', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"x","requestId":"r"}}' }))
  await page.locator('[data-given-report]').click()
  await report.locator('[data-given-report-kind]').selectOption('other')
  await report.locator('[data-release-words="given-report"]').fill('Words that somebody typed for a long time.')
  await report.locator('button[type="submit"]').click()
  await expect(report.locator('button[type="submit"]')).toBeEnabled()
  await expect(report.locator('[data-release-words="given-report"]')).toHaveValue('Words that somebody typed for a long time.')
  await page.unroute('**/reports')
  await page.reload()
  await page.locator('[data-given-report]').click()
  await expect(report.locator('[data-release-words="given-report"]')).toHaveValue('Words that somebody typed for a long time.')
  // Taken back is taken back
  await report.getByRole('button', { name: en('common.cancel') }).click()
  await page.locator('[data-given-report]').click()
  await expect(report.locator('[data-release-words="given-report"]')).toHaveValue('')
})

test('two people at once: the second one learns what is true now', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 409/)
  const { entry } = await inOwnStore(page.request, org)
  const { id: givenId } = await sendToNexgile(page.request, org, entry)
  await openGiving(page, org)
  await page.locator('[data-giving-do="takeBackOpen"]').click()
  // Nexgile says yes meanwhile
  await saysYes(givenId)
  const ask = dialog(page, 'studio-given-take-back')
  await ask.getByRole('button', { name: en('studio.gift.takeBack.button') }).click()
  await expect(ask).toContainText(en('studio.gift.refused.decided'))
  await ask.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await page.reload()
  await expect(page.locator('[data-given-state="approved"]')).toBeVisible()
  await expect(asChecker((client) => client.call('me.given.decide', { params: { givenId, number: 1 }, body: { decision: 'refuse', reason: 'Too late' } }))).rejects.toMatchObject({ status: 409 })
})

test('while the switch is off nothing of it is there, and what was given is seen by nobody', async ({ page, org }) => {
  const { givenId } = await givenProject(page.request, org)
  await setGiven(page.request, org, false)
  await setGaps(page.request, org, 'lib', true)
  await openStore(page, org)
  await expect(others(page)).toHaveCount(0)
  await expect(giveCard(page)).toHaveCount(0)
  await expect(page.locator('[data-store-from] option[value="others"]')).toHaveCount(0)
  for (const path of [`/given/${givenId}`, '/giving']) {
    await page.goto(storePath(org, path))
    await expect(page.locator('[data-feature-flag="studio.given_projects"]')).toBeVisible()
  }
  await page.goto(storePath(org, '?from=others'))
  await expect(page.locator('[data-store-shelf="all"] [data-store-card]').first(), 'an address of others shows the own ones').toBeVisible()
})

test('without the library nothing leads to them, and their addresses say which new part an owner turns on', async ({ page, org }) => {
  const { entry, givenId } = await givenProject(page.request, org)
  await page.goto(storePath(org, `/${entry.id}`))
  await expect(page.locator('[data-give-entry]')).toBeVisible()
  await setGaps(page.request, org, 'lib', false)
  await page.goto(storePath(org, `/${entry.id}`))
  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible()
  await expect(page.locator('[data-give-entry]')).toHaveCount(0)
  for (const path of [`/given/${givenId}`, '/giving']) {
    await page.goto(storePath(org, path))
    await expect(page.locator('[data-feature-flag="studio.gaps.lib"]').getByRole('link', { name: en('web.flags.newPartLook') })).toHaveAttribute('href', `/o/${org.slug}/settings/new-parts`)
  }
})
