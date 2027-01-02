/**
 * An answer in another language, in a real workspace with a scripted model: Arabic is laid out from the right and the code in it from the
 * left, a file is a link whatever letters its name has and opens beside the chat, and what somebody writes in Arabic begins at the right.
 */
import { lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { expect, test } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { askedBy, hasTools } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const WISH = 'اكتب دليلاً قصيراً'
const ANSWER = [
  'كتبت الدليل في docs/دليل.md، وفيه ثلاث خطوات. شغّل `npm test` أولاً.',
  '- الخطوة الأولى\n- الخطوة الثانية',
  'Für die Kollegen: 手順は「docs/商品案内.md」にあります。',
].join('\n\n')

test.describe('words of any language', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('an Arabic answer runs from the right, and files with names in Arabic and Japanese open from it', async ({ page, org, fakeGithub, scriptedModel }) => {
    test.setTimeout(240_000)
    const model = await scriptedModel((body): FakeTurn => {
      if (askedBy(body) === 'reviewer') return { text: 'NONE' }
      if (!hasTools(body) || !lastUserText(body).includes(WISH)) return { text: 'دليل' }
      if (toolResultTexts(body).length) return { text: ANSWER }
      const command = 'mkdir -p docs && echo "# مرحباً بكم" > docs/دليل.md && echo "# いらっしゃいませ" > docs/商品案内.md'
      return { toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/i)!, arguments: { command } }] }
    })
    await createReadyWorkspace(page, org, { fakeGithub, model })
    const before = page.url()
    await page.getByTestId('project-threads-button').click()
    await page.getByTestId('threads-panel-new-chat').click()
    await expect(page).not.toHaveURL(before)
    await page.locator('[data-tutorial="permission-mode-dropdown"]').click()
    await page.getByRole('option', { name: new RegExp(`^${en('mode.allow-all')}(?![a-z])`) }).click()

    const box = page.locator('[contenteditable="true"]').first()
    await box.click()
    await page.keyboard.type(WISH)
    await expect(box).toHaveText(WISH)
    await expect(box).toHaveCSS('direction', 'rtl')
    await page.keyboard.press('Enter')

    const answer = page.locator('p', { hasText: 'كتبت الدليل' })
    await expect(answer).toBeVisible({ timeout: 120_000 })
    await expect(answer).toHaveCSS('direction', 'rtl')
    await expect(answer.locator('code', { hasText: 'npm test' })).toHaveCSS('direction', 'ltr')
    await expect(page.locator('ul', { hasText: 'الخطوة الأولى' })).toHaveCSS('direction', 'rtl')
    await expect(page.locator('p', { hasText: 'Für die Kollegen' })).toHaveCSS('direction', 'ltr')
    // The words that somebody begins next, in another language, begin at the left again
    await box.click()
    await page.keyboard.type('Thanks')
    await expect(box).toHaveCSS('direction', 'ltr')

    for (const [name, title] of [['docs/دليل.md', 'مرحباً بكم'], ['docs/商品案内.md', 'いらっしゃいませ']] as const) {
      await page.getByRole('link', { name, exact: true }).click()
      await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 })
    }
  })
})
