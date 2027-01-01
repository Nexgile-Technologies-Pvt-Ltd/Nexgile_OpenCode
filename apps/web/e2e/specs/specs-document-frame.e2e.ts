/**
 * PGE-1 (#1876): the page of a document: tree, text and panel.
 *
 * - The first line of the text stands above 160 pixels at 1440×900, with the agent open and closed. Tree, text and panel
 *   scroll by themselves, the bar stays, the page does not scroll. Nothing jumps while the parts load (CLS).
 * - Edges move with the mouse and the arrow keys. Widths, what is folded and how far the tree was scrolled are the same after a
 *   reload and on the next document; tree and agent stand there all the way from one document to the next.
 * - F6 goes from part to part. Escape and the fold buttons give the focus back, never to nothing.
 * - The search of the project stands over the tree; its keys open a folded tree, and a result in the same document leads to its place.
 * - Under 1180 pixels beside the menu the tree folds by itself, under 860 the panel. Both open over the text; on a phone as a page of their own.
 *   Nothing is wider than the window down to 320 pixels, nor with a wide table, a picture of 4,000 pixels or text from
 *   right to left.
 * - A link to a criterion opens the document with it in view and marked, a link to a comment with the comment beside the text.
 * - Two people write in one document, one of them goes offline and comes back: nothing is lost, and it is said in the page.
 * - A Viewer has no tools to write and the text at the same place; an approved document says so; an empty one can be written.
 * - A guest of the project has the tree and the text, and no agent. A second tab shows the same. What is typed while suggesting is a suggestion.
 * - The tree cannot be read: it says so with Try again, and the text is there. Slow answers: the parts wait, each at its place.
 * - On paper there is the text and nothing else, all of it.
 * - axe finds nothing serious, light and dark, with each tab, over the text and on a phone.
 */
import type { Page } from '@playwright/test'
import { pdfFile } from '../../../platform-api/src/doc-files/__tests__/pdf-files.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { OFFLINE_ERRORS } from '../support/guards.ts'
import { signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { approvedNotice, chooseMode, inDocumentMenu, isInDocumentMenu, modesOffered } from './support/document-actions.ts'
import { controlsAbove, firstTextLine } from './support/measure.ts'
import type { SideTab } from '../../src/specs/editor/side-panel-places.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, collabStatus, documentText, editorContent, lockDocument, offlineCopySaved, seedDocument, untilStored } from './support/spec-editor.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]

const frame = (page: Page) => page.locator('[data-document-frame]')
const tree = (page: Page) => page.locator('nav[data-frame-part="tree"]')
const panel = (page: Page) => page.locator('.frame-panel')
const scroller = (page: Page) => page.locator('[data-frame-scroll]')
const tab = (page: Page, name: SideTab) => page.locator(`[data-frame-tab="${name}"]`)
/** The outline of the text, below the tree. */
const openOutline = async (page: Page) => (await inDocumentMenu(page, '[data-bar-entry="outline"]')).click()
const edge = (page: Page, part: 'tree' | 'panel') => page.locator(`[data-frame-separator="${part}"]`)
const drawer = (page: Page) => page.locator('[data-agent-drawer]')
const name = (page: Page) => page.locator('[data-document-name]')
const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const inTree = (page: Page, title: string) => page.locator('.document-tree').getByRole('link', { name: title })
const width = async (page: Page, part: 'tree' | 'panel') => Number(await edge(page, part).getAttribute('aria-valuenow'))
/** Makes the window as wide as the page has to be: beside it stands the project's menu, which folds by itself. */
async function setFrameWidth(page: Page, wide: number, height = 800): Promise<void> {
  await page.setViewportSize({ width: wide, height })
  await expect.poll(async () => {
    const less = wide - (await frame(page).evaluate((element) => element.clientWidth))
    if (less !== 0) await page.setViewportSize({ width: page.viewportSize()!.width + less, height })
    return less
  }, { message: `the page ${wide} pixels wide` }).toBe(0)
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
/** What has the focus, as the tests name it. */
const focused = (page: Page) => page.evaluate(() => {
  const at = document.activeElement
  if (!at || at === document.body) return 'nothing'
  if (at.closest('[data-agent-drawer]')) return 'agent'
  const { dataset } = at as HTMLElement
  return at.getAttribute('role') === 'treeitem' ? 'row of the tree' : dataset.frameTab ? `tab ${dataset.frameTab}` : 'frameOpenTree' in dataset ? 'open the tree' : dataset.frameOpen ? `open ${dataset.frameOpen}` : 'specEditorContent' in dataset || 'frameScroll' in dataset ? 'text' : at.outerHTML.slice(0, 80)
})

const criterion = (n: number, k: number) => `WHEN customer ${n} asks for part ${k} THE SYSTEM SHALL answer with part ${k} of order ${n}`
/** `count` requirements with four criteria each. */
const requirements = (count: number) => `# Requirements Document\n\n## Introduction\n\nWhat the shop keeps of a basket.\n\n## Requirements\n\n${Array.from({ length: count }, (_, i) => `### Requirement ${i + 1}: Part ${i + 1} of the shop\n\n**User Story:** As a customer, I want part ${i + 1}, so that I need not search.\n\n#### Acceptance Criteria\n\n${[1, 2, 3, 4].map((k) => `${k}. ${criterion(i + 1, k)}`).join('\n')}\n`).join('\n')}`

interface Shop {
  team: SpecsTeam
  projectId: string
  /** The spec with the text, and the one after it in the tree. */
  spec: { id: string; slug: string; documents: Record<string, string> }
  next: { slug: string; title: string }
  url(document?: string, query?: string): string
}

/** A project and a few specs; the first one's requirements hold `text`. */
async function shop(team: SpecsTeam, text = requirements(12)): Promise<Shop> {
  const project = await createProject(team, { name: 'Storefront checkout', key: 'SHOP' })
  await addProjectMember(team, project.id, EDDIE, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const next = await createSpec(team, project.id, { name: 'Basket merge', type: 'feature' })
  for (const title of ['Card payment', 'Delivery address', 'Order confirmation', 'Gift cards', 'Returns', 'Search', 'Invoices', 'Stock', 'Vouchers']) await createSpec(team, project.id, { name: title, type: 'feature' })
  const documents = Object.fromEntries(spec.documents.map((d) => [d.kind, d.id]))
  await seedDocument(team, documents.requirements!, text)
  return { team, projectId: project.id, spec: { id: spec.id, slug: spec.slug, documents }, next: { slug: next.slug, title: 'Basket merge' }, url: (document = 'requirements', query = '') => `${specsPaths.spec(team.orgSlug, 'SHOP', spec.slug, document)}${query}` }
}

/** Sums up what moves without anybody pressing anything, from the first drawing on. */
async function watchShifts(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const seen = { value: 0 }
    ;(window as unknown as { __shifts: typeof seen }).__shifts = seen
    new PerformanceObserver((entries) => {
      for (const entry of entries.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!entry.hadRecentInput) seen.value += entry.value
    }).observe({ type: 'layout-shift', buffered: true })
  })
  return () => page.evaluate(() => (window as unknown as { __shifts: { value: number } }).__shifts.value)
}

interface Opening {
  /** Where the first line of the text stood, as often as it moved. */
  tops: number[]
  /** Pictures in which what stands for the text was still there beside the text. */
  both: number
  /** Pictures in which it stood alone. */
  waited: number
}
/** Looks at every picture that the browser draws while a document opens. */
async function watchOpening(page: Page): Promise<() => Promise<Opening>> {
  await page.addInitScript(() => {
    const seen = { tops: [] as number[], both: 0, waited: 0 }
    ;(window as unknown as { __opening: typeof seen }).__opening = seen
    const look = () => {
      requestAnimationFrame(look)
      const first = [...document.querySelectorAll('[data-spec-editor-content] > :not(.spec-under-title)')].find((block) => block.textContent !== '')
      const stands = document.querySelector('[data-editor-ready] [data-editor-loading]')?.getClientRects().length ?? 0
      if (!first) {
        seen.waited += stands
        return
      }
      seen.both += stands
      const top = Math.round(first.getBoundingClientRect().top)
      if (seen.tops.at(-1) !== top) seen.tops.push(top)
    }
    requestAnimationFrame(look)
  })
  return () => page.evaluate(() => (window as unknown as { __opening: Opening }).__opening)
}

test.afterEach(closeGuests)

test.describe('the page of a document', () => {
  test('the text comes first: its first line above 160 pixels, three parts that scroll by themselves, and nothing jumps', async ({ page, browser, browserName, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 1440, height: 900 })
    const shifts = await watchShifts(page)
    await openShown(page, team, url(), ready(page))
    await expect(editorContent(page)).toContainText(criterion(12, 4))

    // Nobody chose anything yet: the agent is open beside a document
    await expect(tab(page, 'agent')).toHaveAttribute('aria-selected', 'true')
    await expect(drawer(page)).toBeVisible()
    const withAgent = await firstTextLine(page, '[data-spec-page]')
    expect(withAgent.text).toBe('Saved basket')
    expect(withAgent.top).toBeLessThan(160)
    expect(await width(page, 'tree')).toBe(206)
    expect(await width(page, 'panel')).toBe(360)
    if (browserName === 'chromium') expect(await shifts()).toBeLessThan(0.05)
    await expectNoSeriousViolations(page)

    await page.locator('[data-frame-close-panel]').click()
    await expect(drawer(page)).toHaveCount(0)
    await expect(page.locator('[data-frame-edge]')).toBeVisible()
    expect((await firstTextLine(page, '[data-spec-page]')).top).toBeLessThan(160)

    // Each part scrolls, and takes nothing with it
    await page.locator('[data-frame-open="connections"]').click()
    await page.locator('[data-side-section="sources"]').waitFor()
    await openOutline(page)
    await page.locator('[data-outline]').waitFor()
    const parts = ['.frame-tree-body', '.frame-outline', '[data-frame-scroll]', '[data-frame-page="connections"]']
    const tops = () => page.evaluate((of) => [...of.map((one) => document.querySelector(one)!.scrollTop), document.querySelector('main')!.scrollTop, document.documentElement.scrollTop], parts)
    await page.setViewportSize({ width: 1440, height: 420 })
    const bar = await page.locator('.page-bar').boundingBox()
    for (const [n, part] of parts.entries()) {
      await page.locator(part).evaluate((element) => element.scrollTo(0, 0))
      await page.locator(part).hover({ position: { x: 60, y: 60 } })
      await page.mouse.wheel(0, 90)
      await expect.poll(async () => (await tops())[n], { message: `${part} scrolls` }).toBeGreaterThan(0)
      const all = await tops()
      expect(all.slice(0, parts.length).filter((top, at) => at > n && top > 0), `what ${part} took with it`).toEqual([])
      expect(all.slice(parts.length), 'the page itself').toEqual([0, 0])
    }
    // Down at the end of the text the wheel does not go on with the page
    await scroller(page).evaluate((element) => element.scrollTo(0, element.scrollHeight))
    await scroller(page).hover()
    await page.mouse.wheel(0, 400)
    expect((await tops()).slice(parts.length)).toEqual([0, 0])
    expect(await page.locator('.page-bar').boundingBox()).toEqual(bar)
    await expect(editorContent(page).getByText(criterion(12, 4))).toBeInViewport()
  })

  test('widths and folded parts stay: after a reload, and on the next document, where tree and agent stand all the way', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url, next } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await setFrameWidth(page, 1440, 900)
    await expect(inTree(page, 'Saved basket')).toBeVisible()
    await expect(page.locator('.document-tree [aria-current="page"]')).toHaveText('Saved basket')

    // With the keys
    await edge(page, 'tree').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    expect(await width(page, 'tree')).toBe(238)
    await page.keyboard.press('ArrowLeft')
    expect(await width(page, 'tree')).toBe(222)
    await page.keyboard.press('Home')
    expect(await width(page, 'tree')).toBe(180)
    await page.keyboard.press('End')
    expect(await width(page, 'tree')).toBe(400)
    await edge(page, 'panel').focus()
    await page.keyboard.press('ArrowLeft')
    expect(await width(page, 'panel')).toBe(376)
    // With the mouse: a drag that goes too far stops at the limit
    const drag = async (part: 'tree' | 'panel', by: number) => {
      const box = (await edge(page, part).boundingBox())!
      await page.mouse.move(box.x + 4, box.y + 200)
      await page.mouse.down()
      await page.mouse.move(box.x + 4 + by, box.y + 240, { steps: 6 })
      await page.mouse.up()
    }
    await drag('tree', -120)
    expect(await width(page, 'tree')).toBe(280)
    await drag('panel', -2_000)
    const widest = await width(page, 'panel')
    expect((await page.locator('.frame-text').boundingBox())!.width).toBeGreaterThanOrEqual(480)
    expect(widest).toBe(640)
    await edge(page, 'panel').dblclick()
    expect(await width(page, 'panel')).toBe(360)
    await drag('panel', -40)
    expect(await width(page, 'panel')).toBe(400)

    // The next document: what is beside the text does not go away for a moment
    await page.evaluate(() => {
      const gone: string[] = []
      ;(window as unknown as { __gone: string[] }).__gone = gone
      const look = () => {
        for (const part of ['[data-document-frame]', '.document-tree > li', '[data-agent-drawer]']) if (!document.querySelector(part) && !gone.includes(part)) gone.push(part)
        requestAnimationFrame(look)
      }
      requestAnimationFrame(look)
    })
    await inTree(page, next.title).click()
    await expect(name(page)).toHaveText(next.title)
    await expect(ready(page)).toBeVisible()
    await expect(name(page)).toBeFocused()
    expect(await page.evaluate(() => (window as unknown as { __gone: string[] }).__gone)).toEqual([])
    expect([await width(page, 'tree'), await width(page, 'panel')]).toEqual([280, 400])
    await expect(page.locator('.document-tree [aria-current="page"]')).toHaveText(next.title)
    await expect(drawer(page)).toBeVisible()

    // Folded, and folded still
    await page.locator('[data-frame-close-tree]').click()
    await expect(tree(page)).toBeHidden()
    await expect.poll(() => focused(page)).toBe('open the tree')
    await page.locator('[data-frame-close-panel]').click()
    await expect(panel(page)).toBeHidden()
    await expect.poll(() => focused(page)).toBe('open agent')
    await reloadShown(page, team, ready(page))
    await expect(tree(page)).toBeHidden()
    await expect(panel(page)).toBeHidden()
    await expect(page.locator('[data-frame-edge]')).toBeVisible()
    const second = await page.context().newPage()
    await second.setViewportSize({ width: 1440, height: 900 })
    await second.goto(url('design'))
    await expect(ready(second)).toBeVisible({ timeout: 30_000 })
    await expect(tree(second)).toBeHidden()
    await expect(panel(second)).toBeHidden()
    await second.locator('[data-frame-open-tree]').click()
    expect(await width(second, 'tree')).toBe(280)
    await second.close()
  })

  test('who had closed the agent before finds the panel folded: its buttons stand beside the text, not above it, and one press opens it for good', async ({ page, browser, specsTeam }) => {
    test.setTimeout(120_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    await page.addInitScript(() => {
      // a page that is not the app's has no storage
      if (location.protocol.startsWith('http') && window.top === window && localStorage.getItem('nexgile.specs.agentDrawer') === null) localStorage.setItem('nexgile.specs.agentDrawer', JSON.stringify({ open: false }))
    })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    // DPH-6 and MAP: how complete the page is, and the button of the connections
    const most = (await isInDepth(team)) ? 17 : 15
    for (const width of [1440, 1280, 1024]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.locator('[data-frame-edge]')).toBeVisible()
      await expect(panel(page)).toBeHidden()
      const first = await firstTextLine(page, '[data-spec-page]')
      expect(first.top).toBeLessThan(160)
      const above = await controlsAbove(page, first.top)
      expect(above.length, `${width} pixels: ${above.join(', ')}`).toBeLessThanOrEqual(most)
      const [title, button] = [(await name(page).boundingBox())!, (await page.locator('[data-frame-edge] button').first().boundingBox())!]
      expect(Math.abs(title.y + title.height / 2 - (button.y + button.height / 2)), 'the first button stands on the line of the title').toBeLessThan(3)
      expect(button.x + button.width).toBeLessThanOrEqual(width)
    }

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('[data-frame-open="comments"]').click()
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await reloadShown(page, team, ready(page))
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-frame-edge]')).toHaveCount(0)
  })

  test('the text stands where it stays from its first moment, also when it takes long, and what stood for it is gone then', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, projectId, spec, url } = await shop(await specsTeam(browser, TEAM), requirements(3))
    await seedDocument(team, spec.documents.design!, '# Saved basket\n\nEvery basket has one owner.')
    const feature = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'feature', name: 'saved-baskets', title: 'Saved baskets' } })
    await seedDocument(team, feature.id, '# Saved baskets\n\nThe basket is there again on every device.')
    await page.setViewportSize({ width: 1440, height: 900 })
    const opening = await watchOpening(page)
    // The text comes long after the page: as over a slow line
    await page.route(/\/collab-ticket$/, async (route) => {
      await new Promise((done) => setTimeout(done, 1_500))
      await route.continue()
    })
    // `Requirements Document` under the name that the page writes, and texts that begin with the name itself
    const at = { requirements: url(), design: url('design'), feature: url().replace(/\/s\/.*$/, '/features/saved-baskets') }
    // EAS-1: a feature begins with its text then, and its facts stand beside it
    const under = { requirements: 'Looks after this: you', design: 'Looks after this: you', feature: (await isInDepth(team)) ? null : 'You look after it' }
    for (const [document, address] of Object.entries(at)) {
      for (const isAgain of [false, true]) {
        const which = `${document}, ${isAgain ? 'opened again' : 'opened'}`
        if (isAgain) await reloadShown(page, team, ready(page))
        else await openShown(page, team, address, ready(page))
        const facts = under[document as keyof typeof at]
        if (facts !== null) await expect(page.locator('[data-under-title]')).toContainText(facts)
        // What is looked at is noted with each picture that the browser draws: a slow one has not drawn the text yet
        await expect.poll(async () => (await opening()).tops.length, { message: `${which}: a picture with its first line` }).toBeGreaterThan(0)
        const seen = await opening()
        expect(seen.tops, `${which}: where its first line stood`).toHaveLength(1)
        expect(seen.both, `${which}: pictures with the text and what stood for it`).toBe(0)
        if (!isAgain) expect(seen.waited, `${which}: it says that it waits`).toBeGreaterThan(0)
      }
    }
  })

  test('what belongs to the name stands under it and is no part of the text, whether the page writes the name or the text begins with it', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, spec, url } = await shop(await specsTeam(browser, TEAM), requirements(2))
    await seedDocument(team, spec.documents.design!, '# Saved basket\n\nEvery basket has one owner.')
    await page.setViewportSize({ width: 1440, height: 900 })
    const line = page.locator('[data-under-title]')
    const order = () => page.evaluate(() => {
      const tops = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
      const name = document.querySelector('[data-document-name]:not(.sr-only)') ?? document.querySelector('[data-spec-editor-content] > h1')!
      const next = document.querySelector('[data-under-title] ~ :is(h1, p)')!
      return { gap: tops('[data-under-title]').top - name.getBoundingClientRect().bottom, isBeforeText: next.getBoundingClientRect().top >= tops('[data-under-title]').bottom }
    })
    for (const document of ['requirements', 'design']) {
      await openShown(page, team, url(document), ready(page))
      await expect(line).toContainText('Looks after this: you')
      expect((await firstTextLine(page, '[data-spec-page]')).text).toBe('Saved basket')
      const { gap, isBeforeText } = await order()
      expect(gap, document).toBeGreaterThanOrEqual(0)
      expect(gap, document).toBeLessThan(16)
      expect(isBeforeText).toBe(true)
      await expectNoSeriousViolations(page)
    }

    // The design begins with the name. Writing in it, with the words of the form beside it, changes only what was meant
    await caretAtEndOf(page, 'Saved basket')
    await page.keyboard.type(' of a customer')
    await expect(editorContent(page).locator('h1')).toHaveText('Saved basket of a customer')
    await expect(line).toContainText('Looks after this: you')
    await page.locator('[data-looks-after-change]').press('Enter')
    await page.keyboard.type('Edd')
    await expect(page.locator('[data-person-option]')).toHaveCount(1)
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-person-option]')).toBeHidden()
    expect(await documentText(page)).toBe('Saved basket of a customerEvery basket has one owner.')
    await page.getByRole('button', { name: en('common.cancel'), exact: true }).click()
    await expect(page.locator('[data-looks-after-change]')).toBeFocused()
    // all of the text is the text alone
    await editorContent(page).focus()
    await page.keyboard.press('ControlOrMeta+a')
    const copied = await editorContent(page).evaluate((element) => {
      const data = new DataTransfer()
      const event = new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true })
      if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
      element.dispatchEvent(event)
      return data.getData('text/plain')
    })
    expect(copied).toContain('Every basket has one owner.')
    expect(copied).not.toContain('Looks after')
    expect(await untilStored(team, spec.documents.design!, (markdown) => markdown.includes('of a customer'), 'the longer name')).not.toContain('Looks after')
    await page.emulateMedia({ media: 'print' })
    await expect(line).toBeHidden()
  })

  test('the keyboard: F6 from part to part, the tabs, Alt+J and Escape, and the focus is never lost', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await expect(inTree(page, 'Saved basket')).toBeVisible()
    await expect(name(page)).toBeFocused()

    const round = async (keys: string, stops: string[]) => {
      for (const stop of stops) {
        await page.keyboard.press(keys)
        await expect.poll(() => focused(page), { message: keys }).toBe(stop)
      }
    }
    await round('F6', ['tab agent', 'row of the tree', 'text', 'tab agent'])
    await round('Shift+F6', ['text', 'row of the tree', 'tab agent'])
    // The tabs as tabs: the arrows choose. With `specs.full_depth` the first one says how complete the page is (DPH-6)
    const first = (await isInDepth(team)) ? ['tab depth'] : []
    await round('ArrowRight', ['tab comments'])
    await expect(drawer(page)).toHaveCount(0)
    await round('ArrowRight', ['tab connections', 'tab history', ...first, 'tab agent'])
    await expect(drawer(page)).toBeVisible()
    await round('End', ['tab history'])
    await round('Home', [first[0] ?? 'tab agent'])
    await round('ArrowLeft', ['tab history'])
    // Alt+J opens the agent with the focus in it, and gives both back
    await round('Alt+j', ['agent'])
    await round('Escape', ['tab history'])
    await expect(tab(page, 'history')).toHaveAttribute('aria-selected', 'true')
    // The tree: the arrows go through it, Enter opens
    await round('F6', ['row of the tree'])
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowUp')
    expect(await focused(page)).toBe('row of the tree')

    // Without room: over the text, and Escape gives the focus to the button that opened it
    await page.setViewportSize({ width: 820, height: 800 })
    await expect(tree(page)).toBeHidden()
    await expect(panel(page)).toBeHidden()
    await page.locator('[data-frame-open-tree]').press('Enter')
    await expect.poll(() => focused(page)).toBe('row of the tree')
    await round('Escape', ['open the tree'])
    await page.locator('[data-frame-open="history"]').press('Enter')
    await expect.poll(() => focused(page)).toBe('tab history')
    await round('Escape', ['open history'])
    // With the agent the side menu folded, and unfolds after it: the page is as narrow as a phone's then, and has another button for the panel
    await round('Alt+j', ['agent'])
    await round('Escape', ['open history'])
    await expect(panel(page)).toBeHidden()
    // With room again the panel stands there, and the button is gone
    await page.setViewportSize({ width: 1440, height: 800 })
    await expect(panel(page)).toBeVisible()
    await expect.poll(() => focused(page)).toBe('tab history')
  })

  test('without room the parts fold by themselves and open over the text; on a phone as pages of their own', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, url, next } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 2560, height: 1200 })
    await openShown(page, team, url(), ready(page))
    const isThere = async () => [await tree(page).isVisible(), await panel(page).isVisible()]
    // The document fills its pane, including on wide screens with both side panels open.
    const pane = page.locator('[data-frame-scroll]')
    await expect.poll(() => pane.evaluate((element) => {
      const column = element.querySelector('.frame-column')!
      const style = getComputedStyle(column)
      const available = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return Math.abs(available - element.querySelector('[data-spec-page]')!.getBoundingClientRect().width)
    })).toBeLessThanOrEqual(1)
    for (const [size, there] of [[1440, [true, true]], [1180, [true, true]], [1179, [false, true]], [900, [false, true]], [860, [false, true]], [859, [false, false]], [641, [false, false]], [390, [false, false]], [320, [false, false]]] as const) {
      await setFrameWidth(page, size)
      await expect.poll(isThere, { message: `tree and panel at ${size}` }).toEqual(there)
      expect(await sideways(page), `wider than ${size}`).toBeLessThanOrEqual(0)
      if (size > 640) expect((await page.locator('.frame-text').boundingBox())!.width, `the text at ${size}`).toBeGreaterThanOrEqual(480)
    }
    // What folded by itself is no choice: with room all is back
    await page.setViewportSize({ width: 1440, height: 800 })
    await expect.poll(isThere).toEqual([true, true])

    // Over the text: a press beside the tree folds it, the text did not move for it
    await page.setViewportSize({ width: 900, height: 800 })
    const before = await page.locator('.frame-text').boundingBox()
    await page.locator('[data-frame-open-tree]').click()
    await expect(tree(page)).toBeVisible()
    expect(await page.locator('.frame-text').boundingBox()).toEqual(before)
    await editorContent(page).click({ position: { x: 400, y: 60 } })
    await expect(tree(page)).toBeHidden()

    // A phone: every part is the whole page, closes with a button, and what is behind it cannot be reached
    await page.setViewportSize({ width: 390, height: 844 })
    expect((await firstTextLine(page, '[data-spec-page]')).text).toBe('Saved basket')
    await page.locator('.frame-bar [data-frame-open]').click()
    await expect(panel(page)).toBeVisible()
    expect((await panel(page).boundingBox())!.width).toBe(390)
    await expect(page.locator('.frame-text')).toHaveAttribute('inert', '')
    for (const name of ['comments', 'connections', 'history'] as const) {
      await tab(page, name).click()
      expect(await sideways(page), name).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
    }
    await page.locator('[data-frame-close-panel]').click()
    await expect(panel(page)).toBeHidden()
    await expect(page.locator('.frame-text')).not.toHaveAttribute('inert', '')
    // What leads to a place in the text uncovers it: a line of the outline
    await openOutline(page)
    await expect(tree(page)).toBeVisible()
    await page.locator('[data-outline]').getByText('Requirement 9: Part 9 of the shop').click()
    await expect(tree(page)).toBeHidden()
    await expect(editorContent(page).getByRole('heading', { name: 'Requirement 9: Part 9 of the shop' })).toBeInViewport()
    await expect.poll(() => focused(page)).toBe('text')
    await page.locator('[data-frame-open-tree]').click()
    await expectNoSeriousViolations(page)
    await inTree(page, next.title).click()
    await expect(name(page)).toHaveText(next.title)
    await expect(tree(page)).toBeHidden()
    await page.setViewportSize({ width: 320, height: 640 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await expect(editorContent(page)).toBeInViewport()
  })

  test('with letters twice as large a page has half the room: the parts fold as on a small page, stand wider, and an edge follows the mouse', async ({ page, browser, specsTeam }) => {
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 1700, height: 900 })
    await openShown(page, team, url(), ready(page))
    await setFrameWidth(page, 1440)
    const measured = async (part: 'tree' | 'panel') => Math.round((await (part === 'tree' ? tree(page) : panel(page)).boundingBox())!.width)
    expect([await measured('tree'), await measured('panel')]).toEqual([206, 360])
    const letters = (size: string) => page.evaluate((value) => void (document.documentElement.style.fontSize = value), size)

    // 1440 pixels are 960 for letters half as large again: the panel stays, and the tree is a button
    await letters('24px')
    await expect(tree(page)).toBeHidden()
    expect(await measured('panel')).toBe(540)
    const box = (await edge(page, 'panel').boundingBox())!
    await page.mouse.move(box.x + 4, box.y + 200)
    await page.mouse.down()
    await page.mouse.move(box.x + 64, box.y + 200, { steps: 6 })
    await page.mouse.up()
    expect([await measured('panel'), await width(page, 'panel')]).toEqual([480, 320])

    // and 900 are 450: each part is a page of its own, with nothing beside the window
    await setFrameWidth(page, 900)
    await letters('32px')
    await expect(frame(page)).toHaveAttribute('data-phone', '')
    await expect(panel(page)).toBeHidden()
    expect(await sideways(page)).toBe(0)

    // As before when the letters are, with the width that the person chose
    await letters('')
    await setFrameWidth(page, 1440)
    await expect(tree(page)).toBeVisible()
    expect([await measured('tree'), await measured('panel')]).toEqual([206, 320])
  })

  test('somebody spreads the letters while a document is open (WCAG 1.4.12): no button lies on another, no tab loses a letter, and all is back afterwards', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    await openShown(page, team, url(), ready(page))
    /** What stands in the line of the document and over the panel, and what is wrong with it. */
    const looked = () => page.evaluate(() => {
      const wrong: string[] = []
      const all = [...document.querySelectorAll<HTMLElement>('.page-bar button, .page-bar a, .frame-head button')].map((button) => ({ name: button.getAttribute('aria-label') ?? button.textContent!, at: button.getBoundingClientRect() })).filter(({ at }) => at.width > 2)
      for (const [i, one] of all.entries()) for (const two of all.slice(i + 1)) {
        if (Math.min(one.at.right, two.at.right) - Math.max(one.at.left, two.at.left) > 1 && Math.min(one.at.bottom, two.at.bottom) - Math.max(one.at.top, two.at.top) > 1) wrong.push(`${one.name} on ${two.name}`)
      }
      for (const words of document.querySelectorAll<HTMLElement>('.frame-tab-words')) {
        // To the fraction: a word that lacks a thirtieth of a pixel ends in "…" too, and `scrollWidth` knows only whole ones
        const text = document.createRange()
        text.selectNodeContents(words)
        if (words.clientWidth > 2 && text.getBoundingClientRect().width > words.getBoundingClientRect().width + 0.005) wrong.push(`${words.textContent} is cut`)
      }
      // a word has room on both sides, and a picture is large enough for a finger
      const tight = [...document.querySelectorAll<HTMLElement>('.frame-tabs > button')].filter((button) => {
        const words = button.querySelector<HTMLElement>('.frame-tab-words')!
        return button.clientWidth < 24 || (words.clientWidth > 2 && button.clientWidth < words.clientWidth + 6)
      }).map((button) => button.textContent)
      return { wrong, tight, places: all.map(({ name, at }) => `${name} ${Math.round(at.left)}-${Math.round(at.right)}`) }
    })
    for (const wide of [1100, 1280, 1440, 1920]) {
      await page.setViewportSize({ width: wide, height: 800 })
      for (const which of ['comments', 'agent', 'connections', 'history'] as const) {
        const at = `${wide} pixels, ${which}`
        await tab(page, which).click()
        await expect.poll(async () => (await looked()).wrong, at).toEqual([])
        const { places, tight } = await looked()
        expect(tight, `${at}, no room beside the words`).toEqual([])
        const spread = await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important } p { margin-bottom: 2em !important }' })
        await expect.poll(async () => (await looked()).wrong, `${at}, the letters spread`).toEqual([])
        await spread.evaluate((element) => (element as HTMLElement).remove())
        await expect.poll(async () => (await looked()).places, `${at}, the usual letters again`).toEqual(places)
      }
    }
  })

  test('with a thumb: every button of the frame is 44 pixels high, and a press opens and closes', async ({ browser, specsTeam }) => {
    test.setTimeout(120_000)
    const { team, url, spec } = await shop(await specsTeam(browser, TEAM), requirements(3))
    const thread = await clientOf(team).call('specs.comments.createThread', {
      params: { orgId: team.orgId, documentId: spec.documents.requirements! },
      body: { anchor: { type: 'quote', quote: { exact: criterion(2, 1) } }, body: 'Which orders are these?' },
    })
    // A phone: its pointer is a finger
    const context = await browser.newContext({ storageState: await team.owner.page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(team.owner.page.url()).origin })
    try {
      const phone = await context.newPage()
      await openShown(phone, team, url(), ready(phone))
      const small = () => phone.evaluate(() => [...document.querySelectorAll<HTMLElement>('.frame-button, .frame-tabs > button, .page-bar-button')]
        .filter((one) => one.offsetParent && !one.closest('[inert]'))
        .map((one) => ({ is: one.getAttribute('aria-label') ?? one.textContent, high: one.offsetHeight - 2 * Math.min(0, Number.parseFloat(getComputedStyle(one, '::before').insetBlockStart) || 0) }))
        .filter((one) => one.high < 44))
      expect(await small()).toEqual([])
      await phone.locator('.frame-bar [data-frame-open]').tap()
      await expect(panel(phone)).toBeVisible()
      expect(await small()).toEqual([])
      for (const name of ['comments', 'connections', 'history'] as const) await tab(phone, name).tap()
      await tab(phone, 'agent').tap()
      await expect(drawer(phone)).toBeVisible()
      await phone.locator('[data-frame-close-panel]').tap()
      await expect(panel(phone)).toBeHidden()
      await phone.locator('[data-frame-open-tree]').tap()
      await expect(inTree(phone, 'Saved basket')).toBeVisible()
      expect(await small()).toEqual([])
      expect(await inTree(phone, 'Basket merge').evaluate((element) => element.closest('.tree-row, li')!.getBoundingClientRect().height)).toBeGreaterThanOrEqual(40)
      expect(await sideways(phone)).toBeLessThanOrEqual(0)

      // An answer that was not sent: its mark stands at the icon of the button, however large the button is, and inside the bar
      await openShown(phone, team, url('requirements', `?thread=${thread.id}`), phone.locator('[data-side-panel-body="comments"]'))
      await phone.locator('[data-comment-thread-view] [data-comment-input]').fill('Those of the web shop')
      await phone.locator('[data-frame-close-panel]').tap()
      const mark = phone.locator('.frame-bar [data-frame-open] .frame-mark')
      await expect(mark).toBeVisible()
      const at = await mark.evaluate((element) => {
        const [its, icon, bar] = [element, element.parentElement!.querySelector('svg')!, element.closest('.frame-bar')!].map((one) => one.getBoundingClientRect())
        return { isAtIcon: its!.left <= icon!.right && its!.bottom >= icon!.top, isInBar: its!.top >= bar!.top && its!.right <= bar!.right }
      })
      expect(at).toEqual({ isAtIcon: true, isInBar: true })
    } finally {
      await context.close()
    }
  })

  test('a link leads to its place: a criterion in view and marked, a heading, a comment beside the text', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url, spec } = await shop(await specsTeam(browser, TEAM), requirements(20))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await expect(editorContent(page)).toContainText(criterion(20, 4))
    // Which block of the document the criteria of requirement 15 are
    const block = await editorContent(page).evaluate((element, words) => [...element.children].findIndex((one) => one.textContent!.includes(words)), criterion(15, 2))

    await openShown(page, team, url('requirements', `?block=${block}`), ready(page))
    await expect(page.locator('.spec-search-block, [data-search-block]').first()).toBeInViewport()
    await expect(editorContent(page).getByText(criterion(15, 1))).toBeInViewport()
    expect(await page.locator('main').evaluate((element) => element.scrollTop)).toBe(0)

    await openShown(page, team, url('requirements', '#requirement-12-part-12-of-the-shop'), ready(page))
    await expect(editorContent(page).getByRole('heading', { name: 'Requirement 12: Part 12 of the shop' })).toBeInViewport()
    await expect(page.locator('.page-bar')).toBeInViewport()

    // A comment: beside the text, although the agent is open; that stays the choice of the person
    const thread = await clientOf(team).call('specs.comments.createThread', {
      params: { orgId: team.orgId, documentId: spec.documents.requirements! },
      body: { anchor: { type: 'quote', quote: { exact: criterion(17, 3) } }, body: 'Which orders are these?' },
    })
    await openShown(page, team, url('requirements', `?thread=${thread.id}`), ready(page))
    await expect(tab(page, 'comments')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('[data-side-panel-body="comments"]')).toContainText('Which orders are these?')
    await expect(editorContent(page).getByText(criterion(17, 3))).toBeInViewport()
    // The person did not choose that tab: the next document has the agent again
    await openShown(page, team, url('design'), ready(page))
    await expect(tab(page, 'agent')).toHaveAttribute('aria-selected', 'true')
    // On a phone it is the comment that the link leads to; behind it the text stands at its place
    await page.setViewportSize({ width: 390, height: 844 })
    await openShown(page, team, url('requirements', `?thread=${thread.id}`), page.locator('[data-side-panel-body="comments"]'))
    await expect(page.locator('[data-side-panel-body="comments"]')).toContainText('Which orders are these?')
    await page.locator('[data-frame-close-panel]').click()
    await expect(editorContent(page).getByText(criterion(17, 3))).toBeInViewport()
  })

  test('the search stands over the tree or in the header of the window, its keys lead there, and a result leads to its place in the text', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM), requirements(20))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await expect(editorContent(page)).toContainText(criterion(20, 4))
    const box = page.locator('[data-search-input]')
    // EAS-5: with `specs.full_depth` it stands in the header, whatever becomes of the tree
    const isInHeader = await isInDepth(team)
    const option = page.locator(`[data-search-option="${isInHeader ? 'requirements' : 'document'}"]`).first()
    const keys = async () => page.keyboard.press((await box.getAttribute('aria-keyshortcuts')) === 'Meta+Shift+F' ? 'Meta+Shift+KeyF' : 'Control+Shift+KeyF')
    await expect(box).toBeInViewport({ ratio: 1 })
    await page.locator('[data-frame-close-tree]').click()
    await expect(box).toBeVisible({ visible: isInHeader })
    // What is typed is found a few seconds later
    await caretAtEndOf(page, criterion(18, 3))
    await page.keyboard.type(' after the lockout')
    const text = await documentText(page)
    await keys()
    await expect(box).toBeFocused()
    await expect(tree(page)).toBeVisible({ visible: !isInHeader })
    expect(await documentText(page)).toBe(text)
    await expect(async () => {
      await box.fill('')
      await box.fill('lockout')
      await expect(option).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    // The results are wide enough to read, and lie over the text
    const popup = (await page.locator('[data-search-popup="open"]').boundingBox())!
    expect(popup.width).toBeGreaterThan(400)
    await expect(option).toBeInViewport({ ratio: 1 })
    await expectNoSeriousViolations(page)
    await option.click()
    await expect(page.locator('[data-search-block]').first()).toBeInViewport()
    await expect(editorContent(page).getByText(criterion(18, 1))).toBeInViewport()
    await expect(tree(page)).toBeVisible({ visible: !isInHeader })
    // on a phone the header has a button for the page of the search: `specs-search-everywhere.e2e.ts`
    if (isInHeader) return

    // On a phone the tree with the search is a page of its own, and goes when a result is chosen
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(tree(page)).toBeHidden()
    await scroller(page).evaluate((element) => element.scrollTo(0, 0))
    await expect(editorContent(page).getByText(criterion(18, 1))).not.toBeInViewport()
    await keys()
    await expect(box).toBeFocused()
    await box.fill('lockout')
    await expect(option).toBeInViewport({ ratio: 1 })
    expect(await sideways(page)).toBeLessThanOrEqual(0)
    await option.click()
    await expect(tree(page)).toBeHidden()
    await expect(editorContent(page).getByText(criterion(18, 1))).toBeInViewport()
  })

  test('two people write in one document, one goes offline and comes back: nothing is lost', async ({ page, browser, specsTeam, consoleGuard }) => {
    test.setTimeout(240_000)
    consoleGuard.allow(OFFLINE_ERRORS)
    const { team, url, spec } = await shop(await specsTeam(browser, TEAM), requirements(3))
    const eddie = team.people[EDDIE]!.page
    for (const one of [page, eddie]) await one.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await openShown(eddie, team, url(), ready(eddie))
    await expect(page.locator('[data-people="2"]')).toBeVisible()
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced')
    // All is stored: nothing says so in the text's way
    await expect(page.locator('.frame-foot')).toHaveCSS('height', '0px')

    await caretAtEndOf(page, criterion(1, 1))
    await page.keyboard.type(' at once')
    await expect(editorContent(eddie)).toContainText(`${criterion(1, 1)} at once`)
    await expect(eddie.locator('[data-spec-editor-content] .collaboration-carets__caret, [data-spec-editor-content] [class*="caret"]').first()).toBeAttached()

    await page.context().setOffline(true)
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'offline')
    await expect(collabStatus(page).getByRole('status')).toHaveText(en('specs.editor.status.offline'))
    await expect(collabStatus(page)).toBeInViewport()
    await page.keyboard.type(' from the train')
    await caretAtEndOf(eddie, criterion(2, 2))
    await eddie.keyboard.type(' from the office')
    await offlineCopySaved(page, `nexgile-spec-${team.owner.userId}-${spec.documents.requirements!}`)
    await expect(editorContent(eddie)).not.toContainText('from the train')

    await page.context().setOffline(false)
    await expect(collabStatus(page)).toHaveAttribute('data-collab-status', 'synced', { timeout: 60_000 })
    for (const one of [page, eddie]) {
      await expect(editorContent(one)).toContainText(`${criterion(1, 1)} at once from the train`, { timeout: 30_000 })
      await expect(editorContent(one)).toContainText(`${criterion(2, 2)} from the office`)
    }
    // The names at the carets stand in the text of the page, not in the document
    const words = async (one: Page) => (await documentText(one))!.replace(/Olivia Owner|Eddie Editor/g, '')
    expect(await words(page)).toBe(await words(eddie))
    await untilStored(team, spec.documents.requirements!, (md) => md.includes('at once from the train') && md.includes('from the office'), 'what both wrote')
    await expect(page.locator('.frame-foot')).toHaveCSS('height', '0px')
  })

  test('who may only read, a document that is approved, one that is empty, and texts that are wide or run from right to left', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const wide = `# Saved basket\n\n| ${Array.from({ length: 14 }, (_, n) => `Column ${n + 1} of the table`).join(' | ')} |\n|${' --- |'.repeat(14)}\n| ${Array.from({ length: 14 }, (_, n) => `averylongwordwithoutaspace${n}`).join(' | ')} |\n\nשלום עולם, זה סל הקניות של הלקוח.\n\n${'https://shop.test/'.padEnd(400, 'basket')}\n`
    const { team, url, spec } = await shop(await specsTeam(browser, TEAM), wide)
    const victor = team.people[VICTOR]!.page
    await victor.setViewportSize({ width: 1440, height: 900 })
    await openShown(victor, team, url(), ready(victor))
    // The text begins with the name: it stands there once
    await expect(editorContent(victor).getByRole('heading', { name: 'Saved basket' })).toBeInViewport()
    await expect(name(victor)).toHaveClass(/sr-only/)
    expect(await firstTextLine(victor, '[data-spec-page]')).toMatchObject({ text: 'Saved basket' })
    expect((await firstTextLine(victor, '[data-spec-page]')).top).toBeLessThan(160)
    await expect(editorContent(victor)).toHaveAttribute('contenteditable', 'false')
    expect(await modesOffered(victor)).not.toContain('editing')
    for (const size of [1440, 900, 390, 320]) {
      await victor.setViewportSize({ width: size, height: 800 })
      expect(await sideways(victor), `wider than ${size}`).toBeLessThanOrEqual(0)
      const [text, column] = await victor.evaluate(() => [document.querySelector('[data-frame-scroll]')!, document.querySelector('.frame-column')!].map((element) => element.scrollWidth - element.clientWidth))
      expect([text, column], `the text at ${size}`).toEqual([0, 0])
    }

    // Approved: the bar and the panel say so, and nobody types into it
    await lockDocument(team, spec.documents.requirements!, 'approved')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await tab(page, 'comments').click()
    await expect(approvedNotice(page)).toBeInViewport()
    await expect(page.locator('[data-frame-mode="suggesting"]')).toBeInViewport()

    // An empty document says where to write
    await seedDocument(team, spec.documents.design!, '')
    await openShown(page, team, url('design'), ready(page))
    await expect(name(page)).toBeInViewport()
    await expect(name(page)).not.toHaveClass(/sr-only/)
    await editorContent(page).click()
    await page.keyboard.type('It lives on the server.')
    await expect(editorContent(page)).toContainText('It lives on the server.')
  })

  test('a guest of the project, a picture of 4,000 pixels, a second tab, suggesting, and a project that is archived', async ({ page, browser, specsTeam, consoleGuard }) => {
    test.setTimeout(240_000)
    const { team, projectId, url, spec } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url(), ready(page))
    await tab(page, 'connections').click()

    // A picture wider than the column: as wide as the text, and nothing scrolls sideways
    await caretAtEndOf(page, 'What the shop keeps of a basket.')
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(4_000, 1_200)
      const context = canvas.getContext('2d')!
      context.fillStyle = 'teal'
      context.fillRect(0, 0, 4_000, 1_200)
      const data = new DataTransfer()
      data.items.add(new File([await canvas.convertToBlob({ type: 'image/png' })], 'plan of the shop.png', { type: 'image/png' }))
      const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
      // Firefox's ClipboardEvent drops the clipboardData it is given
      if (event.clipboardData !== data) Object.defineProperty(event, 'clipboardData', { value: data })
      document.querySelector('[data-spec-editor-content]')!.dispatchEvent(event)
    })
    const picture = editorContent(page).locator('[data-spec-image="image"] img')
    await expect(picture).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(4_000)
    for (const size of [1440, 900, 390]) {
      await page.setViewportSize({ width: size, height: 900 })
      const [column, drawn] = [(await page.locator('.frame-column').boundingBox())!, (await picture.boundingBox())!]
      expect(drawn.x, `the picture at ${size}`).toBeGreaterThanOrEqual(column.x)
      expect(drawn.x + drawn.width, `the picture at ${size}`).toBeLessThanOrEqual(column.x + column.width + 1)
      expect(await sideways(page), `wider than ${size}`).toBeLessThanOrEqual(0)
    }
    await page.setViewportSize({ width: 1440, height: 900 })

    // The same address in a second tab: the same text, and the parts as they stand in the first
    await page.locator('[data-frame-close-tree]').click()
    await expect(tree(page)).toBeHidden()
    const second = await page.context().newPage()
    await second.setViewportSize({ width: 1440, height: 900 })
    await second.goto(page.url())
    await expect(ready(second)).toBeVisible({ timeout: 30_000 })
    await expect(editorContent(second)).toContainText(criterion(12, 4))
    await expect(tree(second)).toBeHidden()
    await expect(tab(second, 'connections')).toHaveAttribute('aria-selected', 'true')
    await caretAtEndOf(second, 'What the shop keeps of a basket.')
    await second.keyboard.type(' Typed in the second tab.')
    await expect(editorContent(page)).toContainText('Typed in the second tab.')
    await second.close()

    // Suggesting: the bar says it, and what is typed is a suggestion
    await chooseMode(page, 'suggesting')
    await expect(page.locator('[data-frame-mode="suggesting"]')).toBeInViewport()
    await caretAtEndOf(page, 'As a customer, I want part 1, so that I need not search.')
    await page.keyboard.type(' Or wait.')
    await expect(editorContent(page).locator('[data-suggestion-id]').first()).toBeVisible()
    await untilStored(team, spec.documents.requirements!, (md) => md.includes('Typed in the second tab.') && !md.includes('Or wait.'), 'a suggestion is not the text')

    // A guest of the project: tree and text, no agent while the organisation keeps it from guests, and nothing refused
    const email = newAddress('ada')
    const invited = await clientOf(team).call('specs.guests.invite', { params: { orgId: team.orgId, projectId }, body: { email, wholeProject: true, role: 'editor', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
    if (invited.result !== 'invited') throw new Error('was a guest already')
    const guest = await newGuest(browser, email)
    await guest.page.setViewportSize({ width: 1440, height: 900 })
    await signInNew(guest.page, email, '/account')
    await guest.page.goto(invited.acceptUrl)
    signedInNow(guest)
    await guest.page.locator('[data-guest-open]').click()
    await expect(guest.page.locator('[data-guest-open]')).toHaveCount(0)
    await guest.page.goto(url())
    await expect(ready(guest.page)).toBeVisible({ timeout: 30_000 })
    await expect(inTree(guest.page, 'Saved basket')).toBeVisible()
    expect((await firstTextLine(guest.page, '[data-spec-page]')).top).toBeLessThan(160)
    await expect(tab(guest.page, 'agent')).toHaveCount(0)
    await expect(drawer(guest.page)).toHaveCount(0)
    await caretAtEndOf(guest.page, 'Typed in the second tab.')
    await guest.page.keyboard.type(' And by a guest.')
    await expect(editorContent(page)).toContainText('And by a guest.')
    expect(guest.refused).toEqual([])
    await expectNoSeriousViolations(guest.page)

    // The project is archived while the document is open: the page says that it is not there, with no empty frame around that
    consoleGuard.allow(/status of 404/)
    guest.consoleGuard.allow(/status of 40[34]/)
    await clientOf(team).call('specs.projects.delete', { params: { orgId: team.orgId, projectId } })
    await expect(page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
    await expect(frame(page)).toHaveCount(0)
  })

  test('the tree cannot be read, and answers that take their time', async ({ page, browser, specsTeam, consoleGuard }) => {
    test.setTimeout(180_000)
    consoleGuard.allow(/500|Failed to load resource/)
    const { team, url } = await shop(await specsTeam(browser, TEAM))
    await page.setViewportSize({ width: 1440, height: 900 })
    let isBroken = true
    await page.route(/\/contents\/tree(\?|$)/, (route) => (isBroken ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"made up"}}' }) : route.continue()))
    await openShown(page, team, url(), ready(page))
    await expect(editorContent(page)).toContainText(criterion(1, 1))
    const again = tree(page).getByRole('button', { name: en('specs.project.retry') })
    await expect(again).toBeVisible()
    await expect(drawer(page)).toBeVisible()
    isBroken = false
    await again.click()
    await expect(inTree(page, 'Saved basket')).toBeVisible()
    await page.unroute(/\/contents\/tree(\?|$)/)

    // Three seconds for every answer: the parts stand there and wait
    await page.route(/\/api\/v1\/orgs\//, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue().catch(() => {})
    })
    await page.goto(url())
    await expect(page.locator('main [aria-busy="true"], main [role="status"]').first()).toBeAttached()
    await expect(frame(page)).toBeVisible({ timeout: 30_000 })
    await expect(ready(page)).toBeVisible({ timeout: 60_000 })
    await expect(editorContent(page)).toContainText(criterion(1, 1), { timeout: 30_000 })
    await page.unroute(/\/api\/v1\/orgs\//)
  })

  test('on paper there is the text and nothing else, all of it', async ({ page, browser, browserName, specsTeam }) => {
    test.skip(browserName !== 'chromium', 'Playwright makes a PDF in Chromium only')
    const { team, url } = await shop(await specsTeam(browser, TEAM), requirements(20))
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.emulateMedia({ colorScheme: 'dark' })
    await openShown(page, team, url(), ready(page))
    await expect(editorContent(page)).toContainText(criterion(20, 4))
    await expect(drawer(page)).toBeVisible()
    const printed = async () => {
      const file = await pdfFile(new Uint8Array(await page.pdf({ format: 'A4', printBackground: true })))
      return { sheets: file.pages.length, text: file.pages.map((sheet) => sheet.text).join(' ').replace(/\s+/g, ' ') }
    }
    const around = [en('specs.frame.closeTree'), 'Card payment', 'Order confirmation', ...(['comments', 'connections', 'history'] as const).map((name) => en(`specs.frame.${name}`)), en('specs.project.tabs.items'), en('specs.agent.chat.questionLabel'), en('specs.editor.toolbar.insert')]
    const check = async () => {
      const paper = await printed()
      expect(paper.sheets).toBeGreaterThan(2)
      expect(paper.text).toContain('Saved basket')
      expect([...paper.text.matchAll(/Requirement (\d+): Part/g)].map((match) => Number(match[1]))).toEqual(Array.from({ length: 20 }, (_, n) => n + 1))
      expect(paper.text).toContain('part 4 of order 20')
      expect(around.filter((words) => paper.text.includes(words))).toEqual([])
    }
    await check()
    // With another tab, and the outline below the tree
    await tab(page, 'connections').click()
    await openOutline(page)
    await expect(page.locator('[data-outline]')).toBeVisible()
    await check()
  })

  test('axe finds nothing serious, light and dark, with each tab', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const { team, url } = await shop(await specsTeam(browser, TEAM), requirements(3))
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await openShown(page, team, url(), ready(page))
      await expect(frame(page)).toBeVisible()
      await expect(page.locator('[data-editor-sidebar]')).toHaveCount(0)
      await expect(page.locator('[data-phase-line]')).toBeVisible()
      expect(await isInDocumentMenu(page, '[data-download-spec]')).toBe(true)
      await expectNoSeriousViolations(page)
      for (const name of ['comments', 'connections', 'history'] as const) {
        await tab(page, name).click()
        await expect(page.locator(`[data-frame-page="${name}"]`)).toBeVisible()
        await expectNoSeriousViolations(page)
      }
      await tab(page, 'agent').click()
      await expect(drawer(page)).toBeVisible()
      await expectNoSeriousViolations(page)
    }
  })
})
