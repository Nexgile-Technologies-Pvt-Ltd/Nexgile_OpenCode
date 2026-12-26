/**
 * The Permissions tab of a creation: a page whose buttons run a tool or a script asks once, so what the person allowed
 * is listed there with Remove (it had been only in an older page's own view, which nothing opens any more).
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { ArtifactConfig } from '@nexgile/core/types'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { LoadedPage, PageActionGrant } from '@nexgile/shared/pages/types'
import { I18nextProvider } from 'react-i18next'
import { ArtifactPermissions } from '../ArtifactPermissions'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const grant = (id: string, action: PageActionGrant['action']): PageActionGrant => ({ id, action, contentDigest: 'd1', createdAt: Date.now(), expiresAt: Date.now() + 30 * 86_400_000 }) as PageActionGrant
const pageWith = (grants: PageActionGrant[]): LoadedPage => ({ config: { id: 'p1', slug: 'tenant-list', name: 'Tenant list', contentDigest: 'd1', grants } }) as unknown as LoadedPage
const artifact = { id: 'tenant-list', type: 'html', name: 'Tenant list' } as unknown as ArtifactConfig
const tab = (page?: LoadedPage) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}><ArtifactPermissions workspaceId="w1" artifact={artifact} declared={[]} page={page} /></I18nextProvider>,
)

describe('the Permissions tab of a page with actions', () => {
  test('lists each allowed action, a script with its warning colour, and Remove', () => {
    const html = tab(pageWith([
      grant('g1', { kind: 'mcp', sourceSlug: 'limits', toolName: 'read_limit' }),
      grant('g2', { kind: 'script', script: 'scripts/slow-check.ts' }),
    ]))
    expect(html).toContain('Approved actions')
    expect(html).toContain('Run tool “read_limit” on limits')
    expect(html).toContain('Run script “scripts/slow-check.ts” on this workspace&#x27;s computer')
    expect(html.match(/>Remove</g)).toHaveLength(2)
  })

  test('says so when all were removed, and shows no part for a page that never asked', () => {
    expect(tab(pageWith([]))).toContain('This page has no approved actions.')
    expect(tab()).not.toContain('Approved actions')
  })
})
