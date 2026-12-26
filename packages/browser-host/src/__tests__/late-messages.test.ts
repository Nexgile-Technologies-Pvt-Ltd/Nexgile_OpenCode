/**
 * What Playwright's client does with a message about something it does not have, before and after `dropLateMessages`.
 * It needs no Chromium: the messages are given to the client as its server would send them.
 */
import { describe, expect, test } from 'bun:test'
import { createRequire } from 'node:module'
import { chromium } from 'playwright-core'
import { ChromiumHost } from '../chromium'
import { dropLateMessages } from '../late-messages'
import { SILENT_LOG } from '../log'

type Message = { id?: number; guid?: string; method?: string; params?: object; result?: object }
interface Client {
  dispatch(message: Message): void
  _callbacks: Map<number, object>
}

const late: Array<[string, Message, RegExp]> = [
  ['a handle of a page that is gone', { guid: 'page@gone', method: '__create__', params: { type: 'JSHandle', guid: 'handle@1', initializer: { preview: 'x' } } }, /^Cannot find parent object page@gone to create handle@1$/],
  ['a line of the console of a context that is gone', { guid: 'browser-context@gone', method: 'console', params: {} }, /^Cannot find object to "console": browser-context@gone$/],
  ['the end of something that is gone', { guid: 'page@gone', method: '__dispose__', params: {} }, /^Cannot find object to "__dispose__": page@gone$/],
]

/** A Playwright of its own, whose connection nobody has changed: a copy of the module, loaded anew. */
function freshPlaywright(): { chromium: object; client: Client } {
  const require = createRequire(import.meta.url)
  const { createInProcessPlaywright } = require('playwright-core/lib/coreBundle').inprocess as { createInProcessPlaywright(): { chromium: object } }
  const playwright = createInProcessPlaywright()
  return { chromium: playwright.chromium, client: (playwright.chromium as { _connection: Client })._connection }
}

describe('messages about something that is gone', () => {
  test('Playwright throws them where nobody can catch them; this is what the file is for', () => {
    const { client } = freshPlaywright()
    for (const [, message, words] of late) expect(() => client.dispatch(message)).toThrow(words)
  })

  test.each(late)('%s: a line in the log, and nothing is thrown', (_what, message, words) => {
    const { chromium: mine, client } = freshPlaywright()
    const lines: string[] = []
    expect(dropLateMessages(mine, { ...SILENT_LOG, warn: line => lines.push(line) })).toBe(true)
    client.dispatch(message)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.replace('[browser-host] a late message of the browser was dropped: ', '')).toMatch(words)
  })

  test('a call whose answer names something that is gone fails with these words, and does not wait for ever', async () => {
    const { chromium: mine, client } = freshPlaywright()
    dropLateMessages(mine, SILENT_LOG)
    const answer = new Promise((resolve, reject) => client._callbacks.set(7, { resolve, reject, type: 'Page', method: 'bringToFront' }))
    const launch = new Promise((resolve, reject) => client._callbacks.set(8, { resolve, reject, type: 'BrowserType', method: 'launch' }))
    client.dispatch({ id: 8, result: { browser: { guid: 'browser@gone' } } })
    await expect(launch).rejects.toThrow('Object with guid browser@gone was not bound in the connection')
    // the other call still waits, and gets its answer
    client.dispatch({ id: 7, result: {} })
    expect(await answer).toEqual({})
  })

  test('every other fault of Playwright is thrown as before, and a second call changes nothing', () => {
    const { chromium: mine, client } = freshPlaywright()
    expect(dropLateMessages(mine, SILENT_LOG)).toBe(true)
    const once = client.dispatch
    expect(dropLateMessages(mine, SILENT_LOG)).toBe(true)
    expect(client.dispatch).toBe(once)
    expect(() => client.dispatch({ id: 99, result: {} })).toThrow('Cannot find command to respond: 99')
  })

  test('a Playwright that keeps its connection elsewhere is left alone', () => {
    expect(dropLateMessages({}, SILENT_LOG)).toBe(false)
  })

  test('the host does this before it starts its first Chromium', async () => {
    const host = new ChromiumHost({ log: SILENT_LOG, launch: () => Promise.reject(new Error('no Chromium in this test')) })
    await expect(host.get()).rejects.toThrow('no Chromium in this test')
    const client = (chromium as unknown as { _connection: Client })._connection
    expect(() => client.dispatch(late[0]![1])).not.toThrow()
  })
})
