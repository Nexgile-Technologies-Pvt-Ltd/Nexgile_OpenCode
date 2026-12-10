/**
 * A browser for runs against a real cloud (local staging, `bun run cloud:dev`): the app's openUrl runs it in place of
 * the person's browser while `NEXGILE_E2E=1` and `NEXGILE_E2E_BROWSER` names it (packages/shared/src/utils/open-url.ts).
 *
 * For each URL it starts Chromium (Node, with the proxy settings of the environment), signs the person in through the
 * staging sign-in (the development identity provider signs in `loginHint` at once), accepts the legal documents the
 * web app asks for, opens the URL, presses Allow when the consent page shows, and waits until the tab reaches the
 * app's loopback callback. Each URL is appended to a log. Nothing here holds a password or a token.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface StagingBrowser {
  env: { NEXGILE_E2E_BROWSER: string }
  openedLog: string
}

export function stagingBrowser(home: string, email: string): StagingBrowser {
  const dir = join(home, 'staging-browser')
  mkdirSync(dir, { recursive: true })
  const openedLog = join(dir, 'opened-urls.log')
  const consent = join(dir, 'consent.cjs')
  writeFileSync(consent, CONSENT_SCRIPT)
  const script = join(dir, 'browser.ts')
  writeFileSync(script, [
    "import { appendFileSync } from 'node:fs'",
    "import { spawnSync } from 'node:child_process'",
    'const url = process.argv[2] ?? ""',
    `appendFileSync(${JSON.stringify(openedLog)}, url + '\\n')`,
    `const r = spawnSync('node', [${JSON.stringify(consent)}, url, ${JSON.stringify(email)}], { env: { ...process.env, NODE_USE_ENV_PROXY: '1' }, encoding: 'utf8', timeout: 120000 })`,
    `appendFileSync(${JSON.stringify(openedLog)}, '# exit ' + r.status + ' ' + (r.stdout ?? '').trim() + ' ' + (r.stderr ?? '').trim().slice(0, 500) + '\\n')`,
    '',
  ].join('\n'))
  return { env: { NEXGILE_E2E_BROWSER: script }, openedLog }
}

const CONSENT_SCRIPT = String.raw`
const { chromium } = require('playwright')
const [url, email] = process.argv.slice(2)
;(async () => {
  const web = new URL(url).origin
  const browser = await chromium.launch()
  try {
    const page = await (await browser.newContext()).newPage()
    await page.goto(web + '/api/v1/auth/sign-in?loginHint=' + encodeURIComponent(email) + '&returnTo=%2F')
    for (let i = 0; i < 40; i++) {
      const me = await page.request.get(web + '/api/v1/me', { failOnStatusCode: false })
      if (me.status() === 200) break
      if (me.status() === 403) {
        const req = await (await page.request.get(web + '/api/v1/legal/required')).json()
        if (req.required.length) await page.request.post(web + '/api/v1/legal/accept', { headers: { origin: web, 'x-csrf-token': req.csrfToken }, data: req.required.map((d) => ({ document: d.document, version: d.version })) })
      }
      await page.waitForTimeout(250)
    }
    const callback = (u) => { const at = new URL(u); return at.origin !== web && (at.hostname === '127.0.0.1' || at.hostname === 'localhost') }
    const reached = page.waitForURL(callback, { timeout: 60000, waitUntil: 'commit' })
    await page.goto(url, { waitUntil: 'commit' }).catch(() => {})
    const allow = page.locator('[data-oauth-allow]')
    await Promise.race([reached, allow.waitFor({ timeout: 30000 }).then(() => allow.click())]).catch(() => {})
    await reached
    console.log('callback reached')
  } finally {
    await browser.close()
  }
})().catch((e) => { console.error(String(e && e.message || e)); process.exit(1) })
`
