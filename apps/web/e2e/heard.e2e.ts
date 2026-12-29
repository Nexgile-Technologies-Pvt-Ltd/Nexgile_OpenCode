/**
 * The settings and Specs for a person who only hears them (#1674): what became of a press is read out once, and a place for messages is there
 * for a screen reader before its first words, without taking any space. The same in Studio: `studio/heard.e2e.ts`. What a screen reader
 * says then: `by-ear/pages.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { threadView } from './specs/support/comment-checks.ts'
import { editorSpec, openDocument, seedDocument, selectText } from './specs/support/spec-editor.ts'
import { clientOf, createProject, setNewScreens, specsPaths, test as specs, userIdOf } from './specs/support/specs-fixtures.ts'

/** What is read out from now on, one sentence after the other: by the voice (src/shell/voice.ts), and each notice by the list that it is put into. */
const readOut = async (page: Page): Promise<() => Promise<string[]>> => {
  await page.evaluate(() => {
    const said: string[] = ((window as unknown as { said: string[] }).said = [])
    // After a dialog the voice is another element
    new MutationObserver((records) => {
      const { voice } = (records[0]!.target as HTMLElement).dataset
      if (voice) said.push(voice)
    }).observe(document.body, { attributeFilter: ['data-voice'], subtree: true })
    new MutationObserver((records) => {
      for (const node of records.flatMap((record) => [...record.addedNodes])) {
        if (!(node instanceof HTMLElement) || !node.closest('[aria-live="polite"]')) continue
        for (const notice of [node, ...node.querySelectorAll('*')]) if (notice.matches('[data-sonner-toast]')) said.push(notice.textContent ?? '')
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said)
}

test('a setting that is saved is read out once, and again after the next press', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/settings/general`)
  const zone = page.locator('form[data-org-time-zone]')
  const words = en('web.settings.general.timeZone.saved')
  await expect(zone).toBeVisible()
  const heard = await readOut(page)
  for (const [at, value] of ['Asia/Kolkata', 'Europe/Berlin'].entries()) {
    await zone.locator('select').selectOption(value)
    await zone.locator('button[type="submit"]').press('Enter')
    await expect(zone.getByRole('status')).toHaveText(words)
    await expect.poll(heard).toEqual(Array(at + 1).fill(words))
  }
  // not by the browser too
  await expect(zone.getByRole('status')).toHaveAttribute('aria-live', 'off')
})

specs('a place for messages in a dialog is there before its first words, and takes no space', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const project = await createProject(team, { name: 'Refunds', key: 'REF' })
  await page.goto(specsPaths.settings(team.orgSlug, project.key, 'approvals'))
  await page.locator('[data-approval-template-new]').click()
  const dialog = page.getByRole('dialog')
  // `getByRole` finds only what a screen reader can find
  const place = dialog.getByRole('status').and(page.locator('[data-policy-unfinished]'))
  await expect(place).toBeEmpty()
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 })
    const heights = await place.evaluate((it) => {
      const box = it.parentElement!
      const before = [box.scrollHeight, box.scrollWidth]
      it.style.display = 'none'
      const without = [box.scrollHeight, box.scrollWidth]
      it.style.display = ''
      return { before, without }
    })
    expect(heights.before).toEqual(heights.without)
  }
  // a step without a name, and then the rule of another document
  await dialog.locator('[data-policy-use-steps]').click()
  await dialog.locator('[data-policy-scope]').selectOption('design')
  await expect(place).toHaveText(en('specs.approvals.policy.unfinished', { scope: en('specs.approvals.policy.scopeAll') }))
  await expect(place).toBeVisible()
})

for (const [looks, isNew, width] of [['the screens of before', false, 1440], ['the new screens', true, 1440], ['the new screens on a phone', true, 390]] as const) {
  specs(`what became of a comment is read out once, on ${looks}`, async ({ browser, specsTeam }) => {
    const team = await specsTeam(browser, [])
    await setNewScreens(team, isNew)
    const target = await editorSpec(team, {}, 'EAR')
    await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nThe basket is kept for a week.')
    const { page } = team.owner
    await page.setViewportSize({ width, height: 900 })
    await openDocument(page, team, target, 'requirements')
    await selectText(page, 'kept for a week')
    await page.keyboard.press('Control+Alt+KeyM')
    const form = page.locator('[data-new-comment]')
    const thread = threadView(page)
    await expect(form.locator('[data-comment-input]')).toBeFocused()
    // a phone has no room beside the line: the comment is written in the tab
    if (width === 390) await expect(page.locator('[data-voice]')).toHaveAttribute('data-voice', en('specs.frame.tabShownOver', { tab: en('specs.frame.comments') }))
    const readNow = await readOut(page)
    const hears: string[] = []
    const heard = async (what: string) => {
      hears.push(en(`specs.comments.said.${what}`))
      await expect.poll(async () => (await readNow()).filter((sentence) => sentence !== ''), { message: what }).toEqual(hears)
    }

    await page.keyboard.type('Why a week?')
    await page.keyboard.press('Control+Enter')
    await heard('posted')
    // the same words again are read out again
    for (const answer of ['Because of the law.', 'And of the disk.']) {
      await thread.locator('[data-comment-input]').fill(answer)
      await thread.locator('[data-comment-input]').press('Control+Enter')
      await heard('replied')
    }
    await thread.locator('[data-comment-edit]').last().press('Enter')
    await thread.locator('[data-comment-id] [data-comment-input]').fill('And of the disk, too.')
    await thread.locator('[data-comment-id] [data-comment-input]').press('Control+Enter')
    await heard('saved')
    await thread.locator('[data-comment-delete]').last().press('Enter')
    await thread.locator('[data-comment-delete-yes]').press('Enter')
    await heard('deleted')
    await thread.locator('[data-comment-resolve]').first().press('Enter')
    await heard('resolved')
    await thread.locator('[data-comment-reopen]').press('Enter')
    await heard('reopened')
  })
}

for (const isNew of [false, true]) {
  specs(`what became of an approval is read out once, on ${isNew ? 'the new screens' : 'the screens of before'}`, async ({ browser, specsTeam }) => {
    const team = await specsTeam(browser, [{ email: 'admin@acme.test', orgRole: 'admin' }])
    await setNewScreens(team, isNew)
    const target = await editorSpec(team, { 'admin@acme.test': 'admin' }, 'EAR')
    await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\nThe basket is kept for a week.')
    const at = { params: { orgId: team.orgId, specId: target.spec.id } }
    await clientOf(team).call('specs.approvals.updatePolicy', { ...at, body: { required: 2 } })
    const { page } = team.owner
    await openDocument(page, team, target, 'requirements')
    const file = isNew ? en('specs.approvals.document.requirements') : 'requirements.md'
    const step = async (action: string) => {
      if (isNew) await page.locator('[data-page-bar-menu]').press('Enter')
      await page.locator(`[data-step-action="${action}"]`).first().press('Enter')
    }
    const listen = async () => {
      const readNow = await readOut(page)
      return (words: string) => expect.poll(async () => (await readNow()).filter((sentence) => sentence.includes(words)).length, { message: words }).toBe(1)
    }
    let heard = await listen()

    await step('requestReview')
    await page.locator(`[data-review-person="${userIdOf(team, 'admin@acme.test')}"]`).check()
    await page.locator('[data-request-review-confirm]').press('Enter')
    await heard(en('specs.approvals.said.asked', { file }))
    await step('approve')
    await page.locator('[data-approve-confirm]').press('Enter')
    await heard(en('specs.approvals.said.counted', { file, given: '1', required: '2' }))
    await step('withdraw')
    await page.locator('[data-phase-confirm]').press('Enter')
    await heard(en('specs.approvals.said.withdrawn', { file }))
    await clientOf(team).call('specs.approvals.updatePolicy', { ...at, body: { required: 1 } })
    await page.reload()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible()
    heard = await listen()
    await step('approve')
    await page.locator('[data-approve-confirm]').press('Enter')
    await heard(en('specs.approvals.said.approved', { file }))
    await step('reopen')
    await page.locator('[data-reopen-reason]').fill('A week is too short.')
    await page.locator('[data-reopen-confirm]').press('Enter')
    await heard(en('specs.approvals.said.reopened', { file }))
  })
}
