/**
 * What the pages of a run with NEXGILE_E2E_JUMPS (../jumps.ts) write down, in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { type Jump, noteJumps, withJumps } from '../jumps'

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
if (typeof browser === 'string') console.warn(`[jumps.browser.test] skipped: Chromium is not installed (${browser})`)
const folder = mkdtempSync(join(tmpdir(), 'jumps-'))
let files = 0

/** What a page writes down whose button has 100 pixels above it, while `act` happens to it. */
const jumpsOf = async (act: (page: Page) => Promise<unknown>): Promise<Jump[]> => {
  const file = join(folder, `${++files}.jsonl`)
  const context = await withJumps(browser as Browser, file).newContext({ viewport: { width: 800, height: 600 } })
  // a browser opens its contexts as before for the next test
  delete (browser as Partial<Browser>).newContext
  try {
    const page = await context.newPage()
    await page.setContent('<body style="margin:0"><div id="above" style="height:100px"></div><button>Delete</button><p style="margin:0">Below</p></body>')
    await page.evaluate(() => {
      Object.assign(window, {
        put: (height: number, words: string) => {
          const line = document.createElement('p')
          line.style.cssText = `margin:0;height:${height}px`
          line.textContent = words
          document.querySelector('#above')!.after(line)
        },
      })
    })
    await act(page)
    await page.waitForTimeout(200)
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Jump) : []
  } finally {
    await context.close()
  }
}
const put = (page: Page, height: number, words: string) => page.evaluate(([to, text]) => (window as never as { put(height: number, words: string): void }).put(to, text), [height, words] as const)

describe.skipIf(typeof browser === 'string')('NEXGILE_E2E_JUMPS', () => {
  afterAll(async () => {
    await (browser as Browser).close()
    rmSync(folder, { recursive: true })
  })

  test('a button that stood there is somewhere else, and the line says what came above it', async () => {
    const jumps = await jumpsOf(async (page) => {
      await page.waitForTimeout(600)
      await put(page, 60, 'Two people wait for you')
    })
    const button = jumps.find(({ what }) => what.startsWith('button'))
    expect(button).toMatchObject({ width: 800, what: 'button "Delete"', from: 100, to: 160, pressed: null, came: '60 px p "Two people wait for you"', gone: null })
    expect(button!.stood).toBeGreaterThan(500)
  })

  test('what goes is named too, and what is pushed out of the window has no place any more', async () => {
    const jumps = await jumpsOf(async (page) => {
      await put(page, 60, 'One moment')
      await page.waitForTimeout(600)
      await page.evaluate(() => document.querySelectorAll('p')[0]!.remove())
      await page.waitForTimeout(600)
      await put(page, 900, 'A long list')
    })
    expect(jumps.filter(({ what }) => what.startsWith('button')).map(({ from, to, gone }) => [from, to, gone])).toEqual([[160, 100, 'One moment'], [100, null, null]])
  })

  test('nothing is written of what has only just come, of a few pixels, of what comes below, and of the answer to a press', async () => {
    const jumps = await jumpsOf(async (page) => {
      await put(page, 60, 'At once')
      await page.waitForTimeout(600)
      await put(page, 8, 'A line that is a little higher')
      await page.evaluate(() => document.body.append('The end of the page'))
      await page.waitForTimeout(600)
      await page.getByRole('button').click()
      await put(page, 60, 'Shall it be deleted?')
    })
    expect(jumps).toEqual([])
  })

  test('nothing is written of what comes into the window from below it: nobody saw it before', async () => {
    const jumps = await jumpsOf(async (page) => {
      await put(page, 900, 'A long list')
      await page.waitForTimeout(600)
      await page.evaluate(() => document.querySelectorAll('p')[0]!.style.setProperty('height', '300px'))
    })
    expect(jumps.filter(({ what }) => what.startsWith('button'))).toEqual([])
  })

  test('nothing is written of a box that waited and has its content now, and of what is beside it there is', async () => {
    const jumps = await jumpsOf(async (page) => {
      await page.evaluate(() => document.querySelector('button')!.insertAdjacentHTML('afterend', '<section id="list"><p>Loading</p></section><section id="other"><p>Stays</p></section>'))
      await page.waitForTimeout(600)
      await page.evaluate(() => {
        (window as never as { put(height: number, words: string): void }).put(60, 'Two people wait for you')
        document.querySelector('#list')!.innerHTML = '<h2 style="margin:0">Runs</h2><p>No run yet</p>'
      })
    })
    const moved = jumps.map(({ what }) => what.split(' ')[0])
    expect(moved).toContain('button')
    expect(moved).not.toContain('section#list')
  })

  test('nothing is written of a notice that the next one pushes back', async () => {
    const jumps = await jumpsOf(async (page) => {
      await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<ol data-sonner-toaster style="position:fixed;top:300px;margin:0"><li>Saved</li></ol>') })
      await page.waitForTimeout(600)
      await page.evaluate(() => { document.querySelector('ol')!.insertAdjacentHTML('afterbegin', '<li style="height:60px">A new member joined</li>') })
    })
    expect(jumps).toEqual([])
  })

  test('what moves to the side is written down only for the part of the page that was asked for', async () => {
    const aside = async (how: Parameters<typeof noteJumps>[0]): Promise<Jump[]> => {
      const page = await (browser as Browser).newPage({ viewport: { width: 800, height: 600 } })
      const jumps: Jump[] = []
      page.on('console', (message) => { if (message.text().startsWith('[aside] ')) jumps.push(JSON.parse(message.text().slice(8)) as Jump) })
      await page.addInitScript(noteJumps, how)
      const line = (name: string) => `<div style="display:flex"><h1 style="flex:1">${name}</h1><button>Ask in ${name}</button></div>`
      await page.route('http://jumps.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<header>${line('the top')}</header><main>${line('the page')}</main>` }))
      await page.goto('http://jumps.test/')
      await page.waitForTimeout(600)
      await page.evaluate(() => { for (const button of document.querySelectorAll('button')) button.insertAdjacentHTML('afterend', '<button style="width:150px">New</button>') })
      await page.waitForTimeout(200)
      await page.close()
      return jumps
    }
    expect(await aside('[aside] ')).toEqual([])
    const [jump, ...more] = await aside({ mark: '[aside] ', asideIn: 'main' })
    expect(more).toEqual([])
    expect(jump).toMatchObject({ what: 'button "Ask in the page"', aside: true })
    expect(jump!.from - jump!.to!).toBe(150)
  })

  test('a box that begins somewhere else is no jump while what is read in it stays', async () => {
    const box = (page: Page, inIt: string) => page.evaluate((html) => { document.body.innerHTML = `<h1 style="margin:0;height:50px">Basket</h1><section style="height:300px">${html}</section>` }, inIt)
    const facts = '<p id="facts" style="margin:0;height:50px">You look after it</p>'
    /** The name above the box goes, and this comes into the box. */
    const nameGoes = (page: Page, html: string, where: InsertPosition = 'afterbegin') =>
      page.evaluate(([words, at]) => {
        document.querySelector('h1')!.remove()
        document.querySelector('section')!.insertAdjacentHTML(at, words)
      }, [html, where] as const)
    const empty = await jumpsOf(async (page) => {
      await box(page, '')
      await page.waitForTimeout(600)
      await nameGoes(page, '<h1>Basket</h1><p>The text</p>')
    })
    expect(empty).toEqual([])
    const name = '<h1 style="margin:0;height:50px">Basket</h1>'
    const inIt = await jumpsOf(async (page) => {
      await box(page, facts)
      await page.waitForTimeout(600)
      await nameGoes(page, name)
    })
    expect(inIt).toEqual([])
    const without = await jumpsOf(async (page) => {
      await box(page, facts)
      await page.waitForTimeout(600)
      await nameGoes(page, '<p>The text</p>', 'beforeend')
    })
    expect(without.map(({ from, to }) => [from, to])).toEqual([[50, 0]])
  })

  test('without a file the browser stays as it is', () => {
    const one = { newContext: async () => { throw new Error('not asked') } }
    expect(withJumps(one, '').newContext).toBe(one.newContext)
  })
})
