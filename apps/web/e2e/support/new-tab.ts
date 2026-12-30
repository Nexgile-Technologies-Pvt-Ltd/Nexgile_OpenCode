import { expect, type Page } from '@playwright/test'

/**
 * The address of the tab that a press opens; the tab is closed again.
 *
 * Chromium 153 sometimes never sends `Page.frameNavigated` for the first page of a tab that was opened with Ctrl and a
 * press (two to three of five presses on a page of the app, none in Chromium 159). Playwright waits for it before it
 * says that there is a new page, so `waitForEvent('page')` waits for ever beside a tab that is open and shows its page.
 * Chromium itself is asked for its tabs instead; the other engines are asked the usual way.
 */
export async function tabOpenedBy(page: Page, press: () => Promise<unknown>): Promise<URL> {
  const context = page.context()
  const browser = context.browser()!
  if (browser.browserType().name() !== 'chromium') {
    const [tab] = await Promise.all([context.waitForEvent('page'), press()])
    await expect(tab).toHaveURL(/^http/)
    const address = new URL(tab.url())
    await tab.close()
    return address
  }
  const [all, own] = await Promise.all([browser.newBrowserCDPSession(), context.newCDPSession(page)])
  const { targetInfo: { browserContextId } } = await own.send('Target.getTargetInfo')
  const tabs = async () => (await all.send('Target.getTargets')).targetInfos.filter((one) => one.type === 'page' && one.browserContextId === browserContextId)
  const before = new Set((await tabs()).map((one) => one.targetId))
  await press()
  let opened: Awaited<ReturnType<typeof tabs>> = []
  await expect.poll(async () => {
    opened = (await tabs()).filter((one) => !before.has(one.targetId))
    return opened.map((one) => one.url)
  }, { message: 'one new tab, with a page in it' }).toEqual([expect.stringMatching(/^http/)])
  await all.send('Target.closeTarget', { targetId: opened[0]!.targetId })
  await Promise.all([all.detach(), own.detach()])
  return new URL(opened[0]!.url)
}
