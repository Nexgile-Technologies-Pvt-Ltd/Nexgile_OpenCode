/**
 * #1147: "Roles from groups" of the single sign-on settings, rendered on the server (no effects run), as ai-connection-last-error.test.tsx does:
 * a line per group, what is wrong with one only after the owner tried to save, the groups of the last test to add, and what it says when the
 * provider sent none or left them out. The rules are in sso-page.test.ts; the page with a server behind it in apps/web/e2e/sso.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import type { SsoProvider } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { GroupRoles } from '../pages/GroupRoles'
import { groupsOfBoth, withGroup, type GroupsDraft } from '../pages/sso-model'

// As ai-settings-roles.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const tested = (groups: string[] | null | undefined): SsoProvider['lastTest'] => ({ at: '2026-12-26T00:00:00.000Z', outcome: 'succeeded', reason: null, attributes: {}, ...(groups === undefined ? {} : { groups }) })

function render(draft: Partial<GroupsDraft>, lastTest: SsoProvider['lastTest'] = null, tried = false, directory: string[] | null = null): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <GroupRoles draft={{ rows: [], attribute: '', ...draft }} lastTest={lastTest} directory={directory} tried={tried} onChange={() => {}} />
    </I18nextProvider>,
  )
}
const count = (html: string, what: string) => html.split(what).length - 1

describe('roles from groups', () => {
  test('without a table: what it does and how to begin, and nothing about a test', () => {
    const html = render({})
    expect(html).toContain(i18n.t('web.sso.groups.title'))
    expect(html).toContain('data-sso-group-add')
    expect(count(html, 'data-sso-group=')).toBe(0)
    expect(html).not.toContain('role="alert"')
  })

  test('a line per group, its name as text, its role chosen, and each control named after its group', () => {
    const html = render({ rows: [{ group: '<b>boss</b>', role: 'admin' }, { group: 'بناء', role: 'viewer' }] })
    expect(count(html, 'data-sso-group=')).toBe(2)
    expect(html).not.toContain('<b>boss')
    expect(html).toContain('value="admin" selected')
    expect(html).toContain('aria-label="Remove بناء"')
    expect(html).toContain('aria-label="Role for بناء"')
  })

  test('a line without a group, or with one that is there already, is marked once the owner tried to save', () => {
    const rows = [{ group: 'a', role: 'admin' as const }, { group: '', role: 'viewer' as const }, { group: 'a', role: 'viewer' as const }]
    expect(render({ rows })).not.toContain('aria-invalid')
    const html = render({ rows }, null, true)
    expect(count(html, 'aria-invalid="true"')).toBe(2)
    expect(html).toContain(i18n.t('web.sso.groups.fault.missing'))
    expect(html).toContain(i18n.t('web.sso.groups.fault.twice'))
  })

  test('the groups of the last test without a line are offered', () => {
    const html = render({ rows: [{ group: 'a', role: 'admin' }] }, tested(['a', 'b ☎']))
    expect(html).toContain('data-sso-groups-offered')
    expect(html).toContain('<bdi class="truncate">b ☎</bdi>')
    expect(html).not.toContain('<bdi class="truncate">a</bdi>')
  })

  test('the groups of the connected directory are offered beside them, each once, and it says that roles follow at once', () => {
    const html = render({ rows: [{ group: 'a', role: 'admin' }] }, tested(['b']), false, ['a', 'b', 'c'])
    expect(html.match(/<bdi class="truncate">.<\/bdi>/g)).toEqual(['<bdi class="truncate">b</bdi>', '<bdi class="truncate">c</bdi>'])
    expect(html).toContain(i18n.t('web.sso.groups.offeredDirectory'))
    expect(html).toContain('Your directory is connected')
    expect(render({}, tested(['b']))).not.toContain('Your directory is connected')
  })

  test('a group that was picked goes into the line that is still empty, with the role chosen there', () => {
    const rows = [{ group: 'a', role: 'admin' as const }, { group: ' ', role: 'editor' as const }]
    expect(withGroup(rows, 'b')).toEqual([{ group: 'a', role: 'admin' }, { group: 'b', role: 'editor' }])
    expect(withGroup(rows.slice(0, 1), 'b')).toEqual([{ group: 'a', role: 'admin' }, { group: 'b', role: 'viewer' }])
  })

  test('with the groups of a directory, a sign-in that sends none is no fault, unless the owner named where they are', () => {
    const rows = [{ group: 'a', role: 'admin' as const }]
    expect(render({ rows }, tested([]), false, [])).not.toContain(i18n.t('web.sso.groups.noneSent'))
    expect(render({ rows, attribute: 'teams' }, tested([]), false, [])).toContain(i18n.t('web.sso.groups.noneSent'))
  })

  test('too many groups for a token are said; none at all only to an owner who uses groups', () => {
    expect(render({}, tested(null))).toContain('too many for one sign-in')
    expect(render({}, tested([]))).not.toContain(i18n.t('web.sso.groups.noneSent'))
    expect(render({ rows: [{ group: 'a', role: 'admin' }] }, tested([]))).toContain(i18n.t('web.sso.groups.noneSent'))
    expect(render({ attribute: 'teams' }, tested([]))).toContain(i18n.t('web.sso.groups.noneSent'))
    // a test from before says nothing about groups
    expect(render({ attribute: 'teams' }, tested(undefined))).not.toContain(i18n.t('web.sso.groups.noneSent'))
  })

  test('50 groups are as many as there can be', () => {
    const html = render({ rows: Array.from({ length: 50 }, (_, i) => ({ group: `g${i}`, role: 'viewer' as const })) }, tested(['more']))
    expect(html).not.toContain('data-sso-group-add')
    expect(html).not.toContain('data-sso-groups-offered')
    expect(html).toContain('(50)')
  })
})

describe('groups that somebody else saved meanwhile (#1148)', () => {
  test('both changes are in the list, and one group with two roles is there twice, for the person to choose', () => {
    const [a, b, c] = [{ group: 'staff', role: 'editor' as const }, { group: 'guests', role: 'viewer' as const }, { group: 'leads', role: 'admin' as const }]
    expect(groupsOfBoth([a, c], [a], [a, b])).toEqual([a, b, c])
    expect(groupsOfBoth([], [a], [a, b])).toEqual([b])
    expect(groupsOfBoth([{ group: ' staff ', role: 'editor' }], [a], [b])).toEqual([b])
    expect(groupsOfBoth([{ ...a, role: 'admin' }], [a], [{ ...a, role: 'viewer' }])).toEqual([{ ...a, role: 'viewer' }, { ...a, role: 'admin' }])
  })
})
