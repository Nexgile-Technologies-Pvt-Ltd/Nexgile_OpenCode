/**
 * ACC-1: the product switch in the shell's header (`ProductNav.tsx`) and the last product used (`product-area.ts`).
 *
 * - `productAreaOf`: Agents for the Agents home and everything under it (New workspace, a workspace, its creation
 *   tab), Specs for every Specs page, Studio for every Studio page (STU-1), none for settings or pages outside an organisation.
 * - `productNavTarget`: the switch shows only signed in, on a page of an organisation the person belongs to.
 * - `ProductLinks`, rendered on the server with the real English strings: the current link per product with
 *   `aria-current="page"`, Specs hidden when the flag's answer says off, Studio unless it says on, the slug encoded in the links.
 * - The flag's own rule that the switch relies on: Specs shows while the organisation's flags are not read yet.
 * - The stored last product: per person and organisation, written only when it changes, and a storage that throws.
 * - `rootPathFor`: the flags are read first only when Specs is stored and the organisation's answer is missing.
 * The header in the three browsers, axe, the keyboard and 360 px: apps/web/e2e/specs/specs-projects.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { FlagsStore } from '../flags'
import { lastAreaKey, lastAreaOf, orgHomePathFor, orgSlugOfPath, productAreaOf, rememberArea, rootPathFor } from '../product-area'
import { ProductLinks, productNavTarget } from '../ProductNav'
import type { SessionSnapshot, ShellSession } from '../session'

setupI18n()

const words = en as Record<string, string>
const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'owner@acme.test', emailVerified: true, displayName: 'Owner' }
const OTHER_USER = '00000000-0000-4000-8000-000000000002'
const ACME = { orgId: '00000000-0000-4000-8000-0000000000a1', slug: 'acme-dev', name: 'Acme Dev', role: 'owner' as const }
const BETA = { orgId: '00000000-0000-4000-8000-0000000000b2', slug: 'beta', name: 'Beta', role: 'editor' as const }
const SESSION: ShellSession = { user: USER, memberships: [ACME, BETA], currentOrgId: ACME.orgId }
const SIGNED_IN: SessionSnapshot = { state: 'signed-in', session: SESSION }

function render(props: Parameters<typeof ProductLinks>[0]): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ProductLinks {...props} />
    </I18nextProvider>,
  )
}

/** The links of the markup: product, address, whether current, text. */
function links(html: string): { area: string; href: string; current: boolean; text: string }[] {
  return [...html.matchAll(/<a ([^>]*)>.*?<span>([^<]*)<\/span><\/a>/g)].map(([, attrs, text]) => ({
    area: /data-product-link="([^"]*)"/.exec(attrs!)?.[1] ?? '',
    href: /href="([^"]*)"/.exec(attrs!)?.[1] ?? '',
    current: /aria-current="page"/.test(attrs!),
    text: text!,
  }))
}

class MemoryStorage {
  readonly values = new Map<string, string>()
  writes = 0
  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.writes += 1
    this.values.set(key, value)
  }
}

describe('productAreaOf', () => {
  test('Agents for the Agents home and every page under it, Specs for every Specs page', () => {
    for (const path of ['/o/acme-dev/agents', '/o/acme-dev/agents/new', '/o/acme-dev/agents/w/0190a9b2-0000-7000-8000-00000000000a', '/o/acme-dev/agents/w/0190a9b2-0000-7000-8000-00000000000a/creation']) {
      expect(productAreaOf(path), path).toBe('agents')
    }
    for (const path of ['/o/acme-dev/specs', '/o/acme-dev/specs/p/NC', '/o/acme-dev/specs/p/NC/s/dark-mode/design', '/o/a%20b/specs']) {
      expect(productAreaOf(path), path).toBe('specs')
    }
  })
  test('Studio for every Studio page, also in an organisation whose short name is an area', () => {
    for (const path of ['/o/acme-dev/studio', '/o/acme-dev/studio/', '/o/acme-dev/studio/p/orders', '/o/studio/studio', '/o/specs/studio']) expect(productAreaOf(path), path).toBe('studio')
    expect([productAreaOf('/o/studio/agents'), productAreaOf('/o/studio/specs/p/NC'), productAreaOf('/o/studio/settings/general'), productAreaOf('/o/studio')]).toEqual(['agents', 'specs', null, null])
    expect(orgSlugOfPath('/o/studio/studio')).toBe('studio')
  })
  test('neither for settings, the account, the inbox, sign-in and look-alike addresses', () => {
    for (const path of ['/o/acme-dev/settings/general', '/o/acme-dev', '/account', '/inbox', '/sign-in', '/', '/o/acme-dev/agentsx', '/o/acme-dev/specsx', '/o/acme-dev/studios', '/studio', '/x/o/acme-dev/specs']) {
      expect(productAreaOf(path), path).toBeNull()
    }
  })
  test('orgSlugOfPath decodes the slug, and refuses one that does not decode', () => {
    expect(orgSlugOfPath('/o/acme-dev/agents')).toBe('acme-dev')
    expect(orgSlugOfPath('/o/a%20b/specs')).toBe('a b')
    expect(orgSlugOfPath('/o/%E0%A4%A/agents')).toBeNull()
    expect(orgSlugOfPath('/account')).toBeNull()
  })
})

describe('productNavTarget: where the switch shows', () => {
  test('on a page of an organisation the person belongs to, with the page\'s product', () => {
    expect(productNavTarget('/o/acme-dev/agents', SIGNED_IN)).toEqual({ org: ACME, userId: USER.id, area: 'agents' })
    expect(productNavTarget('/o/beta/specs/p/NC', SIGNED_IN)).toEqual({ org: BETA, userId: USER.id, area: 'specs' })
    // the page's organisation, not the session's current one
    expect(productNavTarget('/o/beta/agents', SIGNED_IN)?.org).toEqual(BETA)
    // settings: the switch shows, neither link is current
    expect(productNavTarget('/o/acme-dev/settings/members', SIGNED_IN)).toEqual({ org: ACME, userId: USER.id, area: null })
  })
  test('no link outside /o/…, signed out, still loading, or in an organisation that is not the person\'s', () => {
    for (const path of ['/', '/account', '/inbox', '/orgs/new', '/welcome', '/sign-in', '/legal/terms']) expect(productNavTarget(path, SIGNED_IN), path).toBeNull()
    expect(productNavTarget('/o/globex-dev/agents', SIGNED_IN)).toBeNull()
    expect(productNavTarget('/o/acme-dev/agents', { state: 'signed-out' })).toBeNull()
    expect(productNavTarget('/o/acme-dev/agents', { state: 'loading' })).toBeNull()
    expect(productNavTarget('/o/acme-dev/agents', { state: 'idle' })).toBeNull()
  })
})

describe('ProductLinks', () => {
  test('Agents current on an Agents page; Specs current on a Specs page; neither on settings', () => {
    expect(links(render({ slug: 'acme-dev', current: 'agents', specsOn: true }))).toEqual([
      { area: 'agents', href: '/o/acme-dev/agents/open', current: true, text: words['web.shell.products.agents']! },
      { area: 'specs', href: '/o/acme-dev/specs', current: false, text: words['web.shell.products.specs']! },
    ])
    expect(links(render({ slug: 'acme-dev', current: 'specs', specsOn: true })).map(l => [l.area, l.current])).toEqual([['agents', false], ['specs', true]])
    expect(links(render({ slug: 'acme-dev', current: null, specsOn: true })).map(l => l.current)).toEqual([false, false])
  })
  test('a navigation landmark named Products', () => {
    expect(render({ slug: 'acme-dev', current: 'agents', specsOn: true })).toContain(`<nav aria-label="${words['web.shell.products.label']}"`)
  })
  test('Specs hidden when the flag says off; Agents stays', () => {
    expect(links(render({ slug: 'acme-dev', current: 'agents', specsOn: false })).map(l => l.area)).toEqual(['agents'])
  })
  test('Studio third, only when its flag is on', () => {
    expect(links(render({ slug: 'studio', current: 'studio', specsOn: true, studioOn: true }))).toEqual([
      { area: 'agents', href: '/o/studio/agents/open', current: false, text: words['web.shell.products.agents']! },
      { area: 'specs', href: '/o/studio/specs', current: false, text: words['web.shell.products.specs']! },
      { area: 'studio', href: '/o/studio/studio', current: true, text: 'Studio' },
    ])
    expect(links(render({ slug: 'acme-dev', current: 'agents', specsOn: false, studioOn: true })).map(l => l.area)).toEqual(['agents', 'studio'])
    for (const studioOn of [false, undefined]) expect(links(render({ slug: 'acme-dev', current: 'studio', specsOn: true, ...(studioOn === undefined ? {} : { studioOn }) })).map(l => l.area)).toEqual(['agents', 'specs'])
  })
  test('the slug is encoded in the links', () => {
    expect(links(render({ slug: 'a b', current: null, specsOn: true })).map(l => l.href)).toEqual(['/o/a%20b/agents/open', '/o/a%20b/specs'])
  })
  test('the flag reads on while the organisation\'s flags load, and off only once the platform says so', async () => {
    let answer: Record<string, boolean> = {}
    let release: () => void = () => {}
    const store = new FlagsStore({
      client: { call: (async () => {
        await new Promise<void>((resolve) => { release = resolve })
        return { flags: answer }
      }) as never },
      setInterval: () => 0,
      clearInterval: () => {},
    })
    expect(store.isOn(ACME.orgId, 'specs.enabled')).toBe(true)
    answer = { 'specs.enabled': false }
    const loading = store.load(ACME.orgId)
    expect(store.isOn(ACME.orgId, 'specs.enabled')).toBe(true)
    release()
    await loading
    expect(store.isOn(ACME.orgId, 'specs.enabled')).toBe(false)
  })
})

describe('the last product used', () => {
  test('kept per person and organisation, written only when it changes', () => {
    const storage = new MemoryStorage()
    expect(lastAreaOf(USER.id, ACME.orgId, storage)).toBeNull()
    rememberArea(USER.id, ACME.orgId, 'specs', storage)
    rememberArea(USER.id, ACME.orgId, 'specs', storage)
    expect(storage.writes).toBe(1)
    expect(storage.values.get(lastAreaKey(USER.id, ACME.orgId))).toBe('specs')
    expect(lastAreaKey(USER.id, ACME.orgId)).toBe(`nexgile.lastArea.${USER.id}.${ACME.orgId}`)
    expect(lastAreaOf(USER.id, ACME.orgId, storage)).toBe('specs')
    // another organisation, another person: nothing
    expect(lastAreaOf(USER.id, BETA.orgId, storage)).toBeNull()
    expect(lastAreaOf(OTHER_USER, ACME.orgId, storage)).toBeNull()
    rememberArea(USER.id, ACME.orgId, 'agents', storage)
    expect(lastAreaOf(USER.id, ACME.orgId, storage)).toBe('agents')
    rememberArea(USER.id, ACME.orgId, 'studio', storage)
    expect(lastAreaOf(USER.id, ACME.orgId, storage)).toBe('studio')
  })
  test('a value that is not a product, missing storage, and storage that throws read as none', () => {
    const storage = new MemoryStorage()
    storage.values.set(lastAreaKey(USER.id, ACME.orgId), 'settings')
    expect(lastAreaOf(USER.id, ACME.orgId, storage)).toBeNull()
    expect(lastAreaOf(USER.id, ACME.orgId, null)).toBeNull()
    const refusing = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('QuotaExceededError') } }
    expect(lastAreaOf(USER.id, ACME.orgId, refusing)).toBeNull()
    expect(() => rememberArea(USER.id, ACME.orgId, 'specs', refusing)).not.toThrow()
    expect(() => rememberArea(USER.id, ACME.orgId, 'specs', null)).not.toThrow()
  })
})

describe('orgHomePathFor: where /o/<slug> goes', () => {
  const flags = (isOn: boolean) => ({ hasAnswer: () => true, load: async () => {}, isOn: () => isOn, isSetOn: () => isOn }) as unknown as FlagsStore

  test('the product last used in that organisation, whichever organisation the session is in; Agents when none is known or Specs is off', async () => {
    const area = (of: 'agents' | 'specs' | 'studio' | null, isOn = true) => orgHomePathFor(USER.id, BETA, { lastArea: (_user, orgId) => (orgId === BETA.orgId ? of : 'specs'), flags: flags(isOn) })
    expect(await area('specs')).toBe('/o/beta/specs')
    expect(await area('agents')).toBe('/o/beta/agents/open')
    expect(await area(null)).toBe('/o/beta/agents/open')
    expect(await area('specs', false)).toBe('/o/beta/agents/open')
    expect([await area('studio'), await area('studio', false)]).toEqual(['/o/beta/studio', '/o/beta/agents/open'])
  })
})

describe('rootPathFor: where / goes', () => {
  function fakeFlags(initial: Record<string, Record<string, boolean>> = {}, onLoad: Record<string, Record<string, boolean>> = {}) {
    const values = new Map(Object.entries(initial))
    const loads: string[] = []
    return {
      loads,
      hasAnswer: (scope: string) => values.has(scope),
      load: async (scope: string) => {
        loads.push(scope)
        if (onLoad[scope]) values.set(scope, onLoad[scope]!)
      },
      isOn: (scope: string, key: string) => values.get(scope)?.[key] !== false,
      isSetOn: (scope: string, key: string) => values.get(scope)?.[key] === true,
    }
  }

  test('Specs stored: reads the organisation\'s flags first, then Specs while on and Agents while off', async () => {
    const on = fakeFlags({}, { [ACME.orgId]: { 'specs.enabled': true } })
    expect(await rootPathFor(SESSION, { lastArea: () => 'specs', flags: on })).toBe('/o/acme-dev/specs')
    expect(on.loads).toEqual([ACME.orgId])
    const off = fakeFlags({}, { [ACME.orgId]: { 'specs.enabled': false } })
    expect(await rootPathFor(SESSION, { lastArea: () => 'specs', flags: off })).toBe('/o/acme-dev/agents/open')
  })
  test('Studio stored (STU-1): back to it while its flag is on; Agents when it is off now or the answer does not name it; Studio when the flags cannot be read', async () => {
    const to = async (answer: Record<string, boolean> | null) => {
      const flags = fakeFlags({}, answer ? { [ACME.orgId]: answer } : {})
      const path = await rootPathFor(SESSION, { lastArea: () => 'studio', flags })
      expect(flags.loads).toEqual([ACME.orgId])
      return path
    }
    expect(await to({ 'studio.enabled': true })).toBe('/o/acme-dev/studio')
    expect(await to({ 'studio.enabled': false, 'specs.enabled': true })).toBe('/o/acme-dev/agents/open')
    expect(await to({ 'specs.enabled': true })).toBe('/o/acme-dev/agents/open')
    expect(await to(null)).toBe('/o/acme-dev/studio')
    // on for another organisation only
    expect(await rootPathFor(SESSION, { lastArea: () => 'studio', flags: fakeFlags({ [ACME.orgId]: {}, [BETA.orgId]: { 'studio.enabled': true } }) })).toBe('/o/acme-dev/agents/open')
  })
  test('somebody without an organisation who is a guest of one (SGN-2.2) goes to what it shared with them; a member never asks; no answer goes on to /welcome', async () => {
    const nobody: ShellSession = { user: USER, memberships: [], currentOrgId: null }
    let asked = 0
    const guests = (items: Array<{ orgId: string; slug: string; name: string }>, status: 'ready' | 'error' = 'ready') => ({
      load: async () => {
        asked++
        return status === 'ready' ? { status, items } : { status, items, error: new Error('offline') }
      },
    })
    expect(await rootPathFor(nobody, { guests: guests([BETA, ACME]) })).toBe('/shared/beta')
    expect(await rootPathFor(nobody, { guests: guests([]) })).toBe('/welcome')
    expect(await rootPathFor(nobody, { guests: guests([], 'error') })).toBe('/welcome')
    expect(asked).toBe(3)
    expect(await rootPathFor(SESSION, { lastArea: () => null, flags: fakeFlags(), guests: guests([BETA]) })).toBe('/o/acme-dev/agents/open')
    expect(asked).toBe(3)
  })
  test('a failed read of the flags counts as on', async () => {
    const failed = fakeFlags()
    expect(await rootPathFor(SESSION, { lastArea: () => 'specs', flags: failed })).toBe('/o/acme-dev/specs')
  })
  test('flags already read, Agents stored or nothing stored: no request', async () => {
    const known = fakeFlags({ [ACME.orgId]: { 'specs.enabled': true } })
    expect(await rootPathFor(SESSION, { lastArea: () => 'specs', flags: known })).toBe('/o/acme-dev/specs')
    const none = fakeFlags()
    expect(await rootPathFor(SESSION, { lastArea: () => 'agents', flags: none })).toBe('/o/acme-dev/agents/open')
    expect(await rootPathFor(SESSION, { lastArea: () => null, flags: none })).toBe('/o/acme-dev/agents/open')
    expect([...known.loads, ...none.loads]).toEqual([])
  })
  test('the stored product is read for the person and the home organisation; none: /welcome', async () => {
    const asked: string[] = []
    await rootPathFor(SESSION, { lastArea: (userId, orgId) => { asked.push(`${userId} ${orgId}`); return null }, flags: fakeFlags() })
    expect(asked).toEqual([`${USER.id} ${ACME.orgId}`])
    expect(await rootPathFor({ ...SESSION, memberships: [], currentOrgId: null }, { lastArea: () => 'specs', flags: fakeFlags() })).toBe('/welcome')
  })
})
