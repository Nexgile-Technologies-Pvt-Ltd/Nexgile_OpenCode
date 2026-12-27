/**
 * WEB-12 (#482) step 7 on the local stack, in every project of the config (WEB-11):
 *
 * - At 320, 390, 768, 1024 and 1280 px every shell page (signed out: sign-in and sign-up; signed in: new organisation,
 *   each account tab, the inbox, Agents, New workspace, every organisation settings page the owner has, a legal page
 *   and the not-found page) fits the window: `document.documentElement.scrollWidth <= window.innerWidth`, and the
 *   shell's own scrolling boxes (`#root`, the header and `main`) do not scroll sideways either, since the page scrolls
 *   inside `main`. A wide table scrolls inside its own region. The page's primary button, where it has one, is inside
 *   the window once scrolled to.
 * - Below 768 px the settings navigation is the list of pages at the top, a navigation landmark.
 * - At 200% root font size each heading of those pages shows whole (`scrollWidth <= clientWidth`), and every control of
 *   the shell's header is inside the window, on a second line where the first has no room for it.
 * - On a running workspace: at 767 px the shared app is compact (its top bar, no `[data-shell-desktop]`) and the
 *   project chat's box is 16 px; at 768 px neither. At 844 × 390 the box and its Send button are inside the window.
 */
import type { Browser, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { letGoOfLoadedPages } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { createReadyWorkspace, deleteWorkspaces } from './support/workspace.ts'

const WIDTHS = [320, 390, 768, 1024, 1280] as const
const viewportOf = (width: number) => ({ width, height: width < 768 ? 844 : 800 })

interface ShellPage {
  path: string
  /** The accessible name of the page's primary button */
  primary?: string
  /** What shows once the page's lazy parts have arrived */
  ready?: string
}

/**
 * The usage page's chart is a lazy part: Firefox and WebKit report a module import that the next navigation cuts off
 * as an uncaught error, so the walk waits for it.
 */
const LAZY_PARTS: Readonly<Record<string, string>> = { usage: '[data-usage-chart]' }

/**
 * What scrolls sideways: the document, or one of the shell's own boxes (each `<what> <scrollWidth>><width>`, with the
 * outermost elements that reach past its edge, for the failure's message).
 */
function sideways(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wide: string[] = []
    const describe = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.getAttribute('class') ?? '').split(' ').slice(0, 4).join('.')}`
    // Inside a box that scrolls (a table's region) an element widens only that box, unless it is placed against an
    // ancestor outside it (absolute, fixed)
    const scrolledIn = (el: Element, box: Element) => {
      for (let up = el.parentElement; up && up !== box; up = up.parentElement) {
        if (getComputedStyle(up).overflowX !== 'visible' && getComputedStyle(el).position !== 'absolute' && getComputedStyle(el).position !== 'fixed') return true
      }
      return false
    }
    // When no box reaches past the edge, something draws past its own box (WebKit's <select> draws its longest option):
    // name the innermost element that is wider inside than out, and its children
    const pastEdge = (box: Element) => {
      const edge = box.getBoundingClientRect().left + box.clientWidth + 1
      const past = [...box.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > edge && !scrolledIn(el, box))
      if (past.length > 0) return past.slice(0, 3).map(describe).join(' ')
      const wider = [...box.querySelectorAll('*')].filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && !scrolledIn(el, box)).at(-1)
      return wider ? `inside ${describe(wider)} ${wider.scrollWidth}>${wider.clientWidth}: ${[...wider.children].map(describe).join(' ')}` : ''
    }
    const root = document.documentElement
    if (root.scrollWidth > window.innerWidth) wide.push(`html ${root.scrollWidth}>${window.innerWidth}`)
    for (const box of [document.getElementById('root'), document.querySelector('[data-shell-frame] > header'), document.getElementById('main')]) {
      if (box && box.scrollWidth > box.clientWidth + 1) wide.push(`${box.id || box.tagName.toLowerCase()} ${box.scrollWidth}>${box.clientWidth}: ${pastEdge(box)}`)
    }
    return wide
  })
}

/** The page's heading shows, nothing says it is loading, and its lazy parts have arrived. */
async function settled(page: Page, ready?: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText(en('web.shell.loading'), { exact: true })).toHaveCount(0, { timeout: 30_000 })
  if (ready) await expect(page.locator(ready).first()).toBeVisible({ timeout: 30_000 })
}

async function checkFits(page: Page, shellPage: ShellPage, width: number): Promise<void> {
  await page.setViewportSize(viewportOf(width))
  await letGoOfLoadedPages(page)
  await page.goto(shellPage.path)
  await settled(page, shellPage.ready)
  // Soft: one run lists every page that does not fit
  expect.soft(await sideways(page), `${shellPage.path} at ${width} px`).toEqual([])
  if (shellPage.primary) {
    const button = page.getByRole('button', { name: shellPage.primary, exact: true }).first()
    const { width: inner, height } = viewportOf(width)
    // Scrolled to and measured in one go, and again while the page still grows: on a slow computer a part above the
    // button is drawn between the two, and moves it. As long as `settled` waits: after dozens of pages Firefox stands
    // still for some seconds now and then, also in the middle of a measurement
    const outside = async () => {
      await button.scrollIntoViewIfNeeded()
      const box = await button.boundingBox()
      return box && box.x >= 0 && box.x + box.width <= inner && box.y >= 0 && box.y + box.height <= height ? '' : JSON.stringify(box)
    }
    await expect.soft.poll(outside, { message: `${shellPage.path} at ${width} px: ${shellPage.primary}`, timeout: 30_000 }).toBe('')
  }
}

/** Each heading of the page shows whole at 200% root font size. */
async function clippedHeadings(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    document.documentElement.style.fontSize = '200%'
    return [...document.querySelectorAll('h1, h2, h3')]
      .filter(heading => heading.getClientRects().length > 0 && heading.scrollWidth > heading.clientWidth + 1)
      .map(heading => `${heading.tagName} "${heading.textContent?.slice(0, 40)}" ${heading.scrollWidth}>${heading.clientWidth}`)
  })
}

/** The header's controls that are not wholly in the window, at the text size the page has now. */
async function headerControlsOutside(page: Page): Promise<string[]> {
  return page.evaluate(() => [...document.querySelectorAll('[data-shell-header-end]')].flatMap(end => [...end.parentElement!.querySelectorAll('a, button')])
    .map(control => ({ box: control.getBoundingClientRect(), name: control.getAttribute('aria-label') ?? control.textContent?.trim().slice(0, 40) }))
    .filter(({ box }) => box.width > 0 && (box.left < 0 || box.right > window.innerWidth + 1))
    .map(({ box, name }) => `${name}: ${Math.round(box.left)} to ${Math.round(box.right)} of ${window.innerWidth}`))
}

async function signedOutPage(browser: Browser): Promise<{ page: Page; close(): Promise<void> }> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL })
  const page = await context.newPage()
  return { page, close: () => context.close() }
}

/**
 * The organisation settings pages the owner has, from the settings navigation. A new organisation's plan has no single
 * sign-on: its page reads the domains and providers, and the browser logs the 402 the platform answers.
 */
async function settingsPages(page: Page, orgSlug: string, consoleGuard: { allow(pattern: RegExp): void }): Promise<ShellPage[]> {
  consoleGuard.allow(/status of 402/)
  await page.setViewportSize(viewportOf(1280))
  await page.goto(`/o/${orgSlug}/settings/general`)
  await settled(page)
  const links = page.locator('[data-settings-nav]')
  await expect(links.first()).toBeVisible()
  const ids = await links.evaluateAll(items => items.map(item => item.getAttribute('data-settings-nav')!))
  expect(ids.length).toBeGreaterThan(3)
  return ids.map(id => ({ path: `/o/${orgSlug}/settings/${id}`, ready: LAZY_PARTS[id] }))
}

test.describe('shell pages at each width', () => {
  test('signed out: sign-in and sign-up fit and show their button', async ({ browser }) => {
    const { page, close } = await signedOutPage(browser)
    try {
      for (const width of WIDTHS) {
        await checkFits(page, { path: '/sign-in', primary: en('web.signIn.continue') }, width)
        await checkFits(page, { path: '/sign-up', primary: en('web.signUp.continue') }, width)
      }
    } finally {
      await close()
    }
  })

  test('settings dialogs keep their title and actions in place while the body scrolls', async ({ page, org }) => {
    for (const [path, trigger] of [
      ['connections', en('web.settings.connections.connectTitle')],
      ['secrets', en('web.settings.secrets.add')],
    ] as const) {
      await page.goto(`/o/${org.slug}/settings/${path}`)
      const opener = page.getByRole('button', { name: trigger, exact: true })
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 320 })
        await opener.focus()
        await page.keyboard.press('Enter')
        const dialog = page.getByRole('dialog')
        const header = dialog.locator('[data-dialog-header]')
        const footer = dialog.locator('[data-dialog-footer]')
        await expect(header).toBeVisible()
        const top = (await header.boundingBox())!.y
        const bottom = (await footer.boundingBox())!.y
        expect(await dialog.locator('[data-dialog-body]').evaluate(body => {
          body.scrollTop = body.scrollHeight
          return body.scrollTop
        })).toBeGreaterThan(0)
        await expect(header).toBeInViewport({ ratio: 1 })
        await expect(footer).toBeInViewport({ ratio: 1 })
        expect((await header.boundingBox())!.y).toBeCloseTo(top)
        expect((await footer.boundingBox())!.y).toBeCloseTo(bottom)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
        await expect(opener).toBeFocused()
      }
    }
  })

  // A test for each width: all five in one are 145 pages, more than Firefox opens on GitHub's machine in ten minutes
  for (const width of WIDTHS) {
    test(`signed in, ${width} px: every page of the shell fits, with its primary button in the window`, async ({ page, org, consoleGuard }) => {
      test.setTimeout(300_000)
      // The pages that name no organisation show the one that the shared session used last. It may be another worker's, deleted meanwhile
      consoleGuard.allow(new RegExp(`/api/v1/orgs/(?!${org.id})[0-9a-f-]{36}/flags$`))
      const pages: ShellPage[] = [
        { path: '/orgs/new', primary: en('web.orgs.create.submit') },
        { path: '/account/profile' },
        { path: '/account/notifications' },
        { path: '/account/api-tokens', primary: en('web.apiTokens.create.open') },
        { path: '/account/privacy' },
        { path: '/inbox' },
        { path: `/o/${org.slug}/agents`, primary: en('cloud.agents.newWorkspace') },
        { path: `/o/${org.slug}/agents/new`, primary: en('cloud.newWorkspace.create') },
        ...await settingsPages(page, org.slug, consoleGuard),
        { path: `/o/${org.slug}/settings/members#invite`, primary: en('web.settings.invite.sendNone') },
        { path: '/legal/terms' },
        { path: '/no-such-page' },
      ]
      for (const shellPage of pages) await checkFits(page, shellPage, width)
    })
  }

  test('below 768 px the settings navigation is the list of pages at the top; from 768 px the side list', async ({ page, org }) => {
    const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
    await page.setViewportSize(viewportOf(767))
    await page.goto(`/o/${org.slug}/settings/members`)
    await settled(page)
    await expect(nav).toHaveCount(1)
    const picker = nav.getByRole('combobox', { name: en('web.settings.pickerLabel') })
    await expect(picker).toBeVisible()
    const top = await picker.boundingBox()
    const heading = await page.getByRole('heading', { level: 1 }).boundingBox()
    expect(top!.y).toBeLessThan(heading!.y)
    await picker.selectOption('general')
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/settings/general$`))

    await page.setViewportSize(viewportOf(768))
    await expect(nav).toHaveCount(1)
    await expect(nav.locator('[data-settings-nav="members"]')).toBeVisible()
    await expect(page.locator('#settings-page-picker')).toBeHidden()
  })

  test('at 200% root font size every heading shows whole, and every control of the header is in the window', async ({ page, org, consoleGuard }) => {
    test.setTimeout(300_000)
    const pages: ShellPage[] = [
      { path: '/orgs/new' },
      { path: '/account/profile' },
      { path: '/inbox' },
      { path: `/o/${org.slug}/agents` },
      { path: `/o/${org.slug}/agents/new` },
      { path: `/o/${org.slug}/home` },
      { path: `/o/${org.slug}/specs/start` },
      ...await settingsPages(page, org.slug, consoleGuard),
      { path: `/o/${org.slug}/settings/members#invite` },
      { path: '/no-such-page' },
    ]
    for (const width of [390, 1280]) {
      await page.setViewportSize(viewportOf(width))
      for (const { path, ready } of pages) {
        await page.goto(path)
        await settled(page, ready)
        expect.soft(await clippedHeadings(page), `${path} at ${width} px`).toEqual([])
        expect.soft(await headerControlsOutside(page), `the header of ${path} at ${width} px`).toEqual([])
      }
    }
  })

  test('at 200% root font size a second column leaves the first one its room: the steps of Setup, the form to invite people', async ({ page, org }) => {
    for (const [path, first] of [['setup', '[data-setup-step]'], ['members#invite', '[data-invite-people] form']] as const) {
      await page.setViewportSize(viewportOf(1280))
      await page.goto(`/o/${org.slug}/settings/${path}`)
      await settled(page, first)
      const part = page.locator(first).first()
      // side by side with letters as usual
      expect((await part.boundingBox())!.width).toBeLessThan(700)
      await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
      for (const width of [1280, 1440]) {
        await page.setViewportSize(viewportOf(width))
        expect((await part.boundingBox())!.width, `${path} at ${width} px`).toBeGreaterThan(500)
      }
    }
  })
})

test.describe('the workspace page', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  // The page leaves the app before its workspace's runner goes, so no read is cut off by the deletion
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
  })

  test('compact at 767 px with 16 px fields, the desktop layout at 768 px; at 844 × 390 the box and Send show', async ({ page, org, fakeGithub, fakeModel }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 1280, height: 800 })
    await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel })
    const box = page.getByTestId('project-chat-input')
    const send = page.getByTestId('project-chat-send')
    const desktop = page.locator('[data-shell-desktop]')
    // One bell at every width, in the header of the shell above the workspace
    const bell = page.locator('[data-notification-bell]')
    await expect(box).toBeVisible()

    await page.setViewportSize({ width: 767, height: 844 })
    await expect(desktop).toHaveCount(0)
    await expect(bell).toHaveCount(1)
    await expect(bell).toBeVisible()
    await expect(box).toBeVisible()
    expect(await box.evaluate(el => getComputedStyle(el).fontSize)).toBe('16px')
    expect(await sideways(page)).toEqual([])

    await page.setViewportSize({ width: 768, height: 844 })
    await expect(desktop).toHaveCount(1)
    await expect(bell).toHaveCount(1)
    await expect(bell).toBeVisible()
    await expect(box).toBeVisible()
    expect(await box.evaluate(el => getComputedStyle(el).fontSize)).not.toBe('16px')

    // A phone on its side
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(box).toBeVisible()
    for (const control of [box, send]) {
      await control.scrollIntoViewIfNeeded()
      const where = await control.boundingBox()
      expect(where && where.y >= 0 && where.y + where.height <= 390 && where.x >= 0 && where.x + where.width <= 844, JSON.stringify(where)).toBe(true)
    }
    expect(await sideways(page)).toEqual([])
  })
})
