/**
 * ART-63 (#305) and ART-77 (#319): the kit's Lucide icons and the page components kit:ui.css gained
 * (form controls, toggle groups, tabs, accordion, notices, toasts, empty states, skeletons, the
 * stepper, the modal, tooltips and table variants), with kit:ui.js driving the interactive ones.
 *
 * The fixture `fixtures/artifacts/components-showcase.html` holds every one. Each of the twelve styles
 * is linked in turn and the page drawn as the render check draws it (`support/artifact-render.ts`) at
 * 390 and 1280 px, light and dark, network blocked: no finding (overflow, clipping, text contrast,
 * console, blocked loads), no missing kit file, every icon drawn as an SVG, and the borders of fields
 * and the focus ring at 3:1 or more against what is behind them (WCAG 1.4.11).
 *
 * Then the keyboard, on one style: Tab order, arrow keys, Home and End in the toggle group and the tabs,
 * Space on a checkbox and a switch, Enter on a sort button, a modal opened from its button and closed
 * with Escape (focus back on the button), and Escape hiding a tooltip.
 *
 * Pictures go to the test's output folder (`components-<style>-<width>-<theme>.png`).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { REPO_ROOT } from './support/app'
import { renderArtifactPage, type ArtifactTheme } from './support/artifact-render'
import { DESIGN_STYLES } from '@nexgile/shared/artifacts/design-styles'

const SHOWCASE = readFileSync(join(REPO_ROOT, 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'components-showcase.html'), 'utf-8')
const WIDTHS = [390, 1280] as const
const THEMES: ArtifactTheme[] = ['light', 'dark']

/** Runs in the page: the contrast of each field's border and of the focus colour against the ground behind the field. */
function measureFieldContrast(): string[] {
  const probe = document.createElement('canvas').getContext('2d')!
  const rgba = (colour: string): [number, number, number, number] => {
    const srgb = /color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/.exec(colour)
    if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])]
    probe.fillStyle = '#000'
    probe.fillStyle = colour
    probe.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data
    probe.clearRect(0, 0, 1, 1)
    return [r!, g!, b!, a! / 255]
  }
  const luminance = ([r, g, b]: number[]) => {
    const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
    return 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!)
  }
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [luminance(a), luminance(b)]
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
  }
  /** The solid ground behind an element: its parents' backgrounds, composited, down to the page. */
  const groundOf = (element: Element): number[] => {
    const layers: Array<[number, number, number, number]> = []
    for (let node: Element | null = element.parentElement; node; node = node.parentElement) {
      const colour = rgba(getComputedStyle(node).backgroundColor)
      if (colour[3] > 0) layers.push(colour)
      if (colour[3] >= 1) break
    }
    let ground = [255, 255, 255]
    for (const [r, g, b, a] of layers.reverse()) ground = [r * a + ground[0]! * (1 - a), g * a + ground[1]! * (1 - a), b * a + ground[2]! * (1 - a)]
    return ground
  }
  const problems: string[] = []
  const focus = rgba(getComputedStyle(document.body).getPropertyValue('--focus').trim() || getComputedStyle(document.body).getPropertyValue('--accent').trim())
  const fields = document.querySelectorAll('.ui-input:not(.ui-input-group > .ui-input), .ui-select, .ui-textarea, .ui-input-group, .ui-checkbox > input, .ui-radio > input, .ui-switch > input:not(:checked)')
  for (const field of fields) {
    if ((field as HTMLInputElement).disabled || field.closest('[hidden], dialog:not([open])')) continue
    const style = getComputedStyle(field)
    const border = rgba(style.borderTopColor)
    const ground = groundOf(field)
    const name = `${field.tagName.toLowerCase()}${field.id ? `#${field.id}` : ''}.${String(field.className || (field.parentElement?.className ?? '')).split(' ')[0]}`
    const borderRatio = ratio(border, ground)
    if (borderRatio < 3) problems.push(`border of ${name}: ${borderRatio.toFixed(2)}:1`)
    const focusRatio = ratio(focus, ground)
    if (focusRatio < 3) problems.push(`focus ring by ${name}: ${focusRatio.toFixed(2)}:1`)
  }
  if (fields.length < 12) problems.push(`only ${fields.length} fields measured`)
  return problems
}

for (const style of DESIGN_STYLES) {
  test(`ART-63, ART-77: the ${style.name} components showcase renders with no finding at 390 and 1280 px in light and dark`, async ({ launch }, testInfo) => {
    const { app, pageErrors } = await launch()
    const html = SHOWCASE.replaceAll('__STYLE__', style.id)

    for (const width of WIDTHS) {
      for (const theme of THEMES) {
        const rendered = await renderArtifactPage(app, html, { width, theme })
        try {
          const where = `${style.id} at ${width} px, ${theme}`
          expect(rendered.findings, where).toEqual([])
          expect(rendered.kitMisses, where).toEqual([])
          const drawn = await rendered.page.evaluate(() => ({
            placeholders: document.querySelectorAll('i[data-lucide]').length,
            icons: [...document.querySelectorAll('svg.lucide')].filter(svg => svg.getBoundingClientRect().width > 0 || svg.closest('dialog')).length,
            stroke: getComputedStyle(document.querySelector('[data-icons] svg.lucide')!).stroke,
            tileColour: getComputedStyle(document.querySelector('[data-icons] .ui-icon')!).color,
            pageWidth: document.documentElement.scrollWidth,
          }))
          expect(drawn.placeholders, `${where}: every <i data-lucide> drawn`).toBe(0)
          expect(drawn.icons, where).toBeGreaterThanOrEqual(25)
          expect(drawn.stroke, `${where}: icons in currentColor`).toBe(drawn.tileColour)
          expect(drawn.pageWidth, where).toBeLessThanOrEqual(width)
          expect(await rendered.page.evaluate(measureFieldContrast), where).toEqual([])
          const shot = `components-${style.id}-${width}-${theme}.png`
          const picture = await rendered.screenshot()
          await testInfo.attach(shot, { body: picture, contentType: 'image/png' })
          writeFileSync(testInfo.outputPath(shot), picture)
        } finally {
          await rendered.close()
        }
      }
    }
    expect(pageErrors).toEqual([])
  })
}

/** The element that has focus, as `tag#id` or its words. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    return el ? (el.id ? `#${el.id}` : (el.textContent ?? '').trim()) : ''
  })

test('ART-77: every control works from the keyboard (Tab, Space, Enter, arrow keys, Escape)', async ({ launch }, testInfo) => {
  const { app, pageErrors } = await launch()
  const rendered = await renderArtifactPage(app, SHOWCASE.replaceAll('__STYLE__', 'studio'), { width: 1280, theme: 'light' })
  const page = rendered.page
  try {
    expect(rendered.findings).toEqual([])

    // Tab order reaches every field in the order written, the disabled one skipped
    await page.focus('#name')
    const order: string[] = [await focused(page)]
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab')
      order.push(await focused(page))
    }
    expect(order).toEqual(['#name', '#email', '#budget', '#plan', '#notes', ''])
    expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).type)).toBe('radio')

    // Space ticks a checkbox and turns a switch on
    const gift = page.locator('.ui-checkbox input').nth(1)
    await gift.focus()
    await page.keyboard.press('Space')
    await expect(gift).toBeChecked()
    const text = page.locator('.ui-switch input').nth(1)
    await text.focus()
    await page.keyboard.press('Space')
    await expect(text).toBeChecked()

    // The toggle group: one stop in the Tab order, arrows move, Space presses and says so
    const group = page.locator('#segmented button')
    await group.first().focus()
    expect(await group.evaluateAll(buttons => buttons.map(b => (b as HTMLElement).tabIndex))).toEqual([0, -1, -1])
    await page.keyboard.press('ArrowRight')
    await expect(group.nth(1)).toBeFocused()
    await page.keyboard.press('Space')
    await expect(group.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(group.first()).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('#segmented-out')).toHaveText('Showing open')
    await page.keyboard.press('End')
    await expect(group.nth(2)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(group.first()).toBeFocused()

    // Tabs: arrows select and show the panel, Home and End go to the ends; only the selected tab is a Tab stop
    await page.focus('#tab-1')
    await page.keyboard.press('ArrowRight')
    await expect(page.locator('#tab-2')).toBeFocused()
    await expect(page.locator('#tab-2')).toHaveAttribute('aria-selected', 'true')
    await expect(page.locator('#panel-2')).toBeVisible()
    await expect(page.locator('#panel-1')).toBeHidden()
    await page.keyboard.press('End')
    await expect(page.locator('#panel-3')).toBeVisible()
    await page.keyboard.press('Home')
    await expect(page.locator('#panel-1')).toBeVisible()
    expect(await page.locator('[role="tab"]').evaluateAll(tabs => tabs.map(t => (t as HTMLElement).tabIndex))).toEqual([0, -1, -1])
    await page.keyboard.press('Tab')
    expect(await focused(page)).not.toMatch(/^#tab-/)

    // The accordion opens with Enter on its summary
    const refunds = page.locator('.ui-accordion details').nth(1)
    await refunds.locator('summary').focus()
    await page.keyboard.press('Enter')
    await expect(refunds).toHaveAttribute('open', '')

    // A sortable table sorts from the keyboard and says which way
    const regions = () => page.locator('#sortable tbody td:first-child').allTextContents()
    await page.locator('#sortable th').first().locator('button').focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('#sortable th').first()).toHaveAttribute('aria-sort', 'ascending')
    expect(await regions()).toEqual(['East', 'North', 'South', 'West'])
    await expect(page.locator('#sortable th').nth(1)).not.toHaveAttribute('aria-sort', /./)
    await page.locator('#sortable th').nth(1).locator('button').focus()
    await page.keyboard.press('Enter')
    expect(await regions()).toEqual(['East', 'South', 'West', 'North'])
    await page.keyboard.press('Enter')
    await expect(page.locator('#sortable th').nth(1)).toHaveAttribute('aria-sort', 'descending')
    expect(await regions()).toEqual(['North', 'West', 'South', 'East'])

    // The modal opens from its button, takes focus, closes with Escape and gives focus back
    await page.focus('#open-modal')
    await page.keyboard.press('Enter')
    await expect(page.locator('#modal')).toBeVisible()
    expect(await page.evaluate(() => document.getElementById('modal')!.contains(document.activeElement))).toBe(true)
    const modalShot = await page.screenshot()
    await testInfo.attach('components-modal-open.png', { body: modalShot, contentType: 'image/png' })
    writeFileSync(testInfo.outputPath('components-modal-open.png'), modalShot)
    await page.keyboard.press('Escape')
    await expect(page.locator('#modal')).toBeHidden()
    await expect(page.locator('#open-modal')).toBeFocused()
    // and with its Cancel button
    await page.keyboard.press('Enter')
    await expect(page.locator('#modal')).toBeVisible()
    await page.locator('#modal [data-ui-close]').nth(1).click()
    await expect(page.locator('#modal')).toBeHidden()

    // The tooltip shows on keyboard focus and Escape hides it
    await page.focus('#tip-trigger')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(page.locator('#tip')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('#tip')).toBeHidden()

    // A notice's close button removes it; uiKit.toast adds a polite toast
    await page.locator('.ui-notice .ui-notice-close').first().focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.ui-notice')).toHaveCount(3)
    await page.evaluate(() => (window as unknown as { uiKit: { toast: (m: string, o: object) => void } }).uiKit.toast('Saved', { tone: 'good', timeout: 0 }))
    await expect(page.locator('.ui-toasts:not(.ui-toasts--inline)')).toHaveAttribute('aria-live', 'polite')
    await expect(page.locator('.ui-toasts:not(.ui-toasts--inline) .ui-toast')).toHaveText(/Saved/)

    // None of it opened a browser dialog or logged an error
    const errors = await app.evaluate(() => (globalThis as unknown as { __artifactCheck?: { errors: string[] } }).__artifactCheck?.errors ?? [])
    expect(errors).toEqual([])
  } finally {
    await rendered.close()
  }
  expect(pageErrors).toEqual([])
})
