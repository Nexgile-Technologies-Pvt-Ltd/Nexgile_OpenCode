/**
 * A finger on the pages where things are moved, on a phone and on a computer with a touch screen (which says "mouse" to the page):
 *
 * - The board, the roadmap with its list of what has no dates, Scope and the desk of Feedback: a finger that moves at once scrolls, also over a
 *   card or a bar, and changes nothing. One that rests takes it, and it lands where it is let go.
 * - What waits for the mouse to be over it shows as soon as a finger is there, and a press on something that was not seen does nothing.
 *
 * The touches are the browser's own, so it decides itself what scrolls: only Chromium takes them from a test.
 */
import type { Browser, BrowserContext, Page } from '@playwright/test'
import type { WorkItemDetail } from '@nexgile/platform-client'
import { Finger, middleOf } from '../support/finger.ts'
import { localStack, NEEDS_LOCAL_STACK } from '../support/notifications.ts'
import { holds } from '../support/waits.ts'
import { editorContent, editorSpec, openDocument, seedDocument, selectText } from './support/spec-editor.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.skip(({ browserName }) => browserName !== 'chromium', 'only Chromium takes the touches of a finger from a test')

const DEVICES = {
  'a phone': { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  'a computer with a touch screen': { viewport: { width: 1366, height: 768 } },
} as const
type Device = keyof typeof DEVICES

const today = (days = 0) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

/** The owner of the team at another device. */
async function handOf(browser: Browser, team: SpecsTeam, device: Device): Promise<{ context: BrowserContext; page: Page; finger: Finger }> {
  const context = await browser.newContext({ ...DEVICES[device], storageState: await team.owner.page.context().storageState() })
  const page = await context.newPage()
  return { context, page, finger: await Finger.on(page) }
}

const itemOf = (team: SpecsTeam, key: string): Promise<WorkItemDetail> => clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key }, query: {} })

/** What the page sent to change something. */
function changesOf(page: Page): string[] {
  const sent: string[] = []
  page.on('request', (one) => { if (one.method() !== 'GET' && /\/(work-items|scope|feedback)\b/.test(one.url())) sent.push(`${one.method()} ${new URL(one.url()).pathname}`) })
  return sent
}

/** The card of "Ready" that is closest to the middle of the window. */
const inSight = (page: Page): Promise<string> =>
  page.locator('[data-column-cards="ready"] [data-board-card]').evaluateAll((all) => {
    const from = (one: Element) => { const { top, bottom } = one.getBoundingClientRect(); return Math.abs((top + bottom) / 2 - window.innerHeight / 2) }
    return all.sort((a, b) => from(a) - from(b))[0]!.getAttribute('data-board-card')!
  })

for (const device of Object.keys(DEVICES) as Device[]) {
  test(`on ${device} a finger scrolls the board and the roadmap, and takes a card or a bar when it rests on it`, async ({ browser, specsTeam }) => {
    test.setTimeout(240_000)
    const team = await specsTeam(browser, [])
    const project = await createProject(team, { name: 'Fingers', key: 'FI' })
    const params = { orgId: team.orgId, projectId: project.id }
    for (let n = 1; n <= 16; n++) {
      await clientOf(team).call('specs.workItems.create', { params, body: { title: `Card ${n}`, status: 'ready', ...(n <= 4 ? { startDate: today(n - 3), dueDate: today(n + 6) } : {}) } })
    }
    const base = specsPaths.project(team.orgSlug, 'FI')
    const { context, page, finger } = await handOf(browser, team, device)
    try {
      const sent = changesOf(page)

      await test.step('the board', async () => {
        const card = (key: string) => page.locator(`[data-board-card="${key}"]`)
        const region = page.locator('[data-board-region]')
        await openShown(page, {}, `${base}/items/board`, card('FI-1'))
        await card('FI-1').scrollIntoViewIfNeeded()
        const isMoved = () => region.evaluate((one) => {
          let sum = 0
          for (let e: Element | null = one; e; e = e.parentElement) sum += e.scrollTop
          return sum + [...one.querySelectorAll('*')].reduce((all, e) => all + e.scrollTop, 0)
        })
        const before = await isMoved()
        const at = await middleOf(card('FI-3'))
        await finger.swipe(at, { x: at.x, y: at.y - 220 })
        await expect.poll(isMoved, 'the page follows the finger').toBeGreaterThan(before + 100)
        await expect(page.locator('[data-drag-overlay]')).toHaveCount(0)

        const left = await region.evaluate((one) => one.scrollLeft)
        const isWide = await region.evaluate((one) => one.scrollWidth > one.clientWidth + 100)
        const next = await middleOf(card(await inSight(page)))
        await finger.swipe({ x: next.x + 60, y: next.y }, { x: next.x - 120, y: next.y })
        if (isWide) await expect.poll(() => region.evaluate((one) => one.scrollLeft), 'and sideways').toBeGreaterThan(left + 60)
        expect(sent, 'nothing is changed by scrolling').toEqual([])
        expect(new URL(page.url()).pathname).toBe(`${base}/items/board`)

        // Into the column before
        await region.evaluate((one) => {
          const [before, column] = [one.querySelector('[data-board-column="backlog"]')!, one.querySelector('[data-board-column="ready"]')!].map((each) => each.getBoundingClientRect())
          one.scrollLeft += (before!.right + column!.left) / 2 - one.getBoundingClientRect().left - 90
        })
        const key = await inSight(page)
        const from = await middleOf(card(key))
        const backlog = (await page.locator('[data-column-cards="backlog"]').boundingBox())!
        await finger.carry(from, { x: backlog.x + backlog.width - 20, y: from.y }, async () => void (await expect(page.locator('[data-drag-overlay]'), 'it is in the hand').toBeVisible()))
        await expect(page.locator('[data-column-cards="backlog"]').locator(`[data-board-card="${key}"]`)).toBeVisible()
        await expect.poll(async () => (await itemOf(team, key)).status).toBe('backlog')
        expect(new URL(page.url()).pathname, 'and nothing opens').toBe(`${base}/items/board`)
        // A tap opens it, as ever
        sent.length = 0
        const other = await inSight(page)
        await finger.tap(await middleOf(card(other)))
        await expect.poll(() => page.url()).toContain(other)
        expect(sent).toEqual([])
      })

      await test.step('the roadmap', async () => {
        const bar = (key: string) => page.locator(`[data-roadmap-bar="${key}"]`)
        const region = page.locator('[data-roadmap-region]')
        await openShown(page, {}, `${base}/items/roadmap`, bar('FI-2'))
        await bar('FI-2').scrollIntoViewIfNeeded()
        const datesOf = async (key: string) => { const { startDate, dueDate } = await itemOf(team, key); return [startDate, dueDate] }
        const were = await datesOf('FI-2')
        const left = await region.evaluate((one) => one.scrollLeft)
        const at = await middleOf(bar('FI-2'))
        await finger.swipe(at, { x: at.x - 120, y: at.y })
        await expect.poll(() => region.evaluate((one) => one.scrollLeft), 'the chart follows the finger').toBeGreaterThan(left + 60)
        expect(await datesOf('FI-2')).toEqual(were)
        await region.evaluate((one, to) => { one.scrollLeft = to }, left)

        const width = await bar('FI-2').evaluate((one) => one.getBoundingClientRect().width)
        const day = width / 10
        const from = await middleOf(bar('FI-2'))
        await finger.carry(from, { x: from.x + 3 * day, y: from.y }, async () => void (await expect(bar('FI-2'), 'it looks taken').toHaveClass(/shadow-elev-2/)))
        await expect.poll(() => datesOf('FI-2')).toEqual([today(2), today(11)])

        // A line of the list without dates
        const line = page.locator('[data-unscheduled="FI-9"]')
        await line.scrollIntoViewIfNeeded()
        const list = line.locator('xpath=ancestor::div[contains(@class, "overflow-y-auto")][1]')
        const rolled = () => list.evaluate((one) => { let sum = 0; for (let e: Element | null = one; e; e = e.parentElement) sum += e.scrollTop; return sum })
        const first = await rolled()
        const on = await middleOf(line)
        sent.length = 0
        await finger.swipe(on, { x: on.x, y: on.y - 90 })
        await expect.poll(rolled, 'the list follows the finger').toBeGreaterThan(first + 30)
        await expect(page.locator('[data-unscheduled-ghost]')).toHaveCount(0)
        expect(sent).toEqual([])
        if (device === 'a phone') return
        await line.scrollIntoViewIfNeeded()
        const box = (await region.boundingBox())!
        await finger.carry(await middleOf(line), { x: box.x + box.width / 2, y: box.y + 90 }, async () => void (await expect(page.locator('[data-unscheduled-ghost]')).toBeVisible()))
        await expect.poll(async () => (await datesOf('FI-9'))[0]).not.toBeNull()
        await expect(page.locator('[data-unscheduled-ghost]')).toHaveCount(0)
        await expect(bar('FI-9')).toBeVisible()
      })
    } finally {
      await context.close()
    }
  })
}

test('on a computer with a touch screen a finger scrolls Scope and the desk of Feedback, and carries a requirement and a message', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'SC')
  await seedDocument(team, target.documents.requirements!, `# Requirements Document\n\n## Requirements\n\n${Array.from({ length: 9 }, (_, n) => `### Requirement ${n + 1}: Need ${n + 1}\n\n**User Story:** As a customer, I want this, so that it works.\n\n#### Acceptance Criteria\n\n1. WHEN it is asked THEN THE till SHALL answer\n`).join('\n')}`)
  const params = { orgId: team.orgId, projectId: target.project.id }
  const client = clientOf(team)
  const { theme } = await client.call('specs.themes.create', { params, body: { title: 'Ways to pay' } })
  const said: string[] = []
  for (let n = 1; n <= 9; n++) said.push((await client.call('specs.feedback.submit', { params, body: { title: `Message ${n}`, body: `Please add a wallet, says person ${n}.` } })).item.id)
  const { context, page, finger } = await handOf(browser, team, 'a computer with a touch screen')
  try {
    const sent = changesOf(page)
    const base = specsPaths.project(team.orgSlug, 'SC')
    const rolled = () => page.evaluate(() => [...document.querySelectorAll('main, main *')].reduce((all, one) => all + one.scrollTop, 0))

    await test.step('Scope', async () => {
      const cards = page.locator('[data-scope-card]')
      await openShown(page, {}, `${base}/scope`, cards.first())
      const card = cards.nth(3)
      await card.scrollIntoViewIfNeeded()
      const before = await rolled()
      const at = await middleOf(card)
      await finger.swipe(at, { x: at.x, y: at.y - 200 })
      await expect.poll(rolled).toBeGreaterThan(before + 80)
      expect(sent).toEqual([])

      const first = cards.first()
      await first.scrollIntoViewIfNeeded()
      const key = (await first.getAttribute('data-scope-card'))!
      const from = await first.evaluate((one) => { const { left, top, width } = one.getBoundingClientRect(); return { x: left + width - 12, y: top + 12 } })
      const to = await page.locator('[data-scope-column="must"]').evaluate((one) => { const { left, top, width } = one.getBoundingClientRect(); return { x: left + width / 2, y: top + 90 } })
      await finger.carry(from, to)
      await expect(page.locator('[data-scope-column="must"]').locator(`[data-scope-card="${key}"]`)).toBeVisible()
      await expect.poll(async () => (await client.call('specs.scope.get', { params, query: { specId: target.spec.id } })).requirements.find((one) => one.anchor === key)?.importance).toBe('must')
    })

    await test.step('the desk of Feedback', async () => {
      const news = page.locator('[data-desk-new]')
      const line = page.locator(`[data-desk-theme="${theme.key}"]`)
      await openShown(page, {}, `${base}/feedback/themes/${theme.key}`, news.first())
      sent.length = 0
      const at = await middleOf(news.nth(2))
      const before = await rolled()
      await finger.swipe(at, { x: at.x, y: at.y - 160 })
      await expect(page.locator('[data-desk-moved]')).toHaveCount(0)
      expect(sent).toEqual([])
      const isLong = await news.nth(2).evaluate((one) => { for (let e = one.parentElement; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 100 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return true; return false })
      if (isLong) await expect.poll(rolled).toBeGreaterThan(before)
      await line.scrollIntoViewIfNeeded()
      const key = (await news.first().getAttribute('data-desk-new'))!
      await finger.carry(await middleOf(news.first()), await middleOf(line))
      await expect(page.locator(`[data-desk-new="${key}"]`)).toHaveCount(0)
      await expect.poll(async () => (await Promise.all(said.map((id) => client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: id } })))).filter(({ item }) => item.theme?.key === theme.key).length).toBe(1)
      expect(new URL(page.url()).pathname, 'and nothing opens').toBe(`${base}/feedback/themes/${theme.key}`)
      // The box of a message stands where its symbol is and comes with the first touch, which ticks nothing
      await page.reload()
      const box = news.first().locator('[data-desk-choose]')
      await expect(box).toHaveCSS('opacity', '0')
      await finger.tap(await middleOf(box))
      await holds(() => box.isChecked(), false, 700, 'the box under the symbol')
      await expect(box).toHaveCSS('opacity', '1')
      await finger.tap(await middleOf(box))
      await expect(box, 'a box that is seen can be ticked').toBeChecked()
      await finger.tap(await middleOf(box))
      await expect(box).not.toBeChecked()
      await finger.tap(await middleOf(page.locator('[data-desk-choose-several]')))
      await finger.tap(await middleOf(box))
      await expect(box).toBeChecked()
    })
  } finally {
    await context.close()
  }
})

test('on a phone the box of a new message of the feedback is seen, and can be ticked and taken back', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Boxes', key: 'BX' })
  const params = { orgId: team.orgId, projectId: project.id }
  for (const title of ['Thank you', 'Dark colours']) await clientOf(team).call('specs.feedback.submit', { params, body: { title, body: `${title}, please.` } })
  const { context, page, finger } = await handOf(browser, team, 'a phone')
  try {
    const news = page.locator('[data-desk-new]')
    await openShown(page, {}, `${specsPaths.project(team.orgSlug, 'BX')}/feedback`, news.first())
    const box = news.first().locator('[data-desk-choose]')
    await expect(box).toHaveCSS('opacity', '1')
    // the symbol is in the line below then, not under the box
    await expect(news.first().locator('span:has(> [data-desk-choose]) > svg')).toHaveCSS('opacity', '0')
    await finger.tap(await middleOf(box))
    await expect(box).toBeChecked()
    await expect(news.nth(1).locator('[data-desk-choose]')).not.toBeChecked()
    await finger.tap(await middleOf(box))
    await expect(box).not.toBeChecked()
    expect(new URL(page.url()).pathname, 'and the message was not opened').toMatch(/\/feedback$/)
  } finally {
    await context.close()
  }
})

test('on a computer with a touch screen the menus and the boxes that wait for the mouse show for a finger, and nothing unseen is pressed', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Rows', key: 'RO' })
  const params = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  for (const title of ['Orders', 'Returns', 'Stock']) await client.call('specs.questionSets.create', { params, body: { title, questions: [{ kind: 'text', text: 'How long is an order kept?' }], people: [] } })
  for (const title of ['One', 'Two']) await client.call('specs.workItems.create', { params, body: { title, status: 'ready' } })
  const { context, page, finger } = await handOf(browser, team, 'a computer with a touch screen')
  try {
    const base = specsPaths.project(team.orgSlug, 'RO')
    const opacity = (selector: string) => page.locator(selector).first().evaluate((one) => getComputedStyle(one).opacity)
    const menu = '[data-set-part="unsent"] [data-row-menu]'
    const box = '[data-set-part="unsent"] [data-row-choose]'
    await openShown(page, {}, `${base}/question-sets`, page.locator('[data-set-part="unsent"] [data-row]').first())
    expect([await opacity(menu), await opacity(box)]).toEqual(['0', '0'])
    // The first press only shows what it met
    await finger.tap(await middleOf(page.locator(box).nth(1)))
    await expect.poll(() => opacity(menu)).toBe('1')
    expect(await opacity(box)).toBe('1')
    await holds(() => page.locator(box).nth(1).isChecked(), false, 700, 'the box that nobody saw')
    await finger.tap(await middleOf(page.locator(box).nth(1)))
    await expect(page.locator(box).nth(1)).toBeChecked()
    await finger.tap(await middleOf(page.locator(menu).first()))
    await expect(page.locator('[data-row-actions]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-row-actions]')).toHaveCount(0)
    await finger.tap(await middleOf(page.locator(box).nth(1)))
    await expect(page.locator(box).nth(1)).not.toBeChecked()
    // and the mouse has it as before
    await page.mouse.move(5, 5)
    await expect.poll(() => opacity(menu)).toBe('0')

    await openShown(page, {}, `${base}/items`, page.locator('[data-list-row], .work-item').first())
    const choose = '.work-choose > input'
    expect(await opacity(choose)).toBe('0')
    const { x, y } = await middleOf(page.locator('#main'))
    await finger.tap({ x, y: y + 250 })
    await expect.poll(() => opacity(choose)).toBe('1')
  } finally {
    await context.close()
  }
})

test('on a computer with a touch screen the bar for marked words leaves the handles of a finger free, and the pages beside the text have their menus', async ({ browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'WO')
  await seedDocument(team, target.documents.requirements!, '# Requirements Document\n\n## Introduction\n\nThe wallet pays at the till.\n')
  const { context, page, finger } = await handOf(browser, team, 'a computer with a touch screen')
  try {
    // from this width on the list of the pages stands beside the text; in a narrower window it opens over it
    await page.setViewportSize({ width: 1440, height: 900 })
    await openDocument(page, team, target, 'requirements')
    const bar = page.locator('[data-selection-menu]')
    const word = () => page.evaluate(() => {
      const selection = getSelection()!
      return { text: selection.toString().trim(), bottom: selection.getRangeAt(0).getBoundingClientRect().bottom }
    })
    const under = async () => (await bar.boundingBox())!.y - (await word()).bottom
    await selectText(page, 'wallet')
    await expect(bar).toBeVisible()
    expect(await under(), 'close to the words for the mouse').toBeLessThan(12)

    // the mouse sees the menu of a row only while it is over that row
    const menus = page.locator('.frame-tree .tree-menu [data-row-menu]')
    const shown = page.locator('.frame-tree .tree-menu').first()
    await expect(shown).toHaveCSS('opacity', '0')
    // A finger in the text puts the cursor there; a long press marks a word, and the system hangs its two handles below it. A browser without
    // a screen makes no long press, so the word is marked as the system would do it
    await finger.tap(await middleOf(editorContent(page).getByText('Introduction')))
    await expect(bar).toHaveCount(0)
    await expect(menus.first(), 'the menu of a page in the list beside the text').toBeInViewport()
    await expect(shown).toHaveCSS('opacity', '1')
    await selectText(page, 'wallet')
    await expect(bar).toBeVisible()
    expect(await under(), 'room for the handles').toBeGreaterThan(24)
    await finger.tap(await middleOf(bar.locator('[data-selection-mark="bold"]')))
    await expect(editorContent(page).locator('strong')).toHaveText('wallet')
    expect((await word()).text, 'the word stays marked').toBe('wallet')
    await finger.tap(await middleOf(menus.first()))
    await expect(page.locator('[data-row-actions]')).toBeVisible()
  } finally {
    await context.close()
  }
})
