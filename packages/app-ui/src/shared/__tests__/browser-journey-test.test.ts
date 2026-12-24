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

  it('writes the answer to a page\'s question before the action that made the page ask (#1257)', () => {
    const steps: RecordedStep[] = [
      { type: 'navigate', url: 'http://127.0.0.1:4200/orders', at: 0 },
      { type: 'click', target: { role: 'button', name: 'Delete' }, at: 1_000 },
      { type: 'dialog', kind: 'confirm', accept: true, at: 9_000 },
      { type: 'navigate', url: 'http://127.0.0.1:4200/orders?deleted=1', caused: true, at: 9_200 },
      { type: 'click', target: { role: 'button', name: 'Rename' }, at: 12_000 },
      { type: 'dialog', kind: 'prompt', accept: true, value: "Anna's order", at: 15_000 },
      { type: 'click', target: { role: 'button', name: 'Discard' }, at: 20_000 },
      { type: 'dialog', kind: 'confirm', accept: false, at: 21_000 },
    ]
    const test = buildJourneyTest({ name: 'Delete an order', steps, recordedAt: new Date('2026-12-24T00:00:00Z') })
    expect(test.file.split('\n').slice(5, -2)).toEqual([
      "test('Delete an order', async ({ page }) => {",
      "  await page.goto('/orders')",
      "  page.once('dialog', dialog => dialog.accept())",
      "  await page.getByRole('button', { name: 'Delete', exact: true }).click()",
      "  await expect(page).toHaveURL('/orders?deleted=1')",
      "  page.once('dialog', dialog => dialog.accept('Anna\\'s order'))",
      "  await page.getByRole('button', { name: 'Rename', exact: true }).click()",
      "  page.once('dialog', dialog => dialog.dismiss())",
      "  await page.getByRole('button', { name: 'Discard', exact: true }).click()",
    ])
    expect(test.file).toContain("import { test, expect } from '@playwright/test'")
    expect(test.stepCount).toBe(8)
    expect(steps.filter(step => step.type === 'dialog').map(step => describeStep(step))).toEqual([
      'Answer the page\'s question with OK',
      'Answer the page\'s question with "Anna\'s order" and OK',
      'Answer the page\'s question with Cancel',
    ])
    expect(describeStep({ type: 'dialog', kind: 'alert', accept: true, at: 1 })).toBe('Close the page\'s message with OK')
    expect(describeStep({ type: 'dialog', kind: 'prompt', accept: true, value: '', at: 1 })).toBe('Answer the page\'s question with an empty text and OK')
    expect(describeStep({ type: 'dialog', kind: 'prompt', accept: false, at: 1 })).toBe('Answer the page\'s question with Cancel')
    expect(describeStep({ type: 'dialog', kind: 'beforeunload', accept: true, at: 1 })).toBe('Answer "Leave this page?" with Leave')
    expect(describeStep({ type: 'dialog', kind: 'beforeunload', accept: false, at: 1 })).toBe('Answer "Leave this page?" with Stay')
  })

  it('answers several questions of one action in their order, and a question the page asks when it opens', () => {
    const steps: RecordedStep[] = [
      { type: 'navigate', url: 'http://127.0.0.1:4200/welcome', at: 0 },
      { type: 'dialog', kind: 'alert', accept: true, at: 500 },
      { type: 'click', target: { role: 'button', name: 'Reset' }, at: 1_000 },
      { type: 'dialog', kind: 'confirm', accept: true, at: 2_000 },
      { type: 'dialog', kind: 'prompt', accept: false, at: 3_000 },
    ]
    const test = buildJourneyTest({ name: 'Reset', steps })
    expect(test.file).toContain("import { test, expect, type Dialog, type Page } from '@playwright/test'")
    expect(test.file).toContain('function answerDialogs(page: Page, answers: Array<(dialog: Dialog) => Promise<void>>): void {')
    expect(test.file.split('\n').slice(-6, -2)).toEqual([
      "  page.once('dialog', dialog => dialog.accept())",
      "  await page.goto('/welcome')",
      "  answerDialogs(page, [dialog => dialog.accept(), dialog => dialog.dismiss()])",
      "  await page.getByRole('button', { name: 'Reset', exact: true }).click()",
    ])
    expect(test.stepCount).toBe(5)
  })

  it('tells an address typed after "Leave this page?" from a link that was clicked', () => {
    const start: RecordedStep = { type: 'navigate', url: 'http://127.0.0.1:4200/edit', at: 0 }
    const typing: RecordedStep = { type: 'fill', target: { role: 'text box', name: 'Title' }, value: 'Draft', at: 1_000 }
    const leave: RecordedStep = { type: 'dialog', kind: 'beforeunload', accept: true, at: 5_000 }
    const next: RecordedStep = { type: 'navigate', url: 'http://127.0.0.1:4200/list', at: 5_200 }
    // Typed into the address bar: nothing was done to the page before the question, so it is a step of its own
    const typed = mergeStep([start, typing, leave], next, { keepCausedNavigation: true })
    expect(typed.at(-1)).toEqual(next)
    expect(mergeStep([start, typing, leave], next)).toHaveLength(4)
    expect(buildJourneyTest({ name: 'x', steps: typed }).file).toContain([
      "  await page.goto('/edit')",
      "  page.once('dialog', dialog => dialog.accept())",
      "  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Draft')",
      "  await page.goto('/list')",
    ].join('\n'))
    // A link of the page: where the page goes is the click's result, as without a question
    const link: RecordedStep = { type: 'click', target: { role: 'link', name: 'All' }, at: 2_000 }
    const clicked = mergeStep([start, typing, link, leave], next, { keepCausedNavigation: true })
    expect(clicked.at(-1)).toEqual({ ...next, caused: true })
    expect(mergeStep([start, typing, link, leave], next)).toHaveLength(4)
    expect(buildJourneyTest({ name: 'x', steps: clicked }).file).toContain([
      "  page.once('dialog', dialog => dialog.accept())",
      "  await page.getByRole('link', { name: 'All', exact: true }).click()",
      "  await expect(page).toHaveURL('/list')",
    ].join('\n'))
    // The page a confirm's OK leads to is the answer's result, however long the person took to answer
    const ask: RecordedStep = { type: 'click', target: { role: 'button', name: 'Delete' }, at: 10_000 }
    const ok: RecordedStep = { type: 'dialog', kind: 'confirm', accept: true, at: 40_000 }
    const gone: RecordedStep = { type: 'navigate', url: 'http://127.0.0.1:4200/gone', at: 40_300 }
    expect(mergeStep([start, ask, ok], gone)).toEqual([start, ask, ok])
    expect(mergeStep([start, ask, ok], gone, { keepCausedNavigation: true }).at(-1)).toEqual({ ...gone, caused: true })
    // Stay, with nothing done to the page: a rerun has no question to answer
    const stay = buildJourneyTest({ name: 'x', steps: [{ type: 'dialog', kind: 'beforeunload', accept: false, at: 1 }, start] })
    expect(stay.file).not.toContain('dialog')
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
