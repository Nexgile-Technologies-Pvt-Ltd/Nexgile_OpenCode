/**
 * Pulling a step to another place (#1506) on the local stack, with a mouse and with a finger. What counts is the file: it is the one that
 * "Move to…" makes, or the one of before.
 */
import type { CDPSession, Locator, Page } from '@playwright/test'
import { alone } from '../support/alone.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { holds, steady } from '../support/waits.ts'
import { colleagueSaves } from './support/code.ts'
import { example, makeProject, projectPath, workflow } from './support/projects.ts'
import { leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const FLOW = 'workflows/refund.yaml'
const ORDER = ['read-letter', 'invoice', 'decide', 'allowed', 'book', 'ask-finance', 'booked', 'refused']
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
const step = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const steps = (page: Page) => page.locator('[data-step]').evaluateAll(cards => cards.map(card => card.getAttribute('data-step')!))
/** The line at a place, by the keys of its lane and of the step before it. */
const mark = (page: Page, lane: string, after = '') => page.locator(`[data-pull-mark="${after} ${lane}"]`)
const looks = (page: Page) => page.locator('[data-pull-mark]').evaluateAll(marks => marks.map(one => one.getAttribute('data-pull-look')))
const held = (page: Page) => page.locator('[data-held-step]')
const words = (page: Page) => page.locator('[data-held-words]')
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const versionIs = (page: Page, version: number) => expect(page.locator('[data-project-version]')).toHaveAttribute('data-project-version', String(version))

async function flowOf(page: Page, org: StudioOrg, project: { id: string }): Promise<{ version: number; text: string }> {
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await platformClient(page.request).call('studio.projects.get', { params })
  const { files } = await platformClient(page.request).call('studio.versions.package', { params: { ...params, version } })
  return { version, text: files.find(({ path }) => path.startsWith('workflows/'))!.content }
}
const middleOf = async (locator: Locator) => {
  const { x, y, width, height } = (await locator.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}
/** Presses the mouse on a step and moves it a little, so that it is held. */
async function take(page: Page, id: string): Promise<void> {
  await step(page, id).scrollIntoViewIfNeeded()
  const from = await middleOf(step(page, id))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 8, from.y + 6, { steps: 2 })
  await expect(held(page)).toBeVisible()
}
/** Holds the step over a place. When the place is out of sight, the step waits at the edge until the view has scrolled there and stands still. */
async function over(page: Page, line: Locator): Promise<void> {
  const view = (await page.locator('[data-canvas-picture], [data-canvas-list]').boundingBox())!
  await expect(async () => {
    const { x, y } = await middleOf(line)
    await page.mouse.move(x, Math.min(Math.max(y, view.y + 2), view.y + view.height - 2), { steps: 4 })
    await expect(line).toHaveAttribute('data-pull-look', /^(over|refused)$/, { timeout: 200 })
    expect(Math.abs((await middleOf(line)).y - y)).toBeLessThan(1)
    expect(y).toBeGreaterThan(view.y)
    expect(y).toBeLessThan(view.y + view.height)
  }).toPass({ timeout: 15_000 })
}
async function openRefund(page: Page, org: StudioOrg, title = 'Refund a customer') {
  const project = await makeProject(page.request, org, title, example('refund'))
  await page.goto(projectPath(org, project, { workflow: 'refund' }))
  await expect(step(page, 'book')).toBeVisible()
  return project
}

test('a step that is pulled stands where "Move to…" would put it, byte for byte, as one change with one undo', async ({ page, org }) => {
  const pulled = await openRefund(page, org)
  const before = await flowOf(page, org, pulled)

  // Only what takes the step has a light. The step itself opens nothing
  await take(page, 'read-letter')
  await expect.poll(async () => (await looks(page)).filter(look => look === 'waits')).toEqual([])
  expect((await looks(page)).filter(look => look === 'free').length).toBe(1)
  await over(page, mark(page, 'steps', 'steps.1'))
  await expect(mark(page, 'steps', 'steps.1')).toHaveAttribute('data-pull-look', 'over')
  await expect(words(page)).toHaveText(en('studio.edit.place.after', { title: 'Look at the invoice' }))
  await shot(page, 'over')
  await expectNoSeriousViolations(page)
  await page.mouse.up()
  await expect(held(page)).toHaveCount(0)
  await expect.poll(() => steps(page)).toEqual(['invoice', 'read-letter', ...ORDER.slice(2)])
  await isSaved(page)
  await versionIs(page, 2)
  await expect(page.locator('[data-step-form]')).toHaveCount(0)
  expect(await looks(page)).toEqual([])
  const after = await flowOf(page, org, pulled)

  // The same with the dialog in another project
  const other = await openRefund(page, org, 'The same with the dialog')
  await step(page, 'read-letter').click()
  await page.locator('[data-step-do="moveTo"]').click()
  const dialog = page.getByRole('dialog', { name: en('studio.edit.move.title', { title: 'Read the letter' }) })
  await dialog.getByRole('combobox').selectOption('after:invoice')
  await dialog.getByRole('button', { name: en('studio.edit.move.go') }).click()
  await isSaved(page)
  await versionIs(page, 2)
  expect((await flowOf(page, org, other)).text).toBe(after.text)
  expect(after.text).not.toBe(before.text)

  await page.goto(projectPath(org, pulled, { workflow: 'refund' }))
  await take(page, 'read-letter')
  await over(page, mark(page, 'steps'))
  await page.mouse.up()
  await expect.poll(() => steps(page)).toEqual(ORDER)
  await isSaved(page)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => steps(page)).toEqual(['invoice', 'read-letter', ...ORDER.slice(2)])
  await isSaved(page)
  expect((await flowOf(page, org, pulled)).text).toBe(after.text)
})

test('a place that refuses the step says why, and letting go there, outside, or with Escape changes nothing', async ({ page, org }) => {
  const project = await openRefund(page, org)

  // Before the step whose result it uses
  await take(page, 'decide')
  await over(page, mark(page, 'steps', 'steps.0'))
  await expect(mark(page, 'steps', 'steps.0')).toHaveAttribute('data-pull-look', 'refused')
  await expect(words(page)).toHaveText(/^"Is the refund allowed\?" uses the result of "Look at the invoice", which would not be finished at that place\./)
  await shot(page, 'refused')
  await page.mouse.up()
  await expect(held(page)).toHaveCount(0)

  // Into itself
  await take(page, 'allowed')
  await over(page, mark(page, 'steps.3.branches.0.steps'))
  await expect(words(page)).toHaveText(/cannot stand inside itself\.$/)
  await page.mouse.up()

  // Outside of the picture there is no place
  await take(page, 'read-letter')
  await over(page, mark(page, 'steps', 'steps.1'))
  await expect(held(page)).toHaveAttribute('data-held-over', 'free')
  const button = await middleOf(page.locator('[data-parts-open]'))
  await page.mouse.move(button.x, button.y, { steps: 4 })
  await expect(words(page)).toHaveText(en('studio.edit.pull.hint'))
  await page.mouse.up()
  await expect(held(page)).toHaveCount(0)
  await expect(page.locator('[data-parts-open]')).toBeVisible()

  // Escape takes back the pull, and not the page at the side
  await step(page, 'invoice').click()
  await expect(page.locator('[data-step-form][data-step-details="invoice"]')).toBeVisible()
  await take(page, 'read-letter')
  await over(page, mark(page, 'steps', 'steps.1'))
  await expect(held(page)).toHaveAttribute('data-held-over', 'free')
  await page.keyboard.press('Escape')
  await expect(held(page)).toHaveCount(0)
  await page.mouse.up()
  await expect(page.locator('[data-step-form][data-step-details="invoice"]')).toBeVisible()
  // and with nothing in the hand it closes the page, as before
  await step(page, 'invoice').focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-step-form]')).toHaveCount(0)

  expect(await steps(page)).toEqual(ORDER)
  expect((await flowOf(page, org, project)).version).toBe(1)
  // A press without a pull opens the step, also when the hand shakes a little
  // in the middle of the picture: with every part on there is a row of buttons at its foot
  await step(page, 'decide').evaluate((it) => it.scrollIntoView({ block: 'center' }))
  const { x, y } = await middleOf(step(page, 'decide'))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 2, y + 2)
  await page.mouse.up()
  await expect(page.locator('[data-step-form][data-step-details="decide"]')).toBeVisible()
})

test('into a branch and out of it, in the picture and in the list, and into a lane that is empty', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Waits', [workflow('waits', 'Waits', { steps: [
    ...['one', 'two'].map(id => ({ id, title: `Wait ${id}`, kind: 'wait', for: '1h' })),
    { id: 'both', title: 'Both', kind: 'parallel', branches: [{ id: 'left', title: 'Left', steps: [{ id: 'three', title: 'Wait three', kind: 'wait', for: '1h' }] }, { id: 'right', title: 'Right', steps: [] }] },
  ] })])
  await page.goto(projectPath(org, project, { workflow: 'waits' }))
  await expect(step(page, 'three')).toBeVisible()
  // First in a branch: the picture has no "+" there
  await take(page, 'one')
  await over(page, mark(page, 'steps.2.branches.0.steps'))
  await expect(held(page)).toHaveAttribute('data-held-over', 'free')
  await page.mouse.up()
  await expect.poll(() => steps(page)).toEqual(['two', 'both', 'one', 'three'])
  // Now "both" is the second one, and the right branch has nothing in it
  await take(page, 'three')
  await over(page, mark(page, 'steps.1.branches.1.steps'))
  await page.mouse.up()
  await expect(step(page, 'three')).toHaveAttribute('data-step-key', 'steps.1.branches.1.steps.0')

  await page.locator('[data-choose-form="list"]').click()
  await expect(page.locator('[data-canvas-list]')).toBeVisible()
  await take(page, 'three')
  await expect.poll(async () => (await looks(page)).filter(look => look === 'waits')).toEqual([])
  await over(page, mark(page, 'steps'))
  await expect(words(page)).toHaveText(en('studio.edit.place.first'))
  await expect(step(page, 'three')).toHaveAttribute('data-in-hand', 'true')
  await shot(page, 'list')
  await expectNoSeriousViolations(page)
  await page.mouse.up()
  await expect.poll(() => steps(page)).toEqual(['three', 'two', 'both', 'one'])
  await isSaved(page)
  await versionIs(page, 4)
})

test('with a finger: a long press holds the step, and a finger that moves at once scrolls as before', async ({ page, org, browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium takes a finger from a test that scrolls the page by itself')
  const project = await openRefund(page, org)
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true, baseURL: test.info().project.use.baseURL })
  const hand = await phone.newPage()
  await hand.goto(projectPath(org, project, { workflow: 'refund' }))
  await expect(step(hand, 'invoice')).toBeVisible()
  const touch = await phone.newCDPSession(hand)
  const send = (session: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => session.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
  const top = () => step(hand, 'read-letter').evaluate(card => card.getBoundingClientRect().top)

  await step(hand, 'invoice').scrollIntoViewIfNeeded()
  const start = await middleOf(step(hand, 'invoice'))
  const first = await top()
  await send(touch, 'touchStart', start)
  for (let by = 10; by <= 120; by += 10) await send(touch, 'touchMove', { x: start.x, y: start.y - by })
  await send(touch, 'touchEnd')
  await expect.poll(top).toBeLessThan(first - 60)
  expect(await looks(hand)).toEqual([])

  await step(hand, 'read-letter').scrollIntoViewIfNeeded()
  // The first finger gave the page a push, and it rolls on for a moment. A touch meanwhile belongs to that scroll, and a browser lets no page
  // keep it: the step would leave the hand with the first move
  await steady(top, 200)
  const from = await middleOf(step(hand, 'read-letter'))
  await send(touch, 'touchStart', from)
  await expect(held(hand)).toBeVisible()
  const still = await top()
  const to = await middleOf(mark(hand, 'steps', 'steps.1'))
  for (let part = 1; part <= 8; part++) await send(touch, 'touchMove', { x: from.x, y: from.y + ((to.y - from.y) * part) / 8 })
  await expect(held(hand)).toHaveAttribute('data-held-over', 'free')
  expect(Math.abs(await top() - still)).toBeLessThan(120)
  await shot(hand, 'finger')
  await send(touch, 'touchEnd')
  await expect.poll(() => steps(hand)).toEqual(['invoice', 'read-letter', ...ORDER.slice(2)])
  await isSaved(hand)
  await expect(hand.locator('[data-step-form]')).toHaveCount(0)
  await phone.close()
})

test('with a finger: a press on a list that still rolls takes no step in the hand, and the next one on a list that stands still does', async ({ page, org, browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium takes a finger from a test that scrolls the page by itself')
  const project = await makeProject(page.request, org, 'Many', [workflow('many', 'Many', { steps: Array.from({ length: 60 }, (_, n) => ({ id: `s${n}`, title: `Wait ${n}`, kind: 'wait', for: '1h' })) })])
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true, baseURL: test.info().project.use.baseURL! })
  const hand = await phone.newPage()
  await hand.goto(projectPath(org, project, { workflow: 'many' }))
  await expect(step(hand, 's0')).toBeVisible()
  // What the last touch met, and whether the browser would let the page keep it
  await hand.evaluate(() => {
    window.addEventListener('touchstart', (event) => {
      const met = (event.target as Element).closest('[data-step]') ? 'step' : 'no step'
      document.documentElement.dataset.lastTouch = `${met}, ${event.cancelable ? 'may keep' : 'may not keep'}`
    }, { capture: true, passive: false })
  })
  const lastTouch = () => hand.evaluate(() => document.documentElement.dataset.lastTouch)
  const touch = await phone.newCDPSession(hand)
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: { x: number; y: number }) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] })
  const top = () => step(hand, 's0').evaluate(card => card.getBoundingClientRect().top)
  /** The middle of a step that is in the middle of the window. */
  const near = () => hand.evaluate(() => {
    const at = innerHeight / 2
    const boxes = [...document.querySelectorAll('[data-step]')].map(card => card.getBoundingClientRect())
    const { left, width, top: from, height } = boxes.sort((a, b) => Math.abs(a.top + a.height / 2 - at) - Math.abs(b.top + b.height / 2 - at))[0]!
    return { x: left + width / 2, y: from + height / 2 }
  })

  await step(hand, 's3').scrollIntoViewIfNeeded()
  // The push, and the next touch while the list rolls on. Three times, because now and then the browser takes the finger away before it is held
  for (let time = 1; time <= 3; time++) {
    await expect(async () => {
      const start = await near()
      await send('touchStart', start)
      for (let by = 15; by <= 180; by += 15) await send('touchMove', { x: start.x, y: start.y - by })
      await send('touchEnd')
      await send('touchStart', await near())
      const caught = await lastTouch()
      if (caught !== 'step, may not keep') await send('touchEnd')
      expect(caught).toBe('step, may not keep')
    }).toPass({ timeout: 15_000 })
    await holds(() => held(hand).count(), 0, 800, 'the steps in the hand')
    await send('touchEnd')
  }
  await steady(top, 200)

  const from = await near()
  await send('touchStart', from)
  expect(await lastTouch()).toBe('step, may keep')
  await expect(held(hand)).toBeVisible()
  for (let by = 5; by <= 60; by += 5) await send('touchMove', { x: from.x, y: from.y + by })
  await holds(() => held(hand).count(), 1, 300, 'the steps in the hand')
  await hand.keyboard.press('Escape')
  await expect(held(hand)).toHaveCount(0)
  await send('touchEnd')
  await phone.close()
})

test('200 steps: the picture scrolls at its edge while a step is held, and stays smooth', async ({ page, org, browserName }) => {
  const project = await makeProject(page.request, org, 'Many', [workflow('many', 'Many', { steps: Array.from({ length: 200 }, (_, n) => ({ id: `s${n}`, title: `Wait ${n}`, kind: 'wait', for: '1h' })) })])
  await page.goto(projectPath(org, project, { workflow: 'many' }))
  await expect(step(page, 's0')).toBeVisible()
  // With the machine to itself (support/alone.ts): beside another worker's test one frame took Firefox and WebKit up to twice as long
  const { value: frames } = await alone(async () => {
    await take(page, 's0')
    const picture = (await page.locator('[data-canvas-picture]').boundingBox())!
    await page.mouse.move(picture.x + picture.width / 2, picture.y + picture.height - 4, { steps: 5 })
    return page.evaluate(() => new Promise<number[]>((done) => {
      const all: number[] = []
      let last = performance.now()
      const next = (at: number) => {
        all.push(at - last)
        last = at
        if (all.length < 180) requestAnimationFrame(next)
        else done(all.slice(1))
      }
      requestAnimationFrame(next)
    }))
  })
  const sorted = [...frames].sort((a, b) => a - b)
  const [middle, late] = [sorted[Math.floor(sorted.length / 2)]!, sorted[Math.floor(sorted.length * 0.95)]!]
  console.log(`200 steps while one is held and the picture scrolls: ${middle.toFixed(1)} ms a frame in the middle, ${late.toFixed(1)} ms for 95 of 100, ${sorted.at(-1)!.toFixed(1)} ms at most`)
  // Playwright's WebKit draws without a graphics card: there scrolling this picture takes 25 ms a frame with nothing in the hand, and the
  // shadow of the held step 10 more. So the slowest frames say nothing about Safari
  expect(browserName === 'webkit' ? middle : late).toBeLessThan(50)
  await expect(step(page, 's199')).toBeInViewport({ timeout: 60_000 })
  // At the end of the picture it stands still
  await expect.poll(() => page.locator('[data-canvas-picture]').evaluate(box => Math.abs(box.scrollTop + box.clientHeight - box.scrollHeight))).toBeLessThanOrEqual(2)
  await over(page, mark(page, 'steps', 'steps.199'))
  await expect(words(page)).toHaveText(en('studio.edit.place.after', { title: 'Wait 199' }))
  await page.mouse.up()
  await expect.poll(async () => (await steps(page)).at(-1)).toBe('s0')
  await isSaved(page)
})

test('somebody else changes the workflow while a step is held: a new place counts, and a step that is gone is said', async ({ page, org }) => {
  const project = await openRefund(page, org)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const { text } = await flowOf(page, org, project)
  await take(page, 'read-letter')
  await over(page, mark(page, 'steps', 'steps.1'))
  await expect(held(page)).toHaveAttribute('data-held-over', 'free')
  // Another title: the step stays in the hand
  await colleagueSaves(page, org, project, 1, [{ path: FLOW, content: text.replace('title: Look at the invoice', 'title: Find the invoice') }])
  await expect(words(page)).toHaveText(en('studio.edit.place.after', { title: 'Find the invoice' }))
  await expect(held(page)).toHaveAttribute('data-held-over', 'free')

  // The step itself
  const now = (await flowOf(page, org, project)).text
  const without = now.replace(/ {2}- id: read-letter\n[\s\S]*?(?= {2}- id: invoice\n)/, '')
  expect(without).not.toBe(now)
  await colleagueSaves(page, org, project, 2, [{ path: FLOW, content: without }])
  await expect(page.locator('[data-gone]')).toContainText(en('studio.edit.gone', { title: 'Read the letter' }))
  await expect(held(page)).toHaveCount(0)
  await page.mouse.up()
  expect(await steps(page)).toEqual(ORDER.slice(1))
  expect((await flowOf(page, org, project)).version).toBe(3)
  // The next one can be pulled as always. The check says a moment later what is missing now, in a line above the picture that moves the steps down
  await expect(page.locator('[data-package-findings]')).toBeVisible()
  await take(page, 'invoice')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  expect(errors).toEqual([])
})
