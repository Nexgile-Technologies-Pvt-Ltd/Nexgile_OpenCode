import type { Browser } from '@playwright/test'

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
 * The same browser. After `page.setViewportSize` Playwright's WebKit keeps a box with a fixed place at the old size until
 * it draws the page the next time: the window and `<html>` have the new width, the box and all that stands in it do not,
 * and a page in which nothing moves is not drawn at all. The whole app stands in such a box. A button that had two lines
 * in a narrow window also keeps the height of two in a wide one (the page to sign in). A test that then measures finds a
 * fault that is not there, or misses one that is. So the call asks for a picture and waits for it, at most
 * `timeout`: a page whose clock a test has stopped draws none.
 */
export function withSizeShown(browser: Browser, timeout = 5_000): Browser {
  if (browser.browserType().name() !== 'webkit') return browser
  const { newContext } = browser
  browser.newContext = async (options) => {
    const context = await newContext.call(browser, options)
    context.on('page', (page) => {
      const { setViewportSize } = page
      page.setViewportSize = async (size) => {
        await setViewportSize.call(page, size)
        let timer: ReturnType<typeof setTimeout> | undefined
        // a page that is just being left has nothing to draw
        await Promise.race([page.evaluate(drawn).catch(() => {}), new Promise<void>((resolve) => { timer = setTimeout(resolve, timeout) })])
        clearTimeout(timer)
      }
    })
    return context
  }
  return browser
}
