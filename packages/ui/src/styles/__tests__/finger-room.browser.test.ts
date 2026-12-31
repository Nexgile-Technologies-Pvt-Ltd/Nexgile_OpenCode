/**
 * Room for a finger (EVR-2): finger-room.css with the holder that switches it on (../../lib/finger-room.ts), in Chromium
 * with a finger and with a mouse.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const read = (file: string) => readFileSync(join(import.meta.dir, file), 'utf8')
const HOLDER = new Bun.Transpiler({ loader: 'ts' }).transformSync(read('../../lib/finger-room.ts')).replace(/^export /gm, '')

/** What Tailwind would write for the classes, in its layer, after the base layer. */
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>@layer base, utilities;${read('../finger-room.css')}
  @layer utilities { .min-h-8 { min-height: 2rem } .min-h-16 { min-height: 4rem } .min-w-48 { min-width: 12rem } .h-6 { height: 1.5rem } .w-6 { width: 1.5rem } }
  button, a { padding: 0; border: 0; font-size: 10px } #switch, #cross { margin: 30px } a { display: inline-flex }
</style></head><body>
  <button id="small" class="h-6 w-6">x</button>
  <button id="low" class="min-h-8">Save</button>
  <button id="high" class="min-h-16">A card</button>
  <input id="field" class="min-w-48" size="1">
  <a id="link" class="min-h-8" href="#">See the plan</a>
  <a id="word" href="#">a word</a>
  <button id="switch" role="switch" class="h-6 w-6"></button>
  <button id="cross" data-hit-area class="h-6 w-6">x</button>
  <div data-radix-popper-content-wrapper id="wrapper" style="position: fixed; left: 0; top: 0; transform: translate(200px, 100px); min-width: max-content"><div id="menu" class="motion-popover" data-state="open" style="width: 150px"><div role="menuitem" id="row">Copy</div></div></div>
  <script>${HOLDER}</script></body></html>`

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
if (typeof browser === 'string') console.warn(`[finger-room.browser.test] skipped: Chromium is not installed (${browser})`)

afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const IDS = ['small', 'low', 'high', 'field', 'link', 'word', 'switch', 'cross', 'row', 'wrapper'] as const

/** `<width>x<height>` of each thing, and where the menu stands; `held`: a page that asks for room. */
async function sizes({ finger, width, held }: { finger: boolean; width: number; held: boolean }) {
  const context = await (browser as Browser).newContext({ viewport: { width, height: 700 }, hasTouch: finger, isMobile: finger })
  try {
    const page = await context.newPage()
    await page.setContent(PAGE)
    return await page.evaluate(({ held, ids }) => {
      if (held) (globalThis as unknown as { holdFingerRoom(): void }).holdFingerRoom()
      for (const animation of document.getAnimations()) animation.finish()
      const box = (id: string) => document.getElementById(id)!.getBoundingClientRect()
      const hit = (id: string, dx: number) => { const b = box(id); return document.elementFromPoint(b.x + b.width / 2 + dx, b.y + b.height / 2)?.id }
      document.getElementById('wrapper')!.hidden = true
      const around = { switch: hit('switch', 20), cross: hit('cross', -20) }
      document.getElementById('wrapper')!.hidden = false
      return {
        ...Object.fromEntries(ids.map(id => [id, `${Math.round(box(id).width)}x${Math.round(box(id).height)}`])),
        around,
        menu: { left: Math.round(box('menu').left), bottom: Math.round(box('menu').bottom) },
      } as Record<string, unknown> & { around: Record<string, string>; menu: { left: number; bottom: number } }
    }, { held, ids: [...IDS] })
  } finally {
    await context.close()
  }
}
const heightOf = (size: unknown) => Number(String(size).split('x')[1])
const widthOf = (size: unknown) => Number(String(size).split('x')[0])

describe.skipIf(typeof browser === 'string')('room for a finger', () => {
  test('a finger gets 44 pixels for everything that it presses, and what is larger stays larger', async () => {
    const at = await sizes({ finger: true, width: 390, held: true })
    expect(at.small).toBe('44x44')
    for (const id of ['low', 'link', 'field', 'row']) expect(heightOf(at[id]), id).toBeGreaterThanOrEqual(44)
    expect(at.high).toMatch(/x64$/)
    expect(widthOf(at.field)).toBeGreaterThanOrEqual(192)
    // A link in a line of text keeps the height of its line
    expect(heightOf(at.word)).toBeLessThan(30)
  })

  test('a switch and a cross stay as they are drawn, and take the presses around them', async () => {
    const at = await sizes({ finger: true, width: 390, held: true })
    expect([at.switch, at.cross]).toEqual(['24x24', '24x24'])
    expect(at.around).toEqual({ switch: 'switch', cross: 'cross' })
  })

  test('a menu on a phone comes from below, as wide as the window; on a tablet it stays at its button', async () => {
    const phone = await sizes({ finger: true, width: 390, held: true })
    expect(phone.menu).toEqual({ left: 8, bottom: 692 })
    expect(phone.wrapper).toMatch(/^390x/)
    expect((await sizes({ finger: true, width: 1024, held: true })).menu.left).toBe(200)
  })

  test('nothing changes for a mouse, however narrow the window is, nor on a page that does not ask', async () => {
    const plain = await sizes({ finger: false, width: 390, held: false })
    expect(plain.small).toBe('24x24')
    expect(await sizes({ finger: false, width: 390, held: true })).toEqual(plain)
    const unasked = await sizes({ finger: true, width: 390, held: false })
    expect([unasked.small, unasked.low, unasked.menu]).toEqual([plain.small, plain.low, plain.menu])
  })
})
