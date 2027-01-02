import type { CDPSession, Page } from '@playwright/test'

/** The browser forgets the size when the session that set it ends, so each page keeps its own. */
const sessions = new WeakMap<Page, CDPSession>()

/**
 * The size of the letters that somebody has set in their browser (Chrome: Settings, Appearance, Font size), 16 by default. Unlike a size that a
 * test writes on `<html>`, the browser counts the widths of the style sheets in it too, as it does for a person: a window of 390 pixels
 * is as narrow with letters of 32 as one of 195 is with letters of 16. Only Chromium lets a test set it. Set it before the size of the window:
 * the rules for the width of a container (`@max-[16rem]`) are asked again when that width changes, not when the letters do.
 */
export async function setLetters(page: Page, pixels: number): Promise<void> {
  const session = sessions.get(page) ?? (await page.context().newCDPSession(page))
  sessions.set(page, session)
  await session.send('Page.setFontSizes', { fontSizes: { standard: pixels, fixed: Math.round(pixels * 0.8125) } })
  const now = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return getComputedStyle(document.documentElement).fontSize
  })
  if (now !== `${pixels}px`) throw new Error(`The browser's letters are ${now}, not ${pixels}px: what follows would be looked at with letters of the wrong size.`)
}
