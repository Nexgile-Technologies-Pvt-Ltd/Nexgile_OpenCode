/**
 * What a page loses on paper (../on-paper.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { lostOnPaper } from '../on-paper'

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
if (typeof browser === 'string') console.warn(`[on-paper.browser.test] skipped: Chromium is not installed (${browser})`)

const lostOf = async (body: string, options?: Parameters<typeof lostOnPaper>[1]): Promise<string[]> => {
  const page = await (browser as Browser).newPage()
  try {
    await page.setContent(`<style>div { width: 200px }</style>${body}`)
    const lost = await lostOnPaper(page, options)
    expect(page.viewportSize()).toEqual({ width: 1280, height: 720 })
    return lost.map((one) => one.replace(/ \(.*/, ''))
  } finally {
    await page.close()
  }
}
const LONG = 'word '.repeat(300)

describe.skipIf(typeof browser === 'string')('a page on paper', () => {
  afterAll(async () => { if (typeof browser !== 'string') await browser.close() })

  test('what scrolls or is cut off on the screen is lost, unless the page prints it whole', async () => {
    expect(await lostOf(`<div style="height: 50px; overflow: auto" aria-label="Record">${LONG}</div>`)).toEqual(['cut off at the end: div "Record"'])
    expect(await lostOf('<div style="overflow: hidden; white-space: nowrap; text-overflow: ellipsis">A name that is longer than its place</div>')).toEqual(['cut off at the side: div "A name that is longer than its place"'])
    expect(await lostOf(`<style>@media print { div { height: auto !important; overflow: visible !important } }</style><div style="height: 50px; overflow: auto">${LONG}</div>`)).toEqual([])
  })

  test('a page whose frames lie over each other has no height of its own on paper: the sheet is empty', async () => {
    const page = (place: string) => `<main><div style="position: relative; overflow: hidden" aria-label="Chat"><p style="position: ${place}">${LONG}</p></div></main>`
    expect(await lostOf(page('absolute'))).toEqual(['not on the sheet at all: div "Chat"'])
    expect(await lostOf(page('static'))).toEqual([])
  })

  test('a bar of a chart is lost where a browser leaves backgrounds out', async () => {
    const bar = (more = '') => `<div style="height: 40px; background: red; ${more}" aria-label="Monday: 3"></div>`
    expect(await lostOf(bar())).toEqual(['only a colour: div "Monday: 3"'])
    expect(await lostOf(bar('print-color-adjust: exact'))).toEqual([])
    expect(await lostOf('<div style="background: red">3 on Monday</div>')).toEqual([])
  })

  test('what stays in the window lies over the text, unless it is not printed', async () => {
    expect(await lostOf('<div style="position: sticky; top: 0">Menu</div>')).toEqual(['stays over the text: div "Menu"'])
    expect(await lostOf('<style>@media print { div { display: none } }</style><div style="position: fixed">Menu</div>')).toEqual([])
  })

  test('light words are too pale for paper, unless their dark ground is printed too', async () => {
    const words = (style: string) => `<div style="background: #14191b; ${style}"><p style="color: #e6eceb">$ git status</p></div>`
    expect(await lostOf(words(''), { words: true })).toEqual(['too pale for paper: p "$ git status"'])
    expect(await lostOf(words('print-color-adjust: exact'), { words: true })).toEqual([])
    expect(await lostOf(`<style>@media print { p { color: #000 !important } }</style>${words('')}`, { words: true })).toEqual([])
    expect(await lostOf('<p style="color: rgb(118 118 118)">A hint</p>', { words: true })).toEqual([])
    expect(await lostOf(words(''))).toEqual([])
  })

  test('what is wider than the sheet makes everything on it smaller', async () => {
    expect(await lostOf('<div style="width: 900px; height: 20px">A long line</div><style>body { margin: 0 }</style>')).toEqual(['wider than the sheet: 900 instead of 718 pixels, by div "A long line"'])
    expect(await lostOf('<style>@media print { div { width: auto !important } }</style><div style="width: 900px">A long line</div>')).toEqual([])
  })

  test('a list that draws only what is in view gets the chance to draw the rest', async () => {
    expect(await lostOf(`<div style="height: 50px; overflow: auto">${LONG}</div><script>addEventListener('beforeprint', () => { document.querySelector('div').style.height = 'auto' })</script>`)).toEqual([])
  })
})
