/**
 * The pages that belong to the whole organisation while two of its Admins are at work (#1865). What is set there holds for every project,
 * and no stream of events tells the page of a colleague: it reads again each minute and when somebody comes back to it.
 *
 * - The settings of the standards, the form of a topic of the organisation's own and the settings of the library of skills take over what the
 *   colleague saved, keep what this person typed, and name what both changed. A save that came second loses nothing and works at the next press.
 * - A topic that a colleague deleted leaves the words of its open form there to be copied.
 * - A skill that a colleague approved is approved on this page too.
 * - Whoever leaves the settings with something not saved is asked first.
 * - With many projects, topics and questions about quality one finds the one that is meant, and Back keeps what was looked for.
 */
import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { LIBRARY_BUNDLE_CONTENT_TYPE } from '@nexgile/platform-client'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { openStill } from './support/measure.ts'
import { clientOf, createProject, expect, specsPaths, test } from './support/specs-fixtures.ts'

const ADAM = 'admin@acme.test'
/** The person comes back to the window. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))
/** Nothing of the page is wider than the window. */
const expectNoOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)

test('the settings of the standards: two Admins change them at once, and nothing of either is lost', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const olivia = clientOf(team)
  const params = { orgId: team.orgId }
  const { page, consoleGuard } = team.people[ADAM]!
  const cost = page.locator('[data-standards-cost]')
  const kinds = page.locator('[data-standards-kind]')
  const save = page.locator('[data-standards-settings-save]')
  const address = `${specsPaths.home(team.orgSlug)}/standards`
  await openStill(page, address)
  await cost.fill('9')
  await page.locator('[data-standards-kind-input]').fill('Report')
  await page.locator('[data-standards-kind-input]').press('Enter')

  await test.step('what she saves comes into what he left alone', async () => {
    const { version } = await olivia.call('specs.standards.get', { params })
    await olivia.call('specs.standards.settings', { params, body: { version, enabled: true, dailyCostUsd: 5, kinds: ['Web app'] } })
    await comeBack(page)
    await expect(page.locator('[data-standards-enabled]')).toBeChecked()
    await expect(kinds).toHaveText(['Web app', 'Report'])
    await expect(cost).toHaveValue('9')
    await expect(page.locator('[data-saved-meanwhile]')).toHaveCount(0)
  })

  await test.step('he saves before his page has heard of hers: his words stay, hers are named, and the next press saves', async () => {
    const { version } = await olivia.call('specs.standards.get', { params })
    await olivia.call('specs.standards.settings', { params, body: { version, enabled: true, dailyCostUsd: 3, kinds: ['Web app', 'Data pipeline'] } })
    consoleGuard.allow(/status of 409/)
    await save.click()
    await expect(page.locator('[data-standards-settings]')).toContainText(en('specs.meanwhile.changed'))
    await expect(page.locator('[data-saved-meanwhile]')).toContainText('3')
    await expect(cost).toHaveValue('9')
    await expect(kinds).toHaveText(['Web app', 'Data pipeline', 'Report'])
    await save.click()
    await expect(page.locator('[data-standards-said]')).toHaveText(en('specs.standards.saved'))
    await expect(save).toBeDisabled()
    await expect(page.locator('[data-saved-meanwhile]')).toHaveCount(0)
    expect(await olivia.call('specs.standards.get', { params })).toMatchObject({ enabled: true, dailyCostUsd: 9, kinds: ['Web app', 'Data pipeline', 'Report'] })
  })

  await test.step('a kind taken out and put in again is no change; one that is not saved asks before the page is left', async () => {
    await page.getByRole('button', { name: en('specs.standards.settings.removeKind', { kind: 'Report' }) }).click()
    await expect(kinds).toHaveCount(2)
    await expect(save).toBeEnabled()
    await page.locator('[data-standards-kind-input]').fill('report')
    await page.locator('[data-standards-kind-add]').click()
    await expect(kinds).toHaveText(['Web app', 'Data pipeline', 'Report'])
    await expect(save).toBeDisabled()
    await cost.fill('4')
    await page.locator('[data-product-nav] a').first().click()
    const question = page.getByRole('dialog', { name: en('specs.sheet.leave.title') })
    await question.getByRole('button', { name: en('specs.sheet.leave.stay') }).click()
    await expect(cost).toHaveValue('4')
    await expect(page).toHaveURL(new RegExp(`${address}$`))
  })
})

test('a topic of the organisation: the open form follows a colleague, and keeps the words when the topic is deleted', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const olivia = clientOf(team)
  const params = { orgId: team.orgId }
  const words = { name: 'Sealed cellars', question: 'Who may open a sealed cellar?', examples: ['Only the cellar master.', 'Two people together.'], systems: ['web_shop' as const], words: ['cellar'] }
  const made = await olivia.call('specs.ownTopics.create', { params, body: { topic: words } })
  const { page, consoleGuard } = team.people[ADAM]!
  const form = dialog(page, 'own-topic')
  const field = (name: string) => form.locator(`[data-own-topic-field="${name}"]`)
  const save = form.locator('[data-own-topic-save]')
  const own = page.locator('[data-org-topics="own"] [data-org-topic]')
  await openStill(page, `${specsPaths.home(team.orgSlug)}/topics`)

  await own.locator('[data-org-topic-change]').click()
  await field('question').fill('Who may open a sealed cellar, and who is told?')
  let now = await olivia.call('specs.ownTopics.put', { params: { ...params, topicId: made.id }, body: { revision: made.revision, topic: { ...words, name: 'Closed cellars' } } })
  await comeBack(page)
  await expect(field('name')).toHaveValue('Closed cellars')
  await expect(field('question')).toHaveValue('Who may open a sealed cellar, and who is told?')

  // both change the question; his press comes before his page has heard of hers
  now = await olivia.call('specs.ownTopics.put', { params: { ...params, topicId: made.id }, body: { revision: now.revision, topic: { ...now.topic, question: 'Who opens a cellar at night?' } } })
  consoleGuard.allow(/status of (404|409)/)
  await save.click()
  await expect(form).toContainText(en('specs.meanwhile.changed'))
  await expect(form.locator('[data-saved-meanwhile]')).toContainText('Who opens a cellar at night?')
  await expect(field('question')).toHaveValue('Who may open a sealed cellar, and who is told?')
  await save.click()
  await expect(form).toHaveCount(0)
  await expect(own).toContainText('Who may open a sealed cellar, and who is told?')
  await expect(own).toContainText('Closed cellars')

  // deleted under his hands: nothing can be saved in it, and the words stay until he closes the form
  await own.locator('[data-org-topic-change]').click()
  await field('words').fill('cellar\nvault')
  await olivia.call('specs.ownTopics.delete', { params: { ...params, topicId: made.id } })
  await save.click()
  await expect(form).toContainText(en('specs.topics.own.gone'))
  await expect(save).toBeDisabled()
  await expect(field('words')).toHaveValue('cellar\nvault')
  await expect(own).toHaveCount(0)
  await form.getByRole('button', { name: en('specs.project.cancel') }).click()
  await expect(form).toHaveCount(0)
})

test('the library of skills: its settings keep what was chosen, and a skill that a colleague approved is approved here too', async ({ browser, specsTeam, signInAs }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: ADAM, orgRole: 'admin' }])
  const adam = clientOf(team, team.people[ADAM])
  const params = { orgId: team.orgId }
  const page = team.owner.page
  const library = `${specsPaths.home(team.orgSlug)}/skills-library`
  // to loosen the settings somebody has to have signed in within the last ten minutes
  await signInAs(page, team.owner.email, library, { fresh: true })
  const settings = page.locator('[data-library-settings]')
  const review = settings.locator('[data-library-review-required]')
  const warn = settings.locator('[data-library-scan-level="warn"]')
  await clientOf(team).call('skills.library.settings.update', { params, body: { scanLevel: 'warn' } })
  await comeBack(page)
  await expect(warn).toBeChecked()
  await review.uncheck()
  await adam.call('skills.library.settings.update', { params, body: { scanLevel: 'block-high' } })
  await comeBack(page)
  await expect(settings.locator('[data-library-scan-level="block-high"]')).toBeChecked()
  await expect(review).not.toBeChecked()
  await settings.locator('[data-library-settings-save]').click()
  await expect(settings.locator('[data-library-settings-saved]')).toHaveAttribute('data-library-settings-saved', 'yes')
  expect(await adam.call('skills.library.settings.get', { params })).toMatchObject({ reviewRequired: false, scanLevel: 'block-high' })
  await adam.call('skills.library.settings.update', { params, body: { reviewRequired: true } })

  const name = `night-notes-${randomBytes(3).toString('hex')}`
  const bytes = packLibraryBundle(name, [{ path: 'SKILL.md', bytes: new TextEncoder().encode(`---\nname: ${name}\ndescription: Writes the notes of the night\n---\n# ${name}\n\nWrite the notes.\n`) }])
  const { skill } = await clientOf(team).call('skills.library.publish', { params, query: { source: 'workspace' } }, { rawBody: { contentType: LIBRARY_BUNDLE_CONTENT_TYPE, bytes } })
  await comeBack(page)
  await expect(page.locator(`[data-library-skill="${name}"] [data-library-badge="pending"]`)).toBeVisible()
  await openStill(page, `${library}/${skill.id}`)
  const version = page.locator('[data-library-version="1"]')
  await expect(version).toHaveAttribute('data-library-review', 'pending')
  await adam.call('skills.library.approve', { params: { ...params, skillId: skill.id, version: 1 } })
  await comeBack(page)
  await expect(version).toHaveAttribute('data-library-review', 'approved')
  await expect(version.locator('[data-library-reject]')).toHaveCount(0)
  // the server is out of reach for a moment: what stands there stays
  await page.route(`**/api/v1/orgs/${team.orgId}/skills/${skill.id}`, (route) => route.abort())
  team.owner.consoleGuard.allow(/ERR_FAILED/)
  const asked = page.waitForEvent('requestfailed')
  await comeBack(page)
  await asked
  await expect(version).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0)
})

test('many projects, topics and questions about quality: the one that is meant is found, and Back keeps the words', async ({ browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const page = team.owner.page
  const PLACES = ['Berlin', 'Lyon', 'Madrid', 'Oslo', 'Vienna', 'Zurich', 'Porto', 'Turin', 'Ghent', 'Malmö', 'Gdansk', 'Bern', 'Graz', 'Lille']
  for (const [n, place] of PLACES.entries()) await createProject(team, { name: `Orders ${place}`, key: `OR${String.fromCharCode(65 + n)}` })
  const home = specsPaths.home(team.orgSlug)
  const rows = page.locator('[data-project-row]')
  const find = page.locator('[data-projects-find]')

  await openStill(page, home)
  await expect(rows).toHaveCount(10)
  // the pages of the organisation are a short way below, not behind every project
  expect((await page.locator('[data-standards-link]').boundingBox())!.y).toBeLessThan(1_400)
  const all = page.locator('[data-projects-all]')
  await expect(all).toHaveText(en('specs.project.home.showAll_other', { n: 14 }))
  await all.focus()
  await page.keyboard.press('Enter')
  await expect(rows).toHaveCount(14)
  await expect(rows.nth(10).getByRole('link')).toBeFocused()
  await expect(all).toHaveCount(0)

  await find.fill('malmo')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Orders Malmö')
  await rows.getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`${home}/ORJ`))
  await page.goBack()
  await expect(find).toHaveValue('malmo')
  await expect(rows).toHaveCount(1)
  await find.fill('quokka')
  await expect(page.locator('[data-projects-none]')).toBeVisible()
  await expect(rows).toHaveCount(0)
  await find.fill('')
  await expect(rows).toHaveCount(14)

  await clientOf(team).call('specs.ownTopics.create', { params: { orgId: team.orgId }, body: { topic: { name: 'Sealed cellars', question: 'Who may open a cellar?', examples: ['Only the cellar master.', 'Two people together.'], systems: ['web_shop'], words: ['quokka'] } } })
  for (const { path, field, entry, words } of [
    { path: 'topics', field: '[data-org-topics-words]', entry: '[data-org-topic]', words: 'quokka' },
    { path: 'quality-questions', field: '[data-entries-words]', entry: '[data-entry-id]', words: 'answer time' },
  ]) {
    await openStill(page, `${home}/${path}`)
    const before = await page.locator(entry).count()
    await page.locator(field).fill(words)
    await expect.poll(() => page.locator(entry).count()).toBeLessThan(before)
    expect(await page.locator(entry).count()).toBeGreaterThan(0)
    await page.reload()
    await expect(page.locator(field)).toHaveValue(words)
    await page.setViewportSize({ width: 320, height: 720 })
    await expectNoOverflow(page)
    await expectNoSeriousViolations(page)
    await page.setViewportSize({ width: 1280, height: 800 })
  }
  await page.setViewportSize({ width: 320, height: 720 })
  await openStill(page, home)
  await expectNoOverflow(page)
  await expectNoSeriousViolations(page)
})
