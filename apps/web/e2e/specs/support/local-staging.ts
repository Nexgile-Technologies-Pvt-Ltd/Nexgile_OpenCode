#!/usr/bin/env bun
/**
 * Local staging for the Phase 4 journey (SPC-18, issue #580 rule 1): the staging path of the journey against the local
 * stack, until OPS-03's staging and its test people exist. It stands in for what staging provides:
 *
 * - **The test people.** OPS-03's `scripts/deploy/staging-sign-in.ts` signs the `NEXGILE_STAGING_TEST_USERS` entries
 *   `specs-asha`, `specs-ben`, `specs-chen` and `specs-vik` in and writes one Playwright storage state per person.
 *   Here the same four (and `specs-outsider`, a person of no organisation of the journey) are seeded on the local stack
 *   by signing them in through the development provider's page, as a new person signs in, and their storage states are
 *   written in the same format (`<out>/<part of the email before @>.json`, mode 0600, the web origin's cookies only).
 * - **The fake model.** OPS-08's staging fake model with `infra/load/fake-llm/scripts/phase4.json`, served here by the
 *   same code (`startLoadModel`) with that script answering every model id, behind the stack's model front: the front
 *   is what runner containers may reach, and it forwards only `scripted-<8 hex>` ids to a loopback server.
 *
 * It writes `<out>/phase4.env` (the variables the journey reads; emails and URLs only, no secret) and keeps serving the
 * model until it is stopped (Ctrl-C), when it takes the model off the front.
 *
 *   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --web=dist --detach
 *   bun apps/web/e2e/specs/support/local-staging.ts --out /tmp/phase4-staging &
 *   set -a; . /tmp/phase4-staging/phase4.env; set +a
 *   NEXGILE_DEV_RUNNERS=provider bun run test:e2e:web -- --project=chromium --grep @phase4
 *
 * Development and test only: it refuses to run unless the web app is on this machine.
 */
import { chromium, type Browser } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { DEFAULT_SCRIPT, loadScripts, startLoadModel } from '../../../../../infra/load/fake-llm/model.ts'
import { waitForSignedIn } from '../../support/people.ts'
import { stack } from '../../support/stack.ts'
import { stagingStatePath, type StoredCookie } from '../../support/staging-state.ts'
import { PHASE4_STAGING_NAMES, type Phase4People } from './phase4-staging.ts'

export const LOCAL_STAGING_USAGE = 'Usage: bun apps/web/e2e/specs/support/local-staging.ts --out <dir> [--domain <domain>]'
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
export const OUTSIDER_NAME = 'specs-outsider'

export interface LocalStagingArgs {
  out: string
  domain: string
}

export class LocalStagingUsageError extends Error {}

export function parseLocalStagingArgs(argv: readonly string[]): LocalStagingArgs {
  let out: string | undefined
  let domain = 'specs.test'
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    const value = argv[i + 1]
    if (flag !== '--out' && flag !== '--domain') throw new LocalStagingUsageError(`unknown option ${flag.slice(0, 40)}`)
    if (value === undefined) throw new LocalStagingUsageError(`${flag} needs a value`)
    i++
    if (flag === '--out') out = isAbsolute(value) ? value : resolve(value)
    else domain = value
  }
  if (!out) throw new LocalStagingUsageError('--out <dir> is required')
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) throw new LocalStagingUsageError(`--domain ${domain.slice(0, 80)} is not a domain name`)
  return { out, domain }
}

/** The journey's people on local staging: `specs-asha@<domain>` … and the outsider. */
export function localStagingPeople(domain: string): Phase4People {
  return {
    asha: `${PHASE4_STAGING_NAMES.asha}@${domain}`,
    ben: `${PHASE4_STAGING_NAMES.ben}@${domain}`,
    chen: `${PHASE4_STAGING_NAMES.chen}@${domain}`,
    vik: `${PHASE4_STAGING_NAMES.vik}@${domain}`,
    outsider: `${OUTSIDER_NAME}@${domain}`,
  }
}

/** A shell line `NAME='value'` (single quotes, a quote inside closed and reopened). */
export function envLine(name: string, value: string): string {
  return `${name}='${value.replaceAll("'", "'\\''")}'`
}

/** The cookies of the web origin only (nothing of the provider's origin), as `readStagingCookies` reads them. */
export function webOriginCookies(cookies: readonly StoredCookie[], web: string): StoredCookie[] {
  const host = new URL(web).hostname
  return cookies.filter(c => c.domain.replace(/^\./, '') === host)
}

/** Signs `email` in through the development provider's page (creating the person on first sign-in); its cookies. */
async function signIn(browser: Browser, email: string): Promise<StoredCookie[]> {
  const context = await browser.newContext({ baseURL: stack.web })
  try {
    const page = await context.newPage()
    const provider = new URL(stack.oidc).origin
    const web = new URL(stack.web).origin
    await page.goto('/api/v1/auth/sign-in?returnTo=%2F')
    await page.waitForURL(url => url.origin === provider, { timeout: 15_000 })
    await page.waitForLoadState('load')
    await page.getByLabel('Someone else:').fill(email)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(url => url.origin === web, { timeout: 15_000 })
    // a person signed in for the first time accepts the legal documents first (OPS-14)
    await waitForSignedIn(page.request, email)
    return webOriginCookies((await context.storageState()).cookies as StoredCookie[], stack.web)
  } finally {
    await context.close()
  }
}

async function main(): Promise<void> {
  const args = parseLocalStagingArgs(process.argv.slice(2))
  if (!LOOPBACK.has(new URL(stack.web).hostname)) throw new LocalStagingUsageError(`the web app is at ${stack.web}: local staging runs against the local stack only`)
  const people = localStagingPeople(args.domain)
  mkdirSync(args.out, { recursive: true, mode: 0o700 })
  chmodSync(args.out, 0o700)

  const browser = await chromium.launch()
  try {
    for (const email of Object.values(people) as string[]) {
      const cookies = await signIn(browser, email)
      if (cookies.length === 0) throw new Error(`signing ${email} in left no cookie of ${stack.web}`)
      const file = stagingStatePath(args.out, email)
      writeFileSync(file, JSON.stringify({ cookies, origins: [] }, null, 2), { mode: 0o600 })
      console.log(`[local-staging] ${email}: storage state ${file}`)
    }
  } finally {
    await browser.close()
  }

  // OPS-08's model with phase4.json answering every model id
  const scripts = loadScripts()
  const phase4 = scripts.get('phase4')
  if (!phase4) throw new Error('infra/load/fake-llm/scripts has no phase4.json')
  scripts.set(DEFAULT_SCRIPT, phase4)
  const model = startLoadModel({ scripts, turnSeconds: [0, 0], port: 0, host: '127.0.0.1' })
  const modelId = `scripted-${(() => { for (;;) { const hex = randomBytes(4).toString('hex'); if (/[a-f]/.test(hex)) return hex } })()}`
  const registered = await fetch(`${stack.fakeLlm}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: modelId, baseUrl: model.baseUrl }) })
  if (!registered.ok) {
    await model.close()
    throw new Error(`the stack's model front refused the fake model (${registered.status}): ${(await registered.text()).slice(0, 300)}`)
  }
  const stop = async () => {
    await fetch(`${stack.fakeLlm}/_dev/upstreams/${modelId}`, { method: 'DELETE' }).catch(() => {})
    await model.close()
    console.log(`[local-staging] stopped; ${model.served.length} model requests served`)
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())

  const envFile = join(args.out, 'phase4.env')
  writeFileSync(envFile, [
    envLine('E2E_STORAGE_STATE_DIR', args.out),
    envLine('E2E_PHASE4_PEOPLE', JSON.stringify(people)),
    envLine('E2E_PHASE4_MODEL_URL', stack.fakeLlmForRunner),
    envLine('E2E_PHASE4_MODEL_ID', modelId),
    '',
  ].join('\n'), { mode: 0o600 })
  console.log(`[local-staging] OPS-08's fake model (phase4.json) at ${model.baseUrl}, as ${modelId} behind ${stack.fakeLlmForRunner}`)
  console.log(`[local-staging] ready: ${envFile}`)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof LocalStagingUsageError ? `${error.message}\n${LOCAL_STAGING_USAGE}` : error)
    process.exit(error instanceof LocalStagingUsageError ? 2 : 1)
  })
}
