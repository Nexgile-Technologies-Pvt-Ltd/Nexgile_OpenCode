/**
 * RPO-1 in the web app: code links into the project's other repositories. The picker asks which repository only when
 * there is more than one; a path of another repository is inserted as a reference that names it, at the cursor or after
 * the selected text; the badge, the Links tab, the Design page and the Connected tab say the repository and when it is
 * not connected; the Design page's note about links that may be in another repository, and what its check answers.
 */
import { describe, expect, test } from 'bun:test'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { DocumentLink, LinksElsewhere } from '@nexgile/platform-client'
import { N, parseSpecMarkdown, serializeSpecDoc, specSchema } from '@nexgile/spec-editor'
import { i18n, render } from '../../__tests__/fixtures'
import { codePlace, codeStatusKey } from '../../features/connected-model'
import { insertLink, insertReference, LinkPickerDialog, pickerRepositories, RepositoryChoice } from '../CodeLinkPicker'
import { linkRanges, linkStatusKey, linkStatusPlugin } from '../LinkStatusDecorations'
import { isOwnPage, linkStatusText } from '../LinksPanel'
import { checkSentence, CODE_OF_TODAY, linkBadge, notConnected } from '../links-model'
import { elsewhereLines, MissingHereNote } from '../MissingHereNote'

const t = (key: string, values?: Record<string, unknown>): string => i18n.t(key, values)
const SHA = 'abc1234def0000000000000000000000000000ab'
const API = { name: 'acme/api', id: '01900000-0000-7000-8000-000000000002' }
const link = (o: Partial<DocumentLink>): DocumentLink => ({
  id: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b',
  kind: 'code',
  href: '#[[file:acme/api//src/a.ts]]',
  targetPath: 'src/a.ts',
  targetDocumentId: null,
  lineFrom: null,
  lineTo: null,
  status: 'ok',
  checkedCommitSha: SHA,
  checkedAt: null,
  ...o,
})

describe('the picker', () => {
  const repo = (id: string, fullName: string, removed = false) => ({ id, fullName, removed })
  test("the document's own repository comes first; removed ones are left out", () => {
    expect(pickerRepositories([repo('1', 'acme/api'), repo('2', 'acme/web'), repo('3', 'acme/old', true)], '2')).toEqual([
      { id: '2', fullName: 'acme/web' },
      { id: '1', fullName: 'acme/api' },
    ])
    // its own one, removed from GitHub, stays: the search says why it does not work
    expect(pickerRepositories([repo('1', 'acme/api'), repo('2', 'acme/web', true)], '2').map(r => r.id)).toEqual(['2', '1'])
  })

  test('with one repository there is no choice, so the dialog is as it was; with two a labelled one', () => {
    const props = { id: 'x', own: '2', value: '2', onChange() {} }
    expect(render(<RepositoryChoice {...props} repositories={[]} />)).toBe('')
    expect(render(<RepositoryChoice {...props} repositories={[repo('2', 'acme/web')]} />)).toBe('')
    const html = render(<RepositoryChoice {...props} repositories={[repo('2', 'acme/web'), repo('1', 'acme/<api>')]} />)
    expect(html).toContain('<label for="x"')
    expect(html).toContain('Repository</label>')
    expect(html).toContain('<option value="2" selected="">acme/web (this document&#x27;s)</option><option value="1">acme/&lt;api&gt;</option>')
    const dialog = render(<LinkPickerDialog orgId="o" projectId="p" documentId="d" filePath="a.md" repositoryId="2" mode="code" onChoose={() => {}} onClose={() => {}} />)
    expect(dialog).not.toContain('data-link-picker-repository')
  })

  const editorOf = (markdown: string, select: (doc: ProseMirrorNode) => [number, number], editable = true) => {
    const doc = ProseMirrorNode.fromJSON(specSchema('system_design'), parseSpecMarkdown(markdown, 'system_design').doc)
    let state = EditorState.create({ doc })
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, ...select(doc))))
    const editor = {
      isEditable: editable,
      get state() {
        return state
      },
      view: { dispatch: (tr: typeof state.tr) => void (state = state.apply(tr)) },
    }
    return { editor: editor as never, markdown: () => serializeSpecDoc(state.doc), state: () => state }
  }
  const at = (doc: ProseMirrorNode, text: string): number => {
    let found = -1
    doc.descendants((node, pos) => {
      const i = node.isText ? node.text!.indexOf(text) : -1
      if (found < 0 && i >= 0) found = pos + i
    })
    return found
  }
  const REFERENCE = '#[[file:acme/api//app/[id]/__init__.py]]'

  test('a reference goes in at the cursor as written, also inside bold and code, where it stays a link', () => {
    for (const md of ['# T\n\nSee here.\n', '# T\n\nSee **here now**.\n', '# T\n\nSee `here now`.\n']) {
      const e = editorOf(md, doc => [at(doc, 'here') + 4, at(doc, 'here') + 4])
      expect(insertReference(e.editor, REFERENCE)).toBe(true)
      expect(e.markdown()).toContain(REFERENCE)
      expect(linkRanges(e.state().doc, 'system_design').map(r => r.href)).toEqual([REFERENCE])
    }
  })

  test('the selected text stays, with the reference after it; nothing is written in a read-only editor', () => {
    const e = editorOf('# T\n\nThe order code is new.\n', doc => [at(doc, 'order'), at(doc, 'order') + 'order code'.length])
    insertReference(e.editor, REFERENCE)
    expect(e.markdown()).toBe(`# T\n\nThe order code (${REFERENCE}) is new.\n`)
    const locked = editorOf('# T\n\nx\n', () => [4, 4], false)
    expect(insertReference(locked.editor, REFERENCE)).toBe(false)
    expect(locked.markdown()).toBe('# T\n\nx\n')
  })

  test('at the end of a sentence or in a word it stands apart, and not twice', () => {
    const put = (text: string, before: string) => {
      const e = editorOf(`# T\n\n${text}\n`, doc => [at(doc, before) + before.length, at(doc, before) + before.length])
      insertLink(e.editor, '../../gate', 'gate')
      return e.markdown().slice('# T\n\n'.length).trim()
    }
    const LINK = '[gate](../../gate)'
    expect(put('What it leaves to others.', 'others.')).toBe(`What it leaves to others. ${LINK}`)
    expect(put('Served by the way in.', 'by ')).toBe(`Served by ${LINK} the way in.`)
    expect(put('See (x) for it.', 'See (')).toBe(`See (${LINK} x) for it.`)
    expect(put('See the end.', 'the')).toBe(`See the ${LINK} end.`)
    expect(put('入口は次の', '入口は')).toBe(`入口は${LINK}次の`)
    const e = editorOf('# T\n\nSee it.\n', doc => [at(doc, 'it') + 2, at(doc, 'it') + 2])
    insertReference(e.editor, REFERENCE)
    expect(e.markdown()).toBe(`# T\n\nSee it ${REFERENCE}.\n`)
  })

  test('in a diagram or a code block, whose text is no link, the link goes right after the block', () => {
    const fence = (language: string) => `# T\n\n\`\`\`${language}\nflowchart LR\n\`\`\`\n`
    for (const language of ['mermaid', 'csharp']) {
      for (const [from, to] of [[4, 4], [0, 9]] as const) {
        const select = (doc: ProseMirrorNode): [number, number] => [at(doc, 'flowchart') + from, at(doc, 'flowchart') + to]
        const link = editorOf(fence(language), select)
        expect(insertLink(link.editor, '../../src/a.ts', 'a.ts')).toBe(true)
        expect(link.markdown()).toBe(`${fence(language)}\n[a.ts](../../src/a.ts)\n`)
        expect(link.state().selection.$from.parent.textContent).toBe('a.ts')

        const reference = editorOf(fence(language), select)
        expect(insertReference(reference.editor, REFERENCE)).toBe(true)
        expect(reference.markdown()).toBe(`${fence(language)}\n${REFERENCE}\n`)
        expect(linkRanges(reference.state().doc, 'system_design').map(r => r.href)).toEqual([REFERENCE])
      }
    }
  })
})

describe('what is said of a link', () => {
  const gone = link({ status: 'unchecked', checkedCommitSha: null, repository: { name: 'acme/gone', id: null } })
  test('the badge: a repository that is not connected says so; the others as for any link', () => {
    expect(notConnected(gone)).toBe(true)
    expect(notConnected(link({ status: 'unchecked', repository: API }))).toBe(false)
    expect(notConnected(link({ status: 'unchecked' }))).toBe(false)
    expect(notConnected(link({ status: 'outside_repo', repository: { name: 'acme/gone', id: null } }))).toBe(false)
    expect(linkBadge(gone, true)).toEqual({ kind: 'notConnected' })
    expect(linkBadge(link({ repository: API }), false)).toEqual({ kind: 'ok' })
    expect(linkBadge(link({ status: 'missing', repository: API }), false)).toEqual({ kind: 'notOnMain', sha: 'abc1234' })
  })

  test('the editor marks a reference with brackets in its path, and one into a repository that is not connected', () => {
    const md = '# T\n\n#[[file:acme/api//app/[id]/page.tsx]] and #[[file:acme/gone//a.ts]] and #[[file:a.ts]].\n'
    const doc = ProseMirrorNode.fromJSON(specSchema('system_design'), parseSpecMarkdown(md, 'system_design').doc)
    let state = EditorState.create({ doc, plugins: [linkStatusPlugin('system_design', (k: string) => k)] })
    state = state.apply(state.tr.setMeta(linkStatusKey, { links: [link({ href: '#[[file:acme/api//app/[id]/page.tsx]]', repository: API }), { ...gone, href: '#[[file:acme/gone//a.ts]]' }], code: CODE_OF_TODAY }))
    const marked = linkStatusKey.getState(state)!.decorations.find().flatMap(d => {
      const status = (d as unknown as { type: { attrs?: Record<string, string> } }).type.attrs?.['data-link-status']
      return status ? [[doc.textBetween(d.from, d.to), status]] : []
    })
    expect(marked[0]).toEqual(['#[[file:acme/api//app/[id]/page.tsx]]', 'ok'])
    expect(marked[1]![0]).toBe('#[[file:acme/gone//a.ts]]')
    expect(marked).toHaveLength(2)
  })

  test('the Links tab and the Design page: the repository, then the status', () => {
    expect(linkStatusText(t, link({ repository: API }))).toBe('acme/api: Found at abc1234')
    expect(linkStatusText(t, link({ status: 'missing', repository: API }))).toBe('acme/api: Not on main at abc1234')
    expect(linkStatusText(t, gone)).toBe('acme/gone: Not connected to this project')
    // a link without a repository as before
    expect(linkStatusText(t, link({ status: 'missing' }))).toBe('Not on main at abc1234')
    // the file can be there with fewer lines than the link says
    expect(linkStatusText(t, link({ status: 'missing', lineFrom: 500 }))).toBe('File or lines not on main at abc1234')
    expect(linkBadge(link({ status: 'missing', lineFrom: 500 }), false)).toEqual({ kind: 'notOnMain', sha: 'abc1234', lines: true })
    expect(linkStatusText(t, link({ kind: 'external', href: 'https://example.com' }))).toBe(t('specs.designDocs.kind.external'))
    // a mention of a component or a work item is an address of this app, not an outside one
    expect(isOwnPage(link({ kind: 'external', href: 'https://app.test/o/acme/specs/NEX/design/components/Billing' }), 'https://app.test')).toBe(true)
    expect(isOwnPage(link({ kind: 'external', href: 'https://app.test.evil.example/o/acme' }), 'https://app.test')).toBe(false)
  })

  test('the Connected tab: the place as the document writes it, and the reason', () => {
    const c = { id: 'x', href: 'h', targetPath: 'src/a.ts', lineFrom: 10, lineTo: 20, status: 'ok' as const }
    expect(codePlace(c)).toBe('src/a.ts:10-20')
    expect(codePlace({ ...c, repository: API })).toBe('acme/api//src/a.ts:10-20')
    expect(codePlace({ ...c, repository: API, lineFrom: null, lineTo: null })).toBe('acme/api//src/a.ts')
    expect(codeStatusKey({ ...c, repository: { name: 'acme/gone', id: null }, status: 'unchecked' })).toBe('specs.designDocs.status.notConnected')
    expect(codeStatusKey({ ...c, status: 'unchecked' })).toBe('specs.features.connected.codeStatus.unchecked')
  })

  test('a check that read no commit of its own repository says the links are checked', () => {
    expect(checkSentence({ checkedAt: '2026-12-22T10:00:00.000Z', commitSha: null, error: null })).toEqual({ key: 'specs.designDocs.check.checkedOthers' })
    expect(checkSentence({ checkedAt: null, commitSha: null, error: null })).toEqual({ key: 'specs.designDocs.check.never' })
  })
})

describe('the note about links that are missing here', () => {
  const NOTHING: LinksElsewhere = { suggestions: 0, documents: 0, found: 0, several: 0, nowhere: 0, waiting: 0, more: false, notRead: [] }
  const note = (o: Partial<Parameters<typeof MissingHereNote>[0]>) =>
    render(<MissingHereNote orgId="o" projectId="p" missing={{ links: 3, documents: 2 }} maySuggest client={{ call: async () => ({}) } as never} onChecked={() => {}} {...o} />)
  const said = (answer: Partial<LinksElsewhere>) => elsewhereLines({ ...NOTHING, ...answer }).map(({ id, values }) => t(`specs.designDocs.elsewhere.${id}`, values))

  test('nothing without such links; with them the count, and the button for people who may suggest', () => {
    expect(note({ missing: null })).toBe('')
    const html = note({})
    expect(html).toContain('data-missing-here="3/2"')
    expect(html).toContain('3 code links point to paths that are not in their document&#x27;s own repository (documents: 2).')
    expect(html).toContain('Check links that are missing here in the other repositories</button>')
    const reader = note({ maySuggest: false })
    expect(reader).toContain('data-missing-here="3/2"')
    expect(reader).not.toContain('<button')
    expect(note({ missing: { links: 1, documents: 1 } })).toContain('1 code link points to a path that is not in its document&#x27;s own repository (documents: 1).')
  })

  test('the answer: what was suggested and what is left to a person, each in its sentence', () => {
    expect(said({ suggestions: 2, documents: 1, found: 2, several: 1, nowhere: 3, waiting: 1, more: true, notRead: [{ fullName: 'acme/a', error: 'rate_limited' }, { fullName: 'acme/b', error: 'paused' }] })).toEqual([
      '2 suggestions were written (documents: 1). Open the documents to accept or reject them.',
      '1 path is in more than one repository. Edit its link to name the one you mean.',
      '3 paths are in none of the other repositories.',
      '1 document still has suggestions of an earlier check to review.',
      'These repositories could not be read: acme/a, acme/b. Check again later.',
      'There are more documents with such links. Check again for the next ones.',
    ])
    expect(said({ found: 1 })).toEqual(['1 path is in another repository, but no suggestion could be written. Edit its link, or check again later.'])
    expect(said({})).toEqual(['There was nothing left to check.'])
  })
})
