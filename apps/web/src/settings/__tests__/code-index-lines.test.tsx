/**
 * SAG-07 step 5: the "Code index" dialog's lines, rendered on the server (no effects run), as
 * unsupported-page.test.tsx does: the polite live region, one line per repository in each state, the notes, the cached
 * note of a stopped or slow workspace, Rebuild index only for those who may and only while the workspace runs, names as
 * text, and never the runner's own message. Clicks, the calls and axe: apps/web/e2e/code-index.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import type { CodeIndexAnswer, CodeIndexRepository } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { CodeIndexLines, type CodeIndexLinesProps } from '../pages/CodeIndexLines'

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

const NOW = Date.parse('2026-12-01T09:03:00.000Z')
const AT = '2026-12-01T09:00:00.000Z'
const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

function repo(n: number, overrides: Partial<CodeIndexRepository> = {}): CodeIndexRepository {
  return {
    repositoryId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    fullName: `acme/app-${n}`,
    state: 'ready',
    fileCount: 12_345,
    chunkCount: 40_000,
    symbolCount: 9_000,
    truncated: false,
    leftOut: null,
    commit: COMMIT,
    pendingCommit: null,
    pendingPushes: 0,
    lastError: null,
    indexedAt: AT,
    updatedAt: AT,
    ...overrides,
  }
}

function render(props: Partial<CodeIndexLinesProps> & { repositories?: CodeIndexRepository[]; cached?: boolean } = {}): string {
  const { repositories = [repo(1)], cached = false, ...rest } = props
  const answer: CodeIndexAnswer | null = 'answer' in props ? props.answer! : { repositories, cached }
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <CodeIndexLines ws={{ state: 'running' }} failed={false} manager rebuilding={null} onRebuild={() => {}} now={NOW} {...rest} answer={answer} />
    </I18nextProvider>,
  )
}

/** The text of the elements with `attribute`, in order. */
function texts(html: string, attribute: string): string[] {
  return [...html.matchAll(new RegExp(`<span[^>]*${attribute}=""[^>]*>([^<]*)</span>`, 'g'))].map(m => m[1]!.replace(/&#x27;/g, "'").replace(/&amp;/g, '&'))
}

describe('the code index lines', () => {
  test('a polite live region holds the lines, labelled, one per repository with its state', () => {
    const html = render({ repositories: [repo(1), repo(2, { state: 'indexing' }), repo(3, { pendingCommit: 'b'.repeat(40), pendingPushes: 2 })] })
    expect(html).toStartWith('<div aria-live="polite"')
    expect(html).toContain('aria-label="Code index of each repository"')
    expect([...html.matchAll(/data-code-index-state="(\w+)"/g)].map(m => m[1])).toEqual(['ready', 'indexing', 'waiting'])
    expect(texts(html, 'data-code-index-line')).toEqual([
      'Ready, 12,345 files, at a1b2c3d, updated 3 minutes ago',
      'Indexing…',
      'Waiting for the workspace to start (2 pushes since)',
    ])
  })

  test('the reading line until the first answer, and nothing of it once a read failed', () => {
    expect(render({ answer: null })).toContain('Reading the code index…')
    expect(render({ answer: null, failed: true })).not.toContain('Reading the code index…')
    expect(render({ repositories: [] })).toContain('This workspace checks out no repository.')
  })

  test('notes: the last failure beside a usable index, and the file limit', () => {
    const html = render({ repositories: [repo(1, { truncated: true, lastError: { code: 'fetch_failed', message: 'fatal: could not read Username for https://github.com', at: AT } })] })
    expect(texts(html, 'data-code-index-note')).toEqual([
      'The last update failed: the default branch could not be fetched. The previous index still answers.',
      'Only the first 20,000 files are indexed.',
    ])
    expect(html).not.toContain('Username')
  })

  test('Rebuild index per repository for those who may, while the workspace runs', () => {
    const html = render({ repositories: [repo(1), repo(2)] })
    expect([...html.matchAll(/data-code-index-rebuild="([^"]+)"/g)].map(m => m[1])).toEqual(['acme/app-1', 'acme/app-2'])
    expect(html).toContain('aria-label="Rebuild the index of acme/app-1"')
    expect(render({ manager: false })).not.toContain('data-code-index-rebuild')
    // A rebuild being asked: every button waits
    expect([...render({ repositories: [repo(1), repo(2)], rebuilding: repo(1).repositoryId }).matchAll(/<button[^>]*disabled=""/g)]).toHaveLength(2)
  })

  test('a stopped workspace: the last status it reported, no Rebuild, and the reason', () => {
    const html = render({ ws: { state: 'stopped' }, cached: true })
    expect(html).toContain('The workspace is not running: this is the last status it reported.')
    expect(html).not.toContain('data-code-index-rebuild')
    expect(html).toContain('Start the workspace to rebuild an index.')
    expect(render({ ws: { state: 'stopped' }, cached: true, manager: false })).not.toContain('Start the workspace to rebuild an index.')
    expect(render({ cached: true })).toContain('The workspace did not answer in time: this is the last status it reported.')
    expect(render({ cached: false })).not.toContain('data-code-index-cached')
  })

  test('repository names are text, never HTML', () => {
    const html = render({ repositories: [repo(1, { fullName: 'acme/<img src=x onerror=alert(1)>' })] })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  test('CIX-1: the files that are not indexed, by reason, as the runner counted them; nothing before it did', () => {
    const html = render({
      repositories: [
        repo(1, {
          leftOut: {
            files: 7001,
            groups: [
              { reason: 'ignored', label: null, files: 5000 },
              { reason: 'over_limit', label: null, files: 1500 },
              { reason: 'unknown_type', label: '.xyz', files: 501 },
            ],
          },
        }),
        repo(2),
        repo(3, { leftOut: { files: 0, groups: [] } }),
        repo(4, { leftOut: { files: 1, groups: [{ reason: 'binary', label: null, files: 1 }] } }),
      ],
    })
    expect(html).toContain('7,001 files are not indexed:')
    expect(html).toContain('5,000 ignored (tool settings, keys and ignore files)')
    expect(html).toContain('1,500 over the 20,000 files the index takes')
    expect(html).toContain('501 .xyz (unknown type)')
    expect(html).toContain('1 file is not indexed:')
    expect(html.match(/data-code-index-left-out/g)).toHaveLength(2)
    // the runner names no file, so the dialog offers none
    expect(html).not.toContain('Show files')
  })
})
