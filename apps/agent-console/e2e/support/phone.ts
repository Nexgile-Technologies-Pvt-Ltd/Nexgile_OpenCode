/** A phone as the browser of the test has it: Safari on an iPhone, and the others on an Android phone, Firefox with its own name. */
import { devices, type BrowserContextOptions } from '@playwright/test'

export function phone(browserName: string): BrowserContextOptions {
  if (browserName === 'webkit') return devices['iPhone 13']!
  const { userAgent, ...rest } = devices['Pixel 7']!
  return browserName === 'firefox' ? rest : { ...rest, userAgent }
}
