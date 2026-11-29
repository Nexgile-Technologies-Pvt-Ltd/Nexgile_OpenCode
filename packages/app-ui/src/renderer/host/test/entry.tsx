/**
 * Browser entry of the test host (FND-03): mounts the app shell on `createTestHost()`. Built by
 * `bun run check:app-ui-browser` (scripts/check-app-ui-browser.ts) and served by the browser smoke
 * test (./mount.browser.test.ts).
 *
 * The page's query changes the host, for the smoke test's cases:
 * - `?crash=throws`: a crash reporter whose `init` throws, to show that the app still renders and
 *   logs the failure once;
 * - `?on=appUpdates,localFolders`: those capability flags on (all are off on the test host);
 * - `?hideMethods=setBackgroundSettings`: `isMethodAvailable` is false for those client methods.
 */
import { mountApp } from '../../mount'
import type { HostCapabilities, HostCapabilityFlag } from '../types'
import { createTestHost } from './index'

const params = new URLSearchParams(window.location.search)
const list = (name: string) => (params.get(name) ?? '').split(',').map(item => item.trim()).filter(Boolean)
const crashThrows = params.get('crash') === 'throws'
const flagsOn = list('on') as HostCapabilityFlag[]
const hiddenMethods = list('hideMethods')

const capabilities: Partial<HostCapabilities> = Object.fromEntries(flagsOn.map(flag => [flag, true]))
if (hiddenMethods.length > 0) capabilities.isMethodAvailable = name => !hiddenMethods.includes(name)

const host = createTestHost({
  capabilities,
  ...(crashThrows
    ? {
        crash: {
          init: () => { throw new Error('test crash reporter failed to start') },
          captureException: () => {},
        },
      }
    : {}),
})

// The smoke test reads which channels had no answer
;(window as unknown as { __nexgileTestHost?: typeof host }).__nexgileTestHost = host

void mountApp(host, document.getElementById('root')!)
