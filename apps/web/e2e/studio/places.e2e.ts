/**
 * The place in Studio's long lists (#1635) on the local stack. Somebody goes through a list one by one: opens an entry, goes back, opens the
 * next one.
 *
 * - After "back" and "forward", also after a reload, a list is where it was, with as much of it as had been asked for, with what was
 *   unfolded, and the keyboard goes on at the link that was followed: the projects, the map, the cases of a set, the versions, the
 *   releases, a comparison and the files.
 * - A visit by a link begins at the top.
 * - Somebody who goes on by themselves while a list is still read is left where they are, and "back" twice in a hurry loses no place.
 * - A page that asks before it is left, a list that is shorter now, and a phone, where the page scrolls as a whole.
 */
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, signInAs, test, type TestOrg } from '../support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { slowAnswer } from './support/lost-answers.ts'
import { mapPath, objectDraft, ruleDraft, sendDrafts } from './support/map.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { filesOf, numbered, releasesPath, save } from './support/releases.ts'
import { leaveStudio, openStudio, studioPaths } from './support/studio.ts'
import { openCases, testsPath } from './support/tests.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const NAME = 'Refund a customer'
const list = (page: Page, name: string) => page.locator(name === 'main' ? 'main' : `[data-keeps-place="${name}"]`)
const down = (page: Page, name: string) => list(page, name).evaluate((one) => Math.round(one.scrollTop))
/** The list is `top` down, a pixel more or less, and stays there. */
async function isAt(page: Page, name: string, top: number): Promise<void> {
  await expect.poll(async () => Math.abs(await down(page, name) - top), { message: `${name} is ${top} px down` }).toBeLessThanOrEqual(1)
  await page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve())) }))
  expect(Math.abs(await down(page, name) - top)).toBeLessThanOrEqual(1)
}
/** Brings something into the middle as a person does with the wheel, and says how far down the list is then. */
async function goDownTo(page: Page, name: string, selector: string): Promise<number> {
  await page.locator(selector).first().dispatchEvent('wheel')
  await page.locator(selector).first().evaluate((one) => one.scrollIntoView({ block: 'center' }))
  const top = await down(page, name)
  expect(top, `${name} is long enough to scroll`).toBeGreaterThan(100)
  return top
}
async function goTo(page: Page, view: string): Promise<void> {
  await page.locator(`[data-project-view="${view}"]`).click()
}
const twoDigits = (index: number) => String(index).padStart(2, '0')
const things = (count: number) => [...Array.from({ length: count }, (_, index) => objectDraft(`thing-${twoDigits(index)}`, `Thing number ${twoDigits(index)}`)), ruleDraft('late-rule', 'A late rule')]
/** Saves versions one after the other, by one person and the other in turn, so that each has a line of its own. */
async function takeTurns(page: Page, org: TestOrg, project: { id: string }, people: readonly APIRequestContext[], count: number): Promise<void> {
  for (let turn = 0; turn < count; turn++) await save(people[turn % people.length]!, org, project, (files) => numbered(files, `1.0.${turn + 1}`))
}

test('the projects: back, forward, back again and a reload; a visit by a link begins at the top', async ({ page, org }) => {
  await Promise.all(Array.from({ length: 24 }, (_, index) => makeProject(page.request, org, `Process number ${twoDigits(index)}`, example('refund'))))
  await page.goto(studioPaths.home(org.slug))
  // They were made at the same time, so any of them can stand at any place: one in the middle of the list
  const processes = page.getByRole('link', { name: /^Process number \d\d$/ })
  await expect(processes).toHaveCount(24)
  const name = (await processes.nth(12).textContent())!.trim()
  const link = page.getByRole('link', { name, exact: true })
  const top = await goDownTo(page, 'main', `main a:text-is("${name}")`)
  await link.press('Enter')
  await expect(page.locator('[data-studio-project][data-ready]')).toBeVisible()
  await isAt(page, 'main', 0)

  await page.goBack()
  await expect(link).toBeVisible()
  await isAt(page, 'main', top)
  // Whoever goes through the list with the keyboard goes on from there
  await expect(link).toBeFocused()
  await page.goForward()
  await expect(page.locator('[data-studio-project][data-ready]')).toBeVisible()
  await page.goBack()
  await isAt(page, 'main', top)
  await page.reload()
  await expect(link).toBeVisible()
  await isAt(page, 'main', top)

  await link.click()
  await expect(page.locator('[data-studio-project][data-ready]')).toBeVisible()
  await page.getByRole('link', { name: en('studio.project.back'), exact: true }).click()
  await expect(link).toBeVisible()
  await isAt(page, 'main', 0)
})

test('the business map: with the entries that came after a press, from one view to the next and through a page load', async ({ page, org }) => {
  const project = await makeProject(page.request, org, NAME, example('refund'))
  await sendDrafts(page.request, org, project, things(80))
  const rows = page.locator('[data-map-row]')
  const row = (name: string) => page.locator(`[data-map-row="object/${name}"] a`)
  await page.goto(mapPath(org, project))
  await expect(rows).toHaveCount(50)
  await page.locator('[data-map-more]').click()
  await expect.poll(() => rows.count()).toBeGreaterThan(80)
  const count = await rows.count()
  const top = await goDownTo(page, 'list', '[data-map-row="object/thing-60"]')
  await row('thing-60').click()
  await expect(page.locator('[data-map-entry="object/thing-60"]')).toBeVisible()
  await isAt(page, 'list', top)
  const second = await goDownTo(page, 'list', '[data-map-row="object/thing-20"]')
  await row('thing-20').click()
  await expect(page.locator('[data-map-entry="object/thing-20"]')).toBeVisible()
  await goTo(page, 'versions')
  await expect(page.locator('[data-version-list]')).toBeVisible()

  await page.goBack()
  await expect(page.locator('[data-map-entry="object/thing-20"]')).toBeVisible()
  await expect(rows).toHaveCount(count)
  await isAt(page, 'list', second)
  await page.goBack()
  await expect(page.locator('[data-map-entry="object/thing-60"]')).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-map-entry]')).toHaveCount(0)
  await isAt(page, 'list', top)
  // Another page of the browser, and back from there
  await page.goto('/unsubscribe')
  await page.goBack()
  await expect(rows).toHaveCount(count)
  await isAt(page, 'list', top)
  // Again by a link
  await goTo(page, 'versions')
  await expect(page.locator('[data-version-list]')).toBeVisible()
  await goTo(page, 'map')
  await expect(rows).toHaveCount(50)
  await isAt(page, 'list', 0)
})

test('the cases of a set, and the versions with a sitting that was opened', async ({ page, org, addMember }) => {
  test.slow()
  const project = await makeProject(page.request, org, NAME, example('refund'))
  await test.step('the cases', async () => {
    const set = await openCases(page.request, org, project, 120)
    const cases = page.locator('[data-case]')
    await page.goto(testsPath(org, project, { set }))
    await expect(cases).toHaveCount(50)
    await page.locator('[data-more-cases]').click()
    await expect(cases).toHaveCount(100)
    const top = await goDownTo(page, 'page', '[data-case] >> nth=80')
    await goTo(page, 'versions')
    await expect(page.locator('[data-version-list]')).toBeVisible()
    await page.goBack()
    await expect(cases).toHaveCount(100)
    await isAt(page, 'page', top)
    await page.reload()
    await expect(cases).toHaveCount(100)
    await isAt(page, 'page', top)
  })
  await test.step('the versions', async () => {
    await addMember(org, 'editor@acme.test', 'editor')
    const { request: editor } = await signedInRequestContext('editor@acme.test')
    await takeTurns(page, org, project, [editor, page.request], 6)
    // Three by one person are one line
    for (const number of [7, 8, 9]) await save(editor, org, project, (files) => numbered(files, `1.1.${number}`))
    await takeTurns(page, org, project, [page.request, editor], 52)
    await editor.dispose()
    await page.goto(`${projectPath(org, project)}/versions`)
    const lines = page.locator('[data-sittings] > li')
    await expect(lines).toHaveCount(50)
    await page.locator('[data-more-versions]').click()
    await expect.poll(() => lines.count()).toBeGreaterThan(55)
    const count = await lines.count()
    const sitting = page.locator('[data-sitting]')
    await sitting.locator('[data-open-sitting]').click()
    const inner = sitting.locator('[data-version]')
    await expect(inner).toHaveCount(3)
    const top = await goDownTo(page, 'page', '[data-sitting] [data-version] >> nth=1')
    await inner.nth(1).locator('[data-what-changed]').press('Enter')
    await expect(page.locator('[data-sentence]').first()).toBeVisible()
    await page.goBack()
    await expect(inner).toHaveCount(3)
    await expect(lines).toHaveCount(count)
    await isAt(page, 'page', top)
    await expect(inner.nth(1).locator('[data-what-changed]')).toBeFocused()
  })
})

test('the releases with older ones, what was unfolded in a request, a comparison, and the files beside the editor', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, NAME, example('refund'))
  const client = platformClient(page.request)
  const params = { orgId: org.id, projectId: project.id }
  for (let number = 1; number <= 54; number++) {
    await save(page.request, org, project, (files) => numbered(files, `2.0.${number}`))
    await client.call('studio.releases.ask', { params, body: { version: number + 1, words: `Number ${number}.`, forTests: true } })
  }
  // A newer version, which can be asked for again
  await save(page.request, org, project, (files) => numbered(files, '2.1.0'))
  const releases = page.locator('[data-release-row]')
  await test.step('the releases', async () => {
    await page.goto(releasesPath(org, project))
    await expect(releases).toHaveCount(50)
    await page.locator('[data-more-releases]').click()
    await expect(releases).toHaveCount(54)
    await expect(releases.nth(50).locator('[data-open-release]')).toBeFocused()
    const form = page.locator('[data-for-tests-form]')
    await form.locator('summary').first().click()
    await expect(form).toHaveAttribute('open')
    const top = await goDownTo(page, 'page', '[data-release-row] >> nth=51')
    await releases.nth(51).locator('a').press('Enter')
    await expect(page.locator('[data-releases-view="release"]')).toBeVisible()
    await expect(page.locator('[data-releases-view="release"] h2').first()).toBeFocused()
    await page.goBack()
    await expect(releases).toHaveCount(54)
    await expect(form).toHaveAttribute('open')
    await isAt(page, 'page', top)
    await expect(releases.nth(51).locator('a')).toBeFocused()
    // It is opened again once: whoever closes it now has it closed
    await form.locator('summary').first().press('Enter')
    await expect(form).not.toHaveAttribute('open')
  })
  await test.step('a comparison: from a sentence to its line in the code, and back', async () => {
    await page.setViewportSize({ width: 1000, height: 640 })
    await page.goto(`${projectPath(org, project)}/versions?to=3`)
    await expect(page.locator('[data-sentence]').first()).toBeVisible()
    await goDownTo(page, 'page', '[data-sentence] >> nth=8')
    // What is not in the window has only about its height, so the numbers of pixels say little here
    const sentence = page.locator('[data-sentence]').nth(8)
    /** Where it stands once it stays there: what has come into the window gets its true height when it is drawn, and moves what is below it. */
    const place = () => sentence.evaluate(async (one) => {
      const top = () => Math.round(one.getBoundingClientRect().top)
      for (let [at, same] = [top(), 0]; ; ) {
        await new Promise(requestAnimationFrame)
        same = top() === at ? same + 1 : 0
        at = top()
        if (same === 10) return at
      }
    })
    // The way to the views moves the page where they are not all in the window, and with it the place: by 3 pixels with the letters of GitHub's machines
    await page.locator('[data-project-view="code"]').hover()
    await expect(sentence).toBeInViewport()
    const before = await place()
    await goTo(page, 'code')
    await expect(page.locator('[data-code-files]')).toBeVisible()
    await page.goBack()
    await expect(sentence).toBeInViewport()
    await expect.poll(async () => Math.abs(await place() - before)).toBeLessThanOrEqual(2)
  })
  await test.step('the files, with a group that was closed and one further down', async () => {
    const files = Array.from({ length: 60 }, (_, index) => ({ path: `skills/skill-${twoDigits(index)}/SKILL.md`, content: `---\nname: skill-${twoDigits(index)}\ndescription: One of many.\n---\n\nNothing.\n` }))
    const many = await makeProject(page.request, org, 'Many skills', [...example('refund'), ...files])
    await page.goto(`${projectPath(org, many)}/code`)
    const group = page.locator('[data-file-group]').filter({ has: page.getByRole('button', { name: /60|61/ }) })
    await group.getByRole('button').first().click()
    const file = page.locator('[data-code-file="skills/skill-40/SKILL.md"]')
    await expect(file).toBeVisible()
    const top = await goDownTo(page, 'files', '[data-code-file="skills/skill-40/SKILL.md"]')
    await goTo(page, 'git')
    await expect(page.locator('[data-git-view]')).toBeVisible()
    await page.goBack()
    await expect(file).toBeVisible()
    await isAt(page, 'files', top)
  })
})

test('somebody who goes on by themselves is left where they are, and who goes back in a hurry loses no place', async ({ page, org }) => {
  const project = await makeProject(page.request, org, NAME, example('refund'))
  await sendDrafts(page.request, org, project, things(40))
  const rows = page.locator('[data-map-row]')
  await page.goto(mapPath(org, project))
  await expect(rows.nth(40)).toBeVisible()
  const top = await goDownTo(page, 'list', '[data-map-row="object/thing-30"]')
  const entries = /\/map$/
  await test.step('back and forward before the list is there again', async () => {
    await goTo(page, 'versions')
    await expect(page.locator('[data-version-list]')).toBeVisible()
    const slow = await slowAnswer(page, entries, { method: 'GET' })
    await page.goBack()
    await slow.reached
    await expect(rows).toHaveCount(0)
    await page.goForward()
    await expect(page.locator('[data-version-list]')).toBeVisible()
    await page.goBack()
    await isAt(page, 'list', top)
    await slow.arrive()
    await isAt(page, 'list', top)
  })
  await test.step('the person presses something while the list is still read', async () => {
    await goTo(page, 'versions')
    await expect(page.locator('[data-version-list]')).toBeVisible()
    const slow = await slowAnswer(page, entries, { method: 'GET' })
    await page.goBack()
    await slow.reached
    // the link before that of the people: with every part on another one stands between it and the first
    await page.locator('p:has(> [data-open-page="people"]) > [data-open-page]:nth-last-child(2)').focus()
    await page.keyboard.press('Tab')
    await expect(page.locator('[data-open-page="people"]')).toBeFocused()
    await slow.arrive()
    await expect(rows.nth(40)).toBeAttached()
    await isAt(page, 'list', 0)
    await expect(page.locator('[data-open-page="people"]')).toBeFocused()
  })
  await test.step('the list is shorter now: as far down as it goes', async () => {
    await goDownTo(page, 'list', '[data-map-row="object/thing-39"]')
    await goTo(page, 'versions')
    await expect(page.locator('[data-version-list]')).toBeVisible()
    await page.setViewportSize({ width: 1280, height: 2400 })
    await page.goBack()
    await expect(rows.nth(40)).toBeVisible()
    const end = await list(page, 'list').evaluate((one) => one.scrollHeight - one.clientHeight)
    await isAt(page, 'list', end)
  })
})

test('a page that asks before it is left keeps its place too, and on a phone the page as a whole is where it was', async ({ page, org }) => {
  const project = await makeProject(page.request, org, NAME, example('refund'))
  await sendDrafts(page.request, org, project, things(40))
  await test.step('changes in the code that are not saved', async () => {
    await page.setViewportSize({ width: 1000, height: 420 })
    await page.goto(mapPath(org, project))
    await expect(page.locator('[data-map-row]').nth(40)).toBeVisible()
    const top = await goDownTo(page, 'list', '[data-map-row="object/thing-30"]')
    await goTo(page, 'code')
    await expect(page.locator('[data-code-text]')).toBeVisible()
    const files = await goDownTo(page, 'files', '[data-code-file]:last-of-type >> nth=-1')
    await page.locator('[data-code-text] .cm-line').first().click()
    await page.keyboard.type('# A note')
    await expect(page.locator('[data-save-bar]')).toBeVisible()
    await page.goBack()
    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'))
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/\/code/)
    await isAt(page, 'files', files)
    await page.goBack()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: en('studio.code.leave.go') }).click()
    await isAt(page, 'list', top)
    // The page that was not left has got an entry of the history anew
    await page.goForward()
    await expect(page.locator('[data-code-text]')).toBeVisible()
    await isAt(page, 'files', files)
  })
  await test.step('a phone', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(mapPath(org, project))
    await expect(page.locator('[data-map-row]').nth(40)).toBeVisible()
    const top = await goDownTo(page, 'main', '[data-map-row="object/thing-30"]')
    await page.locator('[data-map-row="object/thing-30"] a').click()
    await expect(page.locator('[data-map-entry="object/thing-30"]')).toBeInViewport()
    await page.goBack()
    await expect(page.locator('[data-map-row]').nth(40)).toBeVisible()
    await isAt(page, 'main', top)
    // Another view begins at its top, also for who presses its tab without going up to it, as a screen reader does
    await goTo(page, 'versions')
    await expect(page.locator('[data-version-list]')).toBeVisible()
    await goTo(page, 'map')
    await expect(page.locator('[data-map-row]').nth(40)).toBeVisible()
    await page.setViewportSize({ width: 390, height: 320 })
    await goDownTo(page, 'main', '[data-map-row="object/thing-30"]')
    await page.locator('[data-project-view="code"]').evaluate((one: HTMLElement) => one.click())
    await expect(page.locator('[data-code-text]')).toBeVisible()
    await isAt(page, 'main', 0)
  })
})
