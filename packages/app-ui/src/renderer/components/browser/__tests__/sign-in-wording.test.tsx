/**
 * WEB-08 step 4: in the web app a kept sign-in lives in the workspace (RUN-18's credential store on the runner, shared
 * by every member's browser sessions there), not in the person's keychain. The sign-in bar's hints and Settings >
 * Browser > Saved sign-ins say so in the web host, and keep the desktop's keychain wording everywhere else. No i18n
 * instance is loaded here, so `t` answers with the key, which is what these tests read.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { BrowserProjectFileInfo } from '@nexgile/shared/config/browser-project-file'
import type { BrowserSignInInfo } from '@nexgile/shared/protocol'
import { installAppHost, resetAppHostForTests } from '../../../host'
import { createConsoleLogger } from '../../../host/console'
import { createTestHost } from '../../../host/test'
import type { HostKind } from '../../../host/types'
import { BrowserProjectFileCard, BrowserSavedSignInsSection, BrowserTestAccountsSection } from '../../../pages/settings/BrowserProjectSettings'
import { BrowserSignInBar } from '../BrowserSignInBar'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
const originalConsoleError = console.error
const originalConsoleWarn = console.warn

function install(kind: HostKind, mayShare?: boolean) {
  const host = createTestHost({ logger: quiet })
  g.window = { electronAPI: host.api }
  installAppHost({ ...host, capabilities: { ...host.capabilities, kind }, ...(mayShare !== undefined && { browserSignIns: { useMayShare: () => mayShare, Question: () => null } }) })
}

function render(element: React.ReactElement): string {
  // A server render warns about the i18n instance no test loads: kept out of the output
  console.error = () => {}
  console.warn = () => {}
  return renderToStaticMarkup(element)
}

const DAY = 86_400_000
const OFFER: BrowserSignInInfo = { environment: 'staging', kind: 'staging', session: 'main', offer: true }
const REPLACE: BrowserSignInInfo = { ...OFFER, saved: { savedAt: 1_000, expiresAt: 1_000 + 30 * DAY } }
const SAVED: BrowserSignInInfo = { ...REPLACE, offer: false }
const noAction = async () => {}
const ACCOUNT = { name: 'admin', fields: [{ field: 'password', fillName: 'STAGING_ADMIN_PASSWORD', ref: 'secret:staging-admin', source: 'secret' }] }
const FILE = { exists: true, state: 'trusted', errors: [], warnings: [], sites: [], block: [], groups: [], commands: [], environments: [{ name: 'staging', kind: 'staging', sites: [], accounts: [ACCOUNT], siteSignIn: false }] } as unknown as BrowserProjectFileInfo
const project = { workspaceId: 'w1', info: null, error: null, reload: async () => {}, run: async () => {}, place: undefined, choose: () => {} }

beforeEach(() => resetAppHostForTests())
afterEach(() => {
  resetAppHostForTests()
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('where a kept sign-in lives, as the sign-in bar and Settings say it', () => {
  test('web app: the offer, the replace offer, Forget and Settings say the workspace, for every member', () => {
    install('web')
    const offer = render(<BrowserSignInBar signIn={OFFER} onAction={noAction} />)
    expect(offer).toContain('data-browser-sign-in="offer"')
    expect(offer).toContain('cloud.browser.signInOfferHint')
    expect(offer).not.toContain('browser.signIn.offerHint')

    const replace = render(<BrowserSignInBar signIn={REPLACE} onAction={noAction} />)
    expect(replace).toContain('cloud.browser.signInOfferReplaceHint')
    expect(replace).not.toContain('browser.signIn.offerReplaceHint')

    const saved = render(<BrowserSignInBar signIn={SAVED} onAction={noAction} />)
    expect(saved).toContain('data-browser-sign-in="saved"')
    expect(saved).toContain('title="cloud.browser.signInForgetHint"')

    const settings = render(<BrowserSavedSignInsSection project={project} />)
    expect(settings).toContain('cloud.browser.signInsDescription')
    expect(settings).not.toContain('settings.browser.signIns.description')

    const accounts = render(<BrowserTestAccountsSection project={{ ...project, info: FILE }} />)
    expect(accounts).toContain('cloud.browser.testAccountSecret')
    expect(accounts).not.toContain('settings.browser.testAccounts.source.secret')
    expect(accounts).toContain('settings.browser.testAccounts.set')
  })

  test('for the whole organisation (SHW-9): offered to whoever may share, for an environment that may be shared, and nowhere on a computer', () => {
    const shares = (signIn: BrowserSignInInfo) => render(<BrowserSignInBar signIn={signIn} onAction={noAction} />).includes('cloud.browser.signInForAll')
    install('web', true)
    for (const signIn of [OFFER, REPLACE, SAVED]) expect([shares(signIn), shares({ ...signIn, mayShare: true })]).toEqual([false, true])
    resetAppHostForTests()
    install('web', false)
    for (const signIn of [OFFER, SAVED]) expect(shares({ ...signIn, mayShare: true })).toBe(false)
    resetAppHostForTests()
    install('desktop')
    for (const signIn of [OFFER, SAVED]) expect(shares({ ...signIn, mayShare: true })).toBe(false)
  })

  test('a browser that opened it with the sign-in of the organisation says so, and what somebody keeps in the workspace goes first', () => {
    install('web', true)
    const forAll = { savedAt: 1_000, endsAt: 1_000 + 7 * DAY }
    const opened: BrowserSignInInfo = { ...OFFER, offer: false, mayShare: true, forAll }
    const bar = render(<BrowserSignInBar signIn={opened} onAction={noAction} />)
    expect(bar).toContain('data-browser-sign-in="for-all"')
    expect(bar).toContain('cloud.browser.signInOfAll')
    expect(bar).toContain('browser.signIn.keptUntil')
    // nothing to press: it is ended in the settings of the organisation
    expect(bar).not.toContain('<button')
    const own = render(<BrowserSignInBar signIn={{ ...opened, forAll: { ...forAll, endsAt: null } }} onAction={noAction} />)
    expect(own).toContain('cloud.browser.signInOwnOfAll')
    expect(own).not.toContain('browser.signIn.keptUntil')
    expect(render(<BrowserSignInBar signIn={{ ...SAVED, forAll }} onAction={noAction} />)).toContain('data-browser-sign-in="saved"')
    expect(render(<BrowserSignInBar signIn={{ ...opened, offer: true }} onAction={noAction} />)).toContain('data-browser-sign-in="offer"')
  })

  test('web app: a name with a slash is refused in its row, before a password is asked for (#1233); the desktop keeps it', () => {
    const slash = { name: 'admin', fields: [{ ...ACCOUNT.fields[0], ref: 'secret:staging/admin' }] }
    const file = { ...FILE, environments: [{ ...FILE.environments[0], accounts: [slash] }] } as unknown as BrowserProjectFileInfo
    install('web')
    const web = render(<BrowserTestAccountsSection project={{ ...project, info: file }} />)
    expect(web).toContain('cloud.browser.testAccountKeyRefused')
    expect(web).not.toContain('settings.browser.testAccounts.set')
    resetAppHostForTests()
    install('desktop')
    const desktop = render(<BrowserTestAccountsSection project={{ ...project, info: file }} />)
    expect(desktop).toContain('settings.browser.testAccounts.source.secret')
    expect(desktop).toContain('settings.browser.testAccounts.set')
  })

  test('a workspace of several repositories: the card asks which one, and the sections above name it (#1280)', () => {
    install('web')
    const several = { ...FILE, place: 'acme/web', places: [{ id: 'acme/api', state: 'untrusted' }, { id: 'acme/web', state: 'trusted' }] } as unknown as BrowserProjectFileInfo
    expect(render(<BrowserProjectFileCard project={{ ...project, info: several }} />)).toContain('settings.browser.sites.repositoryHint')
    for (const Section of [BrowserTestAccountsSection, BrowserSavedSignInsSection]) {
      expect(render(<Section project={{ ...project, info: several }} />)).toContain('settings.browser.shownPlace')
      expect(render(<Section project={{ ...project, info: FILE }} />)).not.toContain('settings.browser.shownPlace')
    }
    expect(render(<BrowserProjectFileCard project={{ ...project, info: FILE }} />)).not.toContain('settings.browser.sites.repositoryHint')
  })

  for (const kind of ['desktop', 'test'] as const) {
    test(`${kind} host: the keychain wording stays`, () => {
      install(kind)
      const offer = render(<BrowserSignInBar signIn={OFFER} onAction={noAction} />)
      expect(offer).toContain('browser.signIn.offerHint')
      expect(offer).not.toContain('cloud.browser.')
      expect(render(<BrowserSignInBar signIn={REPLACE} onAction={noAction} />)).toContain('browser.signIn.offerReplaceHint')
      expect(render(<BrowserSignInBar signIn={SAVED} onAction={noAction} />)).toContain('title="browser.signIn.forgetHint"')
      const settings = render(<BrowserSavedSignInsSection project={project} />)
      expect(settings).toContain('settings.browser.signIns.description')
      expect(render(<BrowserTestAccountsSection project={{ ...project, info: FILE }} />)).toContain('settings.browser.testAccounts.source.secret')
      expect(settings).not.toContain('cloud.browser.')
    })
  }
})
