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
import type { CloudRepositoryStatus, TrustSummary } from '@nexgile/shared/protocol'
import { RepositoryRow, TrustCard, trustQuestion } from '../WorkspaceStartup'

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

/** #1225: it said "Git could not check out the repository" next to "Ready", and offered nothing. */
describe('a checkout whose last fetch failed', () => {
  const OLD = { ...FAILED, state: 'ready', trusted: true, error: { code: 'git_error', message: 'fatal: unable to access' } } as unknown as CloudRepositoryStatus

  test('says that its files are as they were, not that there is no checkout, and can be tried again', () => {
    const html = row(true, OLD)
    expect(html).toContain('The latest changes could not be fetched. The files stay as they were.')
    expect(html).toContain('fatal: unable to access')
    expect(html).not.toContain('could not check out')
    expect(html).toContain('Try again</button>')
    expect(row(false, OLD)).toContain('owner or an editor can try again.')
  })

  test('names a reason somebody can do something about', () => {
    const html = row(true, { ...OLD, error: { code: 'auth_failed', message: 'HTTP 401' } })
    expect(html).toContain('The files stay as they were. The Git host refused access to this repository.')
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

/** QAL-1: the person who has to trust it often reads no code. */
describe('a repository that asks to be trusted', () => {
  const REPO = { path: 'github/acme/app', nameWithOwner: 'acme/app', state: 'ready', trusted: false } as unknown as CloudRepositoryStatus
  const NOTHING = { hooks: [], agents: [], steering: [], skills: [], contextFiles: [], other: [] }
  const HOOK = { file: '.nexgile/hooks.json', events: ['PostToolUse'], commands: ['npm test'] }
  const summary = (wouldLoad: Partial<Record<keyof typeof NOTHING, unknown[]>>, outsideLinks: string[] = []) => ({ wouldLoad: { ...NOTHING, ...wouldLoad }, outsideLinks, truncated: false, searchLimited: false }) as unknown as TrustSummary
  const card = (of: TrustSummary, isOwner = true, mayTrust?: boolean) =>
    renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <ul><TrustCard repo={REPO} view={{ summary: of, loading: false, trusting: false, changed: false, problem: null }} isOwner={isOwner} {...(mayTrust !== undefined && { mayTrust })} onTrust={() => {}} onRetry={() => {}} /></ul>
      </I18nextProvider>,
    )

  test('says what its files do, that commands run only where there are any, and whom to ask', () => {
    const texts = card(summary({ steering: ['.nexgile/steering/project.md'] }))
    expect(texts).toContain('The agent follows what these files say. You need not read them when your organisation looks after the repository.')
    expect(texts).not.toContain('hooks')
    expect(texts).toContain('Copy the question</button>')
    expect(card(summary({ hooks: [HOOK] }))).toContain('and the hooks run their commands in the workspace by themselves.')
    const none = card(summary({}))
    expect(none).toContain('This repository has no files that trusting would load.')
    expect(none).not.toContain('data-trust-explain')
  })

  test('nobody is told to ask about one that they cannot trust', () => {
    expect(card(summary({ steering: ['a.md'] }), false)).not.toContain('data-trust-ask')
    expect(card(summary({ steering: ['a.md'] }, ['link.md']))).not.toContain('data-trust-ask')
  })

  test('an owner whose roles do not let them trust reads why, and has no button for it (CTL-3)', () => {
    const texts = card(summary({ steering: ['a.md'] }), true, false)
    expect(texts).toContain('Your roles do not let you trust a repository.')
    expect(texts).not.toContain('data-trust-ask')
    expect(texts).not.toContain('Trust this repository</button>')
    expect(texts).not.toContain('data-waiting-owner')
    expect(card(summary({ steering: ['a.md'] }), true)).not.toContain('data-trust-right-missing')
  })

  test('the question names the repository and its files, each once and ten at most', () => {
    const asked = (of: Parameters<typeof summary>[0]) => trustQuestion('acme/app', summary(of), i18n.t, 'en')
    expect(asked({ steering: ['a.md', 'b.md'], contextFiles: ['a.md'] })).toBe('May I trust the repository acme/app in Nexgile? The agent then follows what these files say: a.md and b.md.')
    expect(asked({ hooks: [HOOK], skills: ['s.md'] })).toBe('May I trust the repository acme/app in Nexgile? The agent then follows what these files say, and the hooks among them run their commands by themselves: .nexgile/hooks.json and s.md.')
    expect(asked({ agents: Array.from({ length: 12 }, (_, i) => `f${i}.md`) })).toEndWith(', f9.md, and 2 more.')
    expect(asked({})).toBe('May I trust the repository acme/app in Nexgile? It has no files that the agent would follow.')
  })
})
