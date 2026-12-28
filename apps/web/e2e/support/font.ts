import type { Page } from '@playwright/test'

/**
 * The open page in Inter, the font that the app ships. By itself the app takes what the machine gives for `system-ui`: on
 * GitHub's Ubuntu that is DejaVu Sans, whose letters are a good deal wider than those of a phone or a computer that people
 * use. So a test that asks whether a page fits a small window to the pixel calls this after it has opened the page.
 */
export async function useInterFont(page: Page): Promise<void> {
  await page.evaluate(async () => {
    document.documentElement.dataset.font = 'inter'
    await document.fonts.load('16px "Inter"')
    await document.fonts.ready
  })
}
