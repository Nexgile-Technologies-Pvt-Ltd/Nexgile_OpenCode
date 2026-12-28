/** The line over the message box that says whether the chat knows the specs of its repository (CWK-1): the words of each state, and who gets a button. */
import { afterEach, describe, expect, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { NO_COWORK_SPECS, type CoworkSpecs } from '@nexgile/shared/specs/cowork-specs'
import { installAppHost, resetAppHostForTests } from '@/host'
import type { WorkspaceAccess } from '@/host/types'
import { CoworkSpecsLine } from '../CoworkSpecsLine'

setupI18n()
const SHOP = { id: '0b7b1f9e-5f0c-4f0e-9a53-2f1f6f3f0a01', key: 'SHOP', name: 'Storefront <checkout>', path: '/o/acme/specs/SHOP', repositories: ['acme/shop'] }
const BILL = { ...SHOP, id: '0b7b1f9e-5f0c-4f0e-9a53-2f1f6f3f0a02', key: 'BILL', name: 'Zones and billing' }

function line(told: Partial<CoworkSpecs>, workspaceAccess: WorkspaceAccess = 'owner'): string {
  const specs: CoworkSpecs = { ...NO_COWORK_SPECS, ...told }
  resetAppHostForTests()
  installAppHost({
    capabilities: { kind: 'web', isMethodAvailable: () => true },
    workspaceAccess,
    minRoleOf: (channel: string) => cloudChannel(channel)?.minRole,
  } as unknown as Parameters<typeof installAppHost>[0])
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}><CoworkSpecsLine specs={specs} workspaceId="ws" onSwitch={async () => {}} /></I18nextProvider>)
}

describe('the line about the specs of a chat', () => {
  afterEach(() => resetAppHostForTests())

  test('names the project, and says how many there are besides', () => {
    expect(line({ state: 'on', projects: [SHOP] })).toContain('Knows the specs of Storefront &lt;checkout&gt;<')
    expect(line({ state: 'on', projects: [SHOP, BILL] })).toContain('Knows the specs of Storefront &lt;checkout&gt; and 1 more<')
    expect(line({ state: 'on', projects: [SHOP, BILL, { ...BILL, id: 'x' }] })).toContain('and 2 more<')
  })

  test('its menu opens for everybody', () => {
    for (const access of ['owner', 'editor', 'viewer'] as const) {
      expect(line({ state: 'on', projects: [SHOP] }, access)).toContain('data-cowork-specs-menu')
    }
  })

  test('nothing to know, and what is no business of this chat, show no line', () => {
    expect(line({ state: 'none', projects: [] })).toBe('')
    expect(line({ state: 'off', projects: [] })).toBe('')
    expect(line({ state: 'off', offBy: 'organisation', projects: [] })).toBe('')
  })

  test('switched off for the workspace: its owner switches it on there', () => {
    const off: Partial<CoworkSpecs> = { state: 'off', offBy: 'workspace', projects: [] }
    expect(line(off)).toContain('The specs are switched off for this workspace')
    expect(line(off, 'owner')).toContain('Switch on</button>')
    for (const access of ['editor', 'viewer'] as const) {
      expect(line(off, access)).toContain('switched off for this workspace')
      expect(line(off, access)).not.toContain('<button')
    }
  })

  test('without an answer it says that the specs are not there, and offers nothing', () => {
    const html = line({ state: 'unreachable', projects: [] })
    expect(html).toContain('The specs cannot be reached just now')
    expect(html).not.toContain('<button')
  })

  test('on a computer whose folder belongs to a project: one press, or not now', () => {
    const html = line({ state: 'offer', projects: [SHOP] })
    expect(html).toContain('This folder has specs: Storefront &lt;checkout&gt;')
    expect(html).toContain('Use them here</button>')
    expect(html).toContain('Not now</button>')
  })
})
