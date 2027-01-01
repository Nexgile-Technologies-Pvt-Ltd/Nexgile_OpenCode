/**
 * WEB-08: OPS-16's `cloud.browser_tool` in the Browser panel. The runner ends every page of its browser when the switch
 * turns off, which can come before the tab's next read of its flags (every 60 s). The panel, left with no tab, reads
 * the flags again first (`featureOnNow`) and closes only while the browser is on, so an open panel says the browser is
 * turned off for now instead of closing. Switched off, it may not close by itself until the chat's browser is back.
 * The desktop, which has no switch, closes at once as before. The runner reads the switch with its heartbeat, so after
 * the flag is on again it can still refuse the chat's browser (RUN-14's `BROWSER_SWITCHED_OFF`): the panel then stays
 * switched off and asks again after 15 s instead of closing. The whole path runs in the e2e test
 * (apps/web/e2e/browser-panel.e2e.ts, "kill switches").
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { BROWSER_SWITCH_RETRY_MS, BROWSER_SWITCHED_OFF_MESSAGE, isBrowserSwitchedOff } from '../browser-switch'

const dockSource = () => readFileSync(join(import.meta.dir, '..', 'BrowserDock.tsx'), 'utf8')

describe('the Browser panel and the browser switch', () => {
  test('an empty panel reads the switch again before it closes, in the web app only', () => {
    const dock = dockSource()
    const start = dock.indexOf('// No tabs left and nothing in its own window')
    const end = dock.indexOf('// Keep the active tab\'s native views')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const closing = dock.slice(start, end)
    expect(closing).toContain('if (switchedOff) hadBrowserRef.current = false')
    expect(closing).toContain('if (!hadBrowserRef.current || dock.tabs.length > 0 || windowedAlive > 0 || switchedOff) return')
    // The desktop: at once
    expect(closing).toMatch(/if \(!stream\) \{\s+onCloseRef\.current\(\)\s+return\s+\}/)
    // The web app: only once a fresh read says the browser is on
    expect(closing).toContain("featureOnNow('cloud.browser_tool').then((on) => { if (on) close() }, close)")
    // and not where the browser ended by itself: then the panel says so (e2e/browser-panel.e2e.ts, "ends by itself")
    expect(closing).toContain('const close = () => { if (!cancelled && !isNotRunning) onCloseRef.current() }')
  })

  test('the runner\'s refusal: the same words as RUN-14\'s, recognised in an error or its text, nothing else', () => {
    const runner = readFileSync(join(import.meta.dir, '..', '..', '..', '..', '..', '..', 'browser-host', 'src', 'manager.ts'), 'utf8')
    expect(runner).toContain(`export const BROWSER_SWITCHED_OFF = '${BROWSER_SWITCHED_OFF_MESSAGE}'`)
    expect(isBrowserSwitchedOff(new Error(BROWSER_SWITCHED_OFF_MESSAGE))).toBe(true)
    expect(isBrowserSwitchedOff(`Error: ${BROWSER_SWITCHED_OFF_MESSAGE}`)).toBe(true)
    expect(isBrowserSwitchedOff(new Error('That browser tab is closed'))).toBe(false)
    expect(isBrowserSwitchedOff(null)).toBe(false)
    expect(BROWSER_SWITCH_RETRY_MS).toBe(15_000)
  })

  test('refused by the runner, the panel stays switched off and asks again; after any other failure it says that no browser is open, and the desktop closes it', () => {
    const dock = dockSource()
    expect(dock).toContain('const switchedOff = !browserOn || runnerSwitchedOff')
    expect(dock).toContain('setTimeout(() => setRunnerSwitchedOff(false), BROWSER_SWITCH_RETRY_MS)')
    const create = dock.indexOf('browserPane.create({ bindToSessionId')
    const caught = dock.slice(create, dock.indexOf('return () => { cancelled = true }', create))
    expect(caught).toMatch(/if \(isBrowserSwitchedOff\(error\)\) \{\s+setRunnerSwitchedOff\(true\)\s+return\s+\}/)
    expect(caught.indexOf('setRunnerSwitchedOff(true)')).toBeLessThan(caught.indexOf('if (streamRef.current) setIsNotRunning(true)'))
    expect(caught).toMatch(/if \(streamRef\.current\) setIsNotRunning\(true\)\s+else onCloseRef\.current\(\)/)
  })
})
