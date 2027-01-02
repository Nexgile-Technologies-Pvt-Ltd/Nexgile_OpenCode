/**
 * WEB-15 step 6: the link registry. The longest prefix wins, every part is percent-encoded (a `projectSlug` of
 * `../../evil` stays under the workspace's path), a page that is not built yet gives null, and a prefix registers once.
 */
import { describe, expect, test } from 'bun:test'
import { linkFor, pageExists, payloadString, registerNotificationLink } from '../links'
import { item, WS } from './fixtures'

const ORG = { slug: 'acme-dev' }

describe('linkFor', () => {
  test('a thread opens beside the chat of its project; without a project, the workspace page', () => {
    expect(linkFor(item(1), ORG)).toBe(`/o/acme-dev/agents/w/${WS}?route=projects%2Fproject%2Fweb&thread=thread-1`)
    expect(linkFor(item(1, { payload: { workspaceId: WS, projectSlug: null, threadId: 't', title: 'x' } }), ORG)).toBe(`/o/acme-dev/agents/w/${WS}`)
    expect(linkFor(item(1, { type: 'workspace.failed', payload: { workspaceId: WS } }), ORG)).toBe(`/o/acme-dev/agents/w/${WS}`)
  })

  test('a projectSlug of ../../evil, or a workspace id with a slash, stays under /o/<slug>/agents/w/<id> (encoded)', () => {
    const link = linkFor(item(1, { payload: { workspaceId: WS, projectSlug: '../../evil', threadId: 't', title: 'x' } }), ORG)!
    expect(link).toBe(`/o/acme-dev/agents/w/${WS}?route=projects%2Fproject%2F..%2F..%2Fevil&thread=t`)
    expect(new URL(link, 'https://app.example.test').pathname).toBe(`/o/acme-dev/agents/w/${WS}`)
    const odd = linkFor(item(1, { payload: { workspaceId: '../x', projectSlug: null, threadId: 't', title: 'x' } }), ORG)!
    expect(new URL(odd, 'https://app.example.test').pathname).toBe('/o/acme-dev/agents/w/..%2Fx')
  })

  test('a payload URL is never used; a payload without the id gives no link', () => {
    expect(linkFor(item(1, { payload: { url: 'https://evil.example/x', title: 'x' } }), ORG)).toBeNull()
    expect(linkFor(item(1, { payload: { workspaceId: 42 } as never }), ORG)).toBeNull()
  })

  test('pages that exist get their link (WEB-18 adds usage, billing and the service tokens page)', () => {
    expect(linkFor(item(1, { type: 'api_token.expiring', payload: {} }), ORG)).toBe('/account/api-tokens')
    expect(linkFor(item(1, { type: 'api_token.expiring', payload: { kind: 'personal' } }), ORG)).toBe('/account/api-tokens')
    expect(linkFor(item(1, { type: 'api_token.expiring', payload: { kind: 'service' } }), ORG)).toBe('/o/acme-dev/settings/api-tokens')
    expect(linkFor(item(1, { type: 'api_token.expiring', payload: { kind: 'service', directory: true } }), ORG)).toBe('/o/acme-dev/settings/sso')
    expect(linkFor(item(1, { type: 'member.joined', payload: {} }), ORG)).toBe('/o/acme-dev/settings/members')
    for (const type of ['setup.handover_finished', 'setup.handover_ending']) expect(linkFor(item(1, { type, payload: { step: 'git' } }), ORG)).toBe('/o/acme-dev/settings/setup')
    expect(linkFor(item(1, { type: 'join_request.made', payload: {} }), ORG)).toBe('/o/acme-dev/settings/members')
    expect(linkFor(item(1, { type: 'join_request.accepted', payload: {} }), ORG)).toBe('/o/acme-dev/home')
    expect(linkFor(item(1, { type: 'role_request.made', payload: {} }), ORG)).toBe('/o/acme-dev/settings/members')
    expect(linkFor(item(1, { type: 'role_request.accepted', payload: {} }), ORG)).toBe('/o/acme-dev/home')
    expect(linkFor(item(1, { type: 'member.access_ending', payload: { memberId: 'm' } }), ORG)).toBe('/o/acme-dev/settings/members')
    expect(linkFor(item(1, { type: 'git.token_invalid', payload: {} }), ORG)).toBe('/o/acme-dev/settings/git')
    expect(linkFor(item(1, { type: 'git.account_needed', payload: { why: 'asked', host: 'github.com' } }), ORG)).toBe('/account/git-accounts')
    expect(linkFor(item(1, { type: 'ai.connection_failing', payload: {} }), ORG)).toBe('/o/acme-dev/settings/ai')
    expect(linkFor(item(1, { type: 'knowledge.connection_ending', payload: {} }), ORG)).toBe('/o/acme-dev/settings/connections')
    // END-5: to where the next one is entered
    const ends = (payload: Record<string, unknown>) => linkFor(item(1, { type: 'ending.near', payload }), ORG)
    expect(['sign_in', 'secret', 'own_secret', 'publishing', 'tracker', 'something_new'].map(kind => ends({ kind, id: 'x' }))).toEqual(
      ['/o/acme-dev/settings/sso', '/o/acme-dev/settings/secrets', '/account/secrets', '/o/acme-dev/settings/connections', null, null])
    expect(ends({ kind: 'secret', workspaceId: 'w' })).toBe('/o/acme-dev/settings/workspaces')
    expect(ends({ kind: 'tracker', sends: { projectKey: 'PAY', trackerId: 't 1' } })).toBe('/o/acme-dev/specs/PAY/settings/tickets?sync=t%201')
    expect(ends({ kind: 'outside_agent', id: 'a1' })).toBe('/o/acme-dev/studio/agents/outside/a1')
    expect(linkFor(item(1, { type: 'plugins.version.waits', payload: {} }), ORG)).toBe('/o/acme-dev/settings/plugins')
    expect(linkFor(item(1, { type: 'browser.sign_in_stopped', payload: {} }), ORG)).toBe('/o/acme-dev/settings/browser-sign-ins')
    expect(linkFor(item(1, { type: 'knowledge.relay_away', payload: {} }), ORG)).toBe('/o/acme-dev/settings/connections')
    expect(linkFor(item(1, { type: 'org.suspended', payload: {} }), ORG)).toBe('/o/acme-dev/agents')
    expect(linkFor(item(1, { type: 'quota.warning', payload: {} }), ORG)).toBe('/o/acme-dev/settings/usage')
    expect(linkFor(item(1, { type: 'billing.payment_failed', payload: {} }), ORG)).toBe('/o/acme-dev/settings/billing')
  })

  test('PRV-2: what answers worse leads to its questions', () => {
    expect(linkFor(item(1, { type: 'company_map.worse', payload: { what: 'version', worse: 2 } }), ORG)).toBe(`/o/${ORG.slug}/map/quality?only=worse`)
  })
  test('DRF-5: an answer that somebody called wrong opens with what the agent found', () => {
    for (const type of ['company_map.wrong_found', 'company_map.wrong_answered']) {
      expect(linkFor(item(1, { type, payload: { wrongId: '0190a0a0-0000-7000-8000-000000000001', what: 'found' } }), ORG)).toBe(`/o/${ORG.slug}/map/quality?wrong=0190a0a0-0000-7000-8000-000000000001`)
      expect(linkFor(item(1, { type, payload: { wrongId: 'x&y=1' } }), ORG)).toBe(`/o/${ORG.slug}/map/quality?wrong=x%26y%3D1`)
      expect(linkFor(item(1, { type, payload: {} }), ORG)).toBe(`/o/${ORG.slug}/map/quality`)
    }
  })
  test('USE-6: a watched number opens the number, and a watch without one the list of the watches', () => {
    for (const type of ['company_map.number_told', 'company_map.watch_stopped']) expect(linkFor(item(1, { type, payload: { numberId: 'on-time' } }), ORG)).toBe('/o/acme-dev/map/entries?entry=number%2Fon-time')
    // whoever may not ask for it has nothing to open
    expect(linkFor(item(1, { type: 'company_map.number_told', payload: { numberId: null } }), ORG)).toBeNull()
    expect(linkFor(item(1, { type: 'company_map.watch_stopped', payload: { numberId: null } }), ORG)).toBe('/o/acme-dev/map/watched')
  })
  test('a note beside the company map opens its entry, or the list for whoever may not see that (CMP-6)', () => {
    for (const type of ['company_map.note_asked', 'company_map.note_decided']) {
      expect(linkFor(item(1, { type, payload: { word: 'x', entry: { kind: 'word', id: 'active&customer' } } }), ORG)).toBe('/o/acme-dev/map/entries?entry=word%2Factive%26customer')
      for (const entry of [null, undefined, { kind: 'word' }, 'word/x']) expect(linkFor(item(1, { type, payload: { word: 'x', entry } }), ORG)).toBe('/o/acme-dev/map/notes')
    }
  })

  test('a change of the company map opens both versions beside each other (CMP-7)', () => {
    const [since, at] = ['2026-12-22T09:00:00.000Z', '2026-12-23T14:05:00.123Z']
    const link = linkFor(item(1, { type: 'company_map.changed', payload: { kind: 'number', id: 'turnover', since, at } }), ORG)!
    const url = new URL(link, 'https://app.example.test')
    expect([url.pathname, [...url.searchParams]]).toEqual(['/o/acme-dev/map/versions', [['from', since], ['to', at]]])
    // before the first version there was no map to compare with
    expect(new URL(linkFor(item(1, { type: 'company_map.changed', payload: { since: null, at } }), ORG)!, 'https://app.example.test').search).toBe(`?to=${encodeURIComponent(at)}`)
    expect([...new URL(linkFor(item(1, { type: 'company_map.changed', payload: { since: '1&to=2', at } }), ORG)!, 'https://app.example.test').searchParams]).toEqual([['from', '1&to=2'], ['to', at]])
    expect(linkFor(item(1, { type: 'company_map.changed', payload: { since } }), ORG)).toBeNull()
    // CMP-8: a source that changed, or was put right, opens the source
    for (const type of ['company_map.source_changed', 'company_map.source_repaired']) {
      expect(linkFor(item(1, { type, payload: { source: 'erp' } }), ORG)).toBe(`/o/${ORG.slug}/map/sources/erp`)
      expect(linkFor(item(1, { type, payload: { source: '../settings?x=1' } }), ORG)).toBe(`/o/${ORG.slug}/map/sources/..%2Fsettings%3Fx%3D1`)
      expect(linkFor(item(1, { type, payload: {} }), ORG)).toBe(`/o/${ORG.slug}/map/sources`)
    }
  })

  test('a task that is full, that switched itself off, that asks or whose check fails opens its own page (AUT-5, AUT-4)', () => {
    for (const type of ['workspace.task_full', 'workspace.task_off', 'workspace.task_asks', 'workspace.task_check_failed']) {
      expect(linkFor(item(1, { type, payload: { workspaceId: WS, taskId: 'k3xw9a' } }), ORG)).toBe(`/o/acme-dev/agents/w/${WS}?route=automations%2Fautomation%2Fk3xw9a`)
      const odd = linkFor(item(1, { type, payload: { workspaceId: WS, taskId: '../../x&thread=1' } }), ORG)!
      expect([...new URL(odd, 'https://app.example.test').searchParams.keys()]).toEqual(['route'])
      expect(linkFor(item(1, { type, payload: { workspaceId: WS } }), ORG)).toBeNull()
    }
  })

  test('no organisation (the person left it), or a type nobody registered: no link', () => {
    expect(linkFor(item(1), null)).toBeNull()
    expect(linkFor(item(1, { type: 'nobody_registered.this' }), ORG)).toBeNull()
  })
})

describe('registerNotificationLink', () => {
  test('the longest prefix wins, and a builder that throws gives no link', () => {
    registerNotificationLink('test_links.', () => '/inbox')
    registerNotificationLink('test_links.deep.', () => '/account/notifications')
    registerNotificationLink('test_links.deep.boom', () => {
      throw new Error('boom')
    })
    expect(linkFor(item(1, { type: 'test_links.one' }), ORG)).toBe('/inbox')
    expect(linkFor(item(1, { type: 'test_links.deep.two' }), ORG)).toBe('/account/notifications')
    expect(linkFor(item(1, { type: 'test_links.deep.boom' }), ORG)).toBeNull()
  })

  test('a prefix registers once and must be a type or a family ending in a dot', () => {
    expect(() => registerNotificationLink('thread.', () => null)).toThrow('registered twice')
    expect(() => registerNotificationLink('Thread/', () => null)).toThrow('not a type')
    expect(() => registerNotificationLink('', () => null)).toThrow('not a type')
  })
})

describe('pageExists and payloadString', () => {
  test('only built pages of this origin', () => {
    expect(pageExists('/inbox')).toBe(true)
    expect(pageExists('/account/api-tokens')).toBe(true)
    expect(pageExists('/o/acme-dev/settings/members')).toBe(true)
    expect(pageExists('/o/acme-dev/settings/usage')).toBe(true)
    expect(pageExists('/o/acme-dev/settings/sso')).toBe(true)
    // SPC-16's Specs area, OPS-14's legal pages and SAG-05's feedback form are built (their own pages decide what is
    // not found)
    expect(pageExists('/o/acme-dev/specs/NEX')).toBe(true)
    expect(pageExists('/legal/terms')).toBe(true)
    expect(pageExists('/f/00000000-0000-4000-8000-000000000001/token')).toBe(true)
    expect(pageExists('/nowhere')).toBe(false)
    expect(pageExists('//evil.example/x')).toBe(false)
    expect(pageExists('https://evil.example/')).toBe(false)
  })

  test('a non-empty string field, else null', () => {
    expect(payloadString(item(1), 'title')).toBe('Thread 1')
    expect(payloadString(item(1, { payload: { title: '' } }), 'title')).toBeNull()
    expect(payloadString(item(1, { payload: { title: 3 } }), 'title')).toBeNull()
  })
})
