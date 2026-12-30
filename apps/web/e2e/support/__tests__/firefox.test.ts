/** The words of an error in Firefox's console, its recordings without sound, its clipboard and its phones (`firefox.ts`), without a browser. */
import { describe, expect, it } from 'bun:test'
import type { Browser } from '@playwright/test'
import { withErrorsInWords, withoutSound, withOwnTypes, withPhones } from '../firefox.ts'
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

describe('withoutSound', () => {
  it('leaves the other browsers as they are', async () => {
    for (const name of ['chromium', 'webkit']) {
      const { browser, scripts } = browserOf(name)
      await withoutSound(browser).newContext()
      expect([name, scripts.length]).toEqual([name, 0])
    }
  })

  it('in Firefox a recording loses its sound once it may begin, not before the browser was asked, and also when it begins by itself', async () => {
    const { browser, scripts } = browserOf('firefox')
    await withoutSound(browser).newContext()
    expect(scripts).toHaveLength(1)
    const before = Object.getOwnPropertyDescriptor(globalThis, 'HTMLMediaElement')
    const listen = globalThis.addEventListener
    class Recording {
      muted = false
      play() {
        return `asked, ${this.muted ? 'muted' : 'with sound'}`
      }
    }
    const heard: Array<[name: string, on: (event: unknown) => void, isFirst: unknown]> = []
    Object.defineProperty(globalThis, 'HTMLMediaElement', { value: Recording, configurable: true })
    globalThis.addEventListener = ((...one: (typeof heard)[number]) => void heard.push(one)) as never
    try {
      scripts[0]!()
    } finally {
      globalThis.addEventListener = listen
      if (before) Object.defineProperty(globalThis, 'HTMLMediaElement', before)
      else Reflect.deleteProperty(globalThis, 'HTMLMediaElement')
    }
    const [pressed, byItself] = [new Recording(), new Recording()]
    expect([pressed.play(), pressed.muted]).toEqual(['asked, with sound', true])
    expect(heard.map(([name, , isFirst]) => [name, isFirst])).toEqual([['play', true]])
    heard[0]![1]({ target: byItself })
    expect(byItself.muted).toBe(true)
  })
})

describe('withOwnTypes', () => {
  it('leaves the other browsers as they are', async () => {
    for (const name of ['chromium', 'webkit']) {
      const { browser, scripts } = browserOf(name)
      await withOwnTypes(browser).newContext()
      expect([name, scripts.length]).toEqual([name, 0])
    }
  })

  it('in Firefox a paste of a person finds the types of the app that the copy of the same words had, and no other one does', async () => {
    const { browser, scripts } = browserOf('firefox')
    await withOwnTypes(browser).newContext()
    expect(scripts).toHaveLength(1)
    const OURS = 'application/x-ours'
    /** What a page reads and writes; `lost`: as this Firefox hands it over to a paste. */
    class Data {
      constructor(readonly held: Record<string, string>) {}
      getData(type: string) { return this.held[type] ?? '' }
      get types() { return Object.keys(this.held) }
      get lost() { return new Data(Object.fromEntries(Object.entries(this.held).filter(([type]) => type.startsWith('text/')))) }
    }
    const stored = new Map<string, string>()
    const heard = new Map<string, { on: (event: unknown) => void; isFirst: unknown }>()
    const swaps = {
      DataTransfer: Data,
      localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) },
      addEventListener: (type: string, on: (event: unknown) => void, isFirst: unknown) => void heard.set(type, { on, isFirst }),
    }
    const before = Object.keys(swaps).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
    for (const [name, value] of Object.entries(swaps)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
    const act = (type: string, clipboardData: Data, isTrusted = true) => heard.get(type)!.on({ clipboardData, isTrusted })
    const pasted = async (data: Data, isTrusted = true) => {
      act('paste', data, isTrusted)
      const read = [data.getData(OURS), [...data.types]]
      await new Promise(resolve => setTimeout(resolve))
      expect([data.getData(OURS), data.types]).toEqual(['', Object.keys(data.held)])
      return read
    }
    try {
      scripts[0]!()
      expect([...heard].map(([type, { isFirst }]) => [type, isFirst])).toEqual([['copy', undefined], ['cut', undefined], ['paste', true]])
      const copied = new Data({ 'text/plain': 'words', 'text/html': '<p>words</p>', [OURS]: 'as it was' })
      act('copy', copied)
      expect(await pasted(copied.lost)).toEqual(['as it was', [OURS, 'text/plain', 'text/html']])
      // other words came from elsewhere, and an event that a test makes has what the test gave it
      expect(await pasted(new Data({ 'text/plain': 'others' }))).toEqual(['', ['text/plain']])
      expect(await pasted(copied.lost, false)).toEqual(['', ['text/plain', 'text/html']])
      // the same words copied where they are only words
      act('cut', copied.lost)
      expect(await pasted(copied.lost)).toEqual(['', ['text/plain', 'text/html']])
    } finally {
      for (const [name, was] of before) {
        if (was) Object.defineProperty(globalThis, name, was)
        else Reflect.deleteProperty(globalThis, name)
      }
    }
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
