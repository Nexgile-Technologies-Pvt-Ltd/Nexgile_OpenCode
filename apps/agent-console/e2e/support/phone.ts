/** A phone in the browser of the test. Playwright refuses `isMobile` in Firefox, which has a small window and a finger there all the same. */
import { devices, type BrowserContextOptions } from '@playwright/test'

export function phone(browserName: string): BrowserContextOptions {
  if (browserName === 'webkit') return devices['iPhone 13']!
  const { isMobile, userAgent, ...rest } = devices['Pixel 7']!
  return browserName === 'firefox' ? rest : { ...rest, isMobile, userAgent }
}
