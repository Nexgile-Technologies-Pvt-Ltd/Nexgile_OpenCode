/**
 * Code can be read in every theme that comes with the app (#2413): each piece of code in an answer, in a file and in a
 * difference, on the background that the browser paints behind it, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getShikiTheme, resolveTheme, themeToCSS, type ThemeFile } from '@nexgile/shared/config'
import { chromiumProblem, NO_CHROMIUM, openSandbox, type BrowserSandbox } from '../../../lib/__tests__/support/browser-sandbox'

const UI = resolve(import.meta.dir, '../../..')
const THEMES = resolve(UI, '../../agent-resources/resources/themes')
const TOKENS = readFileSync(join(UI, 'styles/tokens.css'), 'utf8')
/** The few classes of the components that paint something behind code, and those that put a long file beside its numbers */
const CLASSES = `.bg-sunken { background: var(--surface-sunken) } [class*="bg-accent/15"] { background: color-mix(in srgb, var(--accent) 15%, transparent) }
  [class*="[&_pre]:!bg-transparent"] pre { background: transparent !important }
  body { background: var(--background); color: var(--foreground) } [class*="absolute"] { position: absolute } .relative { position: relative }
  .overflow-auto { overflow: auto } .h-full { height: 100% } .flex { display: flex } .sticky { position: sticky; left: 0 } .shrink-0 { flex-shrink: 0 } .font-semibold { font-weight: 600 } .flex-1 { flex: 1 } .min-w-0 { min-width: 0 }`

const presets = readdirSync(THEMES).filter(file => file.endsWith('.json')).map(file => ({ id: file.replace('.json', ''), theme: JSON.parse(readFileSync(join(THEMES, file), 'utf8')) as ThemeFile }))

/** The palest piece of code of each place, and how many pieces there are. Runs in the page, on its own maths. */
function palest(): { place: string; pieces: number; ratio: number; color: string; behind: string; text: string }[] {
  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const paint = (layers: string[]) => {
    pixel.clearRect(0, 0, 1, 1)
    for (const layer of layers) { pixel.fillStyle = layer; pixel.fillRect(0, 0, 1, 1) }
    return [...pixel.getImageData(0, 0, 1, 1).data]
  }
  const light = (rgb: number[]) => rgb.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0)
  const places: ReturnType<typeof palest> = []
  for (const place of document.querySelectorAll<HTMLElement>('[data-place]')) {
    const found = { place: place.dataset.place!, pieces: 0, ratio: 99, color: '', behind: '', text: '' }
    const mark = place.querySelector<HTMLElement>('[aria-hidden][class*="bg-accent/15"]')?.getBoundingClientRect()
    const read = (root: ParentNode) => {
      for (const element of root.querySelectorAll<HTMLElement>('*')) {
        if (element.shadowRoot) read(element.shadowRoot)
        if (!element.closest('pre, [data-code], [data-diffs-header], [class*="whitespace-pre"]') || ![...element.childNodes].some(node => node.nodeType === 3 && node.nodeValue!.trim())) continue
        // Haze lets a picture through: what stands behind the window is taken to be dark, as its roles are (theme-roles.ts)
        const layers: string[] = []
        for (let node: HTMLElement | null = element; node; node = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host as HTMLElement | undefined) ?? null) layers.unshift(getComputedStyle(node).backgroundColor)
        layers.unshift(document.documentElement.classList.contains('dark') ? '#18181b' : '#ffffff')
        const box = element.getBoundingClientRect()
        // The mark of the lines that a link points at lies behind the code, and is no parent of it
        if (mark && box.top + box.height / 2 > mark.top && box.top + box.height / 2 < mark.bottom && !getComputedStyle(element).fontWeight.startsWith('6')) layers.push(getComputedStyle(place.querySelector('[aria-hidden][class*="bg-accent/15"]')!).backgroundColor)
        const behind = paint(layers)
        const color = getComputedStyle(element).color
        const [hi, lo] = [light(paint([...layers, color])), light(behind)].sort((a, b) => b - a)
        const ratio = (hi! + 0.05) / (lo! + 0.05)
        found.pieces += 1
        if (ratio < found.ratio) Object.assign(found, { ratio: Math.round(ratio * 100) / 100, color, behind: behind.slice(0, 3).join(' '), text: element.textContent!.slice(0, 40) })
      }
    }
    read(place)
    places.push(found)
  }
  return places
}

const problem = await chromiumProblem()
if (problem) console.warn(`[code-contrast.browser.test] skipped: ${NO_CHROMIUM} (${problem})`)

describe.skipIf(problem !== null)('code can be read', () => {
  let sandbox: BrowserSandbox
  beforeAll(async () => {
    sandbox = await openSandbox(resolve(import.meta.dir, 'fixtures/code-places.tsx'))
    await sandbox.page.setViewportSize({ width: 1200, height: 900 })
  }, 180_000)
  afterAll(() => sandbox?.close())

  /** Shows the page in the theme, and waits until every place has its colours for it. */
  async function show(css: string, dark: boolean, shikiTheme: string) {
    const { page } = sandbox
    await page.evaluate(([sheet, isDark, name]) => (window as unknown as { __show(css: string, dark: boolean, theme: string): void }).__show(sheet, isDark, name), [css, dark, shikiTheme] as const)
    let before = ''
    const deadline = Date.now() + 8_000
    for (;;) {
      await page.waitForTimeout(100)
      const now = await page.evaluate(palest)
      const same = JSON.stringify(now) === before
      before = JSON.stringify(now)
      // A long file has its first two blocks coloured, of more than a hundred words each
      if (same && now.every(place => place.pieces > (place.place === 'long file' ? 500 : 12))) return now
      if (Date.now() > deadline) throw new Error(`the page does not come to rest: ${before}`)
    }
  }

  for (const { id, theme } of presets) {
    for (const mode of theme.supportedModes?.length ? theme.supportedModes : (['light', 'dark'] as const)) {
      test(`${id}, ${mode}`, async () => {
        const dark = mode === 'dark'
        const colors = id === 'default' ? '' : `:root { ${themeToCSS(resolveTheme(theme), dark)} }`
        const places = await show(`${TOKENS}\n${colors}\n${CLASSES}`, dark, getShikiTheme(theme.shikiTheme, dark))
        expect(places.map(place => place.place)).toHaveLength(9)
        expect(places.filter(place => place.ratio < 4.5)).toEqual([])
      }, 60_000)
    }
  }

  test('a theme that is switched while its colours are still on their way', async () => {
    const { page } = sandbox
    // Backgrounds that no theme had yet, so that each one asks for new colours; the second comes a little later each
    // time, so that once it falls between the first one's arrival and its own
    await page.evaluate(async ([sheet, classes]) => {
      const { __show } = window as unknown as { __show(css: string, dark: boolean, theme: string): void }
      const on = (sunken: string) => `${sheet}\n:root, .dark { --surface-sunken: ${sunken} }\n${classes}`
      for (let late = 0; late < 12; late++) {
        __show(on(`#f1f2${(16 + late).toString(16)}`), false, 'min-light')
        for (let turn = 0; turn < late; turn++) await null
        __show(on(`#1213${(16 + late).toString(16)}`), true, 'min-dark')
        await new Promise(done => setTimeout(done, 60))
      }
    }, [TOKENS, CLASSES] as const)
    const places = await show(`${TOKENS}\n:root { --surface-sunken: #f3f4f5 }\n${CLASSES}`, false, 'material-theme-lighter')
    expect(places.filter(place => place.ratio < 4.5)).toEqual([])
    expect(sandbox.errors).toEqual([])
  }, 60_000)

  test('nothing went wrong in the page', () => {
    expect(sandbox.errors).toEqual([])
  })
})
