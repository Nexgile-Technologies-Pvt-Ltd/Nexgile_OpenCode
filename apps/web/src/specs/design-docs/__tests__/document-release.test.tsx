/**
 * RPO-10 in the web app: what the Links tab, the editor and the Design page say of a document about a release: which code
 * it is about and who may choose it, "Not in <release>" in the place of "Not on main", and "Release not found" once the
 * release's branch, tag or commit is gone, in one repository or in all of them.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState } from '@tiptap/pm/state'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { parseSpecMarkdown, specSchema } from '@nexgile/spec-editor'
import type { DocumentLink, DocumentLinkList, DocumentRelease } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import type { SpecDocumentContext } from '../../editor/registries'
import { ReleaseCodeSelect } from '../../releases/ReleaseCodeSelect'
import { release as aRelease, uid } from '../../releases/__tests__/fixtures'
import { DocumentReleaseField } from '../DocumentReleaseField'
import { linkStatusText } from '../LinksPanel'
import { linkStatusKey, linkStatusPlugin, type LinkStatusMeta } from '../LinkStatusDecorations'
import { checkSentence, CODE_OF_TODAY, linkBadge, linkCodeOf, linkCounts, offersCheck } from '../links-model'

const SHA = 'abc1234def0000000000000000000000000000ab'
const API = { name: 'acme/api', id: uid(2) }
const FIVE: DocumentRelease = { id: uid(5), name: 'Release 5', deleted: false }
const link = (o: Partial<DocumentLink> = {}): DocumentLink => ({ id: uid(9), kind: 'code', href: '../../src/a.ts', targetPath: 'src/a.ts', targetDocumentId: null, lineFrom: null, lineTo: null, status: 'ok', checkedCommitSha: SHA, checkedAt: null, ...o })
const checked: DocumentLinkList['check'] = { checkedAt: '2027-06-01T09:00:00.000Z', attemptedAt: '2027-06-01T09:00:00.000Z', nextCheckAt: null, commitSha: SHA, error: null, paused: false } as DocumentLinkList['check']
const other = (error: NonNullable<DocumentLinkList['check']['error']> | null) => ({ repositoryId: API.id, fullName: API.name, checkedAt: null, attemptedAt: null, commitSha: null, error }) as unknown as NonNullable<DocumentLinkList['check']['others']>[number]
const list = (over: Partial<DocumentLinkList>): Pick<DocumentLinkList, 'release' | 'check'> => ({ release: FIVE, check: checked, ...over })

test('the Design page counts the links that lead outside the repository, and says nothing of them when there are none', () => {
  const counts = { code: 5, document: 1, external: 0, ok: 2, missing: 0, outsideRepo: 3, unchecked: 0 }
  expect(linkCounts(en, counts)).toBe('Code links: 2 found, 0 missing, 0 not checked. Links to documents: 1. 3 code links lead outside the repository.')
  expect(linkCounts(en, { ...counts, outsideRepo: 1 })).toEndWith('1 code link leads outside the repository.')
  expect(linkCounts(en, { ...counts, outsideRepo: 0 })).toBe('Code links: 2 found, 0 missing, 0 not checked. Links to documents: 1.')
})

describe('what a link says', () => {
  test('found and missing are said of the release, not of main', () => {
    const code = linkCodeOf(list({}))
    expect(linkStatusText(en, link(), code)).toBe('Found at abc1234')
    expect(linkStatusText(en, link({ status: 'missing' }), code)).toBe('Not in Release 5 at abc1234')
    expect(linkStatusText(en, link({ status: 'missing', repository: API }), code)).toBe('acme/api: Not in Release 5 at abc1234')
    expect(linkBadge(link({ status: 'missing' }), false, code)).toEqual({ kind: 'notOnMain', sha: 'abc1234' })
    // a document of today is as it was
    for (const today of [list({ release: null }), list({ release: undefined })]) expect(linkCodeOf(today)).toBe(CODE_OF_TODAY)
    expect(linkStatusText(en, link({ status: 'missing' }))).toBe('Not on main at abc1234')
  })

  test('its branch is gone: every link into that repository says so, whatever was found last; the other repository is as it was', () => {
    const code = linkCodeOf(list({ check: { ...checked, error: 'release_not_found' } }))
    for (const status of ['ok', 'missing', 'unchecked'] as const) {
      expect(linkStatusText(en, link({ status }), code)).toBe('Release not found')
      expect(linkBadge(link({ status }), true, code)).toEqual({ kind: 'releaseNotFound' })
    }
    expect(linkStatusText(en, link({ status: 'outside_repo' }), code)).toBe('Outside the repository')
    expect(linkStatusText(en, link({ repository: API }), code)).toBe('acme/api: Found at abc1234')
    expect(linkStatusText(en, link({ kind: 'external', href: 'https://example.com' }), code)).toBe(en('specs.designDocs.kind.external'))

    // in a project with several repositories the links into the document's own one name it too
    const own = linkCodeOf(list({ check: { ...checked, repositoryId: API.id, error: 'release_not_found' } }))
    expect(linkStatusText(en, link({ repository: API }), own)).toBe('acme/api: Release not found')
    expect(linkStatusText(en, link({ repository: { name: 'acme/web', id: 'another' } }), own)).toBe('acme/web: Found at abc1234')

    const there = linkCodeOf(list({ check: { ...checked, others: [other('release_not_found')] } }))
    expect(linkStatusText(en, link(), there)).toBe('Found at abc1234')
    expect(linkStatusText(en, link({ repository: API }), there)).toBe('acme/api: Release not found')
    // any other failure keeps what was found last, as before
    const limited = linkCodeOf(list({ check: { ...checked, error: 'rate_limited' } }))
    expect(linkStatusText(en, link(), limited)).toBe('Found at abc1234')
  })

  test('the release was deleted: all of them, but a repository the project does not connect says that', () => {
    const code = linkCodeOf(list({ release: { ...FIVE, deleted: true } }))
    expect(linkStatusText(en, link(), code)).toBe('Release not found')
    expect(linkStatusText(en, link({ repository: API }), code)).toBe('acme/api: Release not found')
    expect(linkStatusText(en, link({ status: 'unchecked', repository: { name: 'acme/gone', id: null } }), code)).toBe('acme/gone: Not connected to this project')
  })

  test('#1112: Check again is there for code that can be looked at, and not for somebody who is shown a part of the project', () => {
    const linked = { ...list({}), items: [link()] }
    expect([offersCheck(linked), offersCheck(linked, true)]).toEqual([true, false])
    expect(offersCheck({ ...linked, items: [link({ kind: 'external', href: 'https://example.com' })] })).toBe(false)
    expect(offersCheck({ ...linked, release: { ...FIVE, deleted: true } })).toBe(false)
    expect(offersCheck({ ...linked, check: { ...checked, paused: true } })).toBe(false)
  })

  test('the sentence of the check', () => {
    const said = (check: Partial<DocumentLinkList['check']>, release: DocumentRelease | null = FIVE) => {
      const s = checkSentence({ ...checked, ...check }, release)
      return en(s.key, s.values)
    }
    expect(said({})).toBe('Code links checked against release Release 5 at abc1234.')
    expect(said({}, null)).toBe('Code links checked against the default branch at abc1234.')
    expect(said({ error: 'release_not_found' })).toContain('not in the repository any more')
    expect(said({ error: 'release_without_code' })).toContain('names no branch, tag or commit of this repository')
    expect(said({ error: 'release_not_found' }, { ...FIVE, deleted: true })).toBe('The release Release 5 was deleted, so the links are not checked any more.')
    expect(said({ paused: true, error: 'release_not_found' })).toBe('Link checks are paused')
  })

  test('the marks in the editor are drawn again when the branch goes and when another release is chosen', () => {
    const doc = ProseMirrorNode.fromJSON(specSchema('system_design'), parseSpecMarkdown('# T\n\n[a](../../src/a.ts) and [b](../../src/b.ts).\n', 'system_design').doc)
    let state = EditorState.create({ doc, plugins: [linkStatusPlugin('system_design', en)] })
    const show = (meta: LinkStatusMeta) => {
      state = state.apply(state.tr.setMeta(linkStatusKey, meta))
      return linkStatusKey.getState(state)!.decorations.find().flatMap((d) => (d as unknown as { spec: { key?: string } }).spec.key ?? [])
    }
    const links = [link(), link({ id: uid(10), href: '../../src/b.ts', targetPath: 'src/b.ts', status: 'missing' })]
    const five = show({ links, code: linkCodeOf(list({})) })
    const six = show({ links, code: linkCodeOf(list({ release: { ...FIVE, id: uid(6), name: 'Release 6' } })) })
    const gone = show({ links, code: linkCodeOf(list({ check: { ...checked, error: 'release_not_found' } })) })
    const today = show({ links, code: CODE_OF_TODAY })
    // a mark's words are drawn once for its key: another release and another state have other keys
    expect(new Set([...five, ...six, ...gone, ...today]).size).toBe(7)
    expect(gone.every((k) => k.includes('releaseNotFound'))).toBe(true)
    // an edit keeps the release
    state = state.apply(state.tr.insertText('x', 1))
    expect(linkStatusKey.getState(state)!.code).toBe(CODE_OF_TODAY)
    // words typed right after a link go after its mark, which stays beside the link
    const at = () => linkStatusKey.getState(state)!.decorations.find().filter((d) => d.from === d.to).map((d) => d.from)
    const before = at()
    expect(before.length).toBeGreaterThan(0)
    state = state.apply(state.tr.insertText(' typed', before[0]!))
    expect(at()[0]).toBe(before[0]!)
  })
})

describe('choosing the release', () => {
  const client = { call: () => Promise.reject(new Error('no request here')) } as never
  const field = (over: Partial<Pick<DocumentLinkList, 'release'>>, allowed: string[], shared = false) =>
    render(<DocumentReleaseField ctx={{ orgId: uid(1), projectId: uid(3), documentId: uid(4), allowed, shared } as unknown as Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId' | 'allowed' | 'shared'>} list={list(over)} client={client} />)

  test('an editor of the document chooses; a reader and a guest read its name; without one nothing is shown to them', () => {
    const editor = field({}, ['document.read', 'document.edit'])
    expect(editor).toContain('<select')
    expect(textOf(editor)).toContain('Code this document is about')
    expect(editor).toContain(`<option value="${FIVE.id}" selected="">Release 5</option>`)
    expect(textOf(editor)).toContain('not against the default branch')
    for (const html of [field({}, ['document.read']), field({}, ['document.read', 'document.edit'], true)]) {
      expect(html).not.toContain('<select')
      expect(textOf(html)).toBe('About the code of release Release 5')
    }
    expect(field({ release: null }, ['document.read'])).toBe('')
  })

  test("a spec's document has no such choice, and one of today no line before there is a release to choose", () => {
    expect(field({ release: undefined }, ['document.edit'])).toBe('')
    expect(field({ release: null }, ['document.edit'])).toBe('')
  })

  test('the list: today first, each release with what it names, names as text, and a chosen one that is no longer offered', () => {
    const five = aRelease({ id: uid(5), name: '<b>Five</b>', repositories: [{ repositoryId: uid(1), fullName: 'acme/shop', refType: 'tag', ref: 'v5', commit: null }, { repositoryId: uid(2), fullName: 'acme/api', refType: 'tag', ref: 'v5', commit: null }] })
    const html = render(<ReleaseCodeSelect label="Code" today="Now" value={uid(8)} chosen={{ id: uid(8), name: 'Old' }} releases={[five]} onChange={() => {}} />)
    expect(html).not.toContain('<b>')
    expect([...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual(['', uid(8), uid(5)])
    expect(textOf(html)).toContain('<b>Five</b> (v5)')
    expect(html).toContain(`<option value="${uid(8)}" selected="">Old</option>`)
    const offered = render(<ReleaseCodeSelect label="Code" today="Now" value={uid(5)} chosen={{ id: uid(5), name: 'Five' }} releases={[five]} onChange={() => {}} />)
    expect(offered.match(/<option/g)).toHaveLength(2)
  })
})
