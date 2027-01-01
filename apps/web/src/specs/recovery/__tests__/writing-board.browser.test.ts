/**
 * WHL-4: the page of a long run while it works, in Chromium with a service in memory (`WorkService`): that it is at most two seconds behind, what it
 * does without a line, with the keyboard, for somebody else than the person who started it, with 60 families, and after an hour. How wide it is on a
 * telephone needs the styles: apps/web/e2e/specs/specs-recovery-writing.e2e.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { BrowserContextOptions, Page } from '@playwright/test'
import type { RecoveryWork, RecoveryWorkPages } from '@nexgile/platform-client'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import { HELPERS, minute, PAGES, written, type WorkService } from './work-fixtures'

const fixture = await browserPage(join(import.meta.dir, 'browser/writing-entry.tsx'))
type InPage = Window & { service: WorkService; other(state: string): void; happened(): void; asked: number; letGo?(): void }

describe.skipIf(fixture.isMissing)('the page of a run that works', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (query: string, act: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) =>
    fixture.open(async (page) => {
      const faults: string[] = []
      page.on('pageerror', (error) => faults.push(String(error)))
      if (query) await page.goto(new URL(query, page.url()).href)
      await page.locator('[data-writing-board]').waitFor()
      await act(page)
      expect(faults).toEqual([])
    }, { viewport: { width: 1200, height: 1000 }, ...options })

  const text = async (page: Page, selector: string) => (await page.locator(selector).first().innerText()).replace(/\s+/g, ' ').trim()
  const step = (page: Page, next: Partial<RecoveryWork>, pages?: Partial<RecoveryWorkPages>) => page.evaluate(([a, b]) => (window as unknown as InPage).service.step(a, b ?? undefined), [next, pages ?? null] as const)
  const looks = (page: Page, name = 'get') => page.evaluate((wanted) => (window as unknown as InPage).service.calls.filter((c) => c.name.endsWith(`.${wanted}`)).length, name)
  const line = (page: Page, how: 'gone' | 'away' | 'refused' | 'broken' | 'slow' | 'there') => page.evaluate((is) => {
    const w = window as unknown as InPage
    w.service.before = () => {
      if (is === 'gone') throw Object.assign(new Error('no line'), { code: 'network', status: 0 })
      // the server is there, and its database is not
      if (is === 'away') throw Object.assign(new Error('no'), { code: 'unavailable', status: 503, requestId: '01a2cd24-131e-7186-a959-fd72feb07781' })
      if (is === 'refused') throw Object.assign(new Error('no'), { code: 'not_found', status: 404 })
      if (is === 'broken') throw Object.assign(new Error('no'), { code: 'internal', status: 500 })
      if (is === 'slow') return new Promise<void>((resolve) => { setTimeout(resolve, 5_000) })
    }
  }, how)
  const number = (page: Page, name: string) => text(page, `[data-work-number="${name}"] dd`)

  test('says how much is written, who writes what, what can be read, what is done, and what can wait', () => open('', async (page) => {
    await page.locator('[data-work-ready="5"]').waitFor()
    expect(await text(page, '[data-work-lead]')).toBe('You can close this page. You get a message when it is ready.')
    expect(await Promise.all(['features', 'requirements', 'criteria', 'checked', 'differs', 'cost'].map((n) => number(page, n)))).toEqual(['14 of 23', '97', '812, 31% for errors and limits', '704 of 812', '9', '$4.10 of $25'])
    expect(await page.locator('[data-work-helper]').evaluateAll((all) => all.map((one) => [one.querySelector('bdi')!.textContent, one.querySelector('[data-work-line]')!.textContent, one.querySelector('[data-work-minutes]')?.textContent]))).toEqual([
      ['Checkout and orders', 'Writing “Cancel an order”', '11 min'],
      [HELPERS[1]!.name!, 'Reading interview.md', '8 min'],
      ['Accounts and sign-in', 'Comparing with the page Sign in with a code', '5 min'],
      ['Map of the system', 'Looking for places in the code', '10 min'],
      ['Catalogue and search', '3 pages, 21 requirements', '9 min'],
      ['Basket', '1 page, 9 requirements', '6 min'],
    ])
    expect(await page.locator('[data-work-page] th bdi').allInnerTexts()).toEqual(['Basket', 'Search by meaning', 'Place an order', 'Browse and filter', 'Product page'])
    expect(await page.locator('[data-work-page] td [data-work-flags]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.workFlags))).toEqual(['2/1', '1/0', '0/1', '0/0', '0/0'])
    const hrefs = await page.locator('[data-work-read]').evaluateAll((all) => all.map((one) => one.getAttribute('href')!))
    expect(hrefs.slice(0, 4).map((href, i) => href.includes('/take-over?run=') && href.includes(PAGES[i]!.proposal!.messageId))).toEqual([true, true, true, true])
    expect(hrefs[4]).toBe('/o/acme-dev/specs/SHOP/features/product-page')
    expect(await page.locator('[data-work-step]').evaluateAll((all) => all.map((one) => `${(one as HTMLElement).dataset.workStep} ${(one as HTMLElement).dataset.workStepState}`))).toEqual(['read done', 'find done', 'agree done', 'design now', 'features now', 'check now', 'report open'])
    expect(await text(page, '[data-work-questions]')).toContain('Nobody has to wait for you. What stays open stands in the report at the end.')
    expect(await page.locator('[data-work-questions] > ul > [data-work-question]').count()).toBe(3)
  }), 60_000)

  test('a product that nobody built: its own pages come first, and nothing speaks of code or of a design (WHL-7)', () => open('?new', async (page) => {
    await page.locator('[data-work-ready="3"]').waitFor()
    expect(await page.locator('[data-work-helper]').evaluateAll((all) => all.map((one) => [one.querySelector('bdi')!.textContent, one.querySelector('[data-work-line]')!.textContent]))).toEqual([
      ['The product itself', 'Writing “Limits and rules”'],
      ['Invoices', 'Waits for its turn'],
      ['Check against the sources', 'Comparing the pages with their sources'],
    ])
    expect((await page.locator('[data-work-step]').allInnerTexts()).map((words) => words.replace(/\s+/g, ' ').trim())).toEqual([
      'Read all sources (done)', 'Find what people want to do (done)', 'Agree the tree (done)You', 'Product pages: goals, users, measures, limits (now)3 of 4', 'All features with their criteria (comes later)0 of 6', 'Check each rule against its source (comes later)', 'Report with gaps and next steps (comes later)',
    ])
    expect(await page.locator('[data-work-page] th').evaluateAll((all) => all.map((one) => [one.querySelector('bdi')!.textContent, one.textContent!.includes('About the product')]))).toEqual([['Invoices', false], ['Problem', true], ['Users', true]])
    expect(await page.locator('[data-work-read]').last().getAttribute('href')).toBe('/o/acme-dev/specs/SHOP/product/users')
    expect(await text(page, '[data-writing-board]')).not.toMatch(/\bcode\b|design/i)
    // the last number takes what is left of its row, however many stand in one
    for (const width of [390, 1000, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const [all, last] = await page.evaluate(() => ['[data-work-numbers] dl', '[data-work-number]:last-child'].map((one) => Math.round(document.querySelector(one)!.getBoundingClientRect().right)))
      expect([width, last]).toEqual([width, all])
    }
    await page.evaluate(() => (window as unknown as InPage).service.step({ product: { written: 4, all: 4 }, features: { written: 1, all: 6 } }))
    await page.locator('[data-work-step="overview"][data-work-step-state="done"]').waitFor()
    expect(await page.locator('[data-work-step="features"]').getAttribute('data-work-step-state')).toBe('now')
  }), 60_000)
  test('is less than two seconds behind the run, 19 times of 20', () => open('', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    // each time something else is new, at another moment of the looks: a page, a helper, the cost
    const late: number[] = []
    for (let i = 1; i <= 20; i++) {
      await page.waitForTimeout(137 * (i % 7))
      const from = await step(page, { features: { written: 14 + i, all: 40 }, spentUsd: 4.1 + i, helpers: [{ ...HELPERS[0]!, doing: { what: 'write', name: `Feature ${i}`, since: minute(14) } }] }, { pages: [written(0x40 + i, `Page ${i}`), ...PAGES] })
      late.push(await page.evaluate(([n, since]) => new Promise<number>((resolve) => {
        const look = () => {
          const all = document.body.textContent!
          if (all.includes(`${14 + n} of 40`) && all.includes(`Writing “Feature ${n}”`) && document.querySelector('[data-work-page] bdi')?.textContent === `Page ${n}`) resolve(performance.now() - since)
          else requestAnimationFrame(look)
        }
        look()
      }), [i, from] as const))
    }
    late.sort((a, b) => a - b)
    console.log(`behind the run: median ${Math.round(late[9]!)} ms, p95 ${Math.round(late[18]!)} ms, most ${Math.round(late[19]!)} ms`)
    expect(late[18]!).toBeLessThan(2_000)
  }), 90_000)

  test('reads the pages and the questions again only when something of them is new', () => open('', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    const [before, lists] = [await looks(page), await looks(page, 'pages')]
    await page.waitForTimeout(3_000)
    expect(await looks(page)).toBeGreaterThan(before)
    expect(await looks(page, 'pages')).toBe(lists)
    await step(page, {}, { more: 3 })
    await page.locator('[data-work-pages-left="3"]').waitFor()
    expect(await looks(page, 'pages')).toBe(lists + 1)
  }), 60_000)

  test('without a line it says since when, keeps what it had, and catches up', () => open('', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    await line(page, 'gone')
    await page.locator('[data-work-gone]').waitFor({ timeout: 10_000 })
    expect(await text(page, '[data-work-gone]')).toMatch(/^There is no line to the server\. This is how it was on .+\. The page goes on by itself once the line is back\. Try again$/)
    expect(await number(page, 'features')).toBe('14 of 23')
    // one place to read how it is, and no second notice each time a look fails
    await page.waitForTimeout(3_000)
    expect(await page.locator('[data-work-gone]').count()).toBe(1)
    await step(page, { features: { written: 21, all: 23 } }, {})
    await line(page, 'there')
    await page.locator('[data-work-gone]').getByRole('button').click()
    await page.locator('[data-work-gone]').waitFor({ state: 'detached' })
    expect(await number(page, 'features')).toBe('21 of 23')
  }), 60_000)

  test('the page of the run and the board in it say once that nobody answers, also when only the database is away, and both catch up', () => open('?view', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    for (const how of ['gone', 'away'] as const) {
      await line(page, how)
      await page.evaluate(() => (window as unknown as InPage).happened())
      await page.locator('[data-work-gone]').waitFor({ timeout: 10_000 })
      await page.waitForTimeout(1_500)
      expect([how, await page.locator('[data-work-gone]').count(), await page.locator('[data-specs-problem]').count()]).toEqual([how, 1, 0])
      await line(page, 'there')
      await page.locator('[data-work-gone]').waitFor({ state: 'detached', timeout: 15_000 })
      expect(await page.locator('[data-specs-problem]').count()).toBe(0)
    }
  }), 60_000)

  test('who may not read the run any more is told so, and not that the line is gone', () => open('', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    await line(page, 'refused')
    await page.locator('[data-specs-problem]').waitFor({ timeout: 10_000 })
    expect(await text(page, '[data-specs-problem]')).toContain('This run or area is not there any more.')
    expect(await page.locator('[data-work-gone]').count()).toBe(0)
    await line(page, 'there')
    await page.locator('[data-specs-problem] button').click()
    await page.locator('[data-specs-problem]').waitFor({ state: 'detached' })
  }), 60_000)

  test('the first look fails: one sentence and Try again; a slow one shows that it waits', () => open('?first', async (page) => {
    await page.locator('[data-specs-problem] button').waitFor()
    expect(await page.locator('[data-work-number]').count()).toBe(0)
    await line(page, 'slow')
    await page.locator('[data-specs-problem] button').click()
    await page.locator('[data-work-number="features"]').waitFor({ timeout: 15_000 })
    // a look takes five seconds: the next one waits for it
    const before = await looks(page)
    await page.waitForTimeout(3_000)
    expect(await looks(page) - before).toBeLessThanOrEqual(1)
  }), 60_000)

  test('a question is answered beside the page, it moves to the answered ones, and the page goes on', () => open('', async (page) => {
    const first = page.locator('[data-work-questions] > ul > [data-work-question]').first()
    const title = await first.locator('bdi').first().innerText()
    await first.locator('a, button').filter({ hasText: title }).first().click()
    const sheet = page.locator('[data-report-sheet]')
    await sheet.waitFor()
    await sheet.locator('[data-report-answer="other"]').check()
    await sheet.locator('textarea').first().fill('Only the support team.')
    await step(page, { spentUsd: 5.5 })
    await page.waitForFunction(() => document.querySelector('[data-work-number="cost"]')!.textContent!.includes('$5.50'))
    // what was typed is still there after the page went on
    expect(await sheet.locator('textarea').first().inputValue()).toBe('Only the support team.')
    await sheet.locator('[data-report-save]').click()
    await page.locator('[data-work-status]').filter({ hasText: title }).waitFor()
    expect(await page.locator('[data-work-questions] > ul > [data-work-question]').count()).toBe(2)
    await page.keyboard.press('Escape')
    await page.locator('[data-work-lines="answered"] summary').click()
    expect(await text(page, '[data-work-lines="answered"] ul')).toContain('Only the support team.')
  }), 60_000)

  test('two people answer the same question: the second one is told, and nothing is written over', () => open('', async (page) => {
    const first = page.locator('[data-work-questions] > ul > [data-work-question]').first()
    const id = (await first.getAttribute('data-work-question'))!
    await first.locator('a').first().click()
    const sheet = page.locator('[data-report-sheet]')
    await sheet.locator('[data-report-answer="other"]').check()
    await sheet.locator('textarea').first().fill('Mine')
    await page.evaluate((one) => (window as unknown as InPage).service.report.set(one, { state: 'decided', decision: { choice: 'other', text: 'Theirs', why: null, by: null, at: null, where: 'here' } } as never), id)
    await sheet.locator('[data-report-save]').click()
    await sheet.getByText('Theirs').waitFor()
    expect(await page.evaluate((one) => (window as unknown as InPage).service.report.now.lines.find((l) => l.id === one)!.decision!.text, id)).toBe('Theirs')
  }), 60_000)

  test('somebody else started it: they read what was taken over, are told who reads the rest, and get no button for it', () => open('?as=other', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    expect(await text(page, '[data-work-lead]')).toBe('You can close this page. It goes on without you, and Olivia Owner gets a message when it is ready.')
    expect(await page.locator('[data-work-read]').count()).toBe(1)
    expect(await page.locator('[data-work-read-ready]').count()).toBe(0)
    expect(await text(page, '[data-work-elses]')).toBe('Olivia Owner started this run and reads a page first. Once a page is taken over, everybody can read it.')
  }), 60_000)

  test('one helper is stopped alone and let go on again, with the keyboard too, and the focus stays on its card', () => open('', async (page) => {
    const card = page.locator('[data-work-helper]').filter({ hasText: 'Checkout and orders' })
    const press = card.locator('[data-work-press]')
    // the map has no area, two are done
    expect(await page.locator('[data-work-press]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')))).toEqual(['Stop Checkout and orders', `Stop ${HELPERS[1]!.name}`, 'Stop Accounts and sign-in'])
    await press.focus()
    await page.keyboard.press('Enter')
    await card.and(page.locator('[data-work-helper-state="failed"]')).waitFor()
    await page.getByText('Checkout and orders is stopped. What is written stays, and the other helpers go on.').waitFor()
    expect(await card.locator('[data-work-line]').innerText()).toBe('Somebody stopped it. The pages that it had finished are still there.')
    expect([await press.innerText(), await press.evaluate((one) => one === document.activeElement)]).toEqual(['Try again', true])
    await page.keyboard.press('Enter')
    await card.and(page.locator('[data-work-helper-state="waiting"]')).waitFor()
    expect(await press.count()).toBe(0)
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-work-helper-state') === 'waiting')
    expect(await page.evaluate(() => (window as unknown as InPage).service.presses.map((p) => p.body))).toEqual([{ version: 4, stopped: true }, { version: 5, leftOut: false }])
    // WLK-1: "in the line again" holds while it waits and works, and is gone once it is done
    const said = page.locator('[data-work-status]')
    const becomes = (state: 'running' | 'done') => page.evaluate((to) => {
      const { service } = window as unknown as InPage
      service.step({ helpers: service.work.helpers.map((h) => (h.name === 'Checkout and orders' ? { ...h, state: to } : h)) })
    }, state)
    expect(await said.innerText()).toBe('Checkout and orders is in the line again.')
    await becomes('running')
    await card.and(page.locator('[data-work-helper-state="running"]')).waitFor()
    expect(await said.innerText()).toBe('Checkout and orders is in the line again.')
    await becomes('done')
    await page.waitForFunction(() => document.querySelector('[data-work-status]')!.textContent === '')
  }), 60_000)

  test('its area changed meanwhile: the press counts with the version of now; a server that fails says so, and it can be pressed again', () => open('', async (page) => {
    const card = page.locator('[data-work-helper]').filter({ hasText: 'Accounts and sign-in' })
    const press = card.locator('[data-work-press]')
    // it changes between the look and the press
    await page.evaluate(() => {
      const { service } = window as unknown as InPage
      service.before = (name) => {
        if (name !== 'specs.recovery.updateArea') return
        service.before = () => {}
        service.step({ helpers: service.work.helpers.map((h) => (h.name === 'Accounts and sign-in' ? { ...h, version: 9 } : h)) })
      }
    })
    await press.click()
    await card.and(page.locator('[data-work-helper-state="failed"]')).waitFor()
    expect(await page.evaluate(() => (window as unknown as InPage).service.presses.map((p) => p.body.version))).toEqual([4, 9])
    await page.evaluate(() => {
      const { service } = window as unknown as InPage
      service.before = (name) => {
        if (name === 'specs.recovery.updateArea') throw Object.assign(new Error('no'), { code: 'internal', status: 500 })
      }
    })
    const alert = page.locator('[data-work-helpers] ~ [data-specs-problem]')
    await press.click()
    await alert.first().waitFor()
    expect(await card.getAttribute('data-work-helper-state')).toBe('failed')
    await line(page, 'there')
    await press.click()
    await card.and(page.locator('[data-work-helper-state="waiting"]')).waitFor()
    expect(await alert.count()).toBe(0)
  }), 60_000)

  test('whoever may only read gets no button that decides or asks', () => open('?as=viewer', async (page) => {
    await page.locator('[data-work-helper]').first().waitFor()
    expect(await page.locator('[data-work-press]').count()).toBe(0)
    const does = page.locator('[data-work-questions] [data-report-does]')
    await does.first().waitFor()
    expect(new Set(await does.evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.reportDoes)))).toEqual(new Set(['open']))
  }), 60_000)

  test('paused: nothing turns, the page looks seldom, and what is written stays', () => open('?state=paused', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    expect(await text(page, '[data-work-helpers] h3')).toBe('No helper is at work now')
    expect(await text(page, '[data-work-lead]')).toBe('It is paused. What is written stays, and can be read and corrected.')
    const before = await looks(page)
    await page.waitForTimeout(3_000)
    expect(await looks(page)).toBe(before)
  }), 60_000)

  test('the run is in another state than the page shows: the page of the run is asked, again and again until it knows', () => open('', async (page) => {
    await page.locator('[data-work-number="features"]').waitFor()
    await step(page, { state: 'done' })
    await page.waitForFunction(() => (window as unknown as InPage).asked >= 2, undefined, { timeout: 10_000 })
  }), 60_000)

  test('sixty families: six cards, the others in one sentence that leads to the list; a thousand pages stay fast', () => open('?branches=60&pages=1000', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    expect(await page.locator('[data-work-helper]').count()).toBe(6)
    expect(await text(page, '[data-work-more]')).toBe('Beside these: 34 wait for their turn, 20 are done. Show all')
    expect(await page.locator('[data-work-page]').count()).toBe(8)
    const from = await page.evaluate(() => performance.now())
    await page.locator('[data-work-pages-more]').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-work-page]').length === 58)
    expect(await page.evaluate(() => performance.now()) - from).toBeLessThan(1_500)
    // the keyboard goes on at the first new one
    expect(await page.evaluate(() => [...document.querySelectorAll('[data-work-page]')].indexOf(document.activeElement!.closest('[data-work-page]')!))).toBe(8)
    await page.locator('[data-work-all]').click()
    expect(await page.locator('[data-work-rest]').evaluate((one) => (one as HTMLDetailsElement).open && one.querySelector('summary') === document.activeElement)).toBe(true)
  }), 60_000)

  test('nothing is written yet: it says what comes; one family has one card', () => open('?empty&branches=1', async (page) => {
    await page.locator('[data-work-ready-none]').waitFor()
    expect(await text(page, '[data-work-ready-none]')).toBe('No page is finished yet. Each one stands here as soon as it is written, while the others go on.')
    expect(await text(page, '[data-work-questions-none]')).toBe('Nobody has a question yet.')
    expect([await page.locator('[data-work-helper]').count(), await text(page, '[data-work-helpers] h3'), await page.locator('[data-work-more]').count()]).toEqual([1, '1 helper at work', 0])
  }), 60_000)

  test('#2420: a run that only compares what is new promises no page', () => open('?empty&compares', async (page) => {
    await page.locator('[data-work-ready-none]').waitFor()
    expect(await text(page, '[data-work-ready-none]')).toBe('This run writes no page. It reads what is new beside your pages, and its report names each place where they disagree.')
  }), 60_000)

  test('names as they were typed, also 200 characters with signs of every kind', () => open('?long', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    const name = await page.locator('[data-work-page] th bdi').first().innerText()
    expect(name).toStartWith('Überweisung & Größe 🛒 <b>fett</b> شراء')
    expect(await page.locator('b').count()).toBe(0)
    expect(await page.locator('[data-work-helper] [title]').first().getAttribute('title')).toStartWith('Überweisung & Größe 🛒 <b>fett</b> شراء')
  }), 60_000)

  test('with the keyboard: from the first page that is ready to a question and back, and the focus is never lost while the page goes on', () => open('', async (page) => {
    const read = page.locator('[data-work-read]').first()
    await read.waitFor()
    await read.focus()
    await step(page, { spentUsd: 6 }, { written: { features: 15, designs: 1, requirements: 98, criteria: 820, edges: 255, differs: 9 } })
    await page.waitForFunction(() => document.querySelector('[data-work-number="cost"]')!.textContent!.includes('$6.00'))
    expect(await read.evaluate((one) => one === document.activeElement)).toBe(true)
    const question = page.locator('[data-work-questions] > ul > [data-work-question] a').first()
    await question.focus()
    await page.keyboard.press('Enter')
    await page.locator('[data-report-sheet]').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('[data-report-sheet]').waitFor({ state: 'detached' })
    expect(await question.evaluate((one) => one === document.activeElement)).toBe(true)
  }), 60_000)

  test('quiet for a screen reader: nothing that moves is live, and one sentence a minute says how far it is', () => open('', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    const live = () => page.locator('[data-writing-board] :is([aria-live], [role="status"], [role="alert"], [role="log"])').evaluateAll((all) => all.map((one) => one.textContent!.trim()).filter((words) => words !== ''))
    const heard = new Set<string>()
    for (let i = 1; i <= 4; i++) {
      await step(page, { spentUsd: 5 + i, features: { written: 14 + i, all: 23 } }, {})
      await page.waitForTimeout(1_400)
      for (const words of await live()) heard.add(words)
    }
    expect([...heard]).toEqual([])
  }), 60_000)

  test('after an hour the page is no larger than after a minute', () => open('', async (page) => {
    await page.locator('[data-work-page]').first().waitFor()
    const size = async () => {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('HeapProfiler.collectGarbage')
      const { usedSize } = (await cdp.send('Runtime.getHeapUsage')) as { usedSize: number }
      await cdp.detach()
      return usedSize / 1_048_576
    }
    // as many looks as an hour has, one behind the other, a new page every tenth
    const hour = (many: number) => page.evaluate(async (count) => {
      const w = window as unknown as InPage
      for (let i = 0; i < count; i++) {
        w.service.step({ spentUsd: 4 + i / 1000, at: new Date(Date.parse(w.service.work.at) + 1_250).toISOString() }, i % 10 === 0 ? { written: { ...w.service.pages.written, criteria: 812 + i } } : undefined)
        window.dispatchEvent(new Event('focus'))
        await new Promise((resolve) => { setTimeout(resolve, 2) })
      }
    }, many)
    await hour(50)
    const early = await size()
    const nodes = await page.evaluate(() => document.querySelectorAll('*').length)
    await hour(2_880)
    const late = await size()
    console.log(`memory of the page: ${early.toFixed(1)} MB after a minute, ${late.toFixed(1)} MB after an hour of looks`)
    expect(late).toBeLessThan(200)
    expect(late - early).toBeLessThan(10)
    expect(await page.evaluate(() => document.querySelectorAll('*').length)).toBe(nodes)
  }), 120_000)
})
