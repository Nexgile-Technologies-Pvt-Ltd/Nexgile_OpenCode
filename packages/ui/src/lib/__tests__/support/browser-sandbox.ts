/**
 * A blank page in headless Chromium with one test entry bundled into it (WEB-10's sanitising
 * tests). The cleaning code needs a real HTML parser and DOM, and the question "does this payload
 * run?" is only answered by a browser, so these tests put the cleaned markup into a real document.
 *
 * Needs Chromium (`npx playwright install chromium`); `chromiumProblem()` says why not, and the
 * tests that use this skip with that reason.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

export const NO_CHROMIUM = 'Chromium is not installed: run npx playwright install chromium'

/**
 * One Chromium for the whole test process, launched on first use and never closed by a test: the
 * process's exit takes it down (Playwright kills the browsers it launched). Launching and closing a
 * browser per test file made the second file's page stop answering in a combined `bun test` run
 * (Bun 1.3.10 can miss a child process's exit, and Playwright's close waits for it; see
 * mount.browser.test.ts). Each sandbox gets its own browser context, closed with the sandbox.
 */
let sharedBrowser: Promise<Browser> | null = null

/** `promise`, or an error naming `what` after `ms`, so a stuck browser fails a test with a reason. */
function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function browser(): Promise<Browser> {
  // Under Bun on Windows Playwright's Chromium launch never connects and waits out its 3-minute timeout (DSK-06)
  if (process.platform === 'win32' && typeof Bun !== 'undefined') throw new Error("Playwright's Chromium launch never connects under Bun on Windows")
  const current = sharedBrowser && (await sharedBrowser.catch(() => null))
  if (current?.isConnected()) return current
  sharedBrowser = import('@playwright/test').then(({ chromium }) => chromium.launch())
  return sharedBrowser
}

/** Why Chromium cannot be used here, or `null` when it can. */
export async function chromiumProblem(): Promise<string | null> {
  try {
    await browser()
    return null
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

export interface BrowserSandbox {
  page: Page
  /** Errors the page threw, and `console.error` lines. */
  errors: string[]
  close(): Promise<void>
}

/**
 * Bundles `entry` for the browser, in a child process: `Bun.build` inside `bun test` can fail to
 * resolve the workspace's relative imports on its first build (WEB-03's fixtures hit it), the CLI
 * in its own process does not.
 */
function bundle(entry: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-sandbox-'))
  try {
    const outfile = join(dir, 'entry.js')
    const built = Bun.spawnSync([process.execPath, 'build', entry, '--target=browser', '--format=esm', `--outfile=${outfile}`], {
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 120_000,
    })
    if (built.exitCode !== 0) throw new Error(`could not bundle ${entry}: ${built.stderr.toString().slice(-2000)}`)
    return readFileSync(outfile, 'utf8')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Bundles `entry` for the browser and runs it in a new blank page. */
export async function openSandbox(entry: string): Promise<BrowserSandbox> {
  const code = bundle(entry)
  const context = await (await browser()).newContext()
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.setContent('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sandbox</title></head><body></body></html>')
  await page.addScriptTag({ content: code, type: 'module' })
  // A module script runs after the tag is added: wait until the entry has run
  await page.waitForFunction(() => (window as unknown as { __sandboxReady?: boolean }).__sandboxReady === true)
  return { page, errors, close: () => withTimeout(context.close(), 15_000, 'closing the sandbox').catch(() => {}) }
}

/** What a piece of markup did, or could do, once it was put into a live document. */
export interface MarkupFindings {
  /** `window.__xss` was set or `__xssHit()` called: the payload ran. */
  executed: boolean
  /** Every `on*` attribute left in the DOM (`svg.onload`). */
  handlers: string[]
  /** Every attribute that is a script URL (`a.href=javascript:…`), after the URL parser's own clean-up. */
  scriptUrls: string[]
  /**
   * Elements from `denied` that are in the DOM, animations that target an `href` or a handler, and
   * `<use>` of another file.
   */
  elements: string[]
}

export interface InspectOptions {
  /** Element names (lower case) that must not be in the DOM. */
  denied: string[]
  /** How long to let `onload`, `onerror` and animations run. */
  waitMs?: number
}

/**
 * Puts `html` into the page with `innerHTML` (the way `dangerouslySetInnerHTML` does), clicks every
 * link whose URL is a script URL, waits, and reports what ran and what is left. Other links are not
 * followed, so the page stays where it is.
 */
export async function inspectMarkup(page: Page, html: string, options: InspectOptions): Promise<MarkupFindings> {
  const inspection = page.evaluate(async ({ html, denied, waitMs }) => {
    const win = window as unknown as { __xss?: unknown; __xssHit?: () => void }
    delete win.__xss
    // Payloads either set `window.__xss` or call `__xssHit()` (CommonMark reads `a=b=c` as text)
    win.__xssHit = () => {
      win.__xss = true
    }
    // The URL parser drops leading C0 controls and spaces and every tab and newline; so do we
    const isScriptUrl = (value: string) => /^(javascript|vbscript):|^data:text\/html/i.test(value.replace(/[\u0000- ]/g, ''))
    const URL_ATTRIBUTES = new Set(['href', 'xlink:href', 'src', 'action', 'formaction', 'data', 'values', 'to', 'from', 'by', 'srcdoc', 'background', 'poster'])
    const container = document.createElement('div')
    document.body.appendChild(container)
    container.addEventListener('click', event => {
      const link = (event.target as Element | null)?.closest('a')
      const href = link?.getAttribute('href') ?? link?.getAttribute('xlink:href') ?? ''
      if (!isScriptUrl(href)) event.preventDefault()
    }, true)
    container.innerHTML = html
    for (const link of Array.from(container.querySelectorAll('a'))) link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    await new Promise(resolve => setTimeout(resolve, waitMs))
    const all = Array.from(container.querySelectorAll('*'))
    const handlers: string[] = []
    const scriptUrls: string[] = []
    const elements: string[] = []
    for (const element of all) {
      const name = element.localName.toLowerCase()
      if (denied.includes(name)) elements.push(name)
      for (const attribute of Array.from(element.attributes)) {
        if (/^on/i.test(attribute.name)) handlers.push(`${name}.${attribute.name}`)
        if (URL_ATTRIBUTES.has(attribute.name.toLowerCase()) && isScriptUrl(attribute.value)) scriptUrls.push(`${name}.${attribute.name}=${attribute.value.slice(0, 40)}`)
      }
      if (/^(animate|set|animatetransform|animatemotion|animatecolor)$/.test(name) && /^(on|href$|xlink:href$)/i.test(element.getAttribute('attributeName') ?? '')) {
        elements.push(`${name}[attributeName=${element.getAttribute('attributeName')}]`)
      }
      // <use> of another file: older browsers ran scripts in a data: document drawn this way
      const useHref = name === 'use' ? (element.getAttribute('href') ?? element.getAttribute('xlink:href')) : null
      if (useHref !== null && !useHref.trim().startsWith('#')) elements.push(`use[href=${useHref.slice(0, 30)}]`)
    }
    const executed = win.__xss !== undefined
    container.remove()
    delete win.__xss
    return { executed, handlers, scriptUrls, elements }
  }, { html, denied: options.denied, waitMs: options.waitMs ?? 150 })
  return withTimeout(inspection, 10_000, `inspecting ${JSON.stringify(html.slice(0, 80))}`)
}

/** No finding at all. */
export function isClean(findings: MarkupFindings): boolean {
  return !findings.executed && findings.handlers.length === 0 && findings.scriptUrls.length === 0 && findings.elements.length === 0
}
