/**
 * WEB-12 step 11: the web port of the desktop's `AccessibilityReport` (`apps/electron/e2e/accessibility.e2e.ts`). A
 * journey scans each screen it reaches, the report collects what failed by screen, and the test checks the report
 * once at the end, so one run lists every screen with a problem instead of stopping at the first.
 *
 * Each scan also reads the screen's text for raw translation keys (`web.…`, `cloud.…`, `specs.…`): a key shown
 * instead of its text means a missing string or a `t()` call with the wrong key (step 11, `i18n.e2e.ts`).
 *
 * `scanAccessibility` (axe.ts) waits for finite animations to end before axe reads the page, instead of a fixed wait.
 */
import { expect, type Page, type TestInfo } from '@playwright/test'
import { failingViolations, formatViolations, scanAccessibility, type AxeViolation, type ScanOptions } from './axe.ts'

/** A translation key of the web app's namespaces, as it would show if its text were missing. */
export const RAW_KEY = /\b(?:web|cloud|specs|studio)\.[A-Za-z]+\.[A-Za-z.]+\b/g

/** The raw keys in a text, once each, in order of appearance. */
export function rawKeysIn(text: string): string[] {
  return [...new Set(text.match(RAW_KEY) ?? [])]
}

export interface ScreenResult {
  screen: string
  violations: AxeViolation[]
  rawKeys: string[]
}

export class AccessibilityReport {
  readonly screens: ScreenResult[] = []

  constructor(private readonly page: Page) {}

  /** Scans the page as it is now, under the name `screen`. */
  async scan(screen: string, options: ScanOptions = {}): Promise<void> {
    const violations = failingViolations(await scanAccessibility(this.page, options))
    const text = await this.page.evaluate(() => document.body.innerText)
    this.screens.push({ screen, violations, rawKeys: rawKeysIn(text) })
  }

  /** The screens with a serious or critical violation. */
  get failures(): ScreenResult[] {
    return this.screens.filter(s => s.violations.length > 0)
  }

  /** The screens that show a raw key. */
  get rawKeyScreens(): ScreenResult[] {
    return this.screens.filter(s => s.rawKeys.length > 0)
  }

  /** The report as text: every screen scanned, then each problem by screen. */
  text(): string {
    const lines = [`Screens scanned (${this.screens.length}):`, ...this.screens.map(s => `  ${s.violations.length || s.rawKeys.length ? 'FAIL' : 'ok  '}  ${s.screen}`)]
    for (const s of this.failures) lines.push(`--- ${s.screen}`, formatViolations(s.violations))
    for (const s of this.rawKeyScreens) lines.push(`--- ${s.screen}: raw keys on screen: ${s.rawKeys.join(', ')}`)
    return lines.join('\n')
  }

  /** Attaches the report to the test and fails it when a screen has a violation or a raw key. */
  async check(testInfo: TestInfo, name = 'accessibility-report.txt'): Promise<void> {
    await testInfo.attach(name, { body: this.text(), contentType: 'text/plain' })
    expect(this.screens.length, 'screens scanned').toBeGreaterThan(0)
    expect(this.failures.map(s => s.screen), `serious or critical axe violations:\n${this.text()}`).toEqual([])
    expect(this.rawKeyScreens.map(s => s.screen), `raw translation keys on screen:\n${this.text()}`).toEqual([])
  }
}
