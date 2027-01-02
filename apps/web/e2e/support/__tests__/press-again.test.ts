/** The switch that presses each button once more (press-again.ts). What it does in a page: the log of a run with it. */
import { describe, expect, test } from 'bun:test'
import type { Browser } from '@playwright/test'
import { ASKS, ASKS_ANYWHERE, pressAgain, pressAgainIn, pressAgainWith, withPressAgain } from '../press-again.ts'

/** A browser whose contexts only note the scripts they got, and can write to the console. */
const made = () => {
  const scripts: unknown[] = []
  const says: ((message: { text(): string }) => void)[] = []
  const context = { addInitScript: async (_: unknown, given: unknown) => { scripts.push(given) }, on: (_: string, hear: (message: { text(): string }) => void) => { says.push(hear) } }
  return { scripts, says, browser: { newContext: async () => context } as unknown as Browser }
}

describe('every press once more', () => {
  test('is off as long as nobody asks for it', async () => {
    for (const nothing of [undefined, '']) expect(pressAgain(nothing)).toBeNull()
    const { browser, scripts } = made()
    const { newContext } = browser
    expect(withPressAgain(browser, null)).toBe(browser)
    expect(browser.newContext).toBe(newContext)
    await browser.newContext()
    expect(scripts).toEqual([])
  })

  test('a word that it does not know is refused, so that nobody takes a run without it for one with it', () => {
    expect([pressAgain('twice'), pressAgain('lost'), pressAgain('refused')]).toEqual(['twice', 'lost', 'refused'])
    for (const wrong of ['1', 'Twice', 'on']) expect(() => pressAgain(wrong)).toThrow(`NEXGILE_E2E_PRESS_AGAIN is "${wrong}": "twice", "lost" or "refused"`)
    expect([pressAgainIn(undefined), pressAgainIn(''), pressAgainIn('studio'), pressAgainIn('all')]).toEqual(['studio', 'studio', 'studio', 'all'])
    for (const wrong of ['cowork', 'All']) expect(() => pressAgainIn(wrong)).toThrow(`NEXGILE_E2E_PRESS_AGAIN_IN is "${wrong}": "studio" or "all"`)
  })

  test('with what it refuses: the service is broken, or what was named', () => {
    expect([pressAgainWith(undefined), pressAgainWith(''), pressAgainWith('gone'), pressAgainWith('off,forbidden')]).toEqual([['broken'], ['broken'], ['gone'], ['off', 'forbidden']])
    for (const [all, wrong] of [['deleted', 'deleted'], ['gone,', ''], ['gone, off', ' off'], ['toString', 'toString']] as const) {
      expect(() => pressAgainWith(all)).toThrow(`NEXGILE_E2E_PRESS_AGAIN_WITH has "${wrong}": some of broken, forbidden, gone, off, busy, with a comma between them`)
    }
  })

  test('what only asks something is left alone, and nothing else', () => {
    const asks = (path: string) => ASKS.some((one) => new RegExp(one).test(`/api/v1/orgs/a/studio${path}`))
    expect(['/projects/b/promotions/look', '/content-rules/try'].map(asks)).toEqual([true, true])
    expect(['/projects/b/versions', '/projects/b/promotions', '/projects/b/promotions/look/c', '/content-rules/try/sets'].map(asks)).toEqual([false, false, false, false])
  })

  test('each page gets it, and only what it tells goes into the log', async () => {
    const log = `${process.env.TMPDIR ?? '/tmp'}/press-again-${process.pid}-${Date.now()}.jsonl`
    const { browser, scripts, says } = made()
    await withPressAgain(browser, 'lost', log, 'studio').newContext()
    await withPressAgain(made().browser, 'refused', log, 'all', ['busy', 'gone']).newContext()
    expect(scripts).toEqual([{ how: 'lost', mark: '[press-again] ', asks: ASKS, where: 'studio', refusals: [{ name: 'broken', status: 500, code: 'internal' }] }])
    expect(ASKS.filter((one) => !ASKS_ANYWHERE.includes(one))).toEqual([])
    expect(ASKS_ANYWHERE.length).toBeGreaterThan(ASKS.length)
    for (const text of ['something of the page', '[press-again] {"second":"same key"}']) for (const hear of says) hear({ text: () => text })
    expect(await Bun.file(log).text()).toBe('{"second":"same key"}\n')
    await Bun.file(log).delete()
  })
})
