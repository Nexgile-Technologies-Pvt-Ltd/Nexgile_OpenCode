/**
 * #1728: a link in a document's text is an address of its repository, not of this site. Pressed, it opens what the links route
 * says it leads to (the code on its host, the other document's page), or says why there is nothing: never "Page not found".
 */
import { describe, expect, test } from 'bun:test'
import type { DocumentLink } from '@nexgile/platform-client'
import { i18n, render } from '../../__tests__/fixtures'
import { leadOf, pressLink, type LinkPlaces } from '../link-opening'
import { backlinkPath, LinkAddress } from '../LinksPanel'

const link = (over: Partial<DocumentLink>): DocumentLink => ({
  id: 'l', kind: 'code', href: '../../src/a.ts', targetPath: 'src/a.ts', targetDocumentId: null, lineFrom: null, lineTo: null, status: 'ok', checkedCommitSha: 'a'.repeat(40), checkedAt: null, ...over,
})
const PAGE = 'https://github.com/acme/web/blob/aaaa/src/a.ts'
const LINKS = [
  link({ url: PAGE }),
  link({ href: '../../src/gone.ts', status: 'missing' }),
  link({ href: '../../src/new.ts', status: 'unchecked', url: 'https://github.com/acme/web/blob/main/src/new.ts' }),
  link({ href: '../../src/unsure.ts', status: 'unchecked' }),
  link({ href: '../../../x.ts', status: 'outside_repo', targetPath: null }),
  link({ href: '#[[file:acme/api//a.ts]]', status: 'unchecked', repository: { name: 'acme/api', id: null } }),
  link({ href: 'design-api.md#the-rules', kind: 'document', document: { kind: 'system_design', name: 'api', specSlug: null } }),
  link({ href: '../specs/login/design.md', kind: 'document', document: { kind: 'design', name: null, specSlug: 'login' } }),
  link({ href: '../specs/secret/design.md', kind: 'document', targetPath: null, closed: true }),
  link({ href: 'https://example.com/x', kind: 'external', targetPath: null }),
]
const places: LinkPlaces = { linkOf: (href) => LINKS.find((l) => l.href === href), pathOf: (d) => backlinkPath('acme', 'NEX', d), unknown: 'specs.editor.link.unread' }

describe('where a link leads', () => {
  test('code on its host, another document on its page with its heading, everything else as the browser reads it', () => {
    expect(leadOf('../../src/a.ts', places)).toEqual({ to: 'site', url: PAGE })
    expect(leadOf('../../src/new.ts', places)).toEqual({ to: 'site', url: 'https://github.com/acme/web/blob/main/src/new.ts' })
    expect(leadOf('design-api.md#the-rules', places)).toEqual({ to: 'page', path: `${backlinkPath('acme', 'NEX', { kind: 'system_design', name: 'api', specSlug: null })}#the-rules` })
    expect(leadOf('../specs/login/design.md', places)).toEqual({ to: 'page', path: backlinkPath('acme', 'NEX', { kind: 'design', name: null, specSlug: 'login' })! })
    for (const href of ['https://example.com/x', 'mailto:a@b.test', '#rules', '', '/o/acme/specs/NEX/items/NEX-1', '/api/v1/orgs/x/attachments/y']) expect(leadOf(href, places)).toEqual({ to: 'address' })
  })

  test("a guest's page of a document opens as a page of the app, with its heading, whether or not a list of links is there (QAL-2)", () => {
    const own = '/shared/acme/01a2273d-97a2-7000-9e62-000000000003'
    for (const path of ['/shared/acme', own, `${own}#limits`, `${own}?thread=1`]) expect(leadOf(path, { ...places, linkOf: () => undefined })).toEqual({ to: 'page', path })
    for (const path of ['/shared', '/shared/acme/a/b', '//shared/acme/a', '../shared/acme']) expect(leadOf(path, { ...places, linkOf: () => undefined }).to).toBe('nowhere')
  })

  test('nowhere: why, in a sentence that there is', () => {
    const nowhere = (href: string, more: Partial<LinkPlaces> = {}) => {
      const lead = leadOf(href, { ...places, ...more })
      if (lead.to !== 'nowhere') throw new Error(`${href} leads to ${lead.to}`)
      expect(i18n.exists(lead.key)).toBe(true)
      return lead.key.replace('specs.editor.link.', '')
    }
    expect(nowhere('../../src/gone.ts')).toBe('missing')
    expect(nowhere('../../src/unsure.ts')).toBe('unchecked')
    expect(nowhere('../../../x.ts')).toBe('outside')
    expect(nowhere('../api-a.ts', { linkOf: () => LINKS[5] })).toBe('notConnected')
    // SGN-7: a document outside the reader's part is not named
    expect(nowhere('../specs/secret/design.md')).toBe('closed')
    expect(nowhere('../../src/just-written.ts')).toBe('unread')
    expect(nowhere('/src/rooted.ts', { unknown: 'specs.editor.link.onlyHere' })).toBe('onlyHere')
    expect(nowhere('../../src/a.ts', { code: { release: null, gone: 'all' } })).toBe('releaseNotFound')
    expect(nowhere('design-api.md#the-rules', { pathOf: () => null })).toBe('missing')
  })
})

describe('a press on a link', () => {
  /** An `<a href>` of the text; `chip`: one beside it, in a part that is not edited. */
  const target = (href: string | null, chip = false) => ({
    closest: (selector: string) => (selector === 'a[href], [data-code-ref]' && href !== null ? { closest: () => (chip ? {} : null), getAttribute: (name: string) => (name === (href.startsWith('#[[') ? 'data-code-ref' : 'href') ? href : null) } : null),
  })
  const press = (href: string | null, how: { editable?: boolean; chip?: boolean; button?: number; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}, more: { places: LinkPlaces } = { places }) => {
    const did: string[] = []
    const { editable = false, chip, ...event } = how
    const handled = pressLink(
      { target: target(href, chip) as unknown as EventTarget, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: () => did.push('kept'), ...event },
      { ...more, editable, say: (key) => did.push(`says ${key}`), open: (address) => did.push(`opens ${address}`), navigate: (path) => did.push(`goes to ${path}`) },
    )
    return handled ? did : null
  }
  const API = '/o/acme/specs/NEX/design/api#the-rules'

  test('read only: a press opens it, code in a new tab and a document in this one, or in a new one when asked', () => {
    expect(press('../../src/a.ts')).toEqual(['kept', `opens ${PAGE}`])
    expect(press('design-api.md#the-rules')).toEqual(['kept', `goes to ${API}`])
    for (const how of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) expect(press('design-api.md#the-rules', how)).toEqual(['kept', `opens ${API}`])
    expect(press('../../src/gone.ts')).toEqual(['kept', 'says specs.editor.link.missing'])
    // the browser does the rest by itself: another site, a heading, the menu of the right button, a chip beside a link
    expect([press('https://example.com/x'), press('#rules'), press('../../src/a.ts', { button: 2 }), press('/o/acme', { chip: true }), press(null)]).toEqual([null, null, null, null, null])
  })

  test('DGN-3: a reference to code opens as a link does, while it is edited with Ctrl', () => {
    const known = { places: { ...places, linkOf: (href: string) => (href === '#[[file:src/a.ts]]' ? LINKS[0] : places.linkOf(href)) } }
    const pressed = (href: string, how: Parameters<typeof press>[1] = {}) => press(href, how, known)
    expect(pressed('#[[file:src/a.ts]]')).toEqual(['kept', `opens ${PAGE}`])
    expect(pressed('#[[file:acme/api//a.ts]]')).toEqual(['kept', 'says specs.editor.link.notConnected'])
    expect(pressed('#[[file:src/just-written.ts]]')).toEqual(['kept', 'says specs.editor.link.unread'])
    expect(pressed('#[[file:src/a.ts]]', { editable: true })).toBeNull()
    expect(pressed('#[[file:src/a.ts]]', { editable: true, ctrlKey: true })).toEqual(['kept', `opens ${PAGE}`])
  })

  test('while it is edited a press puts the caret there; with Ctrl or Cmd it opens in a new tab, an address too', () => {
    expect([press('../../src/a.ts', { editable: true }), press('../../src/a.ts', { editable: true, button: 1 }), press('https://example.com/x', { editable: true, shiftKey: true })]).toEqual([null, null, null])
    expect(press('../../src/a.ts', { editable: true, ctrlKey: true })).toEqual(['kept', `opens ${PAGE}`])
    expect(press('design-api.md#the-rules', { editable: true, metaKey: true })).toEqual(['kept', `opens ${API}`])
    expect(press('https://example.com/x', { editable: true, ctrlKey: true })).toEqual(['kept', 'opens https://example.com/x'])
    expect(press('../../src/just-written.ts', { editable: true, ctrlKey: true })).toEqual(['kept', 'says specs.editor.link.unread'])
    // never what an address must not do
    expect(press('javascript:alert(1)', { editable: true, ctrlKey: true })).toBeNull()
  })
})

describe('the Links tab', () => {
  const shown = (l: DocumentLink) => render(<LinkAddress link={l} pathOf={places.pathOf} />)
  test('code that was found opens on its host and a document on its page; the rest is text', () => {
    expect(shown(LINKS[0]!)).toContain(`href="${PAGE}" target="_blank"`)
    expect(shown(LINKS[6]!)).toContain('href="/o/acme/specs/NEX/design/api"')
    for (const l of [LINKS[1]!, LINKS[3]!, LINKS[4]!]) expect(shown(l)).not.toContain('<a')
    expect(render(<LinkAddress link={LINKS[6]!} />)).not.toContain('<a')
  })
})
