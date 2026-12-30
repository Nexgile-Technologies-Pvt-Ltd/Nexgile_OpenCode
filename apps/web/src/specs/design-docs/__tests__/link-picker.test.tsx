/**
 * SPC-09 steps 4 and 5 in the web app: a picked path becomes a relative link from the document's own file; Ctrl+Alt+K
 * opens the picker; the dialog without a repository says how to get one; the link statuses in the editor ("Not on
 * main at …", "New file" in Modules and Files, a file mark); unsafe addresses are never links (AC12) in the editor,
 * the Links tab, "Linked from" and the Design page.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, Plugin } from '@tiptap/pm/state'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema, type SpecDocumentKind } from '@nexgile/spec-editor'
import { PlatformApiError, type DesignDocumentSummary, type DocumentLink, type LinkCheckState } from '@nexgile/platform-client'
import { i18n, render } from '../../__tests__/fixtures'
import { LinkPickerDialog, linkPickerKeysPlugin, searchErrorKey } from '../CodeLinkPicker'
import { DesignLists } from '../DesignPage'
import { canInsertLinks } from '../links-model'
import { insertEarsVisible } from '../../checks/InsertEarsMenu'
import type { SpecDocumentContext } from '../../editor/registries'
import { suggestWriterKey } from '../../suggestions/suggest-plugin'
import { linkRanges, linkStatusKey, linkStatusPlugin } from '../LinkStatusDecorations'
import { LinkAddress } from '../LinksPanel'
import { checkSentence, CODE_OF_TODAY, linkBadge, linkMarkdown, opensAsLink, relativeLink } from '../links-model'

const t = (key: string, values?: Record<string, unknown>) => String(i18n.t(key, values))
const docOf = (markdown: string, kind: SpecDocumentKind) => ProseMirrorNode.fromJSON(specSchema(kind), parseSpecMarkdown(markdown, kind).doc)

describe('relative links', () => {
  test('from the document\'s own file, as the repository and GitHub read them', () => {
    expect(relativeLink('.nexgile/steering/design-billing.md', 'src/billing/invoice.ts')).toBe('../../src/billing/invoice.ts')
    expect(relativeLink('.nexgile/specs/demo/design.md', '.nexgile/specs/demo/tasks.md')).toBe('tasks.md')
    expect(relativeLink('.nexgile/specs/demo/design.md', '.nexgile/steering/design-billing.md')).toBe('../../steering/design-billing.md')
    expect(relativeLink('docs/a.md', 'docs')).toBe('.')
    expect(relativeLink('docs/x/a.md', 'docs')).toBe('..')
    expect(relativeLink('README.md', 'src/a.ts')).toBe('src/a.ts')
    // without a file (no repository): from the root
    expect(relativeLink(null, 'src/a.ts')).toBe('/src/a.ts')
    // characters a Markdown address cannot hold are encoded (the service decodes them)
    expect(relativeLink('a.md', 'my dir/file (1).ts')).toBe('my%20dir/file%20%281%29.ts')
    expect(linkMarkdown('.nexgile/steering/design-x.md', 'src/[x].ts')).toBe('[\\[x\\].ts](../../src/%5Bx%5D.ts)')
  })
})

describe('Ctrl+Alt+K', () => {
  const stateWith = (...plugins: Plugin[]) => EditorState.create({ doc: docOf('# Requirements\n', 'requirements'), plugins })
  const press = (init: Partial<KeyboardEvent>, editable = true, state = stateWith()) => {
    let opened = 0
    const plugin = linkPickerKeysPlugin('doc-1', () => opened++)
    const handled = plugin.props.handleKeyDown!.call(plugin, { editable, state } as never, { key: 'k', code: 'KeyK', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...init } as KeyboardEvent)
    return { handled, opened }
  }
  test('Ctrl+Alt+K and Cmd+Option+K open the picker (Option changes the key on a Mac: the code is read)', () => {
    expect(press({ ctrlKey: true, altKey: true })).toEqual({ handled: true, opened: 1 })
    expect(press({ metaKey: true, altKey: true, key: '˚' })).toEqual({ handled: true, opened: 1 })
    expect(press({ ctrlKey: true })).toEqual({ handled: false, opened: 0 })
    expect(press({ ctrlKey: true, altKey: true, shiftKey: true })).toEqual({ handled: false, opened: 0 })
    expect(press({ ctrlKey: true, altKey: true }, false)).toEqual({ handled: false, opened: 0 })
  })
  test('nothing asks for a link in Suggesting, where a link is refused', () => {
    expect(press({ ctrlKey: true, altKey: true }, true, stateWith(new Plugin({ key: suggestWriterKey })))).toEqual({ handled: false, opened: 0 })
    const at = (mode: string) => ({ kind: 'requirements', mode, editor: { isEditable: true } }) as unknown as SpecDocumentContext
    expect(canInsertLinks(at('editing'))).toBe(true)
    expect(canInsertLinks(at('suggesting'))).toBe(false)
    expect(insertEarsVisible(at('editing'))).toBe(true)
    expect(insertEarsVisible(at('suggesting'))).toBe(false)
  })
})

describe('the picker dialog', () => {
  const props = { orgId: 'o', projectId: 'p', documentId: 'd', filePath: '.nexgile/steering/design-x.md', onChoose() {}, onClose() {} }
  test('code without a repository says to connect one; with one, a labelled search box', () => {
    expect(render(<LinkPickerDialog {...props} mode="code" repositoryId={null} />)).toContain('data-link-picker-no-repository')
    const html = render(<LinkPickerDialog {...props} mode="code" repositoryId="r" />)
    expect(html).toContain('role="combobox"')
    expect(html).toContain('Search the repository&#x27;s files and folders')
    expect(render(<LinkPickerDialog {...props} mode="design" repositoryId={null} />)).toContain('Search the system design documents')
  })
  test('before the page knows the repository it never says that there is none: the search box is there to type in', () => {
    const html = render(<LinkPickerDialog {...props} mode="code" repositoryId={undefined} />)
    expect(html).not.toContain('data-link-picker-no-repository')
    expect(html).toContain('role="combobox"')
  })
})

describe('link statuses in the editor', () => {
  const link = (href: string, status: DocumentLink['status'], sha = 'abc1234def0000000000000000000000000000ab'): Pick<DocumentLink, 'kind' | 'status' | 'checkedCommitSha'> & { href: string } => ({ href, kind: 'code', status, checkedCommitSha: sha })
  test('found: a file mark; missing: "Not on main at <commit>", or "New file" under Modules and Files', () => {
    expect(linkBadge(link('a', 'ok'), false)).toEqual({ kind: 'ok' })
    expect(linkBadge(link('a', 'missing'), false)).toEqual({ kind: 'notOnMain', sha: 'abc1234' })
    expect(linkBadge(link('a', 'missing'), true)).toEqual({ kind: 'newFile' })
    expect(linkBadge(link('a', 'unchecked'), true)).toBeNull()
    expect(linkBadge({ ...link('a', 'ok'), kind: 'external' }, false)).toBeNull()
  })

  test('the ranges of links know the section they are in (Modules and Files of a feature design)', () => {
    const md = ['# Design Document: Billing', '', '## Overview', '', 'See [a](../../src/a.ts).', '', '## Modules and Files', '', '- [new](../../src/new.ts) is added', '- **[bold](../../src/b.ts)**', ''].join('\n')
    const ranges = linkRanges(docOf(md, 'design'), 'design')
    expect(ranges.map(r => [r.href, r.inModulesAndFiles])).toEqual([
      ['../../src/a.ts', false],
      ['../../src/new.ts', true],
      ['../../src/b.ts', true],
    ])
    // a system design document has no Modules and Files rule
    expect(linkRanges(docOf(md, 'system_design'), 'system_design').every(r => !r.inModulesAndFiles)).toBe(true)
  })

  test('a #[[file:…]] or #[[folder:…]] reference is a link of its own, by the reference as written; never in a code span (BRN-3.3)', () => {
    const md = ['# Billing', '', '## Where it lives', '', 'The module is #[[folder:src/billing]]; its main files are #[[file:src/billing/invoice.ts]] and _#[[file:src/billing/charges.ts]]_.', '', 'Not `#[[file:src/x.ts]]`, and [a link](/src/a.ts) beside #[[file:src/a.ts]].', ''].join('\n')
    const doc = docOf(md, 'system_design')
    const ranges = linkRanges(doc, 'system_design')
    expect(ranges.map(r => r.href)).toEqual(['#[[folder:src/billing]]', '#[[file:src/billing/invoice.ts]]', '#[[file:src/billing/charges.ts]]', '/src/a.ts', '#[[file:src/a.ts]]'])
    for (const r of ranges) expect(doc.textBetween(r.from, r.to)).toBe(r.href.startsWith('#[[') ? r.href : 'a link')
    // each gets its status: the file mark when found, "Not on main" when not
    const link = (href: string, targetPath: string, status: DocumentLink['status']): DocumentLink => ({ id: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b', kind: 'code', href, targetPath, targetDocumentId: null, lineFrom: null, lineTo: null, status, checkedCommitSha: 'abc1234def0000000000000000000000000000ab', checkedAt: null })
    let state = EditorState.create({ doc, plugins: [linkStatusPlugin('system_design', (k: string) => k)] })
    state = state.apply(state.tr.setMeta(linkStatusKey, { links: [link('#[[folder:src/billing]]', 'src/billing', 'ok'), link('#[[file:src/billing/invoice.ts]]', 'src/billing/invoice.ts', 'ok'), link('#[[file:src/billing/charges.ts]]', 'src/billing/charges.ts', 'missing')], code: CODE_OF_TODAY }))
    const statuses = linkStatusKey.getState(state)!.decorations.find().filter(d => (d as unknown as { type: { attrs?: Record<string, string> } }).type.attrs?.['data-link-status']).map(d => [doc.textBetween(d.from, d.to), (d as unknown as { type: { attrs: Record<string, string> } }).type.attrs['data-link-status']])
    expect(statuses).toEqual([
      ['#[[folder:src/billing]]', 'ok'],
      ['#[[file:src/billing/invoice.ts]]', 'ok'],
      ['#[[file:src/billing/charges.ts]]', 'missing'],
    ])
  })

  test("the marks come back after the shared document's own changes: its first content and someone else's edits", () => {
    const full: DocumentLink = { id: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b', kind: 'code', href: '../../src/a.ts', targetPath: 'src/a.ts', targetDocumentId: null, lineFrom: null, lineTo: null, status: 'missing', checkedCommitSha: 'abc1234def0000000000000000000000000000ab', checkedAt: null }
    const content = docOf('# Billing\n\nSee [a](../../src/a.ts).\n', 'system_design')
    const marks = (state: EditorState) => linkStatusKey.getState(state)!.decorations.find().length
    // the list read before the content came (a viewer's page, where no edit reads it again)
    let state = EditorState.create({ doc: docOf('# Billing\n', 'system_design'), plugins: [linkStatusPlugin('system_design', (k: string) => k)] })
    state = state.apply(state.tr.setMeta(linkStatusKey, { links: [full], code: CODE_OF_TODAY }))
    expect(marks(state)).toBe(0)
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, content.content).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    expect(marks(state)).toBe(2)
    // someone else's edit replaces the block: still marked
    const edited = docOf('# Billing\n\nThey wrote. See [a](../../src/a.ts).\n', 'system_design')
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, edited.content).setMeta(ySyncPluginKey, { isChangeOrigin: true }))
    expect(marks(state)).toBe(2)
    // one's own typing maps them
    state = state.apply(state.tr.insertText('Now ', state.doc.content.size - 'They wrote. See a.'.length - 1))
    expect(marks(state)).toBe(2)
  })

  test('the check\'s state as a sentence: paused, suspended, removed, failed, checked', () => {
    const base = { repositoryId: 'r', checkedAt: null, commitSha: null, attemptedAt: null, nextCheckAt: null, error: null, paused: false }
    expect(checkSentence({ ...base, paused: true }).key).toBe('specs.designDocs.check.paused')
    expect(checkSentence({ ...base, error: 'installation_suspended' }).key).toBe('specs.designDocs.check.suspended')
    expect(checkSentence({ ...base, error: 'installation_removed' }).key).toBe('specs.designDocs.check.removed')
    expect(checkSentence({ ...base, error: 'github_unavailable' }).key).toBe('specs.designDocs.check.failed')
    expect(checkSentence({ ...base, checkedAt: '2026-12-03T10:00:00.000Z', commitSha: 'f'.repeat(40) })).toEqual({ key: 'specs.designDocs.check.checked', values: { sha: 'fffffff' } })
  })

  test("RPO-2.1: a GitLab repository's check never says GitHub, and each reason has its own sentence", () => {
    const base = { repositoryId: 'r', checkedAt: null, commitSha: null, attemptedAt: null, nextCheckAt: null, paused: false }
    const said = (error: LinkCheckState['error'], provider?: 'gitlab' | 'azure_devops' | 'bitbucket') => {
      const s = checkSentence({ ...base, error, ...(provider ? { provider } : {}) })
      return t(s.key, { ...s.values, ...(s.hostKey ? { host: t(s.hostKey) } : {}) })
    }
    expect(said('github_unavailable')).toBe('The last check could not reach GitHub and will be tried again. Links keep their last status.')
    expect(said('host_unavailable', 'gitlab')).toBe('The last check could not reach GitLab and will be tried again. Links keep their last status.')
    expect(said('rate_limited', 'gitlab')).toContain('GitLab')
    expect(said('access_refused', 'gitlab')).toStartWith("GitLab refuses the connection's credential")
    expect(said('missing_scope', 'gitlab')).toContain('the scope read_api or api')
    expect(said('reading_files', 'gitlab')).toBe('The list of files is being read from GitLab. The links are checked as soon as it is complete.')
    for (const error of ['host_unavailable', 'rate_limited', 'access_refused', 'missing_scope', 'reading_files', 'repository_removed', 'not_supported', null] as const) {
      expect(said(error, 'gitlab')).not.toContain('GitHub')
      expect(said(error, 'gitlab')).not.toContain('{{')
    }
    // RPO-3.2: the same sentences for Azure DevOps, whose permission has its own name
    expect(said('host_unavailable', 'azure_devops')).toBe('The last check could not reach Azure DevOps and will be tried again. Links keep their last status.')
    expect(said('access_refused', 'azure_devops')).toStartWith("Azure DevOps refuses the connection's credential")
    expect(said('missing_scope', 'azure_devops')).toContain('the permission Read in Azure DevOps')
    // RPO-4: and for Bitbucket
    expect(said('host_unavailable', 'bitbucket')).toBe('The last check could not reach Bitbucket and will be tried again. Links keep their last status.')
    expect(said('missing_scope', 'bitbucket')).toContain('the permission to read repositories in Bitbucket')
  })

  test("RPO-2.1: what the path search says when a GitLab repository cannot be searched", () => {
    const failed = (code: string, details?: unknown) => searchErrorKey(new PlatformApiError({ status: 409, code: code as never, message: 'x', requestId: 'r', details }))
    expect(t(failed('unavailable', { reason: 'reading_files' }))).toContain('is being read for the first time')
    expect(t(failed('conflict', { reason: 'missing_scope', scope: 'read_api' }))).toContain('the scope read_api or api')
    for (const reason of ['gitlab_access_unavailable', 'azure_devops_access_unavailable', 'bitbucket_access_unavailable']) expect(t(failed('conflict', { reason }))).toContain('needs a new one')
    expect(t(failed('conflict', { reason: 'provider_not_supported' }))).toContain('are not read here')
    expect(t(failed('unavailable', { reason: 'host_unavailable' }))).toBe('The search did not work. Try again.')
    expect(t(failed('not_found'))).toContain('has no default branch')
  })
})

describe('unsafe addresses are text (AC12)', () => {
  const md = '# Auth\n\n[a](javascript:alert(1)) and [b](data:text/html,x) and [c](https://example.com/x)\n'
  test('in the editor: drawn as text (never an <a>), no status, and the stored Markdown keeps them as written', () => {
    const doc = docOf(md, 'system_design')
    const drawn: Array<[string, string]> = []
    doc.descendants(node => {
      for (const m of node.marks) {
        if (m.type.name !== N.link) continue
        const out = m.type.spec.toDOM!(m, true) as unknown as [string, ...unknown[]]
        drawn.push([String(m.attrs.href), out[0]])
      }
    })
    expect(drawn).toEqual([
      ['javascript:alert(1)', 'span'],
      ['data:text/html,x', 'span'],
      ['https://example.com/x', 'a'],
    ])
    expect(linkRanges(doc, 'system_design').map(r => r.href)).toEqual(['https://example.com/x'])
    expect(serializeSpecDoc(doc)).toBe(md)
    expect(opensAsLink('javascript:alert(1)')).toBe(false)
    expect(opensAsLink('data:text/html,x')).toBe(false)
  })

  test('in the Links tab, "Linked from" and on the Design page: text, never an <a>', () => {
    for (const href of ['javascript:alert(1)', 'data:text/html,x']) {
      const html = render(<LinkAddress link={{ kind: 'external', href }} />)
      expect(html).not.toContain('<a')
      expect(html).toContain('data-link-text')
    }
    expect(render(<LinkAddress link={{ kind: 'external', href: 'https://example.com/x' }} />)).toContain('rel="noopener noreferrer nofollow"')
    const listed = (...items: DesignDocumentSummary[]) => render(<DesignLists orgSlug="acme" projectKey="NEX" orgId="o" client={{ call: async () => ({}) } as never} items={items} />)
    const auth: DesignDocumentSummary = { id: '00000000-0000-4000-8000-000000000001', projectId: 'p', name: 'auth', title: 'Auth service', scope: 'service', exportPath: '.nexgile/steering/design-auth.md', repositoryId: null, categoryId: null, categoryName: null, decision: null, revision: 1, links: { code: 1, document: 0, external: 2, ok: 1, missing: 0, outsideRepo: 0, unchecked: 2 }, checkedAt: null, createdAt: '2026-12-03T10:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z' }
    const page = listed(auth)
    expect(page).toContain('data-design-scope="service"')
    expect(page).toContain('href="/o/acme/specs/NEX/design/auth"')
    expect(page).not.toContain('javascript:')
    // MAP-4: the designs of features have a group once there is one
    expect(page).not.toContain('data-design-scope="feature"')
    const both = listed(auth, { ...auth, id: '00000000-0000-4000-8000-000000000002', name: 'sign-in', title: 'Sign in', scope: 'feature', featureId: '00000000-0000-4000-8000-000000000003', featureTitle: 'Sign in' })
    expect(both.slice(both.indexOf('data-design-scope="feature"'))).toContain('href="/o/acme/specs/NEX/design/sign-in"')
  })
})
