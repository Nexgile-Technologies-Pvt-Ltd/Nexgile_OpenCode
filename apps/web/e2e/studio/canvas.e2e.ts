/**
 * A workflow as a picture that people can read (STU-4) on the local stack:
 *
 * - The start page makes a project and lists it; a project without a workflow says so; the refund example says who approves, up to which
 *   amount, and where a person decides. The side page has the lines in the file, and the address opens the same step again.
 * - Everything with the keyboard, in the picture and in the list, and axe in the light and in the dark theme.
 * - 1, 10, 50 and 200 steps: no text leaves its box, no two boxes cross, and how long 200 steps take to draw and to move.
 * - The same package gives the same picture in another window.
 * - Long, Arabic and emoji titles, a circle, 60 branches, a kind of step that this version does not know.
 * - A phone (320 px) and a browser at 200%: the list, with the same steps and functions.
 * - Somebody saves a newer version, or deletes the project, while the page is open; a viewer; another organisation; Studio turned off.
 */
import type { Locator, Page } from '@playwright/test'
import { madeUpWorkflow } from '@nexgile/agent-picture/testing'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { example, makeProject, projectPath, workflow } from './support/projects.ts'
import { ALL_ON, closeStudio, leaveStudio, expectNoSidewaysScroll, openStudio, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const canvas = (page: Page, form: 'picture' | 'list' = 'picture') => page.locator(`[data-workflow-canvas][data-canvas-form="${form}"]`)
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const details = (page: Page, id: string) => page.locator(`[data-step-details="${id}"]`)
const steps = (page: Page) => page.locator('[data-step]').evaluateAll(cards => cards.map(card => card.getAttribute('data-step')!))
const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-step') ?? document.activeElement?.tagName)
const inView = (locator: Locator) => expect(locator).toBeInViewport({ ratio: 0.9 })
const isSeen = (locator: Locator) => locator.evaluate((one) => {
  const { left, top, height } = one.getBoundingClientRect()
  return one.contains(document.elementFromPoint(left + 20, top + height / 2))
})

/** Where each card stands in the picture, whatever the window and the size. */
const places = (page: Page) => page.locator('[data-canvas-picture] [data-step]').evaluateAll(cards => cards.map((card) => {
  const { left, top, width, height } = (card as HTMLElement).style
  return [card.getAttribute('data-step'), left, top, width, height].join(' ')
}))

/** Texts that are higher or wider than their box, or that stand outside of their card, and cards that cross each other. */
const crossings = (page: Page) => page.locator('[data-canvas-picture]').evaluate((picture) => {
  const wrong: string[] = []
  const zoom = Number(picture.getAttribute('data-zoom'))
  const rect = (element: Element) => element.getBoundingClientRect()
  const cards = [...picture.querySelectorAll('[data-step]')]
  for (const card of cards) {
    const outer = rect(card)
    for (const text of card.querySelectorAll(':scope > span:not(.sr-only)')) {
      const inner = rect(text)
      if (inner.top < outer.top || inner.bottom > outer.bottom + 0.5 || inner.left < outer.left || inner.right > outer.right + 0.5) wrong.push(`${card.getAttribute('data-step')}: "${text.textContent}" leaves its card`)
      // word for word, without what only the voice reads and what ends with "…" at the edge of its box
      const shown: DOMRect[] = []
      const words = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
      while (words.nextNode()) {
        if (words.currentNode.parentElement!.closest('.sr-only, .truncate')) continue
        const lines = document.createRange()
        lines.selectNodeContents(words.currentNode)
        shown.push(...[...lines.getClientRects()].filter(line => line.top < inner.bottom - 2 * zoom))
      }
      if (shown.some(line => line.right > outer.right + 1 || line.left < outer.left - 1)) wrong.push(`${card.getAttribute('data-step')}: a line of "${text.textContent}" is too wide`)
    }
    const texts = [...card.querySelectorAll(':scope > span:not(.sr-only)')].map(rect)
    texts.forEach((text, index) => { if (index > 0 && text.top < texts[index - 1]!.bottom - 0.5) wrong.push(`${card.getAttribute('data-step')}: two texts cross`) })
  }
  const boxes = [...cards, ...picture.querySelectorAll('[data-canvas-start]')].map(rect)
  boxes.forEach((a, first) => boxes.slice(first + 1).forEach((b) => {
    if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) wrong.push(`two cards cross at ${Math.round(a.left)}, ${Math.round(a.top)}`)
  }))
  return wrong
})

/** Both themes, one after the other; the test goes on in the light one. */
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}

test('from the start page to a new project, and from the list to the refund example, which says who decides', async ({ page, org }) => {
  await page.goto(studioPaths.home(org.slug))
  await page.locator('[data-studio-new]').click()
  const dialog = page.getByRole('dialog', { name: en('studio.projects.new') })
  await dialog.getByRole('button', { name: en('studio.projects.make') }).click()
  await expect(dialog.getByText(en('studio.projects.titleMissing'))).toBeVisible()
  await expect(dialog.getByLabel(en('studio.projects.title'))).toBeFocused()
  await expectNoSeriousViolations(page)
  await dialog.getByLabel(en('studio.projects.title')).fill('  Empty for now  ')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/studio\/projects\/[0-9a-f-]{36}$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Empty for now', exact: true })).toBeFocused()
  await expect(page.getByRole('heading', { level: 2, name: en('studio.canvas.noWorkflowTitle') })).toBeVisible()
  await expectAccessible(page)

  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.getByRole('link', { name: en('studio.project.back') }).click()
  await expect(page.locator('[data-studio-projects] a')).toHaveText(['Refund a customer', 'Empty for now'])
  await expectAccessible(page)
  await page.getByRole('link', { name: 'Refund a customer' }).click()
  await expect(page).toHaveURL(`${stack.web}${projectPath(org, project)}`)
  await expect(canvas(page)).toBeVisible()
  expect(await steps(page)).toEqual(['read-letter', 'invoice', 'decide', 'allowed', 'book', 'ask-finance', 'booked', 'refused'])
  const book = step(page, 'book')
  await expect(book).toContainText(/At most EUR\s5,000\.00 a day for each agent\./)
  await expect(book).toContainText('finance-lead has to say yes when “amount” is more than 500.')
  await expect(step(page, 'ask-finance')).toContainText('A person decides')
  await expect(step(page, 'ask-finance')).toContainText('Asks finance-lead. After 48 hours without an answer finance-head is asked too.')
  await expect(page.locator('[data-lane="branch"]')).toContainText('When “allowed” of “Is the refund allowed?” is yes')
  await expect(page.locator('[data-package-findings]')).toHaveCount(0)
  expect(await crossings(page)).toEqual([])
  await expectAccessible(page)
  await shot(page, 'refund')

  // Everything about a step, with its lines in the file; the address opens it again
  await book.click()
  await expect(details(page, 'book')).toBeVisible()
  await expect(details(page, 'book').getByRole('heading', { level: 3, name: 'Book the refund' })).toBeFocused()
  // who goes from heading to heading finds the workflow between the project and its step
  await expect(page.getByRole('heading', { level: 2, name: en('studio.canvas.workflow'), exact: true })).toHaveCount(1)
  await expect(details(page, 'book')).toContainText('After 48 hours without a decision finance-head is asked too.')
  await expect(details(page, 'book').locator('[data-step-file="workflows/refund.yaml"]')).toContainText('- id: book')
  await expect(details(page, 'book').locator('[data-step-file="ontology/actions/book-refund.yaml"]')).toContainText('key_sent_as: { header: Idempotency-Key }')
  await inView(book)
  await expectAccessible(page)
  await shot(page, 'refund-step')
  await expect(page).toHaveURL(`${stack.web}${projectPath(org, project, { workflow: 'refund', step: 'book' })}`)
  await page.reload()
  await expect(details(page, 'book')).toBeVisible()
  await inView(book)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: en('studio.canvas.closeDetails', { title: 'Book the refund' }) }).click()
  await expect(page.locator('[data-step-details]')).toHaveCount(0)
  await expect(page).toHaveURL(`${stack.web}${projectPath(org, project, { workflow: 'refund' })}`)
})

test('everything with the keyboard, in the picture and in the list', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Everything', example('everything'))
  await page.goto(projectPath(org, project, { workflow: 'everything' }))
  await expect(canvas(page)).toBeVisible()
  const order = await steps(page)

  // Tab reaches the search, the page for programs where that part is on, the switch, the sizes, and one step of the picture
  const search = page.getByRole('searchbox', { name: en('studio.canvas.search.label') })
  const reached: string[] = []
  await search.focus()
  // Firefox stops at the picture too, because it can be scrolled
  for (let press = 0; press < 16 && !(await focused(page))?.match(/^think$/); press++) {
    await page.keyboard.press('Tab')
    reached.push(await page.evaluate(() => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent!.slice(0, 20)))
  }
  if (ALL_ON) expect(en('studio.useIt.title')).toContain(reached.shift()!)
  expect(reached.slice(0, 6)).toEqual([en('studio.canvas.form.picture'), en('studio.canvas.form.list'), en('studio.canvas.size.smaller'), en('studio.canvas.size.full', { size: '100%' }), en('studio.canvas.size.larger'), en('studio.canvas.size.fit')])
  expect(await focused(page)).toBe('think')

  // Down reaches each step once, and each one comes into view
  for (const id of order.slice(1)) {
    await page.keyboard.press('ArrowDown')
    expect(await focused(page)).toBe(id)
    await inView(step(page, id))
  }
  await page.keyboard.press('Home')
  expect(await focused(page)).toBe('think')
  for (const id of ['look', 'judge', 'close']) {
    await page.keyboard.press('ArrowDown')
    expect(await focused(page)).toBe(id)
  }
  await page.keyboard.press('ArrowRight')
  expect(await focused(page)).toBe('sorry')
  await page.keyboard.press('ArrowLeft')
  expect(await focused(page)).toBe('close')

  // Enter opens the step, Escape closes it and the focus is on the step again
  await page.keyboard.press('Enter')
  await expect(details(page, 'close').getByRole('heading', { level: 3, name: 'Close' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-step-details]')).toHaveCount(0)
  await expect(step(page, 'close')).toBeFocused()

  // Plus and minus change the size, and the step stays in view
  await page.keyboard.press('-')
  await expect(page.locator('[data-zoom="0.8"]')).toBeVisible()
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await expect(page.locator('[data-zoom="1.25"]')).toBeVisible()
  await inView(step(page, 'close'))

  // With Ctrl and the wheel, what is under the pointer stays there
  const middle = async (id: string) => {
    const box = (await step(page, id).boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const from = await middle('close')
  await page.mouse.move(from.x, from.y)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -60)
  await page.mouse.wheel(0, -60)
  await page.keyboard.up('Control')
  await expect.poll(async () => Number(await page.locator('[data-zoom]').getAttribute('data-zoom'))).toBeCloseTo(1.25 * Math.exp(0.4), 2)
  const to = await middle('close')
  expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeLessThan(3)
  // The background can be dragged, and a press on it opens nothing
  const picture = page.locator('[data-canvas-picture]')
  const corner = (await picture.boundingBox())!
  const top = await picture.evaluate(box => box.scrollTop)
  await page.mouse.move(corner.x + 20, corner.y + 200)
  await page.mouse.down()
  await page.mouse.move(corner.x + 20, corner.y + 120, { steps: 4 })
  await page.mouse.up()
  expect(await picture.evaluate(box => box.scrollTop) - top).toBe(80)
  await expect(page.locator('[data-step-details]')).toHaveCount(0)

  // The search counts, goes through what it finds, and opens it
  await search.fill('shop-head')
  const count = page.locator('[data-search-count]')
  await expect(count).toHaveText('1 of 1')
  await search.fill('look')
  await expect(count).toHaveText(/^1 of [5-9]$/)
  await page.keyboard.press('Enter')
  await expect(count).toHaveText(/^2 of/)
  await page.keyboard.press('Shift+Enter')
  await expect(count).toHaveText(/^1 of/)
  await expect(search).toBeFocused()
  await page.getByRole('button', { name: en('studio.canvas.search.open') }).click()
  await expect(details(page, 'look')).toBeVisible()
  await expectAccessible(page)
  await search.fill('nothing has this')
  await expect(count).toHaveText(en('studio.canvas.search.none'))
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(details(page, 'look')).toBeVisible()

  // The list: the same steps, one after the other with Tab, and the details below the step
  await page.getByRole('button', { name: en('studio.canvas.form.list'), exact: true }).click()
  await expect(canvas(page, 'list')).toBeVisible()
  expect(await steps(page)).toEqual(order)
  await expect(details(page, 'look')).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(step(page, 'look')).toBeFocused()
  // Who may change the workflow finds the place for a new step between them
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-insert="after:look"]')).toBeFocused()
  await page.keyboard.press('Tab')
  expect(await focused(page)).toBe('judge')
  await page.keyboard.press('Enter')
  await expect(details(page, 'judge')).toBeVisible()
  await expect(step(page, 'judge')).toBeFocused()
  await expect(step(page, 'judge')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-step-details]')).toHaveCount(0)
  await search.fill('Failed')
  await inView(step(page, 'failed'))
  // Whoever goes on with the keyboard right after the last letter keeps sight of the step that they are on
  await search.fill('Fail')
  await step(page, order[0]!).focus()
  await holds(() => isSeen(step(page, order[0]!)), true, 600, 'whether the step with the focus can be seen')
  // The choice is kept in this browser
  await page.reload()
  await expect(canvas(page, 'list')).toBeVisible()
})

test('1, 10, 50 and 200 steps: nothing crosses, 200 are drawn in under a second and move smoothly, and the picture is the same in another window', async ({ page, org, browser, browserName, signInAs }) => {
  const sizes = [1, 10, 50, 200]
  const project = await makeProject(page.request, org, 'Made up', sizes.map(count => workflow(`made-${count}`, `Made up, ${count} steps`, { steps: madeUpWorkflow(count, 3).steps })))
  await page.goto(projectPath(org, project, { workflow: 'made-1' }))
  await expect(canvas(page)).toBeVisible()
  const drawn: Record<number, number> = {}
  const pictures: Record<number, string[]> = {}
  // With the machine to itself (support/alone.ts): beside another worker's test WebKit took a third longer than it may
  const { value: frames } = await alone(async () => {
    for (const count of sizes) {
      const [ms, cards] = await page.evaluate(count => new Promise<[number, number]>((done) => {
        const select = document.querySelector<HTMLSelectElement>('[data-choose-workflow]')!
        select.value = `made-${count}`
        const from = performance.now()
        select.dispatchEvent(new Event('change', { bubbles: true }))
        // After the next frame everything is on the screen
        requestAnimationFrame(() => setTimeout(() => done([performance.now() - from, document.querySelectorAll('[data-step]').length])))
      }), count)
      expect(cards).toBe(count)
      drawn[count] = Math.round(ms)
      expect(await crossings(page), `${count} steps`).toEqual([])
      pictures[count] = await places(page)
    }
    return page.locator('[data-canvas-picture]').evaluate(box => new Promise<number[]>((done) => {
      const times: number[] = []
      let last = performance.now()
      const next = () => {
        const now = performance.now()
        times.push(now - last)
        last = now
        box.scrollBy(15, 60)
        if (times.length < 121) requestAnimationFrame(next)
        else done(times.slice(1).sort((a, b) => a - b))
      }
      requestAnimationFrame(next)
    }))
  })
  const moved = { median: frames[60]!, slow: frames[113]!, slowest: frames[119]! }
  // Who asked the browser for larger letters gets a larger picture, and nothing crosses in it either
  const width = () => step(page, 's1').first().evaluate(card => card.getBoundingClientRect().width)
  const usual = await width()
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
  expect(await width()).toBeCloseTo(usual * 1.5, 0)
  expect(await crossings(page), 'with larger letters').toEqual([])
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  test.info().annotations.push({ type: 'measured', description: `drawn after ms: ${JSON.stringify(drawn)}; ms for a frame while it moves: ${JSON.stringify(moved)}` })
  console.log(`[canvas] drawn after ms: ${JSON.stringify(drawn)}; ms for a frame while it moves: ${JSON.stringify(moved)}`)
  expect(drawn[200]).toBeLessThan(1000)
  // Playwright's WebKit draws without a graphics card: 73 ms on the same machine that needs 17 in Firefox. That says nothing about Safari
  expect(moved.median).toBeLessThan(browserName === 'webkit' ? 150 : 34)
  await shot(page, 'made-200')
  await page.locator('[data-zoom-fit]').click()
  await shot(page, 'made-200-whole')
  await expectNoSeriousViolations(page)

  const context = await browser.newContext({ viewport: { width: 900, height: 600 }, locale: 'de-DE', colorScheme: 'dark' })
  try {
    const other = await context.newPage()
    await signInAs(other, 'owner@acme.test', projectPath(org, project, { workflow: 'made-200' }))
    for (const count of [200, 50]) {
      await other.goto(projectPath(org, project, { workflow: `made-${count}` }))
      await expect(canvas(other)).toBeVisible()
      expect(await places(other)).toEqual(pictures[count]!)
    }
  } finally {
    await context.close()
  }
})

const look = (id: string, more: object = {}) => ({ id, title: id, kind: 'read', read: 'x', ...more })
const ODD = [
  workflow('titles', 'Titles', {
    steps: [
      look('long', { title: 'Compare the delivery with the order and the '.repeat(5).slice(0, 200) }), look('word', { title: 'W'.repeat(200) }),
      look('arabic', { title: 'مراجعة الفاتورة قبل إرسالها إلى قسم المالية' }), look('emoji', { title: '🧾 Check the invoice 👩‍💻 with the 🏬' }), look('last'),
    ],
  }),
  workflow('circle', 'A circle', { steps: [look('a'), look('b', { after: ['a', 'd'] }), look('c', { after: ['b'] }), look('d', { after: ['c'] }), look('e', { after: ['a'] })] }),
  workflow('sixty', 'Sixty branches', { steps: [{ id: 'which', title: 'Which country?', kind: 'choose', branches: Array.from({ length: 60 }, (_, index) => ({ id: `b${index}`, title: `Country ${index + 1}`, when: `\${input.country} == "C${index}"`, steps: [look(`s${index}`)] })) }, look('after')] }),
  workflow('newer', 'From a newer version', { steps: [look('a'), { id: 'dream', title: 'Dream about it', kind: 'dream', about: 'sheep', steps: [look('inside')] }, look('b')] }),
]

test('long, Arabic and emoji titles, a circle, 60 branches, and a kind of step that this version does not know', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Odd ones', ODD)
  const open = async (id: string) => {
    await page.goto(projectPath(org, project, { workflow: id }))
    await expect(page.locator(`[data-workflow-canvas="${id}"]`)).toBeVisible()
    expect(await crossings(page), id).toEqual([])
    await expectAccessible(page)
    await shot(page, `odd-${id}`)
  }
  await open('titles')
  await expect(step(page, 'long')).toContainText('Compare the delivery with the order and the Compare')
  expect(await step(page, 'arabic').locator('span[dir="auto"]').first().evaluate(title => getComputedStyle(title).direction)).toBe('rtl')
  await step(page, 'word').click()
  await expect(details(page, 'word').getByRole('heading', { level: 3 })).toHaveText('W'.repeat(200))
  expect(await page.locator('[data-canvas-aside]').evaluate(aside => aside.scrollWidth <= aside.clientWidth)).toBe(true)

  await open('circle')
  for (const id of ['b', 'c', 'd']) await expect(step(page, id)).toContainText('These steps wait for each other, so none of them can begin: b, c, d.')
  await expect(step(page, 'e')).not.toContainText('wait for each other')
  await expect(page.locator('[data-line="circle"]')).toHaveCount(3)

  await open('sixty')
  await expect(page.locator('[data-lane="branch"]')).toHaveCount(60)
  await page.getByRole('searchbox').fill('s59')
  await inView(step(page, 's59'))

  await open('newer')
  await expect(step(page, 'dream')).toContainText(en('studio.canvas.kind.unknown', { kind: 'dream' }))
  expect(await steps(page)).toEqual(['a', 'dream', 'inside', 'b'])
  await step(page, 'dream').click()
  await expect(details(page, 'dream')).toContainText('about: sheep')

  // What the check says: folded in, and an entry leads to its step
  const findings = page.locator('[data-package-findings]')
  await findings.locator('summary').click()
  await expect(findings).toContainText(/workflows\/newer\.yaml, line \d+/)
  await page.keyboard.press('Escape')
  await findings.locator('[data-finding-step="dream"]').first().click()
  await expect(details(page, 'dream')).toBeVisible()
  await expect(step(page, 'dream').locator('[data-fact="finding"]')).toBeVisible()
})

test('a phone and a browser at 200%: the list with the same steps, words and side pages, and the picture for who wants it', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  await page.goto(projectPath(org, project))
  await expect(canvas(page)).toBeVisible()
  const wide = await steps(page)
  // 1280 px at 200% are 640 px for the page
  for (const [name, width, height] of [['zoom-200', 640, 360], ['phone-320', 320, 640]] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(projectPath(org, project))
    await expect(canvas(page, 'list')).toBeVisible()
    expect(await steps(page)).toEqual(wide)
    await expectNoSidewaysScroll(page, `the list at ${width} px`)
    await expectAccessible(page)
    // The first step that is found comes into view, although Safari goes back to the field after each letter. So does the next one with Enter
    const search = page.getByRole('searchbox')
    await search.pressSequentially('finance-lead')
    await inView(step(page, 'book').locator('span').first())
    await search.fill('')
    await search.fill('finance-lead')
    await page.keyboard.press('Enter')
    await inView(step(page, 'ask-finance').locator('span').first())
    await step(page, 'book').click()
    await expect(details(page, 'book')).toContainText('It cannot be taken back.')
    await expectNoSidewaysScroll(page, `a step at ${width} px`)
    await expectAccessible(page)
    await shot(page, name)
    await page.getByRole('button', { name: en('studio.canvas.form.picture'), exact: true }).click()
    await expect(canvas(page)).toBeVisible()
    await expectNoSidewaysScroll(page, `the picture at ${width} px`)
    await expect(details(page, 'book')).toBeVisible()
    await expectAccessible(page)
    await shot(page, `${name}-picture`)
  }
  // The choice on a phone is not one for a wide window
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(canvas(page)).toBeVisible()
})

test('a newer version while the page is open, a deleted project that comes back, a viewer, another organisation, and Studio turned off', async ({ page, org, addMember, browser, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  const client = platformClient(page.request)
  const project = await makeProject(page.request, org, 'Refund a customer', example('refund'))
  const params = { orgId: org.id, projectId: project.id }
  const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.goto(projectPath(org, project, { step: 'book' }))
  await expect(details(page, 'book')).toBeVisible()

  const file = example('refund').find(({ path }) => path === 'ontology/actions/book-refund.yaml')!
  await client.call('studio.versions.save', { params, body: { base: 1, message: 'A smaller limit', files: [{ path: file.path, content: file.content.replace('"5000.00"', '"250.00"') }] } })
  await comeBack()
  await expect(page.locator('[data-project-version="2"]')).toBeVisible()
  await expect(step(page, 'book')).toContainText(/At most EUR\s250\.00 a day/)
  await expect(details(page, 'book')).toBeVisible()

  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  try {
    const theirs = await context.newPage()
    await signInAs(theirs, 'viewer@acme.test', projectPath(org, project))
    await expect(canvas(theirs)).toBeVisible()
    await client.call('studio.projects.delete', { params })
    await theirs.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(theirs.locator('[data-project-deleted]')).toBeVisible()
    await expect(theirs.getByRole('button', { name: en('studio.project.deleted.bringBack') })).toHaveCount(0)
  } finally {
    await context.close()
  }
  await comeBack()
  await expect(page.getByRole('heading', { level: 1, name: en('studio.project.deleted.title') })).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.getByRole('button', { name: en('studio.project.deleted.bringBack') }).click()
  await expect(canvas(page)).toBeVisible()
  // how far it is stands there again too
  await expect(page.locator('[data-project-progress]')).toContainText('rules checked')
  await expect(details(page, 'book')).toBeVisible()

  const outside = await signedInRequestContext('owner@globex.test')
  try {
    expect((await outside.request.get(`${stack.web}/api/v1/orgs/${org.id}/studio/projects/${project.id}`)).status()).toBe(404)
  } finally {
    await outside.request.dispose()
  }
  await page.goto(projectPath(org, { id: '00000000-0000-4000-8000-000000000000' }))
  await expect(page.getByText(en('web.shell.notFound.description'))).toBeVisible()
  await page.goto(`${projectPath(org, project)}/nothing`)
  await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()

  await page.goto(projectPath(org, project))
  await expect(canvas(page)).toBeVisible()
  await closeStudio(page.request, org)
  await comeBack()
  await expect(page.locator('[data-feature-flag="studio.enabled"]')).toBeVisible()
})
