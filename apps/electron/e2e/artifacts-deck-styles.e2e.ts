/**
 * Designed decks (ART-55, #292), end to end: one 12-slide deck in 4 design styles, each a `slides`
 * artifact opened in the artifact viewer.
 *
 * For each style it checks:
 * - the filmstrip holds the 12 slides and the viewer reports no deck finding;
 * - the slide on the stage carries the style's own kit faces (its display and text families as
 *   @font-face data: URLs inside the slide's SVG), so the deck is not drawn in Arial;
 * - every slide is screenshot on the stage (`<style>-<nn>-<layout>.png`), plus the whole viewer;
 * - PowerPoint from the viewer's Export menu: 12 slides, and every title of the deck in them.
 *
 * Set E2E_SCREENSHOT_DIR to keep the screenshots outside the test output.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import type { ElectronApplication, Page } from '@playwright/test'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'
import { expect, test } from './support/fixtures'
import { enterWithoutConnection } from './support/setup'
import { currentWorkspace, openArtifactPage, seedArtifact } from './support/artifacts'

/** The four styles, each with a different title composition. */
const STYLES = [
  { theme: 'studio', composition: 'editorial' },
  { theme: 'editorial', composition: 'split' },
  { theme: 'executive', composition: 'full-bleed' },
  { theme: 'midnight', composition: 'center' },
] as const

/** Twelve slides, twelve layouts: the deck a quarterly review would be. */
function deck(theme: string, composition: string) {
  return {
    title: `Q3 review (${theme})`,
    theme,
    footer: 'Northwind · Q3 2026',
    slides: [
      { id: 'title', layout: 'title', composition, kicker: 'Quarterly review', title: 'Q3: the quarter enterprise took off', subtitle: 'Revenue, customers and what comes next', meta: 'Finance · 14 October 2026' },
      { id: 'agenda', layout: 'agenda', items: [{ title: 'Results', detail: 'Revenue and margin' }, { title: 'Customers', detail: 'Churn and expansion' }, 'Product', 'Next quarter'] },
      { id: 'results', layout: 'section', title: 'Results', subtitle: 'Ahead of plan on every line' },
      { id: 'stats', kicker: 'Results', title: 'Revenue grew 24% on two enterprise deals', stats: [{ value: '$4.2M', label: 'Revenue', note: '+24% on Q2' }, { value: '61%', label: 'Gross margin', note: '+3 pts' }, { value: '1.8%', label: 'Monthly churn', note: 'Lowest this year' }] },
      { id: 'big', layout: 'big-number', value: '24%', label: 'Revenue growth on Q2', kicker: 'Headline', title: 'Two deals carried the quarter', detail: 'Acme and Globex signed in August, both on three-year terms.' },
      { id: 'chart', kicker: 'Customers', title: 'Churn fell every month', chart: { type: 'line', labels: ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'], series: [{ name: 'Churn %', values: [3.1, 2.8, 2.6, 2.2, 2.0, 1.8] }], showValues: true } },
      { id: 'cards', kicker: 'Product', title: 'Three things shipped', cards: [{ title: 'Single sign-on', text: 'SAML and SCIM for every plan.' }, { title: 'Audit log', text: 'Every change, exportable.' }, { title: 'Faster sync', text: 'Every 5 minutes, not hourly.' }] },
      { id: 'timeline', kicker: 'Next quarter', title: 'The road to general availability', steps: [{ label: 'July', title: 'Beta', state: 'done' }, { label: 'October', title: 'Pricing', state: 'now' }, { label: 'December', title: 'Launch', state: 'next' }, { label: 'March', title: 'EU region', state: 'next' }] },
      { id: 'compare', title: 'Self-hosted runners halve build time', options: [{ title: 'Hosted', subtitle: '$1,900 a month', points: ['No setup', '14 minute builds'] }, { title: 'Self-hosted', subtitle: '$900 a month', recommended: true, points: ['6 minute builds', 'One day to set up'] }] },
      { id: 'table', title: 'Four deals could close in Q4', table: { columns: ['Account', 'Value', 'Stage'], rows: [['Initech', '$240k', 'Proposal'], ['Stark', '$95k', 'Legal'], ['Wayne', '$180k', 'Pilot'], ['Umbrella', '$60k', 'Proposal']] } },
      { id: 'asks', title: 'Three asks of the board', style: 'cards', bullets: ['Approve two engineering hires', 'Fund the EU region', { text: '$400k over two quarters', level: 2 }, 'Sign off on the new pricing'] },
      { id: 'closing', layout: 'closing', title: 'Thank you', subtitle: 'Questions?', meta: 'finance@northwind.example' },
    ],
  }
}

const SHOTS = process.env.E2E_SCREENSHOT_DIR

async function saveDownloadsTo(app: ElectronApplication, dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  await app.evaluate(({ session, BrowserWindow }, target) => {
    const sessions = new Set([session.defaultSession, ...BrowserWindow.getAllWindows().map(w => w.webContents.session)])
    for (const ses of sessions) ses.on('will-download', (_event, item) => item.setSavePath(`${target}/${item.getFilename()}`))
  }, dir)
}

async function waitForFile(dir: string, suffix: string): Promise<string> {
  let found: string | undefined
  await expect.poll(() => {
    found = readdirSync(dir).find(name => name.endsWith(suffix))
    return !!found && existsSync(join(dir, found)) && readFileSync(join(dir, found)).length > 0
  }, { timeout: 30_000 }).toBe(true)
  return join(dir, found!)
}

/** The SVG of the slide on the stage (the largest image in the viewer), decoded. */
async function stageSvg(window: Page): Promise<string> {
  return window.evaluate(() => {
    const viewer = document.querySelector('[data-testid="slides-viewer"]')!
    const imgs = [...viewer.querySelectorAll('img')].filter(img => img.getBoundingClientRect().width > 0)
    const stage = imgs.sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0]!
    const src = stage.getAttribute('src') ?? ''
    if (src.startsWith('data:image/svg+xml;base64,')) return atob(src.slice('data:image/svg+xml;base64,'.length))
    if (src.startsWith('data:image/svg+xml')) return decodeURIComponent(src.slice(src.indexOf(',') + 1))
    return src
  })
}

test('a 12-slide deck in 4 design styles in the artifact viewer: kit faces, every slide, PowerPoint (ART-55)', async ({ launch, profile }, testInfo) => {
  test.setTimeout(420_000)
  const running = await launch()
  const { window, app } = running
  await enterWithoutConnection(window)
  const ws = await currentWorkspace(window)
  const downloads = join(profile.home, 'Downloads-decks')
  await saveDownloadsTo(app, downloads)
  await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light' })
  const shotDir = SHOTS ? join(SHOTS, 'deck-styles') : undefined
  if (shotDir) mkdirSync(shotDir, { recursive: true })
  const keep = (file: string) => { if (shotDir) copyFileSync(file, join(shotDir, file.split('/').pop()!)) }

  for (const { theme, composition } of STYLES) {
    const spec = deck(theme, composition)
    const style = DESIGN_STYLES.find(s => s.id === theme)!
    const { config } = await seedArtifact(window, ws, {
      type: 'slides',
      name: spec.title,
      description: `Twelve slides in the ${style.name} style.`,
      icon: 'slides',
      file: `${theme}-deck.json`,
      content: JSON.stringify(spec, null, 2),
    })
    const view = await openArtifactPage(window, config.id)
    const viewer = view.getByTestId('slides-viewer')
    await expect(viewer).toHaveAttribute('data-slide-count', '12', { timeout: 30_000 })
    const filmstrip = viewer.getByTestId('slides-filmstrip')
    await expect(filmstrip.getByRole('button')).toHaveCount(12)
    expect(await filmstrip.getByRole('button').evaluateAll(buttons => buttons.map(b => b.getAttribute('data-slide-id')))).toEqual(spec.slides.map(s => s.id))
    await expect(view.getByTestId('deck-findings')).toHaveCount(0)

    // The style's own faces travel inside the slide's SVG once the kit fonts are read
    await expect.poll(async () => {
      const svg = await stageSvg(window)
      return [style.fonts.display, style.fonts.text].every(family => svg.includes(`@font-face{font-family:"${family}"`))
    }, { timeout: 20_000 }).toBe(true)
    // ... and the title on the stage is set in the display face
    expect(await stageSvg(window)).toMatch(new RegExp(`font-family:(?:&quot;|'|")${style.fonts.display}`))

    const viewerShot = testInfo.outputPath(`${theme}-viewer.png`)
    await window.screenshot({ path: viewerShot })
    keep(viewerShot)

    // Every slide on the stage, in order
    const stage = viewer.locator('div.shadow-minimal').first()
    for (let i = 0; i < spec.slides.length; i++) {
      await filmstrip.getByRole('button').nth(i).click()
      await expect(viewer).toHaveAttribute('data-current-slide-id', spec.slides[i]!.id)
      await window.waitForTimeout(150)
      const file = testInfo.outputPath(`${theme}-${String(i + 1).padStart(2, '0')}-${spec.slides[i]!.id}.png`)
      await stage.screenshot({ path: file })
      keep(file)
    }

    // PowerPoint from the viewer: 12 slides, each title in them
    await viewer.getByRole('button', { name: 'Export' }).click()
    await window.getByRole('menuitem', { name: 'Download PowerPoint (.pptx)' }).click()
    const pptxPath = await waitForFile(downloads, '.pptx')
    const files = unzipSync(new Uint8Array(readFileSync(pptxPath)))
    const slideFiles = Object.keys(files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    expect(slideFiles).toHaveLength(12)
    const text = slideFiles.map(name => strFromU8(files[name]!)).join('\n').replace(/&amp;/g, '&')
    for (const s of spec.slides) {
      const title = (s as { title?: string }).title
      if (title) expect(text).toContain(`<a:t>${title}</a:t>`)
    }
    expect(strFromU8(files['ppt/theme/theme1.xml']!)).toContain(`<a:majorFont><a:latin typeface="${style.fonts.display}"`)
    // The next style's file gets its own name: clear this one
    rmSync(pptxPath)
  }

  expect(running.pageErrors).toEqual([])
})
