/**
 * Every page of Studio with all of its new parts on, held against the same demands (END-5, #2215): Back, Forward, a reload in the middle and a second tab show what was there, words that
 * somebody looked for stay in the address, nothing slides or turns for somebody who wants less movement, and a phone shows all of it with room for a thumb.
 */
import type { Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { lostInLowWindow } from '@nexgile/ui/low-window'
import { lostOnPaper } from '@nexgile/ui/on-paper'
import { palePartsOf } from '@nexgile/ui/pale-parts'
import { allowsNothing, hasNoRoom } from '@nexgile/ui/strict-browser'
import { lostWithWideText } from '@nexgile/ui/wide-text'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { makeJudge } from './support/judges.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, othersAreDeleted, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  othersAreDeleted(consoleGuard, org)
  // the pages of a hosted Runtime say that there is none
  consoleGuard.allow(/\/studio\/hosted\//)
  await openStudio(page.request, org, { every: true })
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const PARTS = ['the organisation', 'a project'] as const
/** The pages of `studio/paths.ts` that need nothing but a project. */
async function pagesOf(page: Page, org: StudioOrg, part: (typeof PARTS)[number]): Promise<string[]> {
  await makeJudge(page.request, org)
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  if (part === 'a project') return ['', '/code', '/map', '/documents', '/tables', '/assistant', '/try', '/tests', '/versions', '/releases', '/git', '/members'].map((rest) => `${projectPath(org, project)}${rest}`)
  const pages = [
    '', '/start', '/runtimes', '/runtimes/hosted', '/runtimes/hosted/state', '/runtimes/hosted/copies', '/runtimes/hosted/move', '/all-runtimes', '/all-runtimes/use', '/builders', '/findings', '/findings/all',
    '/findings/report', '/findings/messages', '/findings/audit', '/agents', `/agents/${project.id}/letter-reader`, '/agents/outside/new', '/store', '/store/ready/help-answers', '/store/giving', '/content-rules',
    '/content-rules/try', '/skills', '/skills/new', '/skills/ready', '/skills/address', '/decision-tables', '/programs', '/access', '/units',
  ]
  return [...pages.map((rest) => `/o/${org.slug}/studio${rest}`), `/o/${org.slug}/settings/new-parts`]
}

const isThere = async (page: Page, what: string) => {
  // a page that nobody opened yet is built first on a developer's machine
  await expect(page.locator('main h1').first(), what).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main [aria-busy="true"], main [class*="animate-pulse"], main [data-loading]'), what).toHaveCount(0, { timeout: 60_000 })
}
/** What stands on a page, without what a minute later has other words: its headings, and its buttons and fields. */
const standsOn = (page: Page): Promise<string[]> =>
  page.locator('main').first().evaluate((all) => [...all.querySelectorAll('h1, h2, h3, button, input, select, [role=tab]')]
    .filter((one) => one.checkVisibility())
    .map((one) => `${one.tagName} ${(one.getAttribute('aria-label') ?? ('labels' in one && one.tagName !== 'BUTTON' ? (one as HTMLInputElement).labels?.[0]?.textContent : one.textContent) ?? '').trim()}`))
/** As a link of the app goes there: without loading the app again. */
const follow = (page: Page, path: string) => page.evaluate((to) => {
  history.pushState({}, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
}, path)

for (const part of PARTS) {
  test(`${part}: Back, Forward, a reload in the middle and a second tab show each page as it was`, async ({ page, org }) => {
    test.setTimeout(900_000)
    const pages = await pagesOf(page, org, part)
    const broken: string[] = []
    page.on('pageerror', (error) => broken.push(`${page.url()}: ${error.message}`))
    const seen = new Map<string, string[]>()
    const same = async (shown: Page, path: string, how: string) => {
      await expect.soft(shown, `${path}, ${how}`).toHaveURL((url) => url.pathname === path)
      await isThere(shown, `${path}, ${how}`)
      await expect.soft.poll(() => standsOn(shown), `${path}, ${how}`).toEqual(seen.get(path))
    }
    await page.goto(pages[0]!)
    for (const path of pages) {
      if (path !== pages[0]) await follow(page, path)
      await isThere(page, path)
      // a part of the page may come a moment after its heading: it is read when nothing was added for a second and a half
      let before: string[] = []
      await expect.poll(async () => {
        const now = await standsOn(page)
        const isStill = now.length > 0 && before.join('\n') === now.join('\n')
        before = now
        return isStill
      }, { message: path, intervals: [1_500] }).toBe(true)
      await isThere(page, path)
      seen.set(path, await standsOn(page))
    }
    for (const path of pages.slice(0, -1).toReversed()) {
      await page.goBack()
      await same(page, path, 'after Back')
    }
    const second = await page.context().newPage()
    second.on('pageerror', (error) => broken.push(`${second.url()}: ${error.message}`))
    for (const path of pages.slice(1)) {
      await page.goForward()
      // it is asked for again before its answers are there
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.reload()
      await same(page, path, 'after Forward and two reloads')
      await second.goto(path)
      await same(second, path, 'in a second tab')
    }
    await second.close()
    expect(broken).toEqual([])
  })
}

for (const part of PARTS) {
  test(`${part}: in a browser that keeps nothing and refuses what it can, and in one without room, each page shows what it shows in any other`, async ({ page, org }) => {
    test.setTimeout(900_000)
    const broken: string[] = []
    const strict = await Promise.all([allowsNothing, hasNoRoom].map(async (kind) => {
      const other = await page.context().newPage()
      other.on('pageerror', (error) => broken.push(`${kind.name}, ${other.url()}: ${error.message}`))
      await other.addInitScript(kind)
      return [kind.name, other] as const
    }))
    for (const path of await pagesOf(page, org, part)) {
      await page.goto(path)
      await isThere(page, path)
      for (const [name, other] of strict) {
        await other.goto(path)
        await isThere(other, `${path}, ${name}`)
      }
      await expect.soft.poll(async () => {
        const [usual, ...others] = await Promise.all([page, ...strict.map(([, other]) => other)].map(standsOn))
        return others.filter((one) => one.join('\n') !== usual!.join('\n'))
      }, path).toEqual([])
    }
    expect(broken).toEqual([])
  })
}

/** What slides, turns or grows: everything that moves beside a colour and a shadow. */
const moving = (all: Element) => [...all.querySelectorAll('*')].flatMap((one) => ['', '::before', '::after'].flatMap((part) => {
  const { transitionProperty, transitionDuration, animationName, animationDuration, scrollBehavior } = getComputedStyle(one, part)
  const lasts = (times: string) => times.split(',').some((time) => Number.parseFloat(time) * (time.trim().endsWith('ms') ? 1 : 1000) > 1)
  const isMoved = lasts(transitionDuration) && /all|transform|translate|rotate|scale|width|height|top|right|bottom|left|inset|margin|padding|grid|flex/.test(transitionProperty)
  const words = [isMoved && `changes ${transitionProperty}`, animationName !== 'none' && lasts(animationDuration) && `plays ${animationName}`, scrollBehavior === 'smooth' && 'scrolls smoothly'].filter((word) => word !== false)
  return words.length > 0 ? [`${one.tagName.toLowerCase()}${part}.${one.getAttribute('class') ?? ''}: ${words.join(', ')}`] : []
}))

for (const part of PARTS) {
  test(`${part}: words that somebody looked for stay after a reload and after Back, and nothing slides or turns for somebody who wants less movement`, async ({ page, org }) => {
    test.setTimeout(900_000)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const all = await pagesOf(page, org, part)
    // and the lists that stand behind a word in the address
    const pages = [...all, ...(part === 'a project' ? [`${all[0]}/tests?page=judges`] : [`/o/${org.slug}/studio/content-rules?view=sets&set=iso-27001`])]
    const searched: string[] = []
    // no filters of a list, but tools inside the page, as in any editor: "Find in all files" (it has a key of its own) and "Find a step" (Enter goes from one to the next in the picture)
    const fields = page.locator('main input[type=search]:visible:not([aria-keyshortcuts]):not([role=search]:has([data-search-count]) > input)')
    const hold = async (path: string, how: string, count: number) => {
      for (let at = 0; at < count; at++) await expect.soft(fields.nth(at), `${path}, field ${at + 1}, ${how}`).toHaveValue('refund')
    }
    for (const path of pages) {
      await page.goto(path)
      // also while the page waits for its answers
      expect.soft(await page.locator('body').evaluate(moving), `${path}, while it waits`).toEqual([])
      await isThere(page, path)
      expect.soft(await page.locator('body').evaluate(moving), path).toEqual([])
      const count = await fields.count()
      if (count === 0) continue
      searched.push(path)
      for (let at = 0; at < count; at++) {
        await fields.nth(at).fill('refund')
        await fields.nth(at).press('Enter')
        await expect.soft(page, `${path}, field ${at + 1}, its search is in the address`).toHaveURL((url) => url.search.split('refund').length === at + 2)
        await isThere(page, path)
      }
      const address = page.url()
      await page.reload()
      await isThere(page, path)
      await hold(path, 'after a reload', count)
      await follow(page, pages.find((other) => other !== path)!)
      await isThere(page, path)
      await page.goBack()
      await expect.soft(page, `${path}, after Back`).toHaveURL(address)
      await isThere(page, path)
      await hold(path, 'after Back', count)
    }
    // the list of the notices, which is there only as long as one is
    const notices = await page.evaluate(() => document.body.appendChild(Object.assign(document.createElement('ol'), { id: 'notices-of-the-test' })).toggleAttribute('data-sonner-toaster'))
    expect([notices, await page.locator('#notices-of-the-test').evaluate((one) => getComputedStyle(one).transitionProperty)]).toEqual([true, 'none'])
    const found = searched.map((path) => path.slice(path.lastIndexOf('/')))
    expect(found).toEqual(expect.arrayContaining(part === 'a project' ? ['/tests?page=judges'] : ['/access', '/agents', '/store', '/ready', '/content-rules?view=sets&set=iso-27001']))
  })
}

/**
 * What stands only in the small box at the mouse is not there for a finger, for the keyboard and for most who listen, so the words of a `title` stand on the
 * page as well. Four may be without that: the name of a button with a picture or a sign, the exact time behind "3 days ago", a picture whose numbers stand in
 * a table beside it, and what stands behind this very link (`data-more-inside`). And two parts of a page with the same name are one and the same to whoever goes from part to part.
 */
const notForAll = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const plain = (words: string | null | undefined) => (words ?? '').replace(/\s+/g, '')
    const main = document.querySelector('main')!
    const all = plain(document.body.textContent)
    const byMouse = [...main.querySelectorAll<HTMLElement>('[title]:not(time, svg *, iframe)')]
      .filter((one) => one.checkVisibility() && /[\p{L}\p{N}]/u.test(one.textContent!) && !one.hasAttribute('aria-label') && !one.closest('[data-more-inside], [aria-hidden="true"]') && !all.includes(plain(one.title)))
      .map((one) => `only at the mouse, "${one.textContent!.trim().slice(0, 60)}": ${one.title}`)
    const wordsOf = (ids: string | null) => (ids?.split(' ') ?? []).map((id) => document.getElementById(id)?.textContent ?? '').join(' ')
    const names = [...main.querySelectorAll('section, aside, nav, form, [role="region"], [role="search"]')].filter((one) => one.checkVisibility())
      .map((one) => [one.hasAttribute('aria-labelledby') ? wordsOf(one.getAttribute('aria-labelledby')) : (one.getAttribute('aria-label') ?? ''), one.tagName, wordsOf(one.getAttribute('aria-describedby'))])
      .filter(([name]) => name!.trim() !== '').map((words) => words.join(' ').trim())
    return [...byMouse, ...names.filter((one, at) => names.indexOf(one) !== at).map((one) => `two parts with the same name: ${one}`)]
  })

for (const part of PARTS) {
  test(`${part}: on a phone each page is as wide as the window, without a broken word, a thumb finds each button, field and link, and nothing is said only at the mouse`, async ({ page, org }) => {
    test.setTimeout(900_000)
    const wrong: string[] = []
    for (const path of await pagesOf(page, org, part)) {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(path)
      await isThere(page, path)
      wrong.push(...(await notForAll(page)).map((one) => `${path}: ${one}`))
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        await expectNoSidewaysScroll(page, path).catch((error: Error) => wrong.push(`${path} at ${width}: ${error.message}`))
      }
    }
    expect(wrong).toEqual([])
  })
}

// WCAG 1.4.12, the colours that somebody chose for the whole system, and WCAG 1.4.11
for (const part of PARTS) {
  test(`${part}: no page loses anything with wider spaces between letters and lines or in a contrast theme, and nothing without words is too pale`, async ({ page, org, browserName }) => {
    test.skip(browserName !== 'chromium', 'one browser says it for all')
    test.setTimeout(900_000)
    const lost: string[] = []
    for (const path of await pagesOf(page, org, part)) {
      // so high that the whole page is in the window, where both look
      await page.setViewportSize({ width: 1280, height: 2600 })
      await page.goto(path)
      await isThere(page, path)
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme })
        // with the line of the focus, at so many presses of Tab
        lost.push(...(await palePartsOf(page, { stops: 25 })).map((what) => `${path}, ${colorScheme}: ${what}`))
      }
      lost.push(...(await lostInHighContrast(page, { stops: 0 })).map((what) => `${path}, in a contrast theme: ${what}`))
      for (const width of [1280, 320]) {
        await page.setViewportSize({ width, height: 2600 })
        lost.push(...(await lostWithWideText(page)).map((what) => `${path} at ${width}, with wider spaces: ${what}`))
      }
    }
    expect(lost).toEqual([])
  })
}

// an office laptop that draws everything at 125 %, and a telephone on its side
for (const part of PARTS) {
  test(`${part}: in a low window each button and field of a page can be reached, and what stays in its place leaves room`, async ({ page, org, browserName }) => {
    test.skip(browserName !== 'chromium', 'one browser says it for all')
    test.setTimeout(900_000)
    const lost: string[] = []
    for (const path of await pagesOf(page, org, part)) {
      await page.goto(path)
      await isThere(page, path)
      for (const [width, height] of [[1093, 500], [844, 390]] as const) {
        await page.setViewportSize({ width, height })
        lost.push(...(await lostInLowWindow(page)).map((what) => `${path} at ${width} x ${height}: ${what}`))
      }
    }
    expect(lost).toEqual([])
  })
}

for (const part of PARTS) {
  test(`${part}: each page is whole on paper`, async ({ page, org }) => {
    test.setTimeout(900_000)
    const lost: string[] = []
    for (const path of await pagesOf(page, org, part)) {
      await page.goto(path)
      await isThere(page, path)
      lost.push(...(await lostOnPaper(page)).map((what) => `${path}: ${what}`))
    }
    expect(lost).toEqual([])
  })
}

test('what somebody chose above a list stays after a reload and after Back', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  const judges = page.locator('[data-chips="judges"] [data-chip="safety"]')
  const points = page.locator('[data-segments="laws-tab"] [data-segment="points"]')
  const list = page.locator('select[data-rules-choice="laws-list"]')
  const lists: ReadonlyArray<readonly [path: string, choose: () => Promise<void>, holds: () => Promise<void>]> = [
    [`${projectPath(org, project)}/tests?page=judges`, () => judges.click(), () => expect(judges).toHaveAttribute('aria-pressed', 'true')],
    [`/o/${org.slug}/studio/content-rules?view=sets&set=iso-27001`, async () => {
      await points.click()
      await list.selectOption('yours')
    }, async () => {
      await expect(points).toHaveAttribute('aria-pressed', 'true')
      await expect(list).toHaveValue('yours')
    }],
  ]
  for (const [path, choose, holds] of lists) {
    await page.goto(path)
    await isThere(page, path)
    await choose()
    await holds()
    const address = page.url()
    await page.reload()
    await isThere(page, path)
    await holds()
    await follow(page, `/o/${org.slug}/studio/agents`)
    await isThere(page, 'another page')
    await page.goBack()
    await expect(page).toHaveURL(address)
    await isThere(page, path)
    await holds()
  }
})
