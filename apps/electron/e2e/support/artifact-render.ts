/**
 * Draws an artifact page the way the render check does (ART-20, #253): in its own
 * window of the running app, with no network, at a given width, in light or dark,
 * and reports what it finds. Used by `artifacts-templates.e2e.ts` (ART-15, #248)
 * and the renderer e2e tests that need a page drawn on its own.
 *
 * Findings (each a short string naming the rule and the element):
 * - overflow: the page scrolls sideways, or an element reaches past the window's
 *   right edge outside a box of its own that scrolls;
 * - clipped: text cut off by a box that hides its overflow;
 * - contrast: text below 4.5:1 (3:1 for large text) against what is behind it;
 * - background: the body has no background of its own;
 * - empty: nothing drawn;
 * - console: an error logged or thrown by the page;
 * - blocked: a request the page made to anything but itself or the kit.
 *
 * `kit:` requests go to the app's own kit handler (ART-09, #242), so fonts and libraries load as
 * they do in the viewer. A kit file that fails to load is counted in `kitMisses`.
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'

export type ArtifactTheme = 'light' | 'dark'

export interface RenderOptions {
  width: number
  height?: number
  theme: ArtifactTheme
  /** Set `data-theme` on <html> as the viewer does, instead of only the OS theme. */
  dataTheme?: ArtifactTheme
}

export interface RenderResult {
  page: Page
  findings: string[]
  kitMisses: string[]
  /** Gives the window the keyboard and waits until the page has the focus. */
  focus: () => Promise<void>
  /**
   * A picture of the whole page: the window grows to the page's height first, so nothing
   * scrolls (Playwright's fullPage capture lays an Electron window out without its scroll
   * bar but crops it as if it had one).
   */
  screenshot: () => Promise<Buffer>
  close: () => Promise<void>
}

const PARTITION = 'artifact-render-check'

/** Open the page in its own window with the network blocked; resolves once it has loaded. */
export async function renderArtifactPage(app: ElectronApplication, html: string, options: RenderOptions): Promise<RenderResult> {
  const height = options.height ?? 900
  const windowId = await app.evaluate(async ({ BrowserWindow, nativeTheme, net, session }, { width, height, theme, partition, html }) => {
    nativeTheme.themeSource = theme
    const ses = session.fromPartition(partition)
    // The kit, as the app serves it: this window's session hands `kit:` requests to the app's own handler.
    if (!ses.protocol.isProtocolHandled('kit')) ses.protocol.handle('kit', request => net.fetch(request.url))
    const g = globalThis as unknown as { __artifactCheck?: { blocked: string[]; errors: string[] } }
    const state = { blocked: [] as string[], errors: [] as string[] }
    g.__artifactCheck = state
    ses.webRequest.onBeforeRequest((details, callback) => {
      const ok = /^(data|kit|about|devtools):/.test(details.url)
      if (!ok) state.blocked.push(details.url)
      callback({ cancel: !ok })
    })
    const win = new BrowserWindow({
      width,
      height,
      useContentSize: true,
      show: true,
      // macOS 26 cuts a window to the screen (1024 x 677 on the runner) even when sized afterwards, so a 1280 px
      // check, or a full-page screenshot, waited for a size it never got (DSK-12)
      enableLargerThanScreen: true,
      title: 'artifact-render-check',
      webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
    })
    // A window wider or taller than the screen is cut to it when it opens (Windows' runner screen is 1024 x 768), so
    // a 1280 px check measured 1024 px there; a size set afterwards is kept (DSK-12)
    win.setContentSize(width, height)
    // Errors the page logs or throws (uncaught exceptions arrive as console errors too).
    win.webContents.on('console-message', (event: unknown, level?: number, message?: string) => {
      const e = event as { level?: string | number; message?: string }
      const lvl = e.level ?? level
      const text = e.message ?? message ?? ''
      if (lvl === 3 || lvl === 'error') state.errors.push(text)
    })
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    return win.id
  }, { width: options.width, height, theme: options.theme, partition: PARTITION, html })

  let page: Page | undefined
  for (let i = 0; i < 100 && !page; i++) {
    page = app.windows().find(p => p.url().startsWith('data:text/html'))
    if (!page) await new Promise(r => setTimeout(r, 100))
  }
  if (!page) throw new Error('The artifact check window did not open.')
  await page.waitForLoadState('load')
  // The reader's system theme, as prefers-color-scheme reports it.
  await page.emulateMedia({ colorScheme: options.theme })
  if (options.dataTheme) {
    await page.evaluate(theme => document.documentElement.setAttribute('data-theme', theme), options.dataTheme)
  }
  // Fonts and a chart's first frame.
  await page.evaluate(() => document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))))

  const measured = await page.evaluate(measurePage)
  const state = await app.evaluate(() => (globalThis as unknown as { __artifactCheck?: { blocked: string[]; errors: string[] } }).__artifactCheck ?? { blocked: [], errors: [] })
  const blocked = state.blocked
  const kitMisses: string[] = []
  const consoleErrors: string[] = []
  for (const text of state.errors) (/kit:|ERR_UNKNOWN_URL_SCHEME/.test(text) ? kitMisses : consoleErrors).push(text)
  const findings = [
    ...measured,
    ...consoleErrors.map(text => `console: ${text}`),
    ...blocked.map(url => `blocked: ${url}`),
  ]

  return {
    page,
    findings,
    kitMisses,
    // For a test that presses keys in the page. On GitHub's macOS runner the app's own window sometimes kept the
    // focus after this one showed: a focused field read as "inactive", and keys went to the app (ART-69 in Tests
    // runs 48743191777 and 48764359716, one attempt each)
    focus: async () => {
      await app.evaluate(({ BrowserWindow }, id) => { BrowserWindow.fromId(id)?.focus() }, windowId)
      await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true)
    },
    screenshot: async () => {
      const full = await page.evaluate(() => Math.ceil(document.documentElement.scrollHeight))
      await app.evaluate(({ BrowserWindow }, { id, width, full }) => {
        BrowserWindow.fromId(id)?.setContentSize(width, Math.min(full, 6000))
      }, { id: windowId, width: options.width, full })
      await page.waitForFunction(h => window.innerHeight >= Math.min(h, 6000) - 1, full)
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      return page.screenshot({ animations: 'disabled' })
    },
    close: async () => {
      await app.evaluate(({ BrowserWindow, nativeTheme }, id) => {
        BrowserWindow.fromId(id)?.destroy()
        nativeTheme.themeSource = 'system'
      }, windowId)
    },
  }
}

/** Runs inside the page. Kept free of closures: Playwright serialises it. */
function measurePage(): string[] {
  const findings: string[] = []
  const doc = document.documentElement
  const vw = window.innerWidth

  const describe = (el: Element): string => {
    const id = el.id ? `#${el.id}` : ''
    const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).join('.')}` : ''
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` "${text}"` : ''}`
  }
  const visuallyHidden = (el: Element): boolean => {
    const r = el.getBoundingClientRect()
    return r.width <= 1 && r.height <= 1
  }
  const scrollsX = (el: Element): boolean => {
    const s = getComputedStyle(el)
    return s.overflowX === 'auto' || s.overflowX === 'scroll'
  }
  const insideScroller = (el: Element): boolean => {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (scrollsX(p)) return true
    return false
  }

  // Overflow
  if (doc.scrollWidth > doc.clientWidth + 1) findings.push(`overflow: the page is ${doc.scrollWidth}px wide in a ${doc.clientWidth}px window`)
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    if (visuallyHidden(el) || insideScroller(el)) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.right > vw + 1) findings.push(`overflow: ${describe(el)} reaches ${Math.round(r.right)}px in a ${vw}px window`)
  }

  // Clipped text
  for (const el of Array.from(document.body.querySelectorAll('*'))) {
    if (visuallyHidden(el) || !(el instanceof HTMLElement)) continue
    const s = getComputedStyle(el)
    const hides = (v: string) => v === 'hidden' || v === 'clip'
    if (!el.textContent?.trim() || scrollsX(el)) continue
    if ((hides(s.overflowX) && el.scrollWidth > el.clientWidth + 1) || (hides(s.overflowY) && el.scrollHeight > el.clientHeight + 1)) {
      // A box that hides overflow only to round its corners clips nothing when its content fits.
      findings.push(`clipped: ${describe(el)}`)
    }
  }

  // Contrast
  const parse = (c: string): [number, number, number, number] | null => {
    const m = c.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/)
    if (!m) return null
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4])
    return [Number(m[1]), Number(m[2]), Number(m[3]), a]
  }
  const backgroundOf = (el: Element): [number, number, number] => {
    const layers: [number, number, number, number][] = []
    for (let p: Element | null = el; p; p = p.parentElement) {
      const c = parse(getComputedStyle(p).backgroundColor)
      if (c && c[3] > 0) { layers.push(c); if (c[3] >= 1) break }
    }
    let rgb: [number, number, number] = [255, 255, 255]
    for (const [r, g, b, a] of layers.reverse()) rgb = [r * a + rgb[0] * (1 - a), g * a + rgb[1] * (1 - a), b * a + rgb[2] * (1 - a)]
    return rgb
  }
  const lum = ([r, g, b]: [number, number, number]) => {
    const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4) }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const seen = new Set<string>()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    if (!el || !node.textContent?.trim() || visuallyHidden(el)) continue
    if (el.closest('script, style, svg title')) continue
    const s = getComputedStyle(el)
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue
    const fg = parse(s.color)
    if (!fg) continue
    const bg = backgroundOf(el)
    const blended: [number, number, number] = [fg[0] * fg[3] + bg[0] * (1 - fg[3]), fg[1] * fg[3] + bg[1] * (1 - fg[3]), fg[2] * fg[3] + bg[2] * (1 - fg[3])]
    const [l1, l2] = [lum(blended), lum(bg)].sort((a, b) => b - a)
    const ratio = (l1 + 0.05) / (l2 + 0.05)
    const size = parseFloat(s.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700)
    const need = large ? 3 : 4.5
    const key = describe(el)
    if (ratio < need && !seen.has(key)) {
      seen.add(key)
      findings.push(`contrast: ${key} is ${ratio.toFixed(2)}:1, needs ${need}:1`)
    }
  }

  // Body background and an empty render
  const bodyBg = parse(getComputedStyle(document.body).backgroundColor)
  if (!bodyBg || bodyBg[3] === 0) findings.push('background: the body sets no background')
  if (!document.body.innerText.trim() || document.body.getBoundingClientRect().height < 10) findings.push('empty: nothing is drawn')
  // A chart's canvas that drew nothing (its library did not load, or its script failed).
  for (const canvas of Array.from(document.querySelectorAll('canvas'))) {
    if (canvas.width === 0 || canvas.height === 0) { findings.push(`empty: ${describe(canvas)} has no size`); continue }
    const ctx = canvas.getContext('2d')
    if (!ctx) continue
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let painted = false
    for (let i = 3; i < data.length; i += 4 * 97) if (data[i]! > 0) { painted = true; break }
    if (!painted) findings.push(`empty: ${describe(canvas)} drew nothing`)
  }

  return findings
}
