/**
 * RUN-15's tests on real Chromium: a probe (sandboxed when this user can run it, else unsandboxed with
 * the reason printed, else none with the reason) and a launcher that keeps each Chromium it started,
 * so a test can count a browser's contexts or `kill -9` its process.
 *
 * Each launch carries a marker switch of its own, and the browser's process is the child of this test
 * process whose command line holds it (Playwright keeps no handle of a launched browser's process).
 */

import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chromium, type Browser, type LaunchOptions } from 'playwright-core'
import { keepBunChildPipes } from '../chromium'

export interface ChromiumProbe {
  available: boolean
  sandbox: boolean
  reason?: string
}

export async function probeChromium(): Promise<ChromiumProbe> {
  // browser-host serves the cloud runner, whose Chromium is the Linux image's; off Linux a launch under Bun can
  // wait out playwright-core's 3-minute timeout (twice for the sandbox fallback) before failing
  if (process.platform !== 'linux') return { available: false, sandbox: false, reason: 'Linux only (the cloud runner image)' }
  keepBunChildPipes()
  try {
    const browser = await chromium.launch({ headless: true, chromiumSandbox: true })
    await browser.close()
    return { available: true, sandbox: true }
  } catch (sandboxed) {
    try {
      const browser = await chromium.launch({ headless: true, chromiumSandbox: false })
      await browser.close()
      return { available: true, sandbox: false, reason: String((sandboxed as Error).message).split('\n').find(line => /sandbox|root/i.test(line)) ?? 'the sandbox did not start' }
    } catch (error) {
      return { available: false, sandbox: false, reason: String((error as Error).message).split('\n')[0] }
    }
  }
}

/** Prints why the file is skipped, or that Chromium runs unsandboxed here. */
export function sayProbe(file: string, probe: ChromiumProbe): void {
  if (!probe.available) console.log(`[browser-host] ${file} skipped: no Chromium for playwright-core here (${probe.reason})`)
  else if (!probe.sandbox) console.log(`[browser-host] ${file}: Chromium's sandbox cannot start for this user (${probe.reason}); the test's launcher starts it unsandboxed. Run as a non-root user for the sandboxed run.`)
}

export interface LaunchedChromium {
  browser: Browser
  options: LaunchOptions
  marker: string
}

/** A launcher for `SealedPages` that keeps what it started. */
export function recordingLauncher(probe: ChromiumProbe): { launch: (options: LaunchOptions) => Promise<Browser>; launched: LaunchedChromium[] } {
  const launched: LaunchedChromium[] = []
  return {
    launched,
    launch: async (options) => {
      const marker = `--nexgile-test-marker=${randomUUID()}`
      const browser = await chromium.launch({ ...options, args: [...(options.args ?? []), marker], chromiumSandbox: probe.sandbox && options.chromiumSandbox })
      launched.push({ browser, options, marker })
      return browser
    },
  }
}

/** The process id of the Chromium started with `marker` (a child of this process). */
export function chromiumPid(marker: string): number | undefined {
  const table = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' })
  for (const row of table.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(row)
    if (match && Number(match[2]) === process.pid && match[3]!.includes(marker)) return Number(match[1])
  }
  return undefined
}

/** `kill -9` of the Chromium started with `marker`; true when a process was found. */
export function killChromium(marker: string): boolean {
  const pid = chromiumPid(marker)
  if (!pid) return false
  process.kill(pid, 'SIGKILL')
  return true
}
