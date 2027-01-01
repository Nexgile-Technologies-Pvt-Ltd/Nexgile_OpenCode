/**
 * What says that one of several is chosen (a tab, a filter, a view, the page one is on): the line that base.css draws under it, in Chromium, in light and in dark and
 * on each ground of the app. A pale ground and words in another colour are 1.1 and 1.5 to 1, and WCAG 1.4.11 asks 3 to 1 for a state as well.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { compile } from 'tailwindcss'
import { palePartsOf } from '../../lib/pale-parts'

const read = (file: string) => readFileSync(join(import.meta.dir, '..', file), 'utf8')
const GROUNDS = ['bg-background', 'bg-raised', 'bg-sunken', 'bg-accent-tint']
const LOOKS = ['bg-accent-tint text-accent', 'bg-raised text-accent shadow-elev-1', 'bg-fill-selected', 'border border-accent bg-accent-tint text-accent']
const REST = 'text-muted-foreground'
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[chosen.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const classes = [...GROUNDS, ...LOOKS.flatMap((look) => look.split(' ')), REST, ...FOCUS.split(' '), 'border-border', 'inset-shadow-none', 'ring-2', 'ring-foreground']
const styles = (await compile(`@layer theme, base, components, utilities; ${read('tokens.css')} ${read('base.css')} @layer utilities { @tailwind utilities; }`)).build(classes)

/** Each way to say that one of two is chosen. */
const WAYS: readonly [name: string, tag: string, on: string, off: string][] = [
  ['a tab', 'button', 'role="tab" aria-selected="true"', 'role="tab" aria-selected="false"'],
  ['one of several', 'button', 'role="radio" aria-checked="true"', 'role="radio" aria-checked="false"'],
  ['a filter', 'button', 'aria-pressed="true"', 'aria-pressed="false"'],
  ['the page one is on', 'a', 'href="#here" aria-current="page"', 'href="#there"'],
]
/** Shadows with a name of ours. In the app they come after Tailwind's own classes. */
const SHADOWS = ['thin', 'minimal', 'middle', 'medium', 'strong', 'modal-small', 'hero', 'dragging'].map((name) => `shadow-${name}`)
const asInTheApp = (await compile(`@layer theme, base, components, utilities; @layer utilities { @tailwind utilities; } ${read('tokens.css')} ${read('base.css')}`)).build(['bg-background', 'bg-raised', 'ring-2', 'ring-accent', 'ring-offset-1', ...FOCUS.split(' ')])
const pageOf = (theme: string, body: string) =>
  `<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} div { padding: 8px } button, a { padding: 6px 10px }</style></head><body class="bg-background">${body}</body></html>`

describe.skipIf(typeof browser === 'string')('what is chosen can be told from what is not', () => {
  test.each(['light', 'dark'])('on each ground and with each look of the app, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      const body = GROUNDS.flatMap((ground) => WAYS.flatMap(([name, tag, on, off]) => LOOKS.map((look) =>
        `<div class="${ground}"><${tag} ${on} class="${look}">${name}</${tag}><${tag} ${off} class="${REST} ${look.includes('border') ? 'border border-border' : ''}">another</${tag}></div>`))).join('')
      await page.setContent(pageOf(theme, body))
      expect(await palePartsOf(page, { chosen: true })).toEqual([])
    } finally {
      await page.close()
    }
  })

  test.each(['light', 'dark'])('a ring beside a shadow with a name of ours is drawn, and the shadow stays, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(pageOf(theme, SHADOWS.map((shadow) => `<button class="bg-raised ${shadow}">${shadow}</button><button class="bg-raised ${shadow} ring-2 ring-accent">${shadow}</button>`).join('')).replace(styles, asInTheApp))
      const shadows = await page.getByRole('button').evaluateAll((all) => all.map((one) => getComputedStyle(one).boxShadow.replaceAll('rgba(0, 0, 0, 0) 0px 0px 0px 0px, ', '')))
      for (const [n, name] of SHADOWS.entries()) {
        const [alone, ringed] = [shadows[2 * n]!, shadows[2 * n + 1]!]
        expect([name, alone]).not.toEqual([name, 'none'])
        expect([name, ringed]).toEqual([name, `${ringed.slice(0, ringed.indexOf(')') + 1)} 0px 0px 0px 2px, ${alone}`])
      }
    } finally {
      await page.close()
    }
  })

  test('the line stays beside the shadow of the element and the line of the focus, and nothing moves', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(pageOf('light', `<div><button aria-pressed="false" class="${FOCUS} bg-raised shadow-elev-1">Map</button></div>`))
      const button = page.getByRole('button')
      const look = () => button.evaluate((one) => ({ shadow: getComputedStyle(one).boxShadow, place: JSON.stringify(one.getBoundingClientRect()) }))
      const before = await look()
      expect(before.shadow).not.toContain('inset')
      await button.evaluate((one) => one.setAttribute('aria-pressed', 'true'))
      const chosen = await look()
      expect(chosen.shadow).toContain('0px -2px 0px 0px inset')
      expect(chosen.shadow.length).toBeGreaterThan(before.shadow.length)
      expect(chosen.place).toBe(before.place)
      await page.keyboard.press('Tab')
      const focused = await look()
      expect(focused.shadow).toContain('0px -2px 0px 0px inset')
      expect(focused.shadow).toContain('0px 0px 0px 2px')
    } finally {
      await page.close()
    }
  })

  test.each(['ltr', 'rtl'])('a row that is open has a line at its beginning, beside the line of the focus, in %s', async (dir) => {
    const page = await (browser as Browser).newPage()
    try {
      const rows = GROUNDS.map((ground) => `<ul class="${ground}" style="padding: 8px"><li tabindex="-1" aria-current="true" class="chosen-row bg-accent-tint ${FOCUS}">Open</li><li tabindex="-1" class="${FOCUS}">Another</li></ul>`).join('')
      await page.setContent(pageOf('light', rows).replace('<html', `<html dir="${dir}"`))
      expect(await palePartsOf(page, { chosen: true })).toEqual([])
      const row = page.locator('li').first()
      const side = dir === 'rtl' ? '-3px 0px 0px 0px inset' : ' 3px 0px 0px 0px inset'
      expect(await row.evaluate((one) => getComputedStyle(one).boxShadow)).toContain(side)
      await page.keyboard.press('Tab')
      await row.focus()
      const shadow = await row.evaluate((one) => getComputedStyle(one).boxShadow)
      expect(shadow).toContain(side)
      expect(shadow).toContain('0px 0px 0px 2px')
    } finally {
      await page.close()
    }
  })

  test('there is none where something else says it: a strong edge, a ring, an entry of a menu, a control over a picture, or where the element asks for none', async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(pageOf('light', `
        <button aria-pressed="true" class="border border-accent">Edge</button>
        <button aria-pressed="true" class="ring-2 ring-foreground">Ring</button>
        <button role="menuitemradio" aria-checked="true" aria-current="true">Entry</button>
        <button aria-pressed="true" data-over-picture>Over a picture</button>
        <button role="radio" aria-checked="true" class="inset-shadow-none">With a circle</button>
        <button aria-pressed="false">Not chosen</button>
        <a href="#x" aria-current="false">Not here</a>
        <tr aria-selected="true"><td>A row</td></tr>`))
      for (const one of await page.locator('button, a, [aria-selected]').all()) expect(await one.evaluate((el) => `${el.textContent}: ${getComputedStyle(el).boxShadow}`)).not.toContain('-2px 0px 0px inset')
    } finally {
      await page.close()
    }
  })
})
