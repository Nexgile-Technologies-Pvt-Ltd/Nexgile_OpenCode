/** The words of an error in Firefox's console, and its phones (`firefox.ts`), without a browser. */
import { describe, expect, it } from 'bun:test'
import type { Browser } from '@playwright/test'
import { withErrorsInWords, withPhones } from '../firefox.ts'
import { ConsoleGuard } from '../guards.ts'

/** A browser that keeps the scripts its pages run first. */
function browserOf(name: string) {
  const scripts: Array<() => void> = []
  const browser = { browserType: () => ({ name: () => name }), newContext: async () => ({ addInitScript: async (script: () => void) => void scripts.push(script) }) }
  return { browser: browser as unknown as Browser, scripts }
}

describe('withErrorsInWords', () => {
  it('leaves the other browsers as they are', async () => {
    for (const name of ['chromium', 'webkit']) {
      const { browser, scripts } = browserOf(name)
      await withErrorsInWords(browser).newContext()
      expect([name, scripts.length]).toEqual([name, 0])
    }
  })

  it('in Firefox an error that a page logs has its words, so the guard lets a cancelled part of the app through and no other error', async () => {
    const { browser, scripts } = browserOf('firefox')
    await withErrorsInWords(browser).newContext()
    expect(scripts).toHaveLength(1)
    const said: unknown[][] = []
    const { error } = console
    console.error = (...words: unknown[]) => void said.push(words)
    try {
      scripts[0]!()
      console.error(new TypeError('error loading dynamically imported module: http://localhost:5180/assets/Editor-1a.js'))
      console.error(new Error('Unable to preload CSS for http://localhost:5180/assets/ProjectDocPage-1a.css'))
      console.error(new Error('Unable to preload CSS for https://elsewhere.test/assets/x.css'))
      console.error(new RangeError('too much'), 7)
    } finally {
      console.error = error
    }
    expect(said).toEqual([['TypeError: error loading dynamically imported module: http://localhost:5180/assets/Editor-1a.js'], ['Error: Unable to preload CSS for http://localhost:5180/assets/ProjectDocPage-1a.css'], ['Error: Unable to preload CSS for https://elsewhere.test/assets/x.css'], ['RangeError: too much', 7]])
    const problems = said.map(([text]) => {
      const guard = new ConsoleGuard()
      guard.seen.push({ kind: 'console.error', text: String(text) })
      return guard.problems().length
    })
    expect(problems).toEqual([0, 0, 1, 1])
  })
})

describe('withPhones', () => {
  it('asks only Firefox for a context without `isMobile`; the size, the finger and everything else stay', async () => {
    for (const [name, isMobile] of [['chromium', true], ['webkit', true], ['firefox', undefined]] as const) {
      const asked: unknown[] = []
      const browser = { browserType: () => ({ name: () => name }), newContext: async (options?: unknown) => void asked.push(options) } as unknown as Browser
      const options = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
      await withPhones(browser).newContext(options)
      await browser.newContext()
      expect([name, asked]).toEqual([name, [{ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile }, undefined]])
      expect(options.isMobile).toBe(true)
    }
  })
})
