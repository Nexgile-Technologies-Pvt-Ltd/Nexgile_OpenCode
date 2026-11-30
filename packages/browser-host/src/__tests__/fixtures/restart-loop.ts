/**
 * limits.integration.test.ts runs this as its own `bun` process, as the runner runs (`bun test` collects
 * garbage on another schedule and hides the bug): ChromiumHost starts Chromium, opens a page and closes it,
 * `RESTARTS` times. Under Bun 1.3.10 without `keepBunChildPipes` the 23rd start lost its pipe (a collected old
 * Chromium's handle closed its number) and hung until the launch timeout. Prints `started <n>` per start;
 * exits 1 on a failed start.
 *
 *   RESTARTS=40 SANDBOX=1 PAGE=http://127.0.0.1:<port>/ bun restart-loop.ts
 */
import { chromium, type LaunchOptions } from 'playwright-core'
import { ChromiumHost } from '../../chromium'
import { SILENT_LOG } from '../../log'

const restarts = Number(process.env.RESTARTS ?? 40)
const sandbox = process.env.SANDBOX === '1'
const page = process.env.PAGE ?? 'about:blank'
const host = new ChromiumHost({ log: SILENT_LOG, launch: (options: LaunchOptions) => chromium.launch({ ...options, chromiumSandbox: sandbox && options.chromiumSandbox, timeout: 10_000 }) })
for (let start = 1; start <= restarts; start++) {
  try {
    const browser = await host.get()
    const tab = await browser.newPage()
    await tab.goto(page)
    await host.close('restart loop')
    console.log(`started ${start}`)
  } catch (error) {
    console.log(`start ${start} failed: ${String((error as Error).message).split('\n')[0]}`)
    process.exit(1)
  }
}
