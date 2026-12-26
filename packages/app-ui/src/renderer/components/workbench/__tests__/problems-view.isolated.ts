/** The Problems view of a repository with thousands of problems draws the first rows only. Its own process: it replaces a module. */
import { afterEach, describe, expect, mock, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resetEditorStatus, setFileProblems, setProblemsRoot, type Problem } from '../../../lib/editor-status'

// The client of the language servers brings Monaco, which only a browser loads
mock.module('../language-client', () => ({ restartLanguageServers: () => {}, startLanguageServersAgain: () => {}, useLanguageServerStatuses: () => [], useUnservedFiles: () => new Set() }))
const { default: ProblemsView } = await import('../ProblemsView')

const report = (files: number, each: number) => {
  setProblemsRoot('/work')
  for (let f = 0; f < files; f++) {
    const path = `/work/pkg/${f}.py`
    setFileProblems(path, Array.from({ length: each }, (_, i): Problem => ({ path, line: i + 1, column: 1, severity: 'error', message: 'Import could not be resolved' })), 'lsp.python')
  }
  // Tells the views what waits for the next step
  setProblemsRoot('/work/pkg')
}
const drawn = () => {
  const html = renderToStaticMarkup(createElement(ProblemsView, { root: '/work/pkg', roots: ['/work/pkg'], sessionId: null }))
  return { files: html.split('data-testid="problems-file"').length - 1, items: html.split('data-testid="problems-item"').length - 1, more: html.includes('problems-more') }
}

afterEach(() => resetEditorStatus())

describe('Problems view', () => {
  test('draws every row of a short list', () => {
    report(10, 5)
    expect(drawn()).toEqual({ files: 10, items: 50, more: false })
  })

  test('draws the first 200 rows of a long one, the rest as the list is scrolled', () => {
    report(800, 5)
    const { files, items, more } = drawn()
    expect(files + items).toBe(200)
    expect(more).toBe(true)
  })
})
