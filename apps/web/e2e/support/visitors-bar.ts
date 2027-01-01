/**
 * The bar over somebody else's app (SHW-1, SHW-2) lies in a closed shadow tree, where the app cannot reach it, and a test cannot either. Chromium's
 * developer tools list what a screen reader finds there. Firefox and Safari's engine have no such list for a test: there the test keeps the tree as
 * the page makes it, under a name that no app asks for. It stays closed for the app in every browser.
 */
import type { Browser, CDPSession, Page } from '@playwright/test'

const KEPT = 'nexgile-test:visitors-bar'
type Kept = Record<symbol, ShadowRoot | undefined>

function keepBar(name: string): void {
  const { attachShadow } = Element.prototype
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init)
    if (this.localName === 'nexgile-preview') Object.defineProperty(globalThis, Symbol.for(name), { value: root, configurable: true })
    return root
  }
}

/** The same browser, in which a test finds the bar. */
export function withBarInReach(browser: Browser): Browser {
  if (browser.browserType().name() === 'chromium') return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    await context.addInitScript(keepBar, KEPT)
    return context
  }
  return browser
}

const isChromium = (page: Page): boolean => page.context().browser()?.browserType().name() === 'chromium'

async function withTools<T>(page: Page, act: (cdp: CDPSession) => Promise<T>): Promise<T> {
  const cdp = await page.context().newCDPSession(page)
  try {
    return await act(cdp)
  } finally {
    await cdp.detach()
  }
}

/** The middle of the button of the bar with this name, or null while there is none. */
export function buttonInBar(page: Page, name: string): Promise<{ x: number; y: number } | null> {
  if (isChromium(page)) {
    return withTools(page, async (cdp) => {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      const button = nodes.find(node => node.role?.value === 'button' && node.name?.value === name)
      if (button?.backendDOMNodeId === undefined) return null
      const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: button.backendDOMNodeId })
      const [x1, y1, , , x3, y3] = model.border as [number, number, number, number, number, number]
      return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 }
    })
  }
  return page.evaluate(({ kept, name }) => {
    const root = (globalThis as unknown as Kept)[Symbol.for(kept)]
    const button = [...root?.querySelectorAll('button') ?? []].find(one => (one.getAttribute('aria-label') ?? one.textContent ?? '').trim() === name)
    const box = button?.getBoundingClientRect()
    return box && box.width > 0 ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null
  }, { kept: KEPT, name })
}

/** Whether the bar, or what covers a page that is over, says this. */
export function barSays(page: Page, text: string): Promise<boolean> {
  if (isChromium(page)) {
    return withTools(page, async (cdp) => {
      const { nodes } = await cdp.send('Accessibility.getFullAXTree')
      return nodes.some(node => typeof node.name?.value === 'string' && node.name.value.includes(text))
    })
  }
  return page.evaluate(({ kept, text }) => {
    const root = (globalThis as unknown as Kept)[Symbol.for(kept)]
    return [...root?.querySelectorAll<HTMLElement>('*') ?? []].some(one =>
      one.checkVisibility() && ((one.innerText ?? '').includes(text) || (one.getAttribute('aria-label') ?? '').includes(text)))
  }, { kept: KEPT, text })
}
