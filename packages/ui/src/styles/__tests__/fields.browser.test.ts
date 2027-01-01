/**
 * The edge of a field, the line of the focus, a bar and a dot (`.field-surface`, a field that names no colour and `border-border` on a field in base.css, `ring-accent` and `bg-accent` in tokens.css), in Chromium, in light and in dark and on each
 * ground of the app: what has no words needs 3 to 1 (WCAG 1.4.11), and hundreds of places take their look from these two.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { compile } from 'tailwindcss'
import { renderRawInlineMermaidSvg } from '../../components/markdown/mermaid-raw-svg'
import { palePartsOf } from '../../lib/pale-parts'

const read = (file: string) => readFileSync(join(import.meta.dir, '..', file), 'utf8')
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
const GROUNDS = ['bg-background', 'bg-raised', 'bg-sunken', 'bg-accent-tint']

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
if (typeof browser === 'string') console.warn(`[fields.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const body = GROUNDS.map((ground) => `<div class="${ground}"><input class="field-surface" aria-label="Field on ${ground}"><textarea class="border ${FOCUS}" aria-label="Border without a colour on ${ground}"></textarea><button class="${FOCUS}">${ground}</button></div>`).join('')
/** Fields written by hand, with the line of the card or with no colour at all. */
const own = GROUNDS.map((ground) => `<div class="${ground}">${['input', 'textarea', 'select'].flatMap((tag) => ['border', 'border border-border'].map((look) => `<${tag} class="${look} bg-background" aria-label="${look} on ${ground}">${tag === 'input' ? '' : `</${tag}>`}`)).join('')}</div>`).join('')
/** How far a bar is filled, and a dot whose words can only be heard, in the colour of the product and of each state. */
const MARKS = ['bg-accent', 'bg-info-mark', 'bg-success-mark', 'bg-destructive-mark']
const marks = GROUNDS.slice(0, 3).map((ground) => `<div class="${ground}">${MARKS.map((mark) => `<p class="h-1.5 w-40 rounded-full bg-foreground/10"><i class="block h-full w-20 rounded-full ${mark}"></i></p><p><span role="img" aria-label="New" class="inline-block size-2 rounded-full ${mark}"></span> ${ground}</p>`).join('')}</div>`).join('')
const styles = (await compile(`@layer theme, base, components, utilities; ${read('tokens.css')} ${read('base.css')} @layer utilities { @tailwind utilities; }`)).build([...GROUNDS, ...FOCUS.split(' '), 'border', 'border-0', 'border-border', 'border-destructive', 'focus:border-accent', ...MARKS, 'bg-foreground/10', 'block', 'inline-block', 'rounded-full', 'h-full', 'size-2'])

describe.skipIf(typeof browser === 'string')('what has no words can be seen', () => {
  test.each(['light', 'dark'])('a field and the line of the focus have 3 to 1 on every ground, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} div { padding: 20px }</style></head><body class="bg-background">${body}</body></html>`)
      expect(await page.locator('.bg-sunken').evaluate((one) => getComputedStyle(one).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
      expect(await palePartsOf(page, { stops: 3 * GROUNDS.length })).toEqual([])
    } finally {
      await page.close()
    }
  })

  test.each(['light', 'dark'])('so do a bar and a dot, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} .h-1\\.5 { height: 6px; width: 160px } i { width: 80px }</style></head><body class="bg-background">${marks}</body></html>`)
      expect(await palePartsOf(page)).toEqual([])
      // the accent itself is too pale in light, as a bar and as a dot, on white and on grey
      await page.locator('body').evaluate((body) => { for (const one of body.querySelectorAll('.bg-accent')) (one as HTMLElement).style.backgroundColor = 'var(--accent)' })
      expect(await palePartsOf(page)).toHaveLength(theme === 'light' ? 4 : 0)
    } finally {
      await page.close()
    }
  })

  test.each(['light', 'dark'])('so do the arrows of a diagram and the edges of its boxes, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      const drawings = ['flowchart LR\n  A[Phone] -->|calls| B[Mast]', 'sequenceDiagram\n  Shop->>Card: Pay', 'erDiagram\n  SHOP ||--o{ ORDER : has'].map((code) => renderRawInlineMermaidSvg(code)).join('')
      await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles}</style></head><body class="bg-background">${GROUNDS.slice(0, 3).map((ground) => `<div class="${ground}">${drawings}</div>`).join('')}</body></html>`)
      expect(await page.locator('svg [marker-end]').count()).toBeGreaterThanOrEqual(6)
      expect(await palePartsOf(page)).toEqual([])
      const [box, control] = await page.evaluate(() => {
        const one = document.querySelector('.node rect')!, edge = document.body.appendChild(document.createElement('i'))
        edge.style.color = 'var(--border-control)'
        return [getComputedStyle(one).stroke, getComputedStyle(edge).color] as const
      })
      expect(box).toBe(control)
      // words too: a table without columns says so in the faintest colour of the drawing
      expect(drawings.match(/--_text-faint: var\(--_text-muted\);/g)).toHaveLength(3)
      // the grey of before is told
      await page.locator('svg').evaluateAll((all) => { for (const one of all) (one as SVGElement).style.setProperty('--line', 'var(--foreground-30)') })
      expect((await palePartsOf(page)).length).toBeGreaterThan(0)
    } finally {
      await page.close()
    }
  })

  test.each(['light', 'dark'])('so does a field that is written by hand, and a mistake, the focus and a field without an edge keep their look, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}"><head><style>${styles} div { padding: 20px }</style></head><body class="bg-background">${own}</body></html>`)
      expect(await palePartsOf(page)).toEqual([])
      await page.locator('body').evaluate((body) => { body.innerHTML = '<input id="wrong" class="border border-border border-destructive"><input id="none" class="border-0"><input id="here" class="border border-border focus:border-accent"><p id="card" class="border border-border">A card</p>' })
      await page.locator('#here').focus()
      const [wrong, here, card, lines] = await page.evaluate(() => {
        const edgeOf = (id: string) => getComputedStyle(document.getElementById(id)!).borderTopColor
        const made = (color: string) => { const one = document.body.appendChild(document.createElement('i')); one.style.borderTop = `1px solid var(${color})`; return getComputedStyle(one).borderTopColor }
        return [[edgeOf('wrong'), made('--destructive')], [edgeOf('here'), made('--focus-ring')], [edgeOf('card'), made('--border')], getComputedStyle(document.getElementById('none')!).borderTopWidth] as const
      })
      expect([wrong[0], here[0], card[0], lines]).toEqual([wrong[1], here[1], card[1], '0px'])
    } finally {
      await page.close()
    }
  })

  test.each(['light', 'dark'])('so does the entry of a menu and of a list on which one stands, and under the mouse it has no line, in %s', async (theme) => {
    const page = await (browser as Browser).newPage()
    try {
      const entries = GROUNDS.map((ground) => `<div class="${ground}" role="menu"><div role="menuitem" tabindex="-1" class="outline-none focus:bg-accent-tint">Copy</div></div>
        <div class="${ground}"><input class="field-surface" role="combobox" aria-expanded="true" aria-activedescendant="${ground}" aria-label="Person"><div role="listbox"><div role="option" aria-selected="true" id="${ground}" class="bg-accent-tint">Ada</div></div></div>`).join('')
      for (const dir of ['ltr', 'rtl']) {
        await page.setContent(`<!doctype html><html class="${theme}" data-theme="${theme}" dir="${dir}"><head><style>${styles} div { padding: 8px }</style></head><body class="bg-background">${entries}</body></html>`)
        for (const entry of await page.locator('[role="menuitem"]').all()) {
          await page.mouse.move(0, 0)
          await entry.focus()
          // the key does nothing in this menu, so the look is at the entry that has the focus
          expect(await palePartsOf(page, { stops: 1 })).toEqual([])
          expect(await entry.evaluate((one) => getComputedStyle(one).boxShadow)).toContain(dir === 'rtl' ? ' -3px 0px' : ' 3px 0px')
          await entry.hover()
          expect(await entry.evaluate((one) => getComputedStyle(one).boxShadow)).toBe('none')
        }
        await page.mouse.move(0, 0)
        await page.locator('body').evaluate(() => (document.activeElement as HTMLElement).blur())
        // Tab goes from field to field, and each names the entry of its list
        expect(await palePartsOf(page, { stops: GROUNDS.length })).toEqual([])
        expect(await page.locator('[role="option"]').evaluateAll((all) => all.map((one) => getComputedStyle(one).boxShadow !== 'none'))).toEqual(GROUNDS.map(() => true))
      }
    } finally {
      await page.close()
    }
  })
})
