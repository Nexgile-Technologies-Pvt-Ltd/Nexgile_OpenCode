/**
 * Studio with a contrast theme of the system (#1351; the high-contrast mode of Windows, `forced-colors: active`). The browser then leaves out
 * backgrounds and shadows, and with them what the app says by a tint or a ring. `packages/ui/src/styles/forced-colors.css` says it another way.
 */
import type { Page } from '@playwright/test'
import { lostInHighContrast } from '@nexgile/ui/high-contrast'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { colleagueSaves } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { judgesPath, makeJudge } from './support/judges.ts'
import { leaveStudio, openStudio, othersAreDeleted, setGaps } from './support/studio.ts'
import { approvers, ROWS, tablesPath } from './support/tables.ts'

test.beforeEach(async ({ page, org, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari has no such mode')
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

/**
 * Puts into the page what the tests ask about an element: the pair of colours behind its words, and the line around it. Answers how much a mark
 * and words have to stand out at the least.
 */
async function openWithTheme(page: Page, path: string, sign = '[data-studio-area]'): Promise<{ mark: number; words: number }> {
  await page.goto(path)
  await expect(page.locator(sign).first()).toBeVisible()
  return page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    /** The colour on top of another one, as red, green and blue. */
    const mixed = (over: string, under: string): number[] => {
      canvas.fillStyle = under
      canvas.fillRect(0, 0, 1, 1)
      canvas.fillStyle = over
      canvas.fillRect(0, 0, 1, 1)
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const light = (color: number[]) => color.map((part) => part / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)).reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index]!, 0)
    const probe = document.createElement('i')
    probe.style.cssText = 'position:fixed;forced-color-adjust:none'
    document.body.append(probe)
    const colorOf = (name: string) => {
      probe.style.color = name
      return getComputedStyle(probe).color
    }
    const system = { page: colorOf('Canvas') }
    const contrast = (one: string, other: string) => {
      const [bright, dark] = [light(mixed(one, system.page)), light(mixed(other, system.page))].sort((a, b) => b - a) as [number, number]
      return (bright + 0.05) / (dark + 0.05)
    }
    // The colours are the person's own: what is chosen can stand out only as much as their colour for it does
    const least = { mark: Math.min(3, contrast(colorOf('Highlight'), system.page)), words: Math.min(4.5, contrast(colorOf('HighlightText'), colorOf('Highlight'))) }
    probe.remove()
    const look = (element: Element) => {
      const style = getComputedStyle(element)
      const hasLine = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2
      return {
        name: `${element.tagName.toLowerCase()} “${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 40)}”`,
        /** How far its area and its line stand out from the page. 1 is not at all. */
        area: contrast(style.backgroundColor, system.page),
        line: hasLine ? contrast(style.outlineColor, system.page) : 1,
        border: style.borderTopStyle !== 'none' && Number.parseFloat(style.borderTopWidth) >= 1 ? contrast(style.borderTopColor, system.page) : 1,
        /** Its words on its own area. Without `none`, the browser puts a box in the colour of the page behind them. */
        words: contrast(style.color, style.forcedColorAdjust === 'none' ? style.backgroundColor : system.page),
      }
    }
    Object.assign(window, { look, system, contrast })
    return least
  })
}

interface Look { name: string; area: number; line: number; border: number; words: number }
type InPage = typeof window & { look(element: Element): Look; system: { page: string }; contrast(one: string, other: string): number }

const CHOSEN = ':is([aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-pressed="true"])'

for (const scheme of ['dark', 'light'] as const) {
  test(`with a ${scheme} contrast theme it is seen on every page what is chosen and which button comes first`, async ({ page, org }) => {
    test.slow()
    const files = example('refund')
    const project = await makeProject(page.request, org, 'Refunds', [...files, approvers(ROWS)])
    const flow = files.find(({ path }) => path === 'workflows/refund.yaml')!
    await colleagueSaves(page, org, project, 1, [{ path: flow.path, content: flow.content.replace('title: Read the letter', 'title: Read the whole letter') }])
    await page.emulateMedia({ forcedColors: 'active', colorScheme: scheme })
    const at = (rest: string) => `${projectPath(org, project)}${rest}`
    /** The page, how many things are chosen on it at the least, and a button that comes first there. */
    const pages: readonly (readonly [path: string, chosen: number, first?: string])[] = [
      [`/o/${org.slug}/studio`, 1, 'New project'],
      [at('?workflow=refund&step=book'), 3],
      [at('/code?file=workflows/refund.yaml'), 3],
      [at('/map'), 2, 'Begin with the first one'],
      [tablesPath(org, project, { rule: 'who-approves' }), 3],
      [at('/versions?from=1&to=2'), 3],
      [at('/versions?from=1&to=2&show=files'), 4],
      [at('/tests'), 2],
      [at('/releases'), 2],
    ]
    for (const [path, count, first] of pages) {
      await test.step(path.replace(at(''), ''), async () => {
        const least = await openWithTheme(page, path)
        const chosen = page.locator(CHOSEN).filter({ visible: true })
        await expect.poll(() => chosen.count()).toBeGreaterThanOrEqual(count)
        const looks = await chosen.evaluateAll((all) => all.map((element) => (window as InPage).look(element)))
        for (const { name, area, line, words } of looks) {
          expect(Math.max(area, line), `${name} is seen as chosen`).toBeGreaterThanOrEqual(least.mark)
          expect(words, `the words of ${name}`).toBeGreaterThanOrEqual(least.words)
        }
        if (!first) return
        const button = await page.locator('[data-studio-area]').getByRole('button', { name: first }).or(page.locator('[data-studio-area]').getByRole('link', { name: first })).first().evaluate((element) => (window as InPage).look(element))
        expect(button.border, `${first} has an edge`).toBeGreaterThanOrEqual(least.mark)
        expect(button.words, `the words of ${first}`).toBeGreaterThanOrEqual(least.words)
      })
    }
  })
}

test('with a contrast theme Tab shows at every stop where the focus is, and nothing cuts the line off', async ({ page, org }) => {
  test.slow()
  const project = await makeProject(page.request, org, 'Refunds', [...example('refund'), approvers(ROWS)])
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' })
  const places: readonly (readonly [path: string, sign: string])[] = [
    [projectPath(org, project, { workflow: 'refund', step: 'book' }), '[data-step="book"]'],
    [`${projectPath(org, project)}/code?file=workflows/refund.yaml`, '.cm-line'],
    [`${projectPath(org, project)}/map`, '[data-map-row]'],
    [tablesPath(org, project, { rule: 'who-approves' }), '[data-cell]'],
  ]
  for (const [path, sign] of places) {
    const least = await openWithTheme(page, path)
    await expect(page.locator(sign).first()).toBeVisible()
    const seen = new Set<string>()
    for (let stop = 0; stop < 40; stop += 1) {
      await page.keyboard.press('Tab')
      const now = await page.evaluate(() => {
        const element = document.activeElement!
        if (element === document.body) return null
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        const room = Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth)
        // Left and right only: above and below, the list may have more to show
        const isCut = (() => {
          for (let around = element.parentElement; around; around = around.parentElement) {
            if (getComputedStyle(around).overflowX === 'visible') continue
            const edge = around.getBoundingClientRect()
            if (box.left - edge.left < room - 0.5 || edge.right - box.right < room - 0.5) return true
          }
          return false
        })()
        return { ...(window as InPage).look(element), place: `${Math.round(box.x)} ${Math.round(box.y)}`, inside: style.outlineColor === getComputedStyle(element).color, isCut }
      })
      if (!now || seen.has(`${now.name} ${now.place}`)) break
      seen.add(`${now.name} ${now.place}`)
      expect(now.inside ? now.words : now.line, `${now.name} on ${path}`).toBeGreaterThanOrEqual(least.mark)
      expect(now.isCut, `the line of ${now.name} on ${path} is whole`).toBe(false)
    }
    expect(seen.size, path).toBeGreaterThan(15)
  }
})

test('with a contrast theme a menu marks one entry, and the picture draws its lines in the colours of the person', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Refunds', example('refund'))
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' })
  const least = await openWithTheme(page, projectPath(org, project, { workflow: 'refund', step: 'book' }))

  // The lines between the steps and the edges of the steps are pictures (SVG), whose colours the browser leaves alone
  const lines = page.locator('[data-canvas-picture] svg path').filter({ visible: true })
  await expect(lines.first()).toBeVisible()
  const strokes = await lines.evaluateAll((all) => all.map((line) => getComputedStyle(line).stroke).filter((color) => color !== 'none').map((color) => (window as InPage).contrast(color, (window as InPage).system.page)))
  expect(strokes.length).toBeGreaterThan(5)
  expect(Math.min(...strokes)).toBeGreaterThanOrEqual(least.mark)

  await page.getByRole('button', { name: org.name }).click()
  const entries = page.getByRole('menu').locator('[role^="menuitem"]')
  await expect(entries.first()).toBeVisible()
  await page.keyboard.press('ArrowDown')
  const looks = () => entries.evaluateAll((all) => all.map((element) => (window as InPage).look(element)))
  await expect.poll(async () => (await looks()).filter(({ area, line }) => Math.max(area, line) >= least.mark).length).toBe(1)
  expect((await looks()).every(({ words }) => words >= least.words)).toBe(true)
  // The menu lies over the page: without its shadow, its edge says where it ends
  expect((await page.getByRole('menu').evaluate((element) => (window as InPage).look(element))).border).toBeGreaterThanOrEqual(least.mark)
})

test('with a contrast theme a switch shows its thumb on both sides, and a choice with a hidden field is filled', async ({ page, org, consoleGuard }) => {
  othersAreDeleted(consoleGuard, org)
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' })
  const least = await openWithTheme(page, '/account/notifications', '[role="switch"]')
  const thumbs = await page.getByRole('switch').evaluateAll((all) => all.map((one) => {
    const [track, thumb] = [getComputedStyle(one), getComputedStyle(one.firstElementChild!)]
    return { isOn: one.getAttribute('aria-checked') === 'true', edge: (window as InPage).look(one).border, thumb: (window as InPage).contrast(thumb.backgroundColor, track.backgroundColor) }
  }))
  expect(new Set(thumbs.map(({ isOn }) => isOn)).size, 'some are on and some are off').toBe(2)
  for (const { isOn, edge, thumb } of thumbs) {
    expect(edge).toBeGreaterThanOrEqual(3)
    expect(thumb, isOn ? 'on' : 'off').toBeGreaterThanOrEqual(least.mark)
  }

  await openWithTheme(page, `/o/${org.slug}/settings/usage`, '[data-usage-period]')
  const areas = () => page.locator('[data-usage-period] + span').evaluateAll((all) => all.map((element) => (window as InPage).look(element)))
  const [now, before] = await areas()
  expect(now!.area).toBeGreaterThanOrEqual(least.mark)
  expect(now!.words).toBeGreaterThanOrEqual(least.words)
  expect(before!.area).toBe(1)
  await page.locator('[data-usage-period="previous"]').check()
  await expect.poll(async () => (await areas()).map(({ area }) => area >= least.mark)).toEqual([false, true])
})

test('with a contrast theme the dots of a page that still comes are seen', async ({ page, org }) => {
  let come!: () => void
  const isAsked = new Promise<void>((done) => { come = done })
  await page.route('**/api/v1/me', async (route) => {
    await isAsked
    await route.continue()
  })
  await page.goto(`/o/${org.slug}/studio/skills`, { waitUntil: 'commit' })
  const dots = page.locator('.spinner-cube')
  await expect(dots).toHaveCount(9)
  expect(await lostInHighContrast(page, { stops: 0 })).toEqual([])
  come()
  await expect(page.locator('main h1').first()).toBeVisible()
  await expect(dots).toHaveCount(0)
})

/** The new parts of Studio, each with pages of its own. */
const PARTS = ['org', 'lib', 'saf', 'qua', 'opn'] as const

test('with a contrast theme no page of Studio loses a mark, what is chosen, a word or where the focus is', async ({ page, org }) => {
  test.slow()
  for (const part of PARTS) await setGaps(page.request, org, part, true)
  try {
    await makeJudge(page.request, org)
    const project = await makeProject(page.request, org, 'Refunds', [...example('refund'), approvers(ROWS)])
    const studio = `/o/${org.slug}/studio`
    const at = (rest: string) => `${projectPath(org, project)}${rest}`
    const pages = [
      studio, `${studio}/store`, `${studio}/store/ready/help-answers`, `${studio}/agents`, `${studio}/skills`, `${studio}/skills/new`, `${studio}/decision-tables`, `${studio}/texts/new`, `${studio}/runtimes`,
      `${studio}/content-rules`, `${studio}/content-rules?set=eu-ai-act`, `${studio}/programs`, `${studio}/access`, `${studio}/units`,
      at('?workflow=refund&step=book'), at('?workflow=refund&show=list'), at('/tests'), at('/tests?page=new'), judgesPath(org, project), at('/try'), at('/releases'), at('/documents'), at('/assistant'), at('/members'), at('/git'),
    ]
    const lost: string[] = []
    for (const path of pages) {
      await page.goto(path)
      await expect(page.locator('main h1').first()).toBeVisible()
      await expect(page.locator('main [aria-busy="true"], main .animate-pulse')).toHaveCount(0)
      lost.push(...(await lostInHighContrast(page, { stops: 12 })).map((one) => `${path}: ${one}`))
    }
    expect(lost).toEqual([])
  } finally {
    // the page would ask on, and hear that a part is off
    await page.goto('about:blank')
    for (const part of PARTS) await setGaps(page.request, org, part, false)
  }
})
