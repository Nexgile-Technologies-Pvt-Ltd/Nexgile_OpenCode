/**
 * SPC-03 failure handling: a document the editor cannot open says so, with a link that downloads its Markdown
 * (SPC-01's `GET …/documents/:id/markdown`), and the report names the document and the error's name only.
 */
import { describe, expect, test } from 'bun:test'
import { createElement, type ReactElement } from 'react'
import { DocumentOpenFailed, EditorBoundary, markdownDownloadPath } from '../EditorBoundary'
import { editorReportOf } from '../report'
import { render, textOf } from '../../__tests__/fixtures'

describe('a document that cannot be opened', () => {
  test('says so, with a link that downloads its Markdown', () => {
    const html = render(createElement(DocumentOpenFailed, { orgId: 'org 1', documentId: 'doc/2', fileName: 'tasks.md' }))
    expect(textOf(html)).toContain('This document could not be opened. Download its Markdown')
    expect(markdownDownloadPath('org 1', 'doc/2')).toBe('/api/v1/orgs/org%201/documents/doc%2F2/markdown')
    expect(html).toContain('href="/api/v1/orgs/org%201/documents/doc%2F2/markdown"')
    expect(html).toContain('download="tasks.md"')
    expect(html).toContain('role="alert"')
  })

  test('the boundary shows the fallback once the editor threw; the report holds the document id and the error name', () => {
    const broke = new RangeError('words from the document')
    expect(EditorBoundary.getDerivedStateFromError(broke)).toEqual({ failed: true, error: broke })
    const fallback = createElement('p', null, 'fallback')
    const editor = createElement('p', null, 'editor')
    const boundary = new EditorBoundary({ documentId: 'd1', fallback, children: editor })
    expect(boundary.render()).toBe(editor)
    boundary.state = { failed: true, error: broke }
    expect(render(boundary.render() as ReactElement)).toBe('<p>fallback</p>')
    const report = editorReportOf(broke, 'open', 'd1')
    expect(report).toEqual({ message: 'Spec editor open: RangeError', tags: { area: 'specs.editor', what: 'open' }, extra: { documentId: 'd1' } })
    expect(JSON.stringify(report)).not.toContain('words from the document')
  })
})
