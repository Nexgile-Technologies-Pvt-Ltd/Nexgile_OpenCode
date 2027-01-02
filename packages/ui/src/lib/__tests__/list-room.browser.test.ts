/**
 * Where a list that a page opens stands (list-room.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'

const CODE = new Bun.Transpiler({ loader: 'ts' }).transformSync(readFileSync(join(import.meta.dir, '..', 'list-room.ts'), 'utf8')).replace(/^export (?!\{)/gm, '').replace(/^export \{[^}]*\};?$/gm, '')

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
if (typeof browser === 'string') console.warn(`[list-room.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
})

const STYLE = `* { box-sizing: border-box } body { margin: 0; font: 16px/20px sans-serif } .place { position: relative; width: 200px } button { display: block; height: 30px; width: 120px }
  ul { position: absolute; top: 100%; left: 0; margin: 4px 0 0; padding: 0; max-height: 240px; overflow: auto; list-style: none; z-index: 2 } li { height: 30px }`
const choices = (count: number) => '<li>A choice</li>'.repeat(count)
const list = (count: number) => `<div class="place" id="place"><button>Filter</button><ul id="list">${choices(count)}</ul></div>`
const space = (height: number) => `<div style="height:${height}px"></div>`

interface Stands { isAbove: boolean; top: number; bottom: number; button: number; scrolls: boolean }

/** The list in a window of 400 pixels; `then`: what happens while it is open. */
async function stands(body: string, then = '', scrolled = 0): Promise<Stands> {
  const page = await (browser as Browser).newPage({ viewport: { width: 500, height: 400 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>${STYLE}</style></head><body>${body}</body></html>`)
    return await page.evaluate(`(() => { ${CODE}
      scrollTo(0, ${scrolled})
      const list = document.getElementById('list')
      let isAbove = giveListRoom(list)
      ${then}
      const { top, bottom } = list.getBoundingClientRect()
      return { isAbove, top, bottom, button: document.querySelector('#place button').getBoundingClientRect().top, scrolls: list.scrollHeight > list.clientHeight }
    })()`)
  } finally {
    await page.close()
  }
}

describe.skipIf(typeof browser === 'string')('a list that opens', () => {
  test('stands below its button, with its usual height, where there is room', async () => {
    expect(await stands(space(40) + list(20) + space(900))).toEqual({ isAbove: false, top: 74, bottom: 314, button: 40, scrolls: true })
  }, 30_000)

  test('near the lower edge it stands above, with its usual height', async () => {
    expect(await stands(space(320) + list(20) + space(900))).toEqual({ isAbove: true, top: 76, bottom: 316, button: 320, scrolls: true })
  }, 30_000)

  test('a short one near the lower edge stays below while it has room', async () => {
    expect(await stands(space(280) + list(2) + space(900))).toEqual({ isAbove: false, top: 314, bottom: 374, button: 280, scrolls: false })
  }, 30_000)

  test('in the middle it is as high as the larger of the two rooms', async () => {
    expect(await stands(space(140) + list(20) + space(900))).toEqual({ isAbove: false, top: 174, bottom: 388, button: 140, scrolls: true })
    expect(await stands(space(210) + list(20) + space(900))).toEqual({ isAbove: true, top: 12, bottom: 206, button: 210, scrolls: true })
  }, 30_000)

  test('above, it does not go under the bar that stays at the top, and a list that has only a strip is scrolled with the page', async () => {
    const bar = '<header style="position:sticky;top:0;height:60px;background:#eee;z-index:3">Bar</header>'
    expect(await stands(bar + space(190) + list(20) + space(900))).toEqual({ isAbove: true, top: 72, bottom: 246, button: 250, scrolls: true })
    // the same page moved on: the bar still stands there
    expect(await stands(bar + space(490) + list(20) + space(900), '', 300)).toEqual({ isAbove: true, top: 72, bottom: 246, button: 250, scrolls: true })
    // a part that is lower than the list could be: it is scrolled, and nothing of the list lies before its beginning
    expect(await stands(`${bar + space(30)}<div style="height:90px;overflow:auto">${list(20)}</div>`)).toMatchObject({ isAbove: false, top: 124, bottom: 244 })
    expect(await stands(`<div style="height:170px;overflow:auto">${space(100) + list(20)}</div>`)).toMatchObject({ isAbove: false, top: 134, bottom: 254 })
  }, 30_000)

  test('in a part of a dialog that scrolls, the edges of that part count', async () => {
    const box = (before: number) => `${space(50)}<div style="height:300px;overflow:auto">${space(before) + list(20) + space(600)}</div>`
    expect(await stands(box(240))).toEqual({ isAbove: true, top: 62, bottom: 286, button: 290, scrolls: true })
    expect(await stands(box(20))).toEqual({ isAbove: false, top: 104, bottom: 338, button: 70, scrolls: true })
  }, 30_000)

  test('with fewer choices while somebody writes it stays above, next to its field', async () => {
    const fewer = `list.innerHTML = ${JSON.stringify(choices(1))}; isAbove = giveListRoom(list, isAbove)`
    expect(await stands(space(320) + list(20) + space(900), fewer)).toEqual({ isAbove: true, top: 286, bottom: 316, button: 320, scrolls: false })
    // and the one that had to be small is as high as usual when there is room for it
    expect(await stands(space(210) + list(20) + space(900), 'document.body.firstElementChild.style.height = "20px"; isAbove = giveListRoom(list)')).toEqual({ isAbove: false, top: 54, bottom: 294, button: 20, scrolls: true })
  }, 30_000)

  test('one that is hidden is left as it is', async () => {
    expect(await stands(space(320) + list(20).replace('<ul', '<ul hidden') + space(900))).toMatchObject({ isAbove: false, top: 0, bottom: 0 })
  }, 30_000)
})
