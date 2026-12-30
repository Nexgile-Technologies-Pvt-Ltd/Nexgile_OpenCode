/**
 * UIK-3: the pieces that every Specs screen shares, on the page of a development build that shows them all in the light and
 * the dark theme (`/dev/pieces`): they can be read, used by thumb and keyboard, and told apart, and a press does its work once.
 * Their states and limits without a browser: `apps/web/src/specs/components/__tests__/pieces.test.tsx`.
 */
import type { Page, TestInfo } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { stack } from '../support/stack.ts'
import { expect, test } from './support/specs-fixtures.ts'

const TIP = 'What is a requirement page?'

test.beforeAll(async ({ request }) => {
  const client = await request.get(`${stack.web}/@vite/client`)
  test.skip(!/javascript/.test(client.headers()['content-type'] ?? ''), 'The page of all pieces is only in a development build')
})

async function open(page: Page) {
  await page.goto('/dev/pieces')
  const light = page.locator('[data-pieces="light"]')
  await expect(light.getByRole('note', { name: TIP })).toBeVisible()
  return light
}

/** The whole page as one picture: the app scrolls inside its frame. */
async function picture(page: Page, name: string, testInfo: TestInfo) {
  const { width } = page.viewportSize()!
  const height = await page.locator('main').evaluate(main => main.scrollHeight)
  await page.setViewportSize({ width, height })
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test('all pieces can be read in both themes, also in the colours of a contrast theme', { tag: '@development' }, async ({ page, browserName }, testInfo) => {
  await open(page)
  await expectNoSeriousViolations(page)
  await picture(page, 'pieces.png', testInfo)
  await page.locator('main').evaluate((main) => { main.style.filter = 'grayscale(1)' })
  await picture(page, 'pieces-grey.png', testInfo)
  await page.locator('main').evaluate((main) => { main.style.filter = '' })

  await page.emulateMedia({ forcedColors: 'active' })
  // Safari has no contrast theme: its engine answers the question of the style sheet in a test, and changes no colour
  if (browserName === 'webkit' || !(await page.evaluate(() => matchMedia('(forced-colors: active)').matches))) return
  // Such a theme draws no background: the edge of a chip is its border then
  const chips = '[data-kind], [data-count], [data-code-read-kind]'
  const edges = await page.locator(chips).evaluateAll(chips => chips.map(chip => getComputedStyle(chip)).filter(style => style.borderTopWidth === '1px' && !/^rgba.*, 0\)$/.test(style.borderTopColor)).length)
  expect(edges).toBe(await page.locator(chips).count())
  await picture(page, 'pieces-contrast.png', testInfo)
})

for (const width of [1440, 1280, 640, 390, 320]) {
  test(`nothing is cut at ${width} pixels, and every button can be hit`, { tag: '@development' }, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const light = await open(page)
    expect(await page.locator('main').evaluate(main => main.scrollWidth - main.clientWidth)).toBe(0)
    const sticksOut = await light.locator('[data-alert-card], [data-empty-ways], [data-word-tip], [data-code-read-list]').evaluateAll(pieces => pieces.flatMap((piece) => {
      const box = piece.getBoundingClientRect()
      return [...piece.querySelectorAll('*:not(.sr-only)')].filter(part => part.getBoundingClientRect().right > box.right + 0.5).map(part => part.outerHTML.slice(0, 80))
    }))
    expect(sticksOut).toEqual([])
    const least = width < 640 ? 44 : 24
    const small = await light.locator('[data-piece-action], [data-word-tip-open], [data-word-tip-close]').evaluateAll((buttons, wanted) => buttons.filter(button => button.getBoundingClientRect().height < wanted).map(button => button.textContent), least)
    expect(small).toEqual([])
  })
}

test('a press does its work once, and says that it is going on', { tag: '@development' }, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const light = await open(page)
  const card = light.getByRole('group', { name: 'Question: 2 open flags on this page' })
  const go = card.getByRole('button', { name: /Go through them with me/ })
  await go.dblclick()
  await expect(go).toHaveAttribute('aria-busy', 'true')
  await expect(card.getByRole('status')).toHaveText('Please wait…')
  await expect(card.getByRole('button', { name: 'Later' })).toBeDisabled()
  expect(await go.locator('svg').evaluate(sign => getComputedStyle(sign).animationName)).toBe('none')
  // the keyboard stays where it was
  await expect(go).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(light.locator('[data-pieces-said]')).toHaveText('Pressed: Go through them with me')
  await expect(go).toBeEnabled()
  await expect(go).toBeFocused()
  await card.getByRole('button', { name: 'Later' }).click()
  await expect(light.locator('[data-pieces-said]')).toHaveText('Pressed: Go through them with me, Later')
})

test('how much of the code is read: five states with five words, what was left out as a list, and one press reads once', { tag: '@development' }, async ({ page }) => {
  const light = await open(page)
  const list = light.getByRole('list', { name: 'How much of the code the agent reads' })
  await expect(list.locator('[data-code-read-kind]')).toHaveText(['Waiting', 'Reading', 'Ready', 'Partly read', 'Failed'])
  await expect(list.locator('[data-code-read-numbers]')).toHaveText(['214 of 542 files', '542 files', '50,000 of 60,000 files'])

  const partly = list.locator('[data-code-read-state="partly"]')
  await expect(partly.getByRole('listitem')).toHaveCount(0)
  await partly.getByText('What was left out: 10,217 files').press('Enter')
  await expect(partly.getByRole('listitem')).toHaveText(['10,000 more than the index has room for', '214 .rexx (unknown type)', '3 over the size limit (4 MB for source code, 512 KB for other files)'])
  await expectNoSeriousViolations(page)

  const again = list.getByRole('button', { name: 'Try again: acme/payments' })
  await again.dblclick()
  await expect(again).toHaveAttribute('aria-busy', 'true')
  await expect(light.locator('[data-pieces-said]')).toHaveText('Pressed: Try again')
  // a member sees the same states, without a button
  const member = light.getByRole('list', { name: 'For a member' })
  await expect(member.locator('[data-code-read-kind]')).toHaveCount(5)
  await expect(member.getByRole('button')).toHaveCount(0)
})

test('two cards that come in by themselves are each read out once, without their buttons', { tag: '@development' }, async ({ page }) => {
  const light = await open(page)
  await expect(light.getByRole('status')).toHaveCount(0)
  await light.locator('[data-pieces-new]').click()
  await expect(light.getByRole('status')).toHaveText(['Question: A first question came inIt came while the page was open.', 'Question: A second question came inIt came while the page was open.'])
  await expect(light.getByRole('status').getByRole('button')).toHaveCount(0)
})

test('a number is read out with what it counts', { tag: '@development' }, async ({ page }) => {
  const light = await open(page)
  await expect(light.locator('[data-pieces-counts]').getByRole('listitem').last()).toMatchAriaSnapshot('- listitem: Counts 12000 12,000 open flags 12,000 pages')
})

test('a closed tip stays closed after a reload and in another tab, and the (i) opens it again', { tag: '@development' }, async ({ page, context }) => {
  const light = await open(page)
  const tip = light.getByRole('note', { name: TIP })
  const sign = light.getByRole('button', { name: TIP })
  await expect(sign).toHaveAttribute('aria-expanded', 'true')
  await tip.getByRole('button', { name: 'Close this explanation' }).press('Enter')
  await expect(tip).toHaveCount(0)
  await expect(sign).toBeFocused()
  await expect(sign).toHaveAttribute('aria-expanded', 'false')
  await page.reload()
  await expect(sign).toBeVisible()
  await expect(tip).toHaveCount(0)

  const second = await context.newPage()
  await second.goto('/dev/pieces')
  await expect(second.locator('[data-pieces="light"]').getByRole('button', { name: TIP })).toHaveAttribute('aria-expanded', 'false')
  await sign.press('Enter')
  await expect(tip).toBeVisible()
  await expect(sign).toBeFocused()
  // the other tab follows without a reload
  await expect(second.locator('[data-pieces="light"]').getByRole('note', { name: TIP })).toBeVisible()
  await second.close()
})

test('a browser that refuses storage closes the tip for this visit, and nothing fails', { tag: '@development' }, async ({ page }) => {
  await page.addInitScript(() => {
    for (const name of ['getItem', 'setItem', 'removeItem'] as const) {
      const usual = Storage.prototype[name] as (...values: string[]) => unknown
      Storage.prototype[name] = function (this: Storage, ...values: string[]) {
        if (values[0]!.startsWith('nexgile.specs.tip.')) throw new DOMException('refused', 'SecurityError')
        return usual.apply(this, values)
      } as never
    }
  })
  const light = await open(page)
  const tip = light.getByRole('note', { name: TIP })
  await tip.getByRole('button', { name: 'Close this explanation' }).click()
  await expect(tip).toHaveCount(0)
  await light.getByRole('button', { name: TIP }).click()
  await expect(tip).toBeVisible()
})
