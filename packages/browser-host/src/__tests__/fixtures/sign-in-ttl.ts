/**
 * sign-ins.test.ts runs this as its own `bun` process with NEXGILE_CONFIG_DIR set (storage reads its folder
 * at import): a sign-in saved on staging at day 0 through the credential store, then a new browser on day 29
 * and one at 30 days and a millisecond. Prints `save {...}`, `day29 <cookies added>` and `day30 <cookies added>`.
 *
 *   bun sign-in-ttl.ts <work folder>
 */
import type { BrowserContext, Cookie } from 'playwright-core'
import { parseBrowserProjectFile } from '@nexgile/shared/config/browser-project-file'
import { BROWSER_SIGN_IN_TTL_MS } from '@nexgile/shared/config/browser-credentials'
import { SignIns } from '../../sign-ins'
import { SILENT_LOG } from '../../log'

const STAGING = 'https://staging.example.com'
const folder = process.argv[2]!
const FILE = { environments: { staging: { kind: 'staging', url: STAGING, accounts: { admin: { email: 'admin@example.com', password: 'secret:staging-admin' } } } } }
const day0 = Date.UTC(2026, 0, 1)
let clock = day0
const contexts = new Map<string, BrowserContext>()
const fake = (cookies: Cookie[]) => {
  const added: Cookie[] = []
  const context = { addCookies: async (c: Cookie[]) => { added.push(...c) }, addInitScript: async () => {}, storageState: async () => ({ cookies, origins: [] }) }
  return { added, context: context as unknown as BrowserContext }
}
const signIns = new SignIns({
  now: () => clock,
  log: SILENT_LOG,
  checkDelayMs: 0,
  project: () => ({ folder, parsed: parseBrowserProjectFile(JSON.stringify(FILE)), approved: true }),
  changed: () => {},
  noteStep: () => {},
  showsPasswordField: async () => false,
  context: b => contexts.get(b.id) ?? null,
  refusal: () => undefined,
})
const at = (id: string, url: string) => ({ id, browserSession: 'main', url })
contexts.set('b1', fake([{ name: 'sid', value: 'stg-session', domain: 'staging.example.com', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }]).context)
signIns.pageCommitted(at('b1', `${STAGING}/login`))
signIns.noteTypedPassword(at('b1', `${STAGING}/login`))
signIns.pageCommitted(at('b1', `${STAGING}/home`))
await new Promise(resolve => setTimeout(resolve, 30))
console.log('save', JSON.stringify(await signIns.action(at('b1', `${STAGING}/home`), 'save')))
const tryAt = async (id: string, when: number) => {
  clock = when
  const f = fake([])
  contexts.set(id, f.context)
  await signIns.prepareNavigation(at(id, 'about:blank'), `${STAGING}/home`)
  return f.added.length
}
console.log('day29', await tryAt('b2', day0 + 29 * 24 * 3600 * 1000))
console.log('day30', await tryAt('b3', day0 + BROWSER_SIGN_IN_TTL_MS + 1))
