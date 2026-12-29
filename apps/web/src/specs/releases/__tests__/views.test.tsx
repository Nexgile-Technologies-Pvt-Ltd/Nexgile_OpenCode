/** SCP-4: what the release pages show: who gets which button, what a freeze warns of, the banner and the comparison. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { RELEASE_LIMITS, RELEASE_ROLES, RELEASES_ACTIONS, type ReleasesAction } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { CodeMissing } from '../ReleaseDialogs'
import { CheckResult } from '../ReleaseForm'
import { CompareResult } from '../ReleaseComparePage'
import { ReleaseInShort } from '../ReleaseBar'
import { FrozenBanner } from '../ReleasePage'
import { DeletedReleases, ReleaseRow } from '../ReleasesPage'
import { exportName, useReleaseDownload, type ReleaseDownload, type ReleasesClient } from '../parts'
import { check, compare, contents, documentChange, release, requirementChange, uid } from './fixtures'

const client = { call: () => Promise.reject(new Error('no request here')), download: () => Promise.reject(new Error('no request here')) } as unknown as ReleasesClient
const row = (over: Parameters<typeof release>[0], allowed: readonly ReleasesAction[]) => render(createElement(ReleaseRow, { orgSlug: 'acme', projectKey: 'NEX', orgId: uid(1), release: release(over), allowed, client, onDialog: () => undefined }))
const allowedOf = (role: 'owner' | 'admin' | 'editor' | 'viewer') => RELEASES_ACTIONS.filter((a) => (RELEASE_ROLES[a] as readonly string[]).includes(role))
const buttons = (html: string) => [...html.matchAll(/data-release-(link|compare|download|freeze|change|delete)=/g)].map((m) => m[1])

describe('a release in the list', () => {
  test('a frozen one is read, compared and downloaded by everybody, changed by nobody, deleted by an Owner', () => {
    expect(buttons(row({}, allowedOf('viewer')))).toEqual(['link', 'compare', 'download'])
    expect(buttons(row({}, allowedOf('editor')))).toEqual(['link', 'compare', 'download'])
    expect(buttons(row({}, allowedOf('admin')))).toEqual(['link', 'compare', 'download'])
    expect(buttons(row({}, allowedOf('owner')))).toEqual(['link', 'compare', 'download', 'delete'])
  })

  test('a planned one has nothing to open: Owners and Admins freeze and change it', () => {
    const planned = { state: 'planned', counts: null, frozenAt: null, frozenBy: null, frozenByName: null } as const
    expect(buttons(row(planned, allowedOf('viewer')))).toEqual([])
    expect(buttons(row(planned, allowedOf('admin')))).toEqual(['freeze', 'change'])
    expect(buttons(row(planned, allowedOf('owner')))).toEqual(['freeze', 'change', 'delete'])
    expect(textOf(row(planned, []))).toContain('Planned')
  })

  test('its name, note and code are text, and one frozen by an account that is gone has no name', () => {
    const html = row({ name: '<img src=x onerror=alert(1)>', note: '<script>alert(1)</script>', date: '2027-06-30', repositories: [{ repositoryId: null, fullName: 'acme/shop', refType: 'tag', ref: 'v2.0' }] as never, frozenBy: null, frozenByName: null }, [])
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    const text = textOf(html)
    expect(text).toContain('acme/shop v2.0')
    expect(text).toContain('6 documents, 1 spec, 2 work items')
    expect(text).not.toContain('Olivia')
    expect(text).not.toContain('null')
  })

  test('the deleted ones say who, when and why; none: nothing', () => {
    expect(render(createElement(DeletedReleases, { deleted: [] }))).toBe('')
    const gone = { id: uid(5), name: 'May', kind: 'baseline', state: 'frozen', frozenAt: null, deletedAt: '2027-06-02T09:00:00.000Z', reason: '<b>wrong</b> day', deletedByName: 'Olivia Owner' } as const
    const html = render(createElement(DeletedReleases, { deleted: [gone, { ...gone, id: uid(6), deletedByName: null }] }))
    expect(html).not.toContain('<b>')
    expect(textOf(html)).toContain('2 deleted releases')
    // QAL (#1865): the server lists the newest 50, so 50 is not their number
    const full = render(createElement(DeletedReleases, { deleted: Array.from({ length: RELEASE_LIMITS.deletedListed }, (_, i) => ({ ...gone, id: uid(100 + i) })) }))
    expect(textOf(full)).toContain('The newest 50 deleted releases')
    expect(textOf(full)).not.toContain('50 deleted releases 50')
    expect(textOf(html)).toContain('<b>wrong</b> day')
    expect(textOf(html).match(/Olivia Owner/g)).toHaveLength(1)
  })
})

describe('the zip file of a release', () => {
  /** What the button and the entry of the menu press, outside of a page. */
  const pressed = (given: Parameters<typeof useReleaseDownload>[1], asked: ReleasesClient, saved: string[]) => {
    let made: ReleaseDownload | undefined
    const Probe = () => {
      made = useReleaseDownload(uid(1), given, asked, (_blob, name) => void saved.push(name))
      return null
    }
    render(createElement(Probe))
    return made!
  }

  test('pressed twice while it is made it is asked for once, and again after it came; nothing is asked for before the release is read', async () => {
    const answers: Array<(res: Response) => void> = []
    const asked = { call: client.call, download: () => new Promise((resolve) => answers.push(resolve)) } as unknown as ReleasesClient
    const saved: string[] = []
    const file = () => new Response('zip', { headers: { 'content-disposition': 'attachment; filename="May.zip"' } })
    pressed(null, asked, saved).start()
    expect(answers).toHaveLength(0)
    const download = pressed({ id: uid(5) }, asked, saved)
    download.start()
    download.start()
    expect(answers).toHaveLength(1)
    answers[0]!(file())
    await Bun.sleep(5)
    expect(saved).toEqual(['May.zip'])
    download.start()
    expect(answers).toHaveLength(2)
  })
})

describe('what a freeze would take', () => {
  const said = (value: Parameters<typeof check>[0]) => render(createElement(CheckResult, { check: check(value), problem: null, checking: false }))
  test('nothing open, something open, and something that stops it', () => {
    expect(said({})).toContain('data-release-check="clear"')
    expect(textOf(said({}))).toBe('It would hold 12 documents and 2 specs as they are now.')
    const warned = said({ pendingSuggestions: 2, openPoints: 1 })
    expect(warned).toContain('data-release-check="warned"')
    expect(textOf(warned)).toContain('Still open in it:')
    const stopped = said({ unapprovedPhases: 1, openPoints: 1, blockedBy: ['unapprovedPhases'] })
    expect(stopped).toContain('data-release-check="stopped"')
    expect(stopped).toContain('data-release-warning="unapprovedPhases" data-release-warning-stops="true"')
    expect(stopped).toContain('data-release-warning="openPoints" data-release-warning-stops="false"')
  })

  test('names the texts that hold what looks like a credential, with the line, and how many more there are', () => {
    const spec = { id: uid(2), title: 'Pay by <b>card</b>' }
    const html = said({ secrets: { documents: 7, first: [
      { documentId: uid(10), title: 'Requirements', spec, line: 34, kind: 'a password or key' },
      { documentId: uid(11), title: 'Tech', spec: null, line: null, kind: 'an AWS access key' },
    ] } })
    expect(html).toContain('data-release-check="warned"')
    expect(html).toContain('data-release-secrets="7"')
    expect(html).toContain('7 texts hold what looks like a credential')
    expect(html).toContain('“Requirements” of “Pay by &lt;b&gt;card&lt;/b&gt;”, line 34: a password or key')
    expect(html).toContain('“Tech”: an AWS access key')
    expect(html).toContain('and 5 more')
    expect(said({})).not.toContain('data-release-secrets')
  })

  test('#1117: names the code that the Git hosts do not have, and nothing when there is none', () => {
    const html = render(createElement(CodeMissing, { missing: [{ repositoryId: uid(4), fullName: 'acme/shop', refType: 'commit', ref: 'deadbeefdeadbeef' }, { repositoryId: uid(5), fullName: 'acme/<b>web</b>', refType: 'tag', ref: 'v6' }] }))
    expect(html).toContain('data-release-code-missing="2"')
    expect(textOf(html)).toContain('This code was not found. Check it: what a frozen release names cannot be changed.')
    expect(textOf(html)).toContain('acme/shop: Commit deadbeefdeadbeef')
    expect(html).toContain('acme/&lt;b&gt;web&lt;/b&gt;: Tag v6')
    expect(render(createElement(CodeMissing, { missing: [] }))).toBe('')
  })

  test('a choice without a document cannot be frozen, and says so', () => {
    expect(said({ documents: 0, specs: 0 })).toContain('data-release-check-empty')
  })
})

describe('the frozen view', () => {
  const banner = (over: Parameters<typeof release>[0] = {}) => render(createElement(FrozenBanner, { orgSlug: 'acme', projectKey: 'NEX', orgId: uid(1), contents: contents({ release: release(over) }), client }))
  test('says which release it is, from when, by whom, and that nothing in it changes', () => {
    const text = textOf(banner({ kind: 'release', note: 'What ships' }))
    expect(text).toContain('Release')
    expect(text).toMatch(/Frozen .*2027.* by Olivia Owner/)
    expect(text).toContain(en('specs.releases.view.readOnly'))
    expect(text).toContain('What ships')
  })

  test('has no field and only the buttons that read', () => {
    const html = banner()
    expect(html).not.toMatch(/<(input|textarea|select)|contenteditable/)
    expect(buttons(html)).toEqual(['compare', 'download'])
  })

  test('SHL-6: on the new screens the line under the bar says what it holds, its date, its code, its note, and that nothing changes', () => {
    const line = (over: Parameters<typeof release>[0]) => textOf(render(createElement(ReleaseInShort, { release: release(over) })))
    const code = { repositoryId: uid(30), fullName: 'acme/shop', refType: 'branch', ref: 'main', commit: 'abc1234def' } as const
    const text = line({ note: 'What ships', date: '2027-06-30', repositories: [code, { ...code, fullName: 'acme/api', refType: 'tag', ref: 'v2', commit: null }] })
    expect(text).toMatch(/\d+ documents?, \d+ specs?/)
    expect(text).toContain('Date: Jun 30, 2027')
    expect(text).toContain(`${en('specs.releases.view.codeAt', { repository: 'acme/shop', branch: 'main', commit: 'abc1234' })}, acme/api v2`)
    expect(text).toContain('What ships')
    expect(text).toContain(en('specs.releases.view.readOnly'))
    const short = line({ note: '', date: null, repositories: [] })
    expect(short).not.toContain('Date')
    expect(short).not.toContain(en('specs.releases.form.code'))
  })
})

describe('the comparison', () => {
  test('DSI-1: an API contract is named by its file, as a spec can have several', () => {
    const contract = documentChange({ documentId: uid(16), kind: 'contract', title: 'orders.yaml', renamed: true, fromTitle: 'shop.yaml' })
    const text = textOf(render(createElement(CompareResult, { compare: compare({ documents: [contract], requirements: [] }), documentPath: (d) => `/compare/${d}` })))
    expect(text).toContain('Checkout: orders.yaml')
    expect(text).toContain('shop.yaml')
  })

  const show = (over: Parameters<typeof compare>[0] = {}) => render(createElement(CompareResult, { compare: compare(over), documentPath: (d) => `/compare/${d}` }))
  test('the whole counts, then the documents, the requirements by their ID and the approvals', () => {
    const html = show({
      counts: { documents: { added: 1, removed: 0, changed: 1, unchanged: 3 }, requirements: { added: 3, removed: 1, changed: 5, renumbered: 2 }, approvals: { gained: 0, lost: 1 } },
      documents: [documentChange({ renamed: true, fromSpecTitle: 'Till' }), documentChange({ documentId: uid(20), change: 'added', kind: 'steering', title: 'Rules', spec: null })],
      requirements: [
        requirementChange({ criteria: [{ change: 'changed', id: '1.1', fromId: '1.1', from: 'once', to: '<i>only once</i>' }, { change: 'renumbered', id: '1.3', fromId: '1.2', from: 'a receipt', to: 'a receipt' }] }),
        requirementChange({ change: 'renumbered', id: '3', fromId: '2', title: 'Refund', fromTitle: 'Refund' }),
      ],
      approvals: [{ change: 'lost', spec: { id: uid(50), title: 'Checkout' }, phase: 'design', step: null, userId: null, name: null, approvedAt: '2027-05-01T09:00:00.000Z' }],
    })
    const text = textOf(html)
    expect(html).toContain('data-release-comparison="differs"')
    expect(text).toContain('Requirements: 3 new, 5 changed, 1 removed, 2 with a new number')
    expect(text).toContain('Checkout: Requirements The spec was called Till Renamed New text')
    expect(html).toContain(`href="/compare/${uid(20)}"`)
    expect(text).toMatch(/Before: once .*After: <i>only once<\/i>/)
    expect(text.match(/a receipt/g)).toBeNull()
    expect(text).toContain('was 2')
    expect(text).toContain('Checkout: Design')
    expect(html).not.toContain('<i>')
  })

  test('the same on both sides; a cut list and another scope are said', () => {
    const none = { documents: { added: 0, removed: 0, changed: 0, unchanged: 4 }, requirements: { added: 0, removed: 0, changed: 0, renumbered: 0 }, approvals: { gained: 0, lost: 0 } }
    const same = show({ counts: none, documents: [], requirements: [] })
    expect(textOf(same)).toBe(en('specs.releases.compare.same'))
    const cut = show({ complete: false, otherScope: true })
    expect(cut).toContain('data-compare-cut')
    expect(cut).toContain('data-compare-other-scope')
  })

  test('a long list shows its first 100 and how many are left', () => {
    const html = show({ requirements: Array.from({ length: 130 }, (_, i) => requirementChange({ id: String(i + 1) })) })
    expect(html.match(/data-compare-requirement="/g)).toHaveLength(100)
    expect(textOf(html)).toContain('30')
    expect(html).toContain('data-compare-more')
  })
})

test('the file name of a download is one this app writes', () => {
  expect(exportName('attachment; filename="nex-june-2027.zip"')).toBe('nex-june-2027.zip')
  expect(exportName('attachment; filename="../../x.zip"')).toBe('release.zip')
  expect(exportName('attachment; filename="x.exe"')).toBe('release.zip')
  expect(exportName(null)).toBe('release.zip')
})
