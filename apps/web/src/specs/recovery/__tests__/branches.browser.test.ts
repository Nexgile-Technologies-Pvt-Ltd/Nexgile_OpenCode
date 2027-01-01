/**
 * WHL-3: the page of a run whose tree several agents write at once, in Chromium with a service in memory (`BranchService`): what each part does
 * now, stopping one, giving one a limit, going on with one that spent it, a second person, a line that breaks, and who may only read.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { RecoveryArea } from '@nexgile/platform-client'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { BranchService } from './branch-fixtures'

const fixture = await browserPage(join(import.meta.dir, 'browser/branches-entry.tsx'))
type InPage = Window & { service: BranchService; happened(): void; letGo?(): void }

describe.skipIf(fixture.isMissing)('the parts of a run that are written at the same time', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (query: string, work: (page: Page) => Promise<void>) =>
    fixture.open(async (page) => {
      const faults: string[] = []
      page.on('pageerror', (error) => faults.push(String(error)))
      if (query) await page.goto(new URL(query, page.url()).href)
      await page.locator('[data-recovery-area]').first().waitFor()
      await work(page)
      expect(faults).toEqual([])
    }, { viewport: { width: 1200, height: 2400 } })

  const row = (page: Page, position: number) => page.locator('[data-recovery-area]').nth(position - 1)
  const more = (page: Page, position: number) => row(page, position).locator('button[aria-expanded]').first().click()
  const press = (page: Page, position: number, what: string) => row(page, position).locator(`[data-recovery-area-press="${what}"]`).click()
  const presses = (page: Page, position: number) => row(page, position).locator('[data-recovery-area-press]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.recoveryAreaPress))
  const sent = (page: Page) => page.evaluate(() => (window as unknown as InPage).service.calls.filter((c) => c.name === 'specs.recovery.updateArea').map((c) => c.body))
  const elsewhere = (page: Page, position: number, over: Partial<RecoveryArea>, isHeard = true) => page.evaluate(([n, change, heard]) => {
    const w = window as unknown as InPage
    w.service.set(n, change)
    if (heard) w.happened()
  }, [position, over, isHeard] as const)
  const dialog = (page: Page) => page.locator('[data-settings-dialog="recovery-limit"]')
  const save = (page: Page) => dialog(page).locator('[data-recovery-save]').click()

  test('each part says how far it is, what is written now or next, its time, its money and its limit', async () => {
    await open('', async (page) => {
      const said = await page.locator('[data-recovery-area]').allInnerTexts()
      for (const words of ['1. Part 1', '2 of 6 pages written', '$0.40', '9 minutes of work', 'The agent writes the page of Returns now.']) expect(said[0]).toContain(words)
      expect(said[1]).toContain('The agent writes the design of Orders now.')
      // one that nobody began: no page of it is announced
      expect(said[2]).toContain('0 of 4 pages written')
      expect(said[2]).not.toMatch(/Search|minutes of work/)
      for (const words of ['$0.50 of $0.50', 'It has spent its own limit.', 'Next: the page of Stock.', 'Tried 1 time.']) expect(said[3]).toContain(words)
      // six at once is as many as there can be: nothing is said about it
      expect(await page.locator('[data-recovery-at-once]').count()).toBe(0)
      for (const [now, why, words] of [[2, 'plan', 'At most 2 agents of this run write at the same time, not 6: the plan of your organisation lets no more workspaces run.'], [1, 'organisation', 'One agent of this run writes at a time, not 6: an admin set how many agents of your organisation work at the same time.']] as const) {
        await page.evaluate(([n, reason]) => {
          const w = window as unknown as InPage
          w.service.over = { atOnce: { now: n, most: 6, why: reason } }
          w.happened()
        }, [now, why] as const)
        await page.locator(`[data-recovery-at-once="${now}/6"]`).waitFor()
        expect(await page.locator('[data-recovery-at-once]').innerText()).toBe(words)
      }
      // of a run that is over nobody writes
      await page.evaluate(() => {
        const w = window as unknown as InPage
        w.service.over = { state: 'stopped', endedAt: '2026-12-22T10:00:00.000Z', atOnce: { now: 2, most: 6, why: 'plan' } }
        w.happened()
      })
      await page.locator('[data-recovery-at-once]').waitFor({ state: 'detached' })
    })
  }, 60_000)

  test('one part is stopped while it is written, by keys alone, and the caret stays with it', async () => {
    await open('', async (page) => {
      const toggle = row(page, 1).locator('button[aria-expanded]').first()
      await toggle.focus()
      await page.keyboard.press('Enter')
      expect(await presses(page, 1)).toEqual(['stop', 'limit'])
      await row(page, 1).locator('[data-recovery-area-press="stop"]').focus()
      await page.keyboard.press('Enter')
      await row(page, 1).locator('[data-recovery-area-error="canceled"]').waitFor()
      expect(await row(page, 1).innerText()).toContain('Somebody stopped it. The pages that it had finished are still there.')
      expect(await sent(page)).toEqual([{ version: 1, stopped: true }])
      expect(await page.evaluate(() => document.activeElement?.closest('[data-recovery-area]')?.getAttribute('data-recovery-area') ?? null)).toBe(await row(page, 1).getAttribute('data-recovery-area'))
      // the others are as they were
      expect(await row(page, 2).innerText()).toContain('The agent writes the design of Orders now.')
      // its two pages can be taken over, and it can be started again as it was, or with another limit
      expect(await presses(page, 1)).toEqual(['create', 'take_back', 'change', 'limit', 'leave_out'])
      await press(page, 1, 'take_back')
      await row(page, 1).locator('[data-recovery-area-error]').waitFor({ state: 'detached' })
      expect((await sent(page)).at(-1)).toEqual({ version: 2, leftOut: false })
    })
  }, 60_000)

  test('Pause and Continue take turns by keys alone: whoever pressed one stands on the other; who went on meanwhile stays there', async () => {
    await open('', async (page) => {
      const button = (what: 'pause' | 'continue') => page.locator(`[data-recovery-press="${what}"]`)
      const standsOn = (what: string) => page.waitForFunction((one) => (document.activeElement as HTMLElement | null)?.dataset.recoveryPress === one, what, { timeout: 5_000 })
      await button('pause').focus()
      for (const next of ['continue', 'pause', 'continue'] as const) {
        await page.keyboard.press('Enter')
        await button(next).waitFor()
        await standsOn(next)
      }
      // the answer takes a while, and the person opens a part meanwhile
      await page.evaluate(() => {
        const w = window as unknown as InPage
        w.service.before = () => new Promise((resolve) => { w.letGo = resolve })
      })
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => (window as unknown as InPage).letGo !== undefined)
      await row(page, 1).locator('button[aria-expanded]').first().focus()
      await page.evaluate(() => (window as unknown as InPage).letGo!())
      await button('pause').waitFor()
      expect(await page.evaluate(() => document.activeElement?.closest('[data-recovery-area]') !== null)).toBe(true)
    })
  }, 60_000)

  test('two people press the same at once: the second one reads nothing of a refusal, for it is as they want it; another state is said', async () => {
    await open('', async (page) => {
      const button = (what: 'pause' | 'continue') => page.locator(`[data-recovery-press="${what}"]`)
      const faster = (over: Record<string, unknown>) => page.evaluate((now) => { (window as unknown as InPage).service.faster = now }, over)
      const said = () => page.getByText('The run is in another state by now').count()
      await faster({ state: 'paused', pause: 'person', allowed: ['continue', 'stop'] })
      await button('pause').click()
      await button('continue').waitFor()
      expect(await said()).toBe(0)
      await faster({})
      await button('continue').click()
      await button('pause').waitFor()
      expect(await said()).toBe(0)
      // the same for Stop, which asks first
      await faster({ state: 'stopped', allowed: [] })
      await page.locator('[data-recovery-press="stop"]').click()
      const stop = page.locator('[data-settings-dialog="recovery-stop"]')
      await stop.locator('button[type="submit"]').click()
      await stop.waitFor({ state: 'detached' })
      await button('pause').waitFor({ state: 'detached' })
      expect(await said()).toBe(0)
    })
    await open('', async (page) => {
      await page.evaluate((now) => { (window as unknown as InPage).service.faster = now }, { state: 'stopped', allowed: [] } as Record<string, unknown>)
      await page.locator('[data-recovery-press="pause"]').click()
      await page.getByText('The run is in another state by now').waitFor()
    })
  }, 60_000)

  test('WLK-2: with its budget used up there is no Continue that would do nothing: one press allows more and has it go on; who may not is told who can', async () => {
    const [EDDIE, MIA] = [{ id: '01920000-0000-7000-8000-0000000000e1', name: 'Eddie Editor' }, { id: '01920000-0000-7000-8000-0000000000e2', name: 'Mia Member' }]
    const paused = (page: Page, over: Record<string, unknown>) => page.evaluate((more) => {
      const w = window as unknown as InPage
      const { startedBy } = w.service.now
      w.service.over = { state: 'paused', pause: 'budget', budgetUsd: 6, spentUsd: 5.95, leastBudgetUsd: 6.45, allowed: ['continue', 'budget', 'stop'], startedBy, ...more }
      w.happened()
    }, over)
    const presses = (page: Page) => page.locator('[data-recovery-press]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.recoveryPress))
    const calls = (page: Page) => page.evaluate(() => (window as unknown as InPage).service.calls.filter((c) => /setBudget|continue/.test(c.name)))
    const raise = (page: Page) => page.locator('[data-settings-dialog="recovery-budget"]')
    const said = (page: Page) => page.locator('main').innerText()
    await open('', async (page) => {
      await paused(page, {})
      await page.locator('[data-recovery-press="raise"]').waitFor()
      expect(await presses(page)).toEqual(['raise', 'stop'])
      expect(await said(page)).toContain('what is left of its budget is too little for the next part. Allow at least $6.45, and it goes on where it was.')
      await page.locator('[data-recovery-press="raise"]').focus()
      await page.keyboard.press('Enter')
      const field = raise(page).locator('input')
      // what is offered is enough
      expect(Number(await field.inputValue())).toBeGreaterThanOrEqual(6.45)
      // whatever is too little is told the amount that is enough, also what is less than was spent, and less than any run may cost
      for (const tooLittle of ['6.20', '3', '0.5', '0']) {
        await field.fill(tooLittle)
        await page.keyboard.press('Enter')
        await raise(page).getByText('With less than $6.45 the run would pause again at once.').first().waitFor()
      }
      await field.fill('a lot')
      await page.keyboard.press('Enter')
      await raise(page).getByText('Enter an amount from $1.00').first().waitFor()
      expect(await calls(page)).toEqual([])
      expect(await raise(page).locator('[data-recovery-save]').innerText()).toBe('Save and go on')
      await field.fill('6.45')
      await page.keyboard.press('Enter')
      await raise(page).waitFor({ state: 'detached' })
      await page.locator('[data-recovery-press="pause"]').waitFor()
      expect(await calls(page)).toEqual([{ name: 'specs.recovery.setBudget', body: { budgetUsd: 6.45 } }, { name: 'specs.recovery.continue', body: undefined }])
    })
    // for the run of somebody else, who raises it is told first that it works for them from now on
    await open('', async (page) => {
      await paused(page, { startedBy: MIA })
      await page.locator('[data-recovery-press="raise"]').click()
      expect(await raise(page).locator('[data-recovery-save]').innerText()).toBe('Save the budget')
      await raise(page).locator('input').fill('9')
      await raise(page).locator('[data-recovery-save]').click()
      const next = page.locator('[data-settings-dialog="recovery-continue"]')
      await next.waitFor()
      expect((await calls(page)).map((c) => c.name)).toEqual(['specs.recovery.setBudget'])
      await page.keyboard.press('Escape')
      await next.waitFor({ state: 'detached' })
      // it is raised, and waits for somebody who has it go on
      expect(await said(page)).toContain('The budget is raised now: have the run go on.')
      expect(await presses(page)).toEqual(['continue', 'budget', 'stop'])
    })
    await open('', async (page) => {
      await paused(page, { allowed: ['continue', 'stop'], startedBy: EDDIE })
      await page.waitForFunction(() => document.body.innerText.includes('After an owner or admin of the project raises it, have the run go on.'))
      expect(await presses(page)).toEqual(['stop'])
    })
  }, 90_000)

  test('a part that somebody stopped goes on with another limit, in one step', async () => {
    await open('', async (page) => {
      await more(page, 1)
      await press(page, 1, 'stop')
      await row(page, 1).locator('[data-recovery-area-error="canceled"]').waitFor()
      await press(page, 1, 'limit')
      expect(await dialog(page).locator('[data-recovery-save]').innerText()).toBe('Save and go on')
      await dialog(page).locator('input').fill('3')
      await save(page)
      await dialog(page).waitFor({ state: 'detached' })
      await row(page, 1).locator('[data-recovery-area-error]').waitFor({ state: 'detached' })
      expect((await sent(page)).at(-1)).toEqual({ version: 2, maxCostUsd: 3, leftOut: false })
      expect(await row(page, 1).innerText()).toContain('$0.40 of $3.00')
    })
  }, 60_000)

  test('a limit for a part that is being written: what is typed is checked, and empty takes it away', async () => {
    await open('', async (page) => {
      await more(page, 1)
      await press(page, 1, 'limit')
      const field = dialog(page).locator('input')
      expect(await dialog(page).innerText()).toContain('It has cost $0.40 until now.')
      expect(await field.inputValue()).toBe('')
      for (const [typed, words] of [['0.05', 'Enter an amount from $0.10'], ['a lot', 'Enter an amount from $0.10'], ['0.4', 'It has cost $0.40 already.']] as const) {
        await field.fill(typed)
        await save(page)
        await dialog(page).getByText(words).waitFor()
        expect(await field.evaluate((one) => document.activeElement === one)).toBe(true)
      }
      expect(await sent(page)).toEqual([])
      await field.fill('2.5')
      await page.keyboard.press('Enter')
      await dialog(page).waitFor({ state: 'detached' })
      expect(await sent(page)).toEqual([{ version: 1, maxCostUsd: 2.5 }])
      await row(page, 1).getByText('$0.40 of $2.50').waitFor()
      // open again: it is there, and empty takes it away
      await press(page, 1, 'limit')
      expect(await field.inputValue()).toBe('2.5')
      await field.fill('')
      await save(page)
      await dialog(page).waitFor({ state: 'detached' })
      expect((await sent(page)).at(-1)).toEqual({ version: 2, maxCostUsd: null })
      expect(await row(page, 1).innerText()).not.toContain('$2.50')
    })
  }, 60_000)

  test('a part that spent its limit goes on with a higher one, in one step', async () => {
    await open('', async (page) => {
      await more(page, 4)
      expect(await presses(page, 4)).toEqual(['create', 'limit', 'change', 'leave_out'])
      expect(await row(page, 4).locator('[data-recovery-area-press="limit"]').innerText()).toBe('Try again')
      await press(page, 4, 'limit')
      expect(await dialog(page).locator('[data-recovery-save]').innerText()).toBe('Save and go on')
      await dialog(page).locator('input').fill('0.5')
      await save(page)
      await dialog(page).getByText('It has cost $0.50 already.').waitFor()
      await dialog(page).locator('input').fill('1')
      await save(page)
      await dialog(page).waitFor({ state: 'detached' })
      expect(await sent(page)).toEqual([{ version: 1, maxCostUsd: 1, leftOut: false }])
      await row(page, 4).locator('[data-recovery-area-error]').waitFor({ state: 'detached' })
      expect(await row(page, 4).innerText()).toContain('$0.50 of $1.00')
    })
  }, 60_000)

  test('somebody else was faster: the second one is told, and nothing is overwritten', async () => {
    await open('', async (page) => {
      await more(page, 1)
      await press(page, 1, 'limit')
      await dialog(page).locator('input').fill('2')
      await elsewhere(page, 1, { state: 'failed', lastError: 'canceled' })
      await save(page)
      await dialog(page).locator('[role="alert"], [data-specs-problem]').first().waitFor()
      expect((await sent(page)).length).toBe(1)
      expect(await page.evaluate(() => (window as unknown as InPage).service.areas[0]!.branch!.maxCostUsd)).toBeNull()
      // a press on a button that is old by now
      await page.keyboard.press('Escape')
      await dialog(page).waitFor({ state: 'detached' })
      await more(page, 2)
      await elsewhere(page, 2, { costUsd: 0.6 }, false)
      await press(page, 2, 'stop')
      await page.locator('[data-recovery-run] [role="alert"], [data-recovery-run] [data-specs-problem]').first().waitFor()
      expect(await page.evaluate(() => (window as unknown as InPage).service.areas[1]!.state)).toBe('running')
    })
  }, 60_000)

  test('two presses are one, and a line that breaks loses nothing that was typed', async () => {
    await open('', async (page) => {
      await more(page, 1)
      await page.evaluate(() => {
        const w = window as unknown as InPage
        w.service.before = () => new Promise<void>((resolve) => { w.letGo = resolve })
      })
      const stop = row(page, 1).locator('[data-recovery-area-press="stop"]')
      await stop.dblclick()
      expect((await sent(page)).length).toBe(1)
      await page.evaluate(() => {
        const w = window as unknown as InPage
        w.service.before = () => { throw Object.assign(new Error('no line'), { code: 'network', status: 0 }) }
        w.letGo!()
      })
      await row(page, 1).locator('[data-recovery-area-error="canceled"]').waitFor()
      await more(page, 2)
      await press(page, 2, 'limit')
      await dialog(page).locator('input').fill('3')
      await save(page)
      await dialog(page).locator('[role="alert"], [data-specs-problem]').first().waitFor()
      expect(await dialog(page).locator('input').inputValue()).toBe('3')
      await page.evaluate(() => { (window as unknown as InPage).service.before = () => {} })
      await save(page)
      await dialog(page).waitFor({ state: 'detached' })
      await row(page, 2).getByText('$0.40 of $3.00').waitFor()
    })
  }, 60_000)

  test('who may only read sees the same and has no button', async () => {
    await open('/?as=viewer', async (page) => {
      for (const n of [1, 3, 4]) {
        await more(page, n)
        expect(await presses(page, n)).toEqual([])
      }
      expect(await row(page, 1).innerText()).toContain('The agent writes the page of Returns now.')
    })
  }, 60_000)
})
