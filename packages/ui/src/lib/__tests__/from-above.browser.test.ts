/**
 * A page that fills from the top down (../from-above.ts), in Chromium: what is seen, and what Chromium measures as a move of the page (`layout-shift`).
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { MOST_MS } from '../from-above'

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
if (typeof browser === 'string') console.warn(`[from-above.browser.test] skipped: Chromium is not installed (${browser})`)
const script = await (await Bun.build({ entrypoints: [join(import.meta.dir, '../from-above.ts')], format: 'esm', target: 'browser' })).outputs[0]!.text()

const WAITS = (id: string) => `<p id="${id}" data-answer-waits="">Loading</p>`
/** A page with these parts, from the moment in which they come. `#page` is there before them, as that of an application is. */
async function opened(parts: string, style = ''): Promise<Page> {
  const page = await (browser as Browser).newPage({ viewport: { width: 800, height: 600 } })
  await page.setContent(`<style>[data-comes-below] { opacity: 0 !important; pointer-events: none } p, section { margin: 0 } ${style}</style><main id="page"></main>`)
  await page.addScriptTag({ type: 'module', content: `${script}
    window.moved = 0
    new PerformanceObserver((list) => { for (const { value } of list.getEntries()) window.moved += value }).observe({ type: 'layout-shift', buffered: true })
    window.stop = fillsFromAbove(document.querySelector('#page'))
    document.body.dataset.ready = ''` })
  await page.waitForSelector('body[data-ready]')
  await page.waitForTimeout(100)
  await put(page, '#page', parts)
  return page
}
/** What is in `at` is this from now on. */
const put = (page: Page, at: string, html: string) => page.evaluate(([where, what]) => { document.querySelector(where)!.innerHTML = what }, [at, html] as const)
/** The answer of a part that waits: it is so high. */
const answers = (page: Page, id: string, html = '<p style="height:200px">The answer</p>') => page.evaluate(([what, by]) => { document.getElementById(what)!.outerHTML = by }, [id, html] as const)
/** Which of these somebody sees. */
const seen = (page: Page, ...ids: string[]) => page.evaluate((all) => all.filter((id) => document.getElementById(id)!.checkVisibility({ opacityProperty: true })), ids)
const moved = (page: Page) => page.evaluate(() => (window as never as { moved: number }).moved)
const soon = (page: Page) => page.waitForTimeout(120)

/** Every source file of both applications and of what they share, without the tests. */
async function* sources(): AsyncGenerator<[string, string]> {
  const root = join(import.meta.dir, '../../../../..')
  for (const where of ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src', 'packages/spec-editor/src']) {
    for await (const file of new Bun.Glob('**/*.{ts,tsx,css}').scan(join(root, where))) {
      if (!file.includes('__tests__')) yield [`${where}/${file.replaceAll('\\', '/')}`, await Bun.file(join(root, where, file)).text()]
    }
  }
}

test('its two marks are its own: whatever else carried one would not be seen, or would hide what stands below it', async () => {
  const [hides, waits]: [string[], string[]] = [[], []]
  for await (const [file, text] of sources()) {
    if (text.includes('data-comes-below')) hides.push(file)
    // it waits or it does not: a value, such as a number of things that wait, is the mark of something else
    for (const [, value] of text.matchAll(/data-answer-waits=("[^"]*"|\{[^}]*\})/g)) if (!/^("(beside)?"|\{.+ \? '' : undefined\})$/.test(value!)) waits.push(`${file}: ${value}`)
  }
  expect(hides.sort()).toEqual(['apps/agent-console/src/style.css', 'apps/web/src/index.css', 'packages/ui/src/lib/from-above.ts'])
  expect(waits).toEqual([])
}, 30_000)

describe.skipIf(typeof browser === 'string')('a page that fills from the top down', () => {
  afterAll(async () => {
    await (browser as Browser).close()
  })

  test('what stands below a part without its answer appears together with the answer, and nothing that is seen moves', async () => {
    const page = await opened(`<h1 id="title">People</h1>${WAITS('list')}<section id="next"><button id="make">Make a key</button></section>`)
    await page.waitForTimeout(600)
    expect(await seen(page, 'title', 'list', 'next', 'make')).toEqual(['title', 'list'])
    await answers(page, 'list')
    await soon(page)
    expect(await seen(page, 'title', 'next', 'make')).toEqual(['title', 'next', 'make'])
    expect(await moved(page)).toBe(0)
    expect(await page.locator('[data-comes-below]').count()).toBe(0)
    await page.close()
  })

  test('without it, Chromium says that the page moves', async () => {
    const page = await opened('')
    await page.evaluate(() => (window as never as { stop(): void }).stop())
    await put(page, '#page', `${WAITS('list')}<section id="next"><button>Make a key</button></section>`)
    await page.waitForTimeout(600)
    await answers(page, 'list')
    await soon(page)
    expect(await moved(page)).toBeGreaterThan(0.005)
    await page.close()
  })

  test('an answer that asks for the next one right away holds what is below until that is there too', async () => {
    const page = await opened(`${WAITS('list')}<section id="next">Below</section>`)
    await page.evaluate((again) => {
      document.getElementById('list')!.outerHTML = '<div id="first" style="height:100px">The first answer</div>'
      requestAnimationFrame(() => document.getElementById('first')!.insertAdjacentHTML('beforeend', again))
    }, WAITS('more'))
    await page.waitForTimeout(300)
    expect(await seen(page, 'first', 'next')).toEqual(['first'])
    await answers(page, 'more')
    await soon(page)
    expect(await seen(page, 'next')).toEqual(['next'])
    expect(await moved(page)).toBe(0)
    await page.close()
  })

  test('what was seen once stays, whatever comes above it', async () => {
    const page = await opened('<div id="above"></div><section id="next">Below</section>')
    await soon(page)
    await put(page, '#above', WAITS('late'))
    await soon(page)
    expect(await seen(page, 'late', 'next')).toEqual(['late', 'next'])
    await page.close()
  })

  test(`nobody waits longer than ${MOST_MS / 1_000} seconds, and a press or a key shows everything at once`, async () => {
    const parts = `${WAITS('list')}<section id="next"><input id="field"></section>`
    const page = await opened(parts)
    await page.waitForTimeout(MOST_MS - 500)
    expect(await seen(page, 'next')).toEqual([])
    await page.waitForTimeout(700)
    expect(await seen(page, 'list', 'next')).toEqual(['list', 'next'])
    for (const act of [() => page.mouse.click(700, 500), () => page.keyboard.press('Tab'), () => page.mouse.wheel(0, 10)]) {
      await put(page, '#page', parts)
      await soon(page)
      expect(await seen(page, 'next')).toEqual([])
      await act()
      await soon(page)
      expect(await seen(page, 'next')).toEqual(['next'])
    }
    await page.close()
  })

  test('what is beside a part that waits is seen, and what is below it in its own column is not', async () => {
    const page = await opened(
      `<div class="two"><div>${WAITS('list')}<section id="below">Below</section></div><section id="beside">Beside</section></div><div class="row">${WAITS('word')}<section id="right">Right</section></div>`,
      '.two { display: grid; grid-template-columns: 1fr 1fr } .row { display: flex } @media (max-width: 500px) { .two { grid-template-columns: 1fr } .row { flex-direction: column } }',
    )
    await soon(page)
    // the row as a whole is below the list
    expect(await seen(page, 'below', 'beside', 'right')).toEqual(['beside'])
    await answers(page, 'list')
    await soon(page)
    expect(await seen(page, 'below', 'right')).toEqual(['below', 'right'])
    await page.close()
  })

  test('in a line, what stands after an empty place that waits "beside" comes with what the answer puts there; the rest of the line and the page below are seen', async () => {
    const LINE = '#page > header { display: flex; position: relative; align-items: center } h1 { flex: 1 } [data-answer-waits] { position: absolute; width: 0; height: 0 }'
    const line = (marked: boolean) => `<header><h1 id="name">Tests</h1>${marked ? '<span id="place" data-answer-waits="beside"></span>' : ''}<div id="end"><button id="ask">Ask the agent</button></div></header><section id="below">Below</section>`
    const answer = (page: Page) => page.evaluate(() => {
      document.getElementById('place')?.remove()
      document.getElementById('ask')!.insertAdjacentHTML('afterend', '<button>New test case</button>')
    })
    const page = await opened(line(true), LINE)
    await page.waitForTimeout(600)
    expect(await seen(page, 'name', 'end', 'ask', 'below')).toEqual(['name', 'below'])
    await answer(page)
    await soon(page)
    expect(await seen(page, 'end', 'ask')).toEqual(['end', 'ask'])
    expect(await moved(page)).toBe(0)
    // what somebody saw stays: a list that is read again brings the place back
    await page.evaluate(() => document.getElementById('name')!.insertAdjacentHTML('afterend', '<span data-answer-waits="beside"></span>'))
    await soon(page)
    expect(await seen(page, 'end', 'ask')).toEqual(['end', 'ask'])
    await page.close()

    const without = await opened(line(false), LINE)
    await without.waitForTimeout(600)
    await answer(without)
    await soon(without)
    expect(await moved(without)).toBeGreaterThan(0)
    await without.close()
  })

  test('in a grid, what stands in a later row is below, and what stands in the same row is not', async () => {
    const page = await opened(
      `<div class="grid"><section style="grid-column: span 2">${WAITS('wide')}</section><section id="left">Left</section><section id="right">Right</section></div>`,
      '.grid { display: grid; grid-template-columns: 1fr 1fr }',
    )
    await soon(page)
    expect(await seen(page, 'left', 'right')).toEqual([])
    await put(page, '#page', `<div class="grid"><section id="one"><div data-answer-waits=""></div></section><section id="two">Beside</section><section id="three">In the next row</section></div>`)
    await soon(page)
    expect(await seen(page, 'two', 'three')).toEqual(['two'])
    await page.close()
  })

  test('on a narrow screen the same parts stand below each other', async () => {
    const page = await opened('')
    await page.setViewportSize({ width: 400, height: 600 })
    await page.addStyleTag({ content: '.two { display: grid; grid-template-columns: 1fr 1fr } @media (max-width: 500px) { .two { grid-template-columns: 1fr } }' })
    await put(page, '#page', `<div class="two"><div>${WAITS('list')}</div><section id="beside">Beside</section></div>`)
    await soon(page)
    expect(await seen(page, 'beside')).toEqual([])
    await page.close()
  })

  test('a mistake, a dialog and what lies over the page are seen at once; a part that waits without a place on the page, or in a dialog, holds nothing of the page', async () => {
    const page = await opened(`${WAITS('list')}<p id="mistake" role="alert">No answer</p><dialog id="asks" open>Sure?</dialog><div id="over" style="position:fixed;top:9px">A tour</div><section id="next">Below</section>`)
    await soon(page)
    expect(await seen(page, 'mistake', 'asks', 'over', 'next')).toEqual(['mistake', 'asks', 'over'])
    await put(page, '#page', `<div style="display:none">${WAITS('one')}</div><details>${WAITS('two')}</details><div role="dialog">${WAITS('three')}<p id="yes">Yes</p></div><section id="next">Below</section>`)
    await soon(page)
    // in the dialog itself it is as on a page
    expect(await seen(page, 'next', 'yes')).toEqual(['next'])
    await page.close()
  })

  test('a window that opens a moment after it was drawn fills from the top down too', async () => {
    const page = await opened(`<dialog id="asks">${WAITS('list')}<p id="ways">Open it</p></dialog>`)
    await page.waitForTimeout(200)
    await page.evaluate(() => (document.getElementById('asks') as HTMLDialogElement).showModal())
    await soon(page)
    expect(await seen(page, 'asks', 'ways')).toEqual(['asks'])
    await answers(page, 'list')
    await soon(page)
    expect(await seen(page, 'asks', 'ways')).toEqual(['asks', 'ways'])
    await page.close()
  })

  test('a panel that was drawn hidden and is shown a moment later fills from the top down too; what was seen in it stays when it is hidden and shown again', async () => {
    const page = await opened(`<aside id="panel" hidden>${WAITS('list')}<p id="ways">Your question</p></aside>`)
    const shows = (isHidden: boolean) => page.evaluate((now) => { document.getElementById('panel')!.hidden = now }, isHidden)
    await page.waitForTimeout(200)
    await shows(false)
    await soon(page)
    expect(await seen(page, 'panel', 'ways')).toEqual(['panel'])
    await answers(page, 'list')
    await soon(page)
    expect(await seen(page, 'panel', 'ways')).toEqual(['panel', 'ways'])
    expect(await moved(page)).toBe(0)
    await shows(true)
    await soon(page)
    await shows(false)
    await soon(page)
    expect(await seen(page, 'panel', 'ways')).toEqual(['panel', 'ways'])
    await page.close()
  })

  test('what is not seen yet can have the focus and is read aloud', async () => {
    const page = await opened(`${WAITS('list')}<section id="next"><button id="make">Make a key</button></section>`)
    await soon(page)
    await page.evaluate(() => document.getElementById('make')!.focus())
    expect(await page.evaluate(() => document.activeElement!.id)).toBe('make')
    expect(await page.getByRole('button', { name: 'Make a key' }).count()).toBe(1)
    await page.close()
  })

  test('a part that waits no longer, because nothing comes, holds nothing; and when it is over, everything is seen', async () => {
    const page = await opened(`${WAITS('list')}<section id="next">Below</section>`)
    await page.evaluate(() => document.getElementById('list')!.removeAttribute('data-answer-waits'))
    await soon(page)
    expect(await seen(page, 'next')).toEqual(['next'])
    await put(page, '#page', `${WAITS('list')}<section id="next">Below</section>`)
    await page.evaluate(() => (window as never as { stop(): void }).stop())
    expect(await seen(page, 'next')).toEqual(['next'])
    await page.close()
  })
})
