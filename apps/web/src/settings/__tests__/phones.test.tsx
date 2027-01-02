/** MCH-8: the licence of the Android tools on the page of the workspaces, as it is drawn. Pressing is in `apps/web/e2e/phone.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { ANDROID_LICENCE } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { OrgPhonesView, type OrgPhonesViewProps } from '../OrgPhonesPanel'

const ACCEPTED = { accepted: { at: '2026-12-31T10:00:00.000Z', by: '<b>Zoë</b> محمد 🙂' } }
const view = (over: Partial<OrgPhonesViewProps> = {}) =>
  render(createElement(OrgPhonesView, { stored: { accepted: null }, canEdit: true, busy: false, saved: null, problem: null, closed: [], onSet: () => undefined, onAllow: () => undefined, ...over }))
const said = (markup: string) => textOf(markup).replace(/\s+/g, ' ')

describe('the licence of the Android tools', () => {
  test('nobody has accepted it: an owner or admin reads the text at Google and says so first', () => {
    const markup = view()
    expect(markup).toContain(`href="${ANDROID_LICENCE.url}"`)
    expect(markup).toMatch(/<a[^>]*target="_blank"[^>]*rel="noreferrer"/)
    expect(said(markup)).toContain('Read the licence of Jan 16, 2019')
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-org-phones-accept=""/)
    expect(markup).not.toContain('data-org-phones-withdraw')
  })
  test('the others read that nobody has', () => {
    const markup = view({ canEdit: false })
    expect(markup).not.toMatch(/<input|<button/)
    expect(said(markup)).toContain('Nobody has accepted the licence yet. An owner or admin can do it here.')
  })
  test('accepted: who and when, as the name was typed, and the way back for those who may', () => {
    const markup = view({ stored: ACCEPTED, saved: 'accepted' })
    expect(markup).toContain('&lt;b&gt;Zoë&lt;/b&gt; محمد 🙂')
    expect(markup).toContain('data-org-phones-withdraw')
    expect(markup).not.toContain('<input')
    expect(said(markup)).toContain('Workspaces that run now can start a phone within a minute.')
    expect(view({ stored: ACCEPTED, canEdit: false })).not.toContain('<button')
    expect(said(view({ stored: { accepted: { ...ACCEPTED.accepted, by: null } } }))).toContain('by somebody who has left the organisation.')
  })
  test('it says where phones run, and that there is no Mac of ours', () => {
    const text = said(view({ canEdit: false }))
    expect(text).toContain('Linux with KVM')
    expect(text).toContain('Nexgile has none')
  })
  test("Google's hosts that workspaces may not reach yet are said once the licence is accepted, with a button for those who may", () => {
    const closed = ['dl.google.com', 'maven.google.com']
    const markup = view({ stored: ACCEPTED, closed, saved: 'accepted' })
    expect(said(markup)).toContain('Workspaces may not reach dl.google.com and maven.google.com yet.')
    expect(markup).toContain('data-org-phones-allow')
    // a phone cannot start within a minute then
    expect(said(markup)).not.toContain('within a minute')
    const others = view({ stored: ACCEPTED, closed, canEdit: false })
    expect(others).not.toContain('<button')
    expect(said(others)).toContain('Only owners and admins can change this list.')
    expect(view({ closed })).not.toContain('data-org-phones-closed')
    expect(said(view({ stored: ACCEPTED, saved: 'hosts' }))).toContain('Each workspace may reach them when it next starts.')
  })
  test('while it is saved nothing can be pressed', () => {
    expect(view({ busy: true })).toMatch(/<input[^>]*disabled=""/)
    expect(view({ busy: true, stored: ACCEPTED })).toMatch(/<button[^>]*disabled=""[^>]*data-org-phones-withdraw=""/)
  })
})
