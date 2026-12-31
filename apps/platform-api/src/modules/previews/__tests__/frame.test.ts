/** SHW-6: what `editor.js` in the page of the editor says and hears. The page itself in a browser: apps/web/e2e/web-editor.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import { createContext, runInContext } from 'node:vm'
import { frameScriptAnswer } from '../frame.ts'

const APP = 'https://app.example.net'

type MediaList = EventTarget & { matches: boolean; media: string }
/** A line to the server, which the test opens and ends. */
class Line extends EventTarget {
  static all: Line[] = []
  constructor(readonly to: string) { super(); Line.all.push(this) }
}

/** A window with the script in it; the device is light. */
async function windowOf({ search = '?folder=/w', isFramed = true } = {}) {
  const heard: { to: string; word: unknown }[] = []
  const clock = { now: 1_000_000 }
  const ofKeys: ((event: object) => void)[] = []
  const window = new EventTarget()
  const listen = window.addEventListener.bind(window)
  const self = window as EventTarget & Record<string, unknown>
  const app = { postMessage: (word: unknown, to: string) => { heard.push({ to, word }) } }
  const device = new Map<string, EventTarget & { matches: boolean; media: string }>()
  Object.assign(self, {
    self, parent: isFramed ? app : self, location: { search }, URLSearchParams, EventTarget, Event, setTimeout, WebSocket: Line, Date: { now: () => clock.now }, KeyboardEvent: class extends Event { shiftKey: boolean; constructor(type: string, init: { shiftKey: boolean }) { super(type); this.shiftKey = init.shiftKey } }, MutationObserver: class { observe() {} disconnect() {} },
    document: { documentElement: { dataset: {} }, querySelector: () => null },
    addEventListener: (type: string, listener: (event: Event) => void, options?: boolean) => {
      if (type === 'keydown') ofKeys.push(listener as (event: object) => void)
      listen(type, listener, options)
    },
    dispatchEvent: self.dispatchEvent.bind(self),
    matchMedia: (media: string) => {
      const list = device.get(media) ?? Object.assign(new EventTarget(), { media, matches: media === '(prefers-color-scheme: light)' })
      device.set(media, list)
      return list
    },
  })
  runInContext(await frameScriptAnswer(APP).text(), createContext(self))
  const isDark = (self.matchMedia as (media: string) => MediaList)('(prefers-color-scheme: dark)')
  let turns = 0
  isDark.addEventListener('change', () => { turns += 1 })
  return {
    self, heard, isDark, device, app, clock, turns: () => turns,
    /** A key of the person, in a file or beside it. */
    press: (key: string, { at = '.monaco-editor', ctrlKey = false, isTrusted = true } = {}) => {
      // Only a browser makes an event that counts as the person's own
      for (const listener of ofKeys) listener({ type: 'keydown', key, ctrlKey, metaKey: false, isTrusted, target: { closest: (of: string) => (of === at ? {} : null) }, preventDefault() {}, stopImmediatePropagation() {} })
    },
    say: (data: unknown, { origin = APP, source = app as unknown } = {}) => { self.dispatchEvent(Object.assign(new Event('message'), { data, origin, source })) },
  }
}

describe('the script in the page of the editor', () => {
  test('begins with the colours of the app, and turns when the app says so', async () => {
    const it = await windowOf({ search: '?folder=/w&nexgileTheme=dark' })
    expect([it.isDark.matches, it.isDark.media]).toEqual([true, '(prefers-color-scheme: dark)'])
    it.say({ nexgile: 'web-editor', theme: 'dark' })
    expect(it.turns()).toBe(0)
    it.say({ nexgile: 'web-editor', theme: 'light' })
    expect([it.isDark.matches, it.turns()]).toEqual([false, 1])
    // What the device does in the meantime counts no more
    it.device.get('(prefers-color-scheme: dark)')!.dispatchEvent(new Event('change'))
    expect(it.turns()).toBe(1)
  })

  test('hears nobody else, and no other word', async () => {
    const it = await windowOf()
    for (const from of [{ origin: 'https://evil.test' }, { source: {} }]) it.say({ nexgile: 'web-editor', theme: 'dark' }, from)
    for (const word of [null, 'dark', { theme: 'dark' }, { nexgile: 'web-editor', theme: 'x' }, { nexgile: 'web-editor' }]) it.say(word)
    expect([it.isDark.matches, it.turns()]).toEqual([false, 0])
  })

  test('before the page goes the editor writes, and holds nothing back: a key is down while it is asked, and the browser is told nothing', async () => {
    const it = await windowOf()
    const seen: unknown[] = []
    let isDown = false
    for (const type of ['keydown', 'keyup']) it.self.addEventListener(type, (event) => { isDown = (event as unknown as { shiftKey: boolean }).shiftKey })
    // As the editor does it with `window.confirmBeforeClose`
    it.self.addEventListener('beforeunload', (event) => {
      seen.push(isDown)
      event.preventDefault()
      ;(event as { returnValue: unknown }).returnValue = 'Do you want to leave?'
      seen.push(event.defaultPrevented)
    })
    it.say({ nexgile: 'web-editor', state: 'closes' }, { origin: 'https://evil.test' })
    expect(seen).toEqual([])
    it.say({ nexgile: 'web-editor', state: 'closes' })
    expect(seen).toEqual([true, false])
    await Bun.sleep(5)
    expect(isDown).toBe(false)
  })

  test('says when its lines are gone, and whether something was typed that may be in no file', async () => {
    const it = await windowOf()
    const connect = (isAgain = true) => new (it.self.WebSocket as typeof Line)(`ws://here/stable?reconnectionToken=x&reconnection=${isAgain}&skip=false`)
    const words = () => it.heard.splice(0).map(({ word }) => word)
    const away = (code: string) => ({ nexgile: 'web-editor', state: 'away', code })
    // What the server says on a line that it takes: its signature, its yes, and what the page missed
    const says = (line: EventTarget, times = 3) => { for (let i = 0; i < times; i++) line.dispatchEvent(new Event('message')) }
    const [files, extensions] = [connect(false), connect(false)]
    for (const line of [files, extensions]) line.dispatchEvent(new Event('open'))
    it.press('a')
    it.clock.now += 2_500
    files.dispatchEvent(new Event('close'))
    expect(words()).toEqual([]) // one line is there still
    extensions.dispatchEvent(new Event('close'))
    expect(words()).toEqual([away('saved')])

    // Beside a file, a key that writes nothing, and a key of a script
    it.press('a', { at: '.terminal' })
    it.press('ArrowDown')
    it.press('c', { ctrlKey: true })
    it.press('a', { isTrusted: false })
    expect(words()).toEqual([])
    it.press('Enter')
    it.press('b')
    expect(words()).toEqual([away('unsaved')])

    // It comes back, and what is typed is saved again
    const back = connect()
    back.dispatchEvent(new Event('open'))
    says(back)
    it.press('c')
    it.clock.now += 5_000
    back.dispatchEvent(new Event('close'))
    expect(words()).toEqual([away('saved')])

    // Typed a second before the end; then a try that the server refuses says nothing new
    const last = connect()
    last.dispatchEvent(new Event('open'))
    says(last)
    it.clock.now += 5_000
    it.press('v', { ctrlKey: true })
    it.clock.now += 1_000
    last.dispatchEvent(new Event('close'))
    expect(words()).toEqual([away('unsaved')])
    it.clock.now += 60_000
    const refused = connect()
    refused.dispatchEvent(new Event('open'))
    refused.dispatchEvent(new Event('close'))
    // A server under load takes long for its no
    const slowly = connect()
    slowly.dispatchEvent(new Event('open'))
    says(slowly, 2)
    it.clock.now += 9_000
    slowly.dispatchEvent(new Event('close'))
    // One that never was a line
    connect().dispatchEvent(new Event('close'))
    expect(words()).toEqual([])
  })

  test('without a word it has the colours of the device, and other questions are the browser\'s', async () => {
    const it = await windowOf({ isFramed: false })
    const list = it.device.get('(prefers-color-scheme: dark)')!
    list.matches = true
    list.dispatchEvent(new Event('change'))
    expect([it.isDark.matches, it.turns()]).toEqual([true, 1])
    const wide = (it.self.matchMedia as (media: string) => MediaList)('(min-width: 800px)')
    expect(wide as unknown).toBe(it.device.get('(min-width: 800px)'))
  })
})
