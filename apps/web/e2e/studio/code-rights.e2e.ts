/**
 * What can happen to the person, their session or Studio while a file has changes that are not saved (STU-6), on the local stack:
 *
 * - The right to change projects is taken away, Studio is turned off, or the session ends. Nothing is saved then, the page says why, and
 *   the words are still there when it is over.
 * - The link of a file: somebody who is signed out comes back to the file and the line after signing in, and another organisation sees
 *   nothing of it.
 * - Arabic, Chinese and emoji, a file with nothing in it, and two presses at once.
 */
import { platformClient } from '../support/platform.ts'
import { expect, signInAs, signInPath, test } from '../support/fixtures.ts'
import { STAGING_DIR, waitForSignedIn } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { bar, codePath, cursorBehind, filesOf, REFUND, saved, text } from './support/code.ts'
import { example, makeProject } from './support/projects.ts'
import { closeStudio, openStudio } from './support/studio.ts'

const SKILL = 'skills/refund-letters/SKILL.md'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await signInAs(page, org.owner.email, '/account')
  await closeStudio(page.request, org)
})

test('the right, Studio or the session is gone while a file has changes: nothing is saved, and no word is lost', async ({ page, org, addMember, browser }) => {
  // every program asks for the switches again only after a while, and this test waits for that twice more
  test.slow()
  const owner = platformClient(page.request)
  const userId = await addMember(org, 'editor@acme.test', 'editor')
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    // A session of its own: this test ends it
    await signInAs(theirs, 'editor@acme.test', '/', { fresh: true })
    await theirs.goto(codePath(org, project, REFUND))
    await cursorBehind(theirs, REFUND, 'id: refund')
    await theirs.keyboard.type(' # kept')
    const save = theirs.locator('[data-save-code]')
    const problem = theirs.locator('[data-studio-code] [data-studio-problem]')
    const goOn = () => theirs.locator('[data-kept-draft]').getByRole('button', { name: en('studio.code.kept.goOn') }).click()
    const isUnsaved = async () => {
      await expect(text(theirs, REFUND)).toContainText('id: refund # kept')
      expect((await filesOf(page, org, project)).version).toBe(1)
    }

    await owner.call('orgs.members.update', { params: { orgId: org.id, userId }, body: { role: 'viewer' } })
    await save.click()
    await expect(problem).toBeVisible()
    await isUnsaved()
    await owner.call('orgs.members.update', { params: { orgId: org.id, userId }, body: { role: 'editor' } })

    // the whole page of Studio goes, and the text with it. It is offered when the page is back
    await closeStudio(page.request, org)
    const isOff = theirs.locator('[data-feature-flag="studio.enabled"]')
    // the page asks for the switches by itself too, and may know before the press: then there is nothing to press any more
    await expect(async () => {
      if (!(await isOff.isVisible())) await save.click({ timeout: 2_000 })
      await expect(isOff).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })
    await openStudio(page.request, org)
    await theirs.reload()
    await goOn()
    await isUnsaved()

    await context.clearCookies()
    await save.click()
    await theirs.waitForURL(/sign-in/)
    await signInAs(theirs, 'editor@acme.test', codePath(org, project, REFUND), { fresh: true })
    await goOn()
    await isUnsaved()
    await save.click()
    await saved(theirs, 2)
    expect((await filesOf(page, org, project)).files.get(REFUND)).toContain('id: refund # kept\n')
  } finally {
    await context.close()
  }
})

test('the link of a file: signed out, and in another organisation', async ({ page, org, browser }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const link = codePath(org, project, REFUND, 12)
  const context = await browser.newContext()
  try {
    const other = await context.newPage()
    await other.goto(link)
    await other.waitForURL(/sign-in/)
    const returnTo = new URL(other.url()).searchParams.get('return_to') ?? link
    await other.goto(signInPath('owner@acme.test', returnTo))
    await waitForSignedIn(other.request, 'owner@acme.test')
    await expect(text(other, REFUND)).toBeVisible()
    await expect(other.locator('[data-code-place]')).toContainText('Line 12')
    await signInAs(other, 'owner@globex.test', '/account', { fresh: true })
    await other.goto(link)
    await expect(other.locator('h1')).toBeVisible()
    await expect(other.locator('[data-studio-code]')).toHaveCount(0)
    expect(await other.locator('body').innerText()).not.toContain('Refunds')
  } finally {
    await context.close()
  }
})

test('Arabic, Chinese and emoji, a file with nothing in it, and two presses at once', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.goto(codePath(org, project, REFUND))
  await cursorBehind(page, REFUND, 'id: refund')
  await page.keyboard.press('Enter')
  const words = '# استرداد المبلغ 退款 🙂👩‍💻'
  await page.keyboard.insertText(words)
  await expect(text(page, REFUND)).toContainText(words)
  const save = page.locator('[data-save-code]')
  const files = async () => {
    const now = await filesOf(page, org, project)
    return { version: now.version, refund: now.files.get(REFUND), skill: now.files.get(SKILL) }
  }
  // a skill with nothing in it is no skill: the page names the file and what is missing in it
  await page.locator(`[data-code-file="${SKILL}"]`).click()
  await text(page, SKILL).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await save.click()
  await expect(page.locator('[data-unreadable="1"]')).toContainText(`${SKILL}, line 1`)
  expect((await files()).version).toBe(1)
  await page.locator('[data-take-back]').click()
  await expect(text(page, SKILL)).toContainText('name: refund-letters')

  await save.dblclick()
  await saved(page, 2)
  expect(await files()).toMatchObject({ version: 2, refund: expect.stringContaining(`id: refund\n${words}\n`), skill: expect.stringContaining('name: refund-letters') })
  await page.reload()
  await page.locator(`[data-code-file="${REFUND}"]`).click()
  await expect(text(page, REFUND)).toContainText(words)
  await expect(bar(page)).toHaveCount(0)
})
