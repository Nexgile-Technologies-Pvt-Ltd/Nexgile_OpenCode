/**
 * GRF-4: the graph of the company map for people who see little, see colours differently, come very close, or read German (docs/cloud/company-map-graph.md). On `/dev/map`, without an organisation.
 *
 * - Contrast is measured in the picture itself, where no check of the page looks: text has 4.5 to 1 and a line that means something 3 to 1, in light, dark and in a contrast theme of the system.
 * - What an unbroken, a broken and a dotted line say can be told apart without any colour.
 * - At 200 and 400 % nothing is cut, nothing scrolls sideways, and there is room to read.
 * - No serious finding in both themes and both languages, wherever somebody is in the graph.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { layoutProblems } from './support/layout.ts'
import { steady } from './support/waits.ts'

const LANGUAGE = 'nexgile.web.language'
const inGerman = (page: Page) => page.addInitScript((key) => localStorage.setItem(key, 'de'), LANGUAGE)
const rests = (page: Page) => steady(() => page.locator('[data-map-view]').evaluate((one) => one.innerHTML.length + String(document.querySelector('[data-stop]')?.parentElement?.style.transform)), 150, { what: 'the page' })
async function open(page: Page, query = ''): Promise<void> {
  await page.goto(`/dev/map${query && `?${query}`}`)
  await expect(page.locator('[data-map-view]')).toBeVisible({ timeout: 20_000 })
  await rests(page)
}

const TEXT = ['--text', '--text-secondary', '--accent-text', '--info-text', '--destructive-text'] as const
const LINES = ['--border-control', '--accent-text', '--info-solid', '--destructive-solid'] as const
/** The contrast of each colour on each ground on which it stands in the picture, and what the canvas really has at the upper side of these boxes. */
const measured = (page: Page, boxes: readonly string[]) => page.evaluate(({ text, lines, boxes }) => {
  const host = document.querySelector<HTMLElement>('[data-map-picture]')!
  const probe = document.createElement('span')
  probe.style.forcedColorAdjust = 'none'
  host.append(probe)
  const dot = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  type Colour = [number, number, number]
  const css = (colour: Colour): string => `rgb(${colour.join(' ')})`
  const read = (name: string, on?: Colour): Colour => {
    dot.clearRect(0, 0, 1, 1)
    if (on) { dot.fillStyle = css(on); dot.fillRect(0, 0, 1, 1) }
    probe.style.color = `var(${name})`
    dot.fillStyle = getComputedStyle(probe).color
    dot.fillRect(0, 0, 1, 1)
    return [...dot.getImageData(0, 0, 1, 1).data].slice(0, 3) as Colour
  }
  const light = (colour: Colour): number => {
    const [r, g, b] = colour.map((part) => { const one = part / 255; return one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4 }) as Colour
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (one: Colour, other: Colour): number => { const [more, less] = [light(one), light(other)].sort((a, b) => b - a) as [number, number]; return Math.round(((more + 0.05) / (less + 0.05)) * 100) / 100 }
  const ground = read('--surface-sunken')
  const grounds = { ground, box: read('--surface-raised', ground), group: read('--accent-tint', ground) }
  const low: string[] = []
  for (const [least, names] of [[4.5, text], [3, lines]] as const) for (const name of names) for (const [where, on] of Object.entries(grounds)) {
    const is = contrast(read(name, on), on)
    if (is < least) low.push(`${name} on the ${where}: ${is}, and it needs ${least}`)
  }
  const canvas = host.querySelector('canvas')!
  const scale = canvas.width / canvas.getBoundingClientRect().width
  /** Along the upper side of a box, without its round corners: the strongest point of each column against the ground above it. */
  const sides = boxes.map((key) => {
    const [at, from] = [host.querySelector(`[data-stop="${key}"]`)!.getBoundingClientRect(), canvas.getBoundingClientRect()]
    const [left, top, length] = [Math.round((at.left - from.left + at.width * 0.2) * scale), Math.round((at.top - from.top) * scale), Math.round(at.width * 0.6 * scale)]
    const { data, width } = canvas.getContext('2d')!.getImageData(left, top - 4, length, 8)
    // where nothing is drawn the ground of the page is seen
    const point = (x: number, y: number): Colour => { const [r, g, b, a = 0] = data.slice((y * width + x) * 4, (y * width + x) * 4 + 4); return [r, g, b].map((part = 0, i) => (part * a + grounds.ground[i]! * (255 - a)) / 255) as Colour }
    const along = Array.from({ length }, (_, x) => Math.max(...[1, 2, 3, 4, 5].map((y) => contrast(point(x, y), grounds.ground))))
    return { key, most: Math.max(...along), gaps: along.filter((one, i) => one < 2 && (along[i - 1] ?? 0) >= 2).length }
  })
  probe.remove()
  return { low, sides }
}, { text: TEXT, lines: LINES, boxes })

test.describe('contrast', () => {
  // a line of one and a half points has points of its full colour then, and not only its soft sides
  test.use({ deviceScaleFactor: 2 })
  for (const [name, look] of [['light', { colorScheme: 'light' }], ['dark', { colorScheme: 'dark' }], ['a light contrast theme', { forcedColors: 'active', colorScheme: 'light' }], ['a dark contrast theme', { forcedColors: 'active', colorScheme: 'dark' }]] as const) {
    test(`contrast in ${name}: text has 4.5 to 1, a line that means something 3 to 1, and a broken line has gaps`, async ({ page }) => {
      await page.emulateMedia(look)
      await open(page)
      const { low, sides } = await measured(page, ['object/order', 'object/contract'])
      expect(low).toEqual([])
      for (const { key, most } of sides) expect(most, key).toBeGreaterThanOrEqual(3)
      expect(sides.map(({ gaps }) => gaps > 0)).toEqual([false, true])
      // what is open is drawn by the picture, and no ground of the system lies over its name
      await open(page, 'entry=thing/customer')
      await expect(page.locator('[data-stop="thing/customer"]')).toHaveAttribute('aria-current', 'true')
      expect(await page.locator('[data-stop="thing/customer"]').evaluate((one) => getComputedStyle(one).backgroundColor)).toMatch(/, 0\)$/)
    })
  }
})

test('each state has a line of its own, and its name beside it', async ({ page }) => {
  await open(page, 'sample=40')
  const lines = page.locator('[data-map-legend] li')
  await expect(lines).toHaveCount(3)
  expect(new Set(await lines.locator('span').evaluateAll((all) => all.map((one) => getComputedStyle(one).borderTopStyle)))).toEqual(new Set(['solid', 'dashed', 'dotted']))
  expect((await lines.allTextContents()).every((text) => text.trim() !== '')).toBe(true)
  // a colour of an area stands nowhere without the name of the area
  for (const hue of await page.locator('[data-hue]').all()) expect(((await hue.locator('..').textContent()) ?? '').trim()).not.toBe('')
})

/** A window of 1,440 by 900 at 200 %, and one of 1,280 by 1,024 at 200 and at 400 %, which WCAG 2.2 asks for (1.4.10). */
const CLOSE = [[720, 450], [640, 512], [320, 256]] as const
/** Where somebody can be. */
const PLACES = ['', 'entry=thing/customer', 'entry=link/signed-by', 'view=list&by=area&entry=object/order', 'from=object/complaint&to=object/product'] as const
for (const language of ['en', 'de'] as const) {
  test(`at 200 and 400 % nothing is cut and nothing scrolls sideways, and no serious finding in light and dark: ${language}`, async ({ page }) => {
    test.slow()
    if (language === 'de') await inGerman(page)
    const found: string[] = []
    for (const place of PLACES) {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, place)
      await expect(page.locator('html')).toHaveAttribute('lang', language)
      for (const [width, height] of [[1440, 900], ...CLOSE] as const) {
        await page.setViewportSize({ width, height })
        await rests(page)
        for (const { kind, text, where } of await layoutProblems(page, '[data-stop], h1')) if (kind !== 'cut hint' || width > 390) found.push(`${width} ${place}: ${kind}, ${text} (${where})`)
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width} ${place}`).toBeLessThanOrEqual(0)
        if (width !== 1440 && width !== 320) continue
        for (const colorScheme of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme })
          await expectNoSeriousViolations(page)
        }
      }
    }
    expect(found).toEqual([])
  })
}

test('whoever comes very close still moves, opens and closes, and the focus is never behind something', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 256 })
  await open(page)
  const seen = () => page.evaluate(() => {
    const at = document.activeElement!.getBoundingClientRect()
    const [x, y] = [(Math.max(at.left, 0) + Math.min(at.right, innerWidth)) / 2, (Math.max(at.top, 0) + Math.min(at.bottom, innerHeight)) / 2]
    const top = document.elementFromPoint(x, y)
    return top !== null && (document.activeElement!.contains(top) || top.contains(document.activeElement))
  })
  const names: string[] = []
  for (let n = 0; n < 12; n++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate(() => document.activeElement === document.body)) break
    expect(await seen(), await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 160))).toBe(true)
    names.push(await page.evaluate(() => document.activeElement!.tagName))
  }
  expect(names.length).toBeGreaterThan(4)
  await page.locator('[data-around-middle] [data-stop]').focus()
  await page.keyboard.press('ArrowDown')
  expect(await seen()).toBe(true)
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-map-entry] h2')).toBeFocused()
  expect(await seen()).toBe(true)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-map-entry]')).toHaveCount(0)
  await expect(page.locator('[data-stop]:focus')).toHaveCount(1)
  expect(await seen()).toBe(true)
})
