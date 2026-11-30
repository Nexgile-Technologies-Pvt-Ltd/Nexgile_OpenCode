/**
 * Parity audit, 25 Nov 2026: both landing pages of a live run wrote the hero's figures as
 * `<ul class="ui-hero-stats">`, and the kit drew list bullets beside each figure, since its rule
 * was written for a div. `kit:ui.css` now resets the list, so a list draws exactly as the div does.
 * Drawn in Chromium in both themes of a style; skipped where no Chromium is installed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { launchTestBrowser, releaseTestBrowser } from './test-browser'

type Browser = import('playwright').Browser
// The callbacks below run in the page; this package has no DOM types.
declare const document: any, getComputedStyle: any

const KIT = join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')
const css = (file: string) => readFileSync(join(KIT, file), 'utf8')

const STATS = (tag: 'div' | 'ul' | 'ol', item: 'div' | 'li') =>
  `<${tag} class="ui-hero-stats" data-kind="${tag}"><${item}><strong>24</strong><span>speakers</span></${item}><${item}><strong>12</strong><span>workshops</span></${item}><${item}><strong>600</strong><span>seats</span></${item}></${tag}>`

const PAGE = (scheme: 'light' | 'dark') => `<!doctype html><html data-theme="${scheme}"><head><meta charset="utf-8">
<style>${css('styles/studio.css')}</style><style>${css('ui.css')}</style></head>
<body class="ui"><section class="ui-hero"><div class="ui-hero-copy">
${STATS('div', 'div')}${STATS('ul', 'li')}${STATS('ol', 'li')}
</div></section></body></html>`

let browser: Browser | null = null
beforeAll(async () => {
  try {
    browser = await launchTestBrowser()
  } catch {
    browser = null
  }
})
afterAll(async () => {
  await releaseTestBrowser(browser)
})

describe('kit:ui.css hero stats', () => {
  it('resets the list style, so a ul or ol of stats has no bullets, numbers or indent', () => {
    const rule = /\.ui-hero-stats\s*\{([^}]*)\}/.exec(css('ui.css'))?.[1] ?? ''
    expect(rule).toContain('list-style: none')
    expect(rule).toMatch(/margin:\s*0/)
    expect(css('ui.css')).toMatch(/\.ui-hero-stats > li::marker\s*\{\s*content: none;/)
  })

  for (const scheme of ['light', 'dark'] as const) {
    it(`draws a list of stats exactly as a div of stats (${scheme})`, async () => {
      if (!browser) return
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: scheme })
      try {
        await page.setContent(PAGE(scheme))
        const drawn = await page.evaluate(() =>
          [...document.querySelectorAll('.ui-hero-stats')].map((row: any) => ({
            kind: row.dataset.kind,
            paddingLeft: getComputedStyle(row).paddingLeft,
            marginTop: getComputedStyle(row).marginTop,
            items: [...row.children].map((item: any) => ({
              listStyle: getComputedStyle(item).listStyleType,
              display: getComputedStyle(item).display,
              marker: getComputedStyle(item, '::marker').content,
              left: Math.round(item.getBoundingClientRect().left),
              width: Math.round(item.getBoundingClientRect().width),
            })),
          })),
        )
        const [div, ul, ol] = drawn
        expect(div!.kind).toBe('div')
        for (const list of [ul!, ol!]) {
          expect(list.paddingLeft).toBe('0px')
          expect(list.marginTop).toBe('0px')
          for (const item of list.items) {
            expect(item.listStyle).toBe('none')
            expect(item.marker).toBe('none')
          }
          // Same place and width for each figure as the div version: no indent, no marker box
          expect(list.items.map(i => [i.left, i.width])).toEqual(div!.items.map(i => [i.left, i.width]))
        }
      } finally {
        await page.close()
      }
    })
  }
})
