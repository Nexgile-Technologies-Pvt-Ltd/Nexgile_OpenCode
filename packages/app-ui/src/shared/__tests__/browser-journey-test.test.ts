/**
 * BRW-09 Record test: a recording becomes a Playwright journey. Passwords were never recorded and
 * become `process.env.E2E_<ACCOUNT>_PASSWORD`; the email typed before one names the account and
 * becomes `E2E_<ACCOUNT>_EMAIL`; pages on the start origin are relative.
 */

import { describe, expect, it } from 'bun:test'
import type { RecordedStep } from '../browser-workflow-types'
import { buildJourneyTest, defaultJourneyName, journeyFileName, normalizeJourneyName, quote } from '../browser-journey-test'
import { describeStep, mergeStep } from '../browser-workflow-steps'

const SIGN_IN: RecordedStep[] = [
  { type: 'navigate', url: 'http://127.0.0.1:4200/login', at: 0 },
  { type: 'fill', target: { role: 'text box', name: 'Email', selector: '#email' }, value: 'admin@shop.example', at: 1 },
  { type: 'fill', target: { role: 'password field', name: 'Password', selector: '#password' }, value: '', secret: true, at: 2 },
  { type: 'click', target: { role: 'button', name: 'Sign in' }, at: 3 },
  { type: 'navigate', url: 'http://127.0.0.1:4200/account', at: 4 },
  { type: 'check', target: { role: 'checkbox', name: 'Dark theme' }, checked: true, at: 5 },
  { type: 'select', target: { role: 'list', name: 'Language' }, value: 'de', at: 6 },
  { type: 'key', key: 'Enter', at: 7 },
  { type: 'navigate', url: 'https://docs.example.com/help', at: 8 },
]

describe('Record test (BRW-09)', () => {
  it('writes a journey that reads the account from E2E_ variables and never holds a password', () => {
    const test = buildJourneyTest({ name: 'Sign in', steps: SIGN_IN, recordedAt: new Date('2026-11-10T00:00:00Z') })
    expect(test.fileName).toBe('sign-in.spec.ts')
    expect(test.variables).toEqual(['E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD'])
    expect(test.stepCount).toBe(9)
    expect(test.file).toBe([
      "import { test, expect } from '@playwright/test'",
      '',
      '// Recorded in the Nexgile OpenCode browser on 2026-11-10. Rerun it with run_journeys: each environment',
      '// of .nexgile/browser.json gives its address as baseURL and its test accounts as E2E_ variables.',
      '// Reads: E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD. Never write a password or code into this file.',
      '',
      "test('Sign in', async ({ page }) => {",
      "  await page.goto('/login')",
      "  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(process.env.E2E_ADMIN_EMAIL!)",
      "  await page.getByLabel('Password', { exact: true }).fill(process.env.E2E_ADMIN_PASSWORD!)",
      "  await page.getByRole('button', { name: 'Sign in', exact: true }).click()",
      "  await expect(page).toHaveURL('/account')",
      "  await page.getByRole('checkbox', { name: 'Dark theme', exact: true }).check()",
      "  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('de')",
      "  await page.keyboard.press('Enter')",
      "  await expect(page).toHaveURL('https://docs.example.com/help')",
      '})',
      '',
    ].join('\n'))
    expect(test.file).not.toContain('admin@shop.example')
  })

  it('names the account after the project\'s test account, and computes an authenticator code', () => {
    const steps: RecordedStep[] = [
      { type: 'navigate', url: 'https://staging.shop.example/login', at: 0 },
      { type: 'fill', target: { role: 'text box', name: 'User name' }, value: 'qa.lead', at: 1 },
      { type: 'fill', target: { role: 'password field', name: 'Password' }, value: '', secret: true, at: 2 },
      { type: 'fill', target: { role: 'text box', name: 'Verification code', selector: 'input[name="otp"]' }, value: '', secret: true, at: 3 },
    ]
    const test = buildJourneyTest({ name: 'MFA sign-in', steps, accounts: [{ account: 'reviewer', username: 'qa.lead' }] })
    expect(test.variables).toEqual(['E2E_REVIEWER_USERNAME', 'E2E_REVIEWER_PASSWORD', 'E2E_REVIEWER_OTP_KEY'])
    expect(test.file).toContain("import { createHmac } from 'node:crypto'")
    expect(test.file).toContain('function totp(key: string): string {')
    expect(test.file).toContain(".fill(totp(process.env.E2E_REVIEWER_OTP_KEY!))")
    expect(test.file).not.toContain('qa.lead')
  })

  it('keeps the page a click led to only when recording a test, and checks it arrived there', () => {
    const click: RecordedStep = { type: 'click', target: { role: 'button', name: 'Sign in' }, at: 100 }
    const arrived: RecordedStep = { type: 'navigate', url: 'http://127.0.0.1:4200/account', at: 300 }
    expect(mergeStep([click], arrived)).toEqual([click])
    const kept = mergeStep([click], arrived, { keepCausedNavigation: true })
    expect(kept).toEqual([click, { ...arrived, caused: true }])
    expect(describeStep(kept[1]!)).toBe('The page goes to http://127.0.0.1:4200/account')
    const steps: RecordedStep[] = [{ type: 'navigate', url: 'http://127.0.0.1:4200/login', at: 0 }, ...kept]
    expect(buildJourneyTest({ name: 'x', steps }).file).toContain("  await expect(page).toHaveURL('/account')\n")
  })

  it('names files and quotes text the way Playwright writes them', () => {
    expect(normalizeJourneyName("  Checkout: user's cart!  ")).toBe('checkout-users-cart')
    expect(normalizeJourneyName('Größe prüfen')).toBe('grosse-prufen')
    expect(journeyFileName('Sign in')).toBe('sign-in.spec.ts')
    expect(defaultJourneyName('http://localhost:4200/visits/new')).toBe('visits new')
    expect(defaultJourneyName('http://localhost:4200/')).toBe('home')
    expect(quote("it's \"ok\"\n")).toBe("'it\\'s \"ok\"\\n'")
  })
})
