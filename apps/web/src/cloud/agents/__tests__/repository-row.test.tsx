/**
 * One repository of the start-up view, rendered on the server (no effects run), as code-index-lines.test.tsx does: who
 * is offered Try again after a failed checkout. The runner takes a new checkout from the workspace's owner and editors.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { CloudRepositoryStatus } from '@nexgile/shared/protocol'
import { RepositoryRow } from '../WorkspaceStartup'

// As code-index-lines.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const FAILED = { path: 'github/acme/app', nameWithOwner: 'acme/app', state: 'failed', trusted: false, error: { code: 'clone_failed', message: 'fatal: not found' } } as unknown as CloudRepositoryStatus

function row(mayRetry: boolean, repo = FAILED): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ul><RepositoryRow repo={repo} syncing={false} mayRetry={mayRetry} onSync={() => {}} /></ul>
    </I18nextProvider>,
  )
}

describe('a failed checkout', () => {
  test('the owner and an editor get Try again', () => {
    expect(row(true)).toContain('Try again</button>')
  })

  test('a viewer reads who can try again, and gets no button', () => {
    const html = row(false)
    expect(html).toContain('fatal: not found')
    expect(html).toContain('owner or an editor can try again.')
    expect(html).not.toContain('<button')
  })

  test('nothing of it once the checkout is there', () => {
    expect(row(false, { ...FAILED, state: 'ready', trusted: true, error: undefined } as unknown as CloudRepositoryStatus)).not.toContain('try again')
  })
})

describe('a repository that the connection lost', () => {
  const LOST = { ...FAILED, state: 'disconnected', error: undefined } as unknown as CloudRepositoryStatus

  test('says what became of it, to everybody, and offers nothing that cannot help', () => {
    for (const mayRetry of [true, false]) {
      const html = row(mayRetry, LOST)
      expect(html).toContain('Nexgile no longer reaches this repository.')
      expect(html).not.toContain('<button')
    }
  })

  test('nothing of it at a repository that is there', () => {
    expect(row(true, { ...LOST, state: 'ready' })).not.toContain('no longer reaches')
  })
})
