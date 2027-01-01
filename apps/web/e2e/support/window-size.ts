import type { Browser, Page } from '@playwright/test'

type Size = NonNullable<ReturnType<Page['viewportSize']>>

/**
 * Runs in the page: done when it is drawn as it stands now. One style sheet more, which is empty, has every style worked out again and every
 * box measured again. The second picture begins when the first one is laid out.
 */
function drawn(): Promise<void> {
  const { adoptedStyleSheets } = document
  document.adoptedStyleSheets = [...adoptedStyleSheets, new CSSStyleSheet()]
  void document.documentElement.offsetWidth
  document.adoptedStyleSheets = adoptedStyleSheets
  return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))
}

/**
 * Runs in the page: done when it is laid out anew once. Chromium's page can say that it has the new size while the boxes in it still have the old
 * one, until its next picture (GitHub, 1 January: a header of 1536 in a window of 390, two tries of two). An observer tells of that picture, and not
 * `requestAnimationFrame`, because a test may have stopped the clock of the page.
 */
function laidOut(): Promise<void> {
  return new Promise((done) => {
    const box = document.documentElement.appendChild(document.createElement('div'))
    box.style.cssText = 'position: fixed; inset: 0; visibility: hidden; pointer-events: none'
    const observer = new ResizeObserver(() => {
      observer.disconnect()
      box.remove()
      done()
    })
    observer.observe(box)
  })
}

/**
 * Done when the page has the size `size`: Chromium answers `page.setViewportSize` before the program that draws the page
 * has heard of it, and on a busy machine a test measures the old width then (harness.e2e.ts on GitHub, 28 December).
 * Asked from outside, because a test may have stopped the clock of the page. False: the time is over.
 */
async function hasSize(page: Page, { width, height }: Size, until: number): Promise<boolean> {
  const query = `(width: ${width}px) and (height: ${height}px)`
  while (!(await page.evaluate(q => matchMedia(q).matches, query))) {
    if (Date.now() >= until) return false
    await new Promise(next => setTimeout(next, 10))
  }
  return true
}

/**
 * The same browser. After `page.setViewportSize` Playwright's WebKit keeps a box with a fixed place at the old size until
 * it draws the page the next time: the window and `<html>` have the new width, the box and all that stands in it do not,
 * and a page in which nothing moves is not drawn at all. The whole app stands in such a box. A button that had two lines
 * in a narrow window also keeps the height of two in a wide one (the page to sign in). A test that then measures finds a
 * fault that is not there, or misses one that is. So the call waits for the size and for the next picture, at most `timeout`;
 * WebKit has to be asked for that picture, and a page whose clock a test has stopped draws none there.
 */
export function withSizeShown(browser: Browser, timeout = 5_000): Browser {
  const isWebkit = browser.browserType().name() === 'webkit'
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    context.on('page', (page) => {
      const { setViewportSize } = page
      page.setViewportSize = async (size) => {
        await setViewportSize.call(page, size)
        let timer: ReturnType<typeof setTimeout> | undefined
        const shown = async () => {
          if (await hasSize(page, size, Date.now() + timeout)) await page.evaluate(isWebkit ? drawn : laidOut)
        }
        // a page that is just being left has nothing to draw
        await Promise.race([shown().catch(() => {}), new Promise<void>((resolve) => { timer = setTimeout(resolve, timeout) })])
        clearTimeout(timer)
      }
    })
    return context
  }
  return browser
}
