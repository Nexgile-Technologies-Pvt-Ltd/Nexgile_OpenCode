/**
 * ACC-1: the links of the shell's header (`ProductNav.tsx`) and where `/` goes (`product-area.ts`).
 *
 * - `productAreaOf`: Home for the first page of an organisation, Agents for the Agents home and everything under it (New workspace, a workspace, its creation
 *   tab), Specs for every Specs page, Studio for every Studio page (STU-1), none for settings or pages outside an organisation.
 * - The company map (GRF-1) for its page, and its link only when its flag says on.
 * - `productNavTarget`: the switch shows only signed in, on a page of an organisation the person belongs to.
 * - `ProductLinks`, rendered on the server with the real English strings: the current link per product with
 *   `aria-current="page"`, Specs hidden when the flag's answer says off, Studio unless it says on, the slug encoded in the links.
 * - The flag's own rule that the switch relies on: Specs shows while the organisation's flags are not read yet.
 * - `rootPathFor`: the first page of the person's organisation, or what is shared with somebody who has none.
 * The header in the three browsers, axe, the keyboard and 360 px: apps/web/e2e/specs/specs-projects.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { FlagsStore } from '../flags'
import { orgSlugOfPath, productAreaOf, rootPathFor } from '../product-area'
import { ProductLinks, productNavTarget } from '../ProductNav'
import type { SessionSnapshot, ShellSession } from '../session'

setupI18n()

const words = en as Record<string, string>
const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'owner@acme.test', emailVerified: true, displayName: 'Owner' }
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

describe('an organisation that uses no AI', () => {
  test('has no Cowork in its menu; whoever is there for the files of a workspace sees where they are', () => {
    const areas = (current: 'specs' | 'agents' | null, aiOn: boolean) => links(render({ slug: 'acme-dev', current, specsOn: true, aiOn, screens: {} })).map(link => link.area)
    expect(areas('specs', false)).toEqual(['home', 'specs'])
    expect(areas('agents', false)).toEqual(['home', 'agents', 'specs'])
    expect(areas('specs', true)).toEqual(['home', 'agents', 'specs'])
  })
})

describe('productAreaOf', () => {
  test('Home for the first page, Agents for the Agents home and every page under it, Specs for every Specs page', () => {
    for (const path of ['/o/acme-dev/home', '/o/acme-dev/home/', '/o/home/home']) expect(productAreaOf(path), path).toBe('home')
    for (const path of ['/o/acme-dev/agents', '/o/acme-dev/agents/open', '/o/acme-dev/agents/new', '/o/acme-dev/agents/w/0190a9b2-0000-7000-8000-00000000000a', '/o/acme-dev/agents/w/0190a9b2-0000-7000-8000-00000000000a/creation']) {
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
  test('the map for its page and every tab of it, also in an organisation whose short name is map', () => {
    for (const path of ['/o/acme-dev/map', '/o/acme-dev/map/graph', '/o/map/map']) expect(productAreaOf(path), path).toBe('map')
    expect([productAreaOf('/o/map/specs'), productAreaOf('/o/map'), productAreaOf('/o/acme-dev/maps')]).toEqual(['specs', null, null])
  })
  test('neither for settings, the account, the inbox, sign-in and look-alike addresses', () => {
    for (const path of ['/o/acme-dev/settings/general', '/o/acme-dev', '/account', '/inbox', '/sign-in', '/', '/o/acme-dev/agentsx', '/o/acme-dev/specsx', '/o/acme-dev/studios', '/o/acme-dev/homes', '/o/home', '/studio', '/x/o/acme-dev/specs']) {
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
  test('Home first; the page\'s own link is current, and none on settings', () => {
    expect(links(render({ slug: 'acme-dev', current: 'agents', specsOn: true }))).toEqual([
      { area: 'home', href: '/o/acme-dev/home', current: false, text: words['web.shell.products.home']! },
      { area: 'agents', href: '/o/acme-dev/agents/open', current: true, text: words['web.shell.products.agents']! },
      { area: 'specs', href: '/o/acme-dev/specs', current: false, text: words['web.shell.products.specs']! },
    ])
    expect(links(render({ slug: 'acme-dev', current: 'specs', specsOn: true })).map(l => [l.area, l.current])).toEqual([['home', false], ['agents', false], ['specs', true]])
    expect(links(render({ slug: 'acme-dev', current: 'home', specsOn: true })).map(l => [l.area, l.current])).toEqual([['home', true], ['agents', false], ['specs', false]])
    expect(links(render({ slug: 'acme-dev', current: null, specsOn: true })).map(l => l.current)).toEqual([false, false, false])
  })
  test('a navigation landmark named Products', () => {
    expect(render({ slug: 'acme-dev', current: 'agents', specsOn: true })).toContain(`<nav aria-label="${words['web.shell.products.label']}"`)
  })
  test('Specs hidden when the flag says off; Home and Agents stay', () => {
    expect(links(render({ slug: 'acme-dev', current: 'agents', specsOn: false })).map(l => l.area)).toEqual(['home', 'agents'])
  })
  test('Studio last, only when its flag is on', () => {
    expect(links(render({ slug: 'studio', current: 'studio', specsOn: true, studioOn: true }))).toEqual([
      { area: 'home', href: '/o/studio/home', current: false, text: words['web.shell.products.home']! },
      { area: 'agents', href: '/o/studio/agents/open', current: false, text: words['web.shell.products.agents']! },
      { area: 'specs', href: '/o/studio/specs', current: false, text: words['web.shell.products.specs']! },
      { area: 'studio', href: '/o/studio/studio', current: true, text: 'Studio' },
    ])
    expect(links(render({ slug: 'acme-dev', current: 'agents', specsOn: false, studioOn: true })).map(l => l.area)).toEqual(['home', 'agents', 'studio'])
    for (const studioOn of [false, undefined]) expect(links(render({ slug: 'acme-dev', current: 'studio', specsOn: true, ...(studioOn === undefined ? {} : { studioOn }) })).map(l => l.area)).toEqual(['home', 'agents', 'specs'])
  })
  test('Map after Studio, only when its flag is on', () => {
    expect(links(render({ slug: 'acme-dev', current: 'map', specsOn: true, studioOn: true, mapOn: true })).at(-1)).toEqual({ area: 'map', href: '/o/acme-dev/map', current: true, text: 'Map' })
    for (const mapOn of [false, undefined]) expect(links(render({ slug: 'acme-dev', current: 'map', specsOn: true, studioOn: true, ...(mapOn === undefined ? {} : { mapOn }) })).map(l => l.area)).toEqual(['home', 'agents', 'specs', 'studio'])
  })
  test('the slug is encoded in the links', () => {
    expect(links(render({ slug: 'a b', current: null, specsOn: true })).map(l => l.href)).toEqual(['/o/a%20b/home', '/o/a%20b/agents/open', '/o/a%20b/specs'])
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

describe('rootPathFor: where / goes', () => {
  const NOBODY: ShellSession = { user: USER, memberships: [], currentOrgId: null }

  test('a member goes to the first page of their organisation, and nobody is asked for what is shared with them', async () => {
    let asked = 0
    expect(await rootPathFor(SESSION, { load: async () => { asked++; return { status: 'ready', items: [BETA] } } })).toBe('/o/acme-dev/home')
    expect(asked).toBe(0)
  })
  test('somebody without an organisation who is a guest of one (SGN-2.2) goes to what it shared with them; no answer goes on to /welcome', async () => {
    const guests = (items: Array<{ orgId: string; slug: string; name: string }>, status: 'ready' | 'error' = 'ready') => ({
      load: async () => (status === 'ready' ? { status, items } : { status, items, error: new Error('offline') }),
    })
    expect(await rootPathFor(NOBODY, guests([BETA, ACME]))).toBe('/shared/beta')
    expect(await rootPathFor(NOBODY, guests([]))).toBe('/welcome')
    expect(await rootPathFor(NOBODY, guests([], 'error'))).toBe('/welcome')
  })
})
