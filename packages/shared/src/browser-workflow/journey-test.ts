/**
 * Record test (BRW-09): what the user did in the built-in browser while it recorded, written as a
 * Playwright test (a "journey") for the chat's e2e folder, where `run_journeys` reruns it.
 *
 *  - A value typed into a password field is never recorded, and never written: it becomes the
 *    variable a rerun sets, `process.env.E2E_<ACCOUNT>_PASSWORD`. The account is the test account
 *    of `.nexgile/browser.json` whose email or user name was typed before it (the agent's
 *    `E2E_ADMIN_…` names), else the local part of the email (`admin@shop.example` → `ADMIN`),
 *    else `USER`. That email or user name becomes `E2E_<ACCOUNT>_EMAIL` / `_USERNAME`, so the
 *    journey runs in every environment with that environment's account.
 *  - A secret field that looks like an authenticator's code is computed from
 *    `E2E_<ACCOUNT>_OTP_KEY` by a `totp()` helper written into the file.
 *  - A page on the origin the recording started on is written relative (`page.goto('/login')`): a
 *    rerun gives each environment's address as `baseURL`. A page the user reached by clicking is
 *    an assertion (`await expect(page).toHaveURL('/account')`), not a second `goto`. An address whose
 *    password, code or token was left out of the recording is checked by a pattern that allows any, and
 *    so is one that carries the account's email or user name: another environment has another account.
 *  - The answer to a question of the page (`confirm`, `prompt`, `alert`, "Leave this page?") is
 *    written before the action that made the page ask (`page.once('dialog', …)`, #1257): a question
 *    holds the page, and Playwright answers one that nobody waits for with "no".
 *
 * Pure: no fs, no Electron, so the main process and tests share it.
 */

import { plainLetters } from '../utils/slug'
import { addressPattern, withheldValues, withoutAccounts } from './addresses'
import type { RecordedStep, RecordedTarget } from './types'

export interface JourneyAccount {
  /** The account's name in `.nexgile/browser.json` (`admin`) */
  account: string
  email?: string
  username?: string
}

export interface BuildJourneyTestInput {
  /** The name the user gave: the test's title and (as kebab case) the file's name */
  name: string
  steps: readonly RecordedStep[]
  /** The test accounts of the chat's `.nexgile/browser.json`, by their plain email or user name */
  accounts?: readonly JourneyAccount[]
  recordedAt?: Date
}

export interface JourneyTest {
  /** `sign-in.spec.ts` */
  fileName: string
  /** The whole file */
  file: string
  /** The `E2E_` variables it reads, in order of first use */
  variables: string[]
  /** Steps written */
  stepCount: number
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const OTP_FIELD = /otp|one.?time|verif|authenticat|2fa|mfa|totp|passcode|\bcode\b/i
const USERNAME_FIELD = /user|login|account|e-?mail|\bname\b/i

/** The journey's name as a file stem: lower-case words joined by `-`, at most 60 characters. */
export function normalizeJourneyName(raw: string): string | undefined {
  const kebab = plainLetters(raw)
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return kebab === '' ? undefined : kebab
}

/** The file a journey named `name` is saved as. */
export function journeyFileName(name: string): string {
  return `${normalizeJourneyName(name) ?? 'recorded-journey'}.spec.ts`
}

/** A name for a recording that starts on `url`: its path (`/visits/new` → `visits-new`), else `home`. */
export function defaultJourneyName(url: string | undefined): string {
  if (!url) return 'recorded journey'
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'recorded journey'
    const words = parsed.pathname.replace(/\.[a-z0-9]+$/i, '').split(/[^A-Za-z0-9]+/).filter(Boolean).join(' ')
    return words || 'home'
  } catch {
    return 'recorded journey'
  }
}

/** A string literal as Playwright's TypeScript generator writes one: single quotes. */
export function quote(text: string): string {
  const json = JSON.stringify(text)
  return `'${json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`
}

function segment(text: string): string {
  return text.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

/** The recorder's words for a role, as Playwright's `getByRole` role. */
const ARIA_ROLES: Record<string, string> = {
  'button': 'button',
  'link': 'link',
  'text box': 'textbox',
  'search box': 'searchbox',
  'checkbox': 'checkbox',
  'radio button': 'radio',
  'list': 'combobox',
  'tab': 'tab',
  'menu item': 'menuitem',
  'menuitem': 'menuitem',
  'option': 'option',
  'switch': 'switch',
  'slider': 'slider',
  'combobox': 'combobox',
  'combo box': 'combobox',
  'tree item': 'treeitem',
  'heading': 'heading',
}

/** The locator of a recorded target: by role and name, by label for a password field, else its selector. */
export function locatorOf(target: RecordedTarget): string {
  const name = target.name.trim()
  const role = ARIA_ROLES[target.role]
  if (role && name) return `page.getByRole(${quote(role)}, { name: ${quote(name)}, exact: true })`
  if (target.role === 'password field' && name) return `page.getByLabel(${quote(name)}, { exact: true })`
  if (target.selector) return `page.locator(${quote(target.selector)})`
  if (name) return `page.getByText(${quote(name)}, { exact: true })`
  return `page.locator('body')`
}

function originOf(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : undefined
  } catch {
    return undefined
  }
}

/** The address a recording started at (`http://localhost:5173`): what a rerun of its test needs as the base URL. */
export function recordedOrigin(steps: readonly RecordedStep[]): string | undefined {
  const start = steps.find((s): s is Extract<RecordedStep, { type: 'navigate' }> => s.type === 'navigate')
  return start ? originOf(start.url) : undefined
}

/** `url` relative to `origin` (`/login?next=1`), or the whole address on another origin. */
function addressFor(url: string, origin: string | undefined): string {
  try {
    const parsed = new URL(url)
    if (origin && parsed.origin === origin) return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/'
  } catch {
    // keep as is
  }
  return url
}

const TOTP_HELPER = `/** The authenticator code for a base32 key, now (RFC 6238: 30 seconds, 6 digits, SHA-1). */
function totp(key: string): string {
  const digits = key.replace(/[\\s=-]/g, '').toUpperCase()
  let bits = ''
  for (const c of digits) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')
  const secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const mac = createHmac('sha1', secret).update(counter).digest()
  const at = mac.readUInt8(mac.length - 1) & 15
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1000000).padStart(6, '0')
}`

/**
 * Which non-secret fills name an account: an email, or a user-name field's value, typed before a
 * secret field. Returns the account name per step index.
 */
function identities(steps: readonly RecordedStep[], accounts: readonly JourneyAccount[]): Map<number, { account: string; field: 'EMAIL' | 'USERNAME' }> {
  const out = new Map<number, { account: string; field: 'EMAIL' | 'USERNAME' }>()
  let pending: number | undefined
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!
    if (step.type === 'navigate' && pending !== undefined) pending = undefined
    if (step.type !== 'fill') continue
    if (step.secret) {
      if (pending !== undefined && !out.has(pending)) {
        const typed = (steps[pending] as Extract<RecordedStep, { type: 'fill' }>).value.trim()
        const known = accounts.find(a => a.email?.toLowerCase() === typed.toLowerCase() || a.username === typed)
        const isEmail = EMAIL.test(typed)
        const account = known ? segment(known.account) : (segment(isEmail ? typed.split('@')[0]! : typed).slice(0, 32).replace(/_+$/, '') || 'USER')
        out.set(pending, { account: /[A-Z]/.test(account) ? account : 'USER', field: isEmail ? 'EMAIL' : 'USERNAME' })
      }
      continue
    }
    const value = step.value.trim()
    const words = `${step.target.name} ${step.target.selector ?? ''}`
    if (value && (EMAIL.test(value) || USERNAME_FIELD.test(words))) pending = i
  }
  return out
}

type DialogStep = Extract<RecordedStep, { type: 'dialog' }>

/** What a test does with one question of the page: `dialog.accept('text')` or `dialog.dismiss()`. */
function dialogAnswer(step: DialogStep): string {
  if (!step.accept) return 'dialog.dismiss()'
  return step.kind === 'prompt' ? `dialog.accept(${quote(step.value ?? '')})` : 'dialog.accept()'
}

/**
 * The lines that answer the questions one action makes the page ask, in the order they were answered.
 * They stand before the action.
 */
function dialogLines(answers: readonly DialogStep[]): string[] {
  if (answers.length === 0) return []
  if (answers.length === 1) return [`page.once('dialog', dialog => ${dialogAnswer(answers[0]!)})`]
  return [`answerDialogs(page, [${answers.map(answer => `dialog => ${dialogAnswer(answer)}`).join(', ')}])`]
}

const DIALOGS_HELPER = `/** Answers the next questions the page asks (alert, confirm, prompt, leave page), one after the other. */
function answerDialogs(page: Page, answers: Array<(dialog: Dialog) => Promise<void>>): void {
  const next = (dialog: Dialog) => {
    const answer = answers.shift()
    if (answers.length === 0) page.off('dialog', next)
    void answer?.(dialog)
  }
  page.on('dialog', next)
}`

/** The test file for a recording. Never holds a value typed into a password field (none is recorded). */
export function buildJourneyTest(input: BuildJourneyTestInput): JourneyTest {
  const steps = input.steps
  const origin = recordedOrigin(steps)
  const named = identities(steps, input.accounts ?? [])
  const variables: string[] = []
  const noteVariable = (variable: string) => { if (!variables.includes(variable)) variables.push(variable) }
  /** The emails and user names that the test reads from `E2E_` variables, so far */
  const accountValues = new Set<string>()
  let lastAccount = 'USER'
  let needsTotp = false
  /** A line of the test, with the answers to the questions it makes the page ask. */
  const lines: Array<{ line?: string; answers: DialogStep[] }> = []
  const body = { push: (line: string) => { lines.push({ line, answers: [] }) } }
  /** The line of the last thing the test does to the page (not a check of where it is). */
  let action: { line?: string; answers: DialogStep[] } | undefined
  let previous: RecordedStep | undefined

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!
    switch (step.type) {
      case 'navigate': {
        const address = addressFor(step.url, origin)
        // Reached by acting on the page: check it arrived there; typed or first: go there
        // After "Leave this page?" only the recorder knows which it was (`caused`): the address may have been typed
        const leaving = previous?.type === 'dialog' && previous.kind === 'beforeunload'
        const byAction = step.caused === true || (!leaving && previous !== undefined && previous.type !== 'navigate')
        const withheld = step.withheld ?? []
        if (byAction) {
          const reached = withoutAccounts(address, accountValues)
          const any = [...withheld, ...reached.left]
          body.push(`await expect(page).toHaveURL(${any.length ? addressPattern(reached.address, any) : quote(address)})`)
        } else body.push(`${withheld.length ? `// Recorded without ${withheldValues(withheld)}: a password, code or token is never written here.\n  ` : ''}await page.goto(${quote(address)})`)
        if (!byAction) action = lines.at(-1)
        break
      }
      case 'dialog': {
        // Stay, with nothing done to the page before: a rerun has nothing to answer
        if (!action && step.kind === 'beforeunload' && !step.accept) break
        if (!action) {
          action = { answers: [] }
          lines.push(action)
        }
        action.answers.push(step)
        break
      }
      case 'click':
        body.push(`await ${locatorOf(step.target)}.click()`)
        break
      case 'fill': {
        const identity = named.get(i)
        if (identity) {
          lastAccount = identity.account
          accountValues.add(step.value.trim().toLowerCase())
          const variable = `E2E_${identity.account}_${identity.field}`
          noteVariable(variable)
          body.push(`await ${locatorOf(step.target)}.fill(process.env.${variable}!)`)
        } else if (step.secret) {
          const otp = OTP_FIELD.test(`${step.target.name} ${step.target.selector ?? ''}`)
          if (otp) {
            const variable = `E2E_${lastAccount}_OTP_KEY`
            noteVariable(variable)
            needsTotp = true
            body.push(`await ${locatorOf(step.target)}.fill(totp(process.env.${variable}!))`)
          } else {
            const variable = `E2E_${lastAccount}_PASSWORD`
            noteVariable(variable)
            body.push(`await ${locatorOf(step.target)}.fill(process.env.${variable}!)`)
          }
        } else {
          body.push(`await ${locatorOf(step.target)}.fill(${quote(step.value)})`)
        }
        break
      }
      case 'select':
        body.push(`await ${locatorOf(step.target)}.selectOption(${quote(step.value)})`)
        break
      case 'check':
        body.push(`await ${locatorOf(step.target)}.${step.checked ? 'check' : 'uncheck'}()`)
        break
      case 'key':
        body.push(step.target ? `await ${locatorOf(step.target)}.press(${quote(step.key)})` : `await page.keyboard.press(${quote(step.key)})`)
        break
    }
    if (step.type !== 'navigate' && step.type !== 'dialog') action = lines.at(-1)
    previous = step
  }
  const written = lines.flatMap(entry => [...dialogLines(entry.answers), ...(entry.line === undefined ? [] : [entry.line])])
  const needsDialogs = lines.some(entry => entry.answers.length > 1)

  const title = input.name.replace(/\s+/g, ' ').trim() || 'recorded journey'
  const date = (input.recordedAt ?? new Date()).toISOString().slice(0, 10)
  const header = [
    `// Recorded in the Nexgile OpenCode browser on ${date}. Rerun it with run_journeys: each environment`,
    '// of .nexgile/browser.json gives its address as baseURL and its test accounts as E2E_ variables.',
    ...(variables.length ? [`// Reads: ${variables.join(', ')}. Never write a password or code into this file.`] : []),
  ]
  const file = [
    ...(needsTotp ? ["import { createHmac } from 'node:crypto'"] : []),
    needsDialogs ? "import { test, expect, type Dialog, type Page } from '@playwright/test'" : "import { test, expect } from '@playwright/test'",
    '',
    ...header,
    '',
    ...(needsTotp ? [TOTP_HELPER, ''] : []),
    ...(needsDialogs ? [DIALOGS_HELPER, ''] : []),
    `test(${quote(title)}, async ({ page }) => {`,
    ...written.map(line => `  ${line}`),
    '})',
    '',
  ].join('\n')
  return { fileName: journeyFileName(title), file, variables, stepCount: lines.reduce((count, entry) => count + entry.answers.length + (entry.line === undefined ? 0 : 1), 0) }
}
