/**
 * What a gated page shows before the platform answered for its flag, and after (OPS-16, STU-1): a flag that is on by
 * default shows its page at once, one that is off by default says that it loads and never flashes the page.
 */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { FlagGate } from '../FlagGate'
import { flagsStore } from '../flags'
import { HandedOrg } from '../OrgRoute'
import { IDS } from './fake-fetch'

setupI18n()

const shown = (flag: FlagKey, offByDefault: boolean) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}><FlagGate flag={flag} offByDefault={offByDefault}><p>The page</p></FlagGate></I18nextProvider>,
)

/** What the store of the tab says while `run` renders. */
function withStore<T>(answer: { isOn: boolean; offByDefault: 'wait' | 'on' | 'off' }, run: () => T): T {
  const before = { isOn: flagsStore.isOn, readOffByDefault: flagsStore.readOffByDefault }
  flagsStore.isOn = () => answer.isOn
  flagsStore.readOffByDefault = () => answer.offByDefault
  try {
    return run()
  } finally {
    Object.assign(flagsStore, before)
  }
}

describe('a page behind a flag', () => {
  test('before the first answer: the page of a flag that is on by default, "loading" for one that is off by default', () => {
    expect(shown('specs.enabled', false)).toBe('<p>The page</p>')
    const waiting = shown('studio.enabled', true)
    expect(waiting).toContain(en['web.shell.loading'])
    expect(waiting).not.toContain('The page')
  })

  test('after it: the page, or the sentence that the feature is off', () => {
    withStore({ isOn: false, offByDefault: 'on' }, () => {
      expect(shown('studio.enabled', true)).toBe('<p>The page</p>')
      expect(shown('specs.enabled', false)).toContain('data-feature-flag="specs.enabled"')
    })
    withStore({ isOn: true, offByDefault: 'off' }, () => {
      const off = shown('studio.enabled', true)
      expect(off).toContain('data-feature-flag="studio.enabled"')
      expect(off).not.toContain('The page')
      expect(shown('specs.enabled', false)).toBe('<p>The page</p>')
    })
  })

  test('a new part of Studio leads to the page where the organisation turns it on, and nothing else does', () => {
    const inOrg = (flag: FlagKey) => withStore({ isOn: true, offByDefault: 'off' }, () => renderToStaticMarkup(
      <I18nextProvider i18n={i18n}><HandedOrg handover={{ orgId: IDS.acme, slug: 'acme dev', orgName: 'Acme', step: 'git' } as never}><FlagGate flag={flag} offByDefault><p>The page</p></FlagGate></HandedOrg></I18nextProvider>,
    ))
    const off = inOrg('studio.gaps.cnx')
    expect(off).toContain(en['web.flags.disabled'])
    expect(off).toContain(en['web.flags.newPart'])
    expect(off).toContain('href="/o/acme%20dev/settings/new-parts"')
    for (const flag of ['studio.enabled', 'studio.given_projects'] as const) expect(inOrg(flag)).not.toContain('new-parts')
    expect(withStore({ isOn: true, offByDefault: 'off' }, () => shown('studio.gaps.cnx', true))).not.toContain('new-parts')
  })
})
