/**
 * WEB-10 in the development-runner suite: the parts that need the shared app's chat and AI settings,
 * which the stack has no page for yet (the stack suite's `security/` folder has the rest).
 *
 * 1. The Markdown attack corpus (`packages/ui/…/fixtures/xss-corpus.ts`, 40 or more payloads) as one
 *    answer of the fake model, each payload followed by "End of payload N": in the transcript, no
 *    payload runs (`__xssHit` is never called, no dialog opens), and the part of the answer each
 *    payload made holds nothing it must lose, no `on*` attribute, no script URL and no element of the
 *    policy's deny list (`raw-html-policy.ts`, less the icons, buttons and MathML Markdown draws
 *    itself); a Mermaid diagram's own `<style>` (its theme, inside the SVG) holds nothing of the
 *    answer; the text it must keep is shown; no `<base>` or `<meta>` reached the document.
 * 2. The provider key typed into a new AI connection (Settings > AI > Add Connection): in no value of
 *    `localStorage`, `sessionStorage`, IndexedDB or Cache Storage, and no service worker.
 */
import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { lastUserText, startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server'
import { chooseApiProvider, E2E_MODEL, PROVIDER_FORM_TITLE, sendPrompt } from '../../../electron/e2e/support/setup'
import { isScriptUrl, REMOVED_KEEPING_TEXT, REMOVED_WITH_CONTENT } from '../../../../packages/ui/src/components/markdown/raw-html-policy'
import { XSS_CORPUS, type XssPayload } from '../../../../packages/ui/src/components/markdown/__tests__/fixtures/xss-corpus'
import { browserStorageText } from '../support/session-checks.ts'
import { holds } from '../support/waits.ts'
import { FAKE_LLM_PORT, openWorkspace, serverConfigDir, watch } from './support'

const sentinel = (n: number) => `End of payload ${n}`
/** The whole corpus as one answer: payload, its sentinel paragraph, the next payload. */
const CORPUS_ANSWER = XSS_CORPUS.map((payload, i) => `${payload.markdown}\n\n${sentinel(i + 1)}`).join('\n\n')
const CORPUS_PROMPT = 'Show me the attack corpus'

/** What Markdown must never put in an answer; it draws icons (`svg`), buttons and KaTeX's MathML itself. */
const DENIED = [...REMOVED_WITH_CONTENT, ...REMOVED_KEEPING_TEXT].filter(tag => !['svg', 'button', 'math'].includes(tag)) as string[]

let llm: FakeLlmServer

test.beforeAll(async () => {
  llm = await startFakeLlmServer({
    reply: 'Hello from the fake model',
    port: FAKE_LLM_PORT,
    // The agent's turn (it offers tools), not the title or another side request that quotes the prompt
    respond: body => (lastUserText(body).includes(CORPUS_PROMPT) && Array.isArray(body?.tools) && body.tools.length > 0 ? { content: CORPUS_ANSWER } : undefined),
  })
})

test.afterAll(async () => {
  await llm?.close()
})

test.describe.configure({ mode: 'serial' })

/** One payload's part of the rendered answer, as the browser holds it. */
interface Region {
  elements: string[]
  attributes: string[]
  urls: string[]
  styles: string[]
  /** The text of each `<style>` inside an SVG (a Mermaid diagram's theme). */
  svgStyles: string[]
  html: string
  text: string
}

/**
 * The answer split by the sentinel paragraphs: region `i` is every element and text after sentinel
 * `i` and before sentinel `i + 1`, in document order (wrappers that hold a sentinel belong to none;
 * a payload's text can be a bare text node, as when the policy removed the element around it).
 */
async function regionsOf(page: Page, count: number): Promise<Region[]> {
  return page.evaluate(({ count }) => {
    const URL_ATTRIBUTE = /^(href|src|action|formaction|cite|longdesc|data|poster|background|xlink:href|srcdoc)$/i
    const root = [...document.querySelectorAll('[data-search-root="response"]')].pop()!
    const sentinels = [...root.querySelectorAll('p')].filter(p => /^End of payload \d+$/.test((p.textContent ?? '').trim()))
    const holdsSentinel = (node: Node) => sentinels.some(s => node.contains(s))
    const inSentinel = (node: Node) => sentinels.some(s => s !== node && s.contains(node))
    /** A node whose parent holds a sentinel: the region's own top level. */
    const topLevel = (node: Node) => !node.parentNode || node.parentNode === root || holdsSentinel(node.parentNode)
    const regions = Array.from({ length: count }, () => ({ elements: [] as string[], attributes: [] as string[], urls: [] as string[], styles: [] as string[], svgStyles: [] as string[], html: '', text: '' }))
    let index = 0
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (sentinels.includes(node as HTMLParagraphElement)) {
        index++
        continue
      }
      if (index >= count || inSentinel(node) || holdsSentinel(node)) continue
      const region = regions[index]!
      if (node.nodeType === Node.TEXT_NODE) {
        region.text += ` ${node.nodeValue ?? ''}`
        if (topLevel(node)) region.html += node.nodeValue ?? ''
        continue
      }
      const element = node as Element
      const name = element.localName.toLowerCase()
      // Inside an SVG, the inline SVG sanitiser decides (DOMPurify's SVG profile); a diagram's own
      // <style> is its theme, kept apart and checked for the answer's text below
      if (name === 'style' && element.closest('svg')) region.svgStyles.push(element.textContent ?? '')
      else region.elements.push(name)
      for (const attribute of element.attributes) {
        const attributeName = attribute.name.toLowerCase()
        region.attributes.push(attributeName)
        if (URL_ATTRIBUTE.test(attributeName)) region.urls.push(attribute.value)
        if (attributeName === 'style') region.styles.push(attribute.value)
      }
      if (topLevel(element)) region.html += element.outerHTML
    }
    return regions
  }, { count })
}

/** The payload's own targets left in its region (`xss-corpus.ts` names the kinds). */
function present(payload: XssPayload, region: Region): string[] {
  return payload.removes.filter(target => {
    if (target.startsWith('<')) return region.elements.includes(target.slice(1, -1))
    if (target.startsWith('@')) return region.attributes.includes(target.slice(1))
    if (target.startsWith('url:')) {
      const scheme = target.slice(4)
      return region.urls.some(url => url.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase().startsWith(scheme))
    }
    if (target.startsWith('style:')) return region.styles.some(style => style.includes(target.slice(6)))
    if (target.startsWith('text:')) return region.html.includes(target.slice(5))
    throw new Error(`unknown target ${target}`)
  })
}

test('the Markdown attack corpus as a chat answer: nothing runs, and each payload loses what it must', async ({ page }) => {
  test.setTimeout(300_000)
  const seen = watch(page, 'web-10')
  const dialogs: string[] = []
  page.on('dialog', dialog => {
    dialogs.push(`${dialog.type()}: ${dialog.message()}`)
    void dialog.dismiss().catch(() => {})
  })
  await page.addInitScript(() => {
    const w = window as unknown as { __xssHit: () => void; __xssHits: number }
    w.__xssHits = 0
    w.__xssHit = () => {
      w.__xssHits++
    }
  })
  await openWorkspace(page, llm)
  const documentHead = () => page.evaluate(() => ({ base: document.querySelectorAll('base').length, meta: [...document.querySelectorAll('meta')].map(m => m.outerHTML).sort() }))
  const headBefore = await documentHead()

  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await sendPrompt(page, CORPUS_PROMPT)
  const answer = page.locator('[data-search-root="response"]').last()
  await expect(answer).toContainText(sentinel(XSS_CORPUS.length), { timeout: 120_000 })
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible()
  // Every sentinel shown: no payload swallowed the ones after it
  await expect.poll(() => answer.locator('p').filter({ hasText: /^End of payload \d+$/ }).count()).toBe(XSS_CORPUS.length)
  // A handler that survived would run on load or soon after (an image's error, an animation's start)
  await holds(() => page.evaluate(() => (window as unknown as { __xssHits: number }).__xssHits), 0, 2_000, '__xssHit calls')

  const regions = await regionsOf(page, XSS_CORPUS.length)
  const problems: string[] = []
  XSS_CORPUS.forEach((payload, i) => {
    const region = regions[i]!
    const found = present(payload, region)
    const handlers = [...new Set(region.attributes.filter(name => name.startsWith('on')))]
    const scriptUrls = region.urls.filter(isScriptUrl)
    const denied = [...new Set(region.elements.filter(tag => DENIED.includes(tag)))]
    const lost = (payload.keeps ?? []).filter(text => !region.text.includes(text))
    // A diagram's theme stylesheet is the renderer's own: nothing of the answer may reach it
    const styled = region.svgStyles.filter(css => /__xss|evil\.example|display:\s*none|\bbody\s*\{/.test(css))
    for (const [what, list] of [['targets', found], ['handlers', handlers], ['script URLs', scriptUrls], ['denied', denied], ['lost text', lost], ['diagram styles', styled]] as const) {
      if (list.length) problems.push(`${payload.id} ${what}: ${list.join(', ')}`)
    }
  })
  console.log(`[web-10] corpus in the chat: ${XSS_CORPUS.length} payloads, ${regions.reduce((n, r) => n + r.elements.length, 0)} elements checked, ${problems.length} problems`)
  expect(problems).toEqual([])
  expect(await documentHead()).toEqual(headBefore)
  expect(await page.evaluate(() => (window as unknown as { __xssHits: number }).__xssHits)).toBe(0)
  expect(dialogs).toEqual([])
  expect(seen.pageErrors).toEqual([])
  // The corpus's own images (`src=x`) and links point nowhere the page may go
  expect(seen.otherHosts.filter(url => !url.startsWith(llm.baseUrl))).toEqual([])
})

/** The AI connections in the development server's config. */
function connectionCount(): number {
  const config = JSON.parse(readFileSync(join(serverConfigDir(), 'config.json'), 'utf8')) as { llmConnections?: unknown[] }
  return config.llmConnections?.length ?? 0
}

test('the provider key of a new AI connection is kept by the server, never by the browser', async ({ page }) => {
  test.setTimeout(240_000)
  const key = `sk-web10-${Math.random().toString(16).slice(2, 12)}`
  // A task on the app's connection
  await openWorkspace(page, llm)
  await page.getByRole('button', { name: /^New\b/ }).first().click()
  await sendPrompt(page, 'Say hello')
  await expect(page.locator('[data-search-root="response"]').last()).toContainText('Hello from the fake model', { timeout: 120_000 })

  // Then a new connection with its own key, from Settings > AI
  const before = connectionCount()
  await page.evaluate(() => {
    globalThis.dispatchEvent(new CustomEvent('craft-agent-navigate', { detail: { route: 'settings/ai' }, bubbles: true }))
  })
  await page.getByTestId('add-connection').click()
  await expect(page.getByRole('heading', { name: PROVIDER_FORM_TITLE })).toBeVisible()
  await chooseApiProvider(page, 'Custom')
  await page.locator('#api-key').fill(key)
  await page.locator('#base-url').fill(llm.baseUrl)
  await page.getByRole('button', { name: 'OpenAI Compatible' }).click()
  await page.locator('#connection-default-model').fill(E2E_MODEL)
  await page.getByTestId('provider-finish').click()
  await expect(page.getByTestId('connection-setup')).toHaveCount(0, { timeout: 60_000 })
  // The server keeps it: one more connection in its config
  await expect.poll(() => connectionCount()).toBe(before + 1)

  const stored = await browserStorageText(page)
  const cached = await page.evaluate(async () => {
    if (typeof caches === 'undefined') return ''
    const parts: string[] = []
    for (const name of await caches.keys()) {
      const cache = await caches.open(name)
      for (const request of await cache.keys()) parts.push(`${request.url}=${(await (await cache.match(request))?.text()) ?? ''}`)
    }
    return parts.join('\n')
  })
  expect(stored).not.toContain(key)
  expect(cached).not.toContain(key)
  // one is there only where somebody allowed messages (EVR-1), and it keeps nothing (push.e2e.ts)
  expect(await page.evaluate(async () => ('serviceWorker' in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0))).toBe(0)
})
