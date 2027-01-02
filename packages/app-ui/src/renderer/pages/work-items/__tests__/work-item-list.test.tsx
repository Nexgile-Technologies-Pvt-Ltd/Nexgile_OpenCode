/**
 * HND-03: the Work items list and the problem note, drawn without a window. Rows are buttons (keyboard), the selected
 * one is `aria-current`, an empty list says why, and a sign-in problem offers **Sign in to Nexgile Cloud**.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { CloudSpecProject, CloudWorkItemSummary } from '@nexgile/shared/cloud/work-items'
import { WorkItemList, type WorkItemListFilters } from '../WorkItemList'
import { ProblemNote } from '../ProblemNote'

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

const PROJECTS: CloudSpecProject[] = [{ organisation: 'acme-dev', id: '1d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e51', key: 'NEX', name: 'Specs demo' }]
const item = (key: string, title: string, status: CloudWorkItemSummary['status']): CloudWorkItemSummary => ({
  organisation: 'acme-dev',
  key,
  title,
  status,
  priority: 'high',
  type: 'feature',
  assignee: { id: 'me', name: 'Edith' },
  spec: null,
  url: 'https://cloud.example/o/acme-dev/specs/items/' + key,
  updatedAt: '2026-11-30T09:00:00.000Z',
})
const DEFAULT: WorkItemListFilters = { status: 'open', project: 'all', assignee: 'me' }

function draw(items: CloudWorkItemSummary[], filters = DEFAULT, selected: { organisation: string; key: string } | null = null, unread = false): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <WorkItemList items={items} projects={PROJECTS} filters={filters} onFiltersChange={() => {}} selected={selected} onSelect={() => {}} loading={false} unread={unread} hasMore={false} onLoadMore={() => {}} />
    </I18nextProvider>,
  )
}

describe('WorkItemList', () => {
  test('one button per item with its key, title, status, priority and project; the selected one is current', () => {
    const html = draw([item('NEX-1', 'Write the docs', 'in_progress'), item('NEX-2', 'Add a health check', 'ready')], DEFAULT, { organisation: 'acme-dev', key: 'NEX-2' })
    expect(html).toContain('data-testid="work-item-row-NEX-1"')
    expect(html).toContain('Add a health check')
    expect(html).toContain('In progress')
    expect(html).toContain('High · Specs demo')
    expect(html.match(/<button[^>]*data-testid="work-item-row-NEX-2"[^>]*>/)?.[0]).toContain('aria-current="true"')
    expect(html.match(/<button[^>]*data-testid="work-item-row-NEX-1"[^>]*>/)?.[0]).not.toContain('aria-current')
  })

  test('the items stand under their epic, each with its story', () => {
    const html = draw([
      { ...item('NEX-1', 'Write the docs', 'in_progress'), spec: { slug: 'health', title: 'Health checks' }, story: { id: '1', title: 'A monitor asks' } },
      item('NEX-2', 'Tidy up', 'ready'),
    ])
    expect(html.match(/<h2[^>]*>([^<]*)<\/h2>/g)?.map(heading => heading.replace(/<[^>]*>/g, ''))).toEqual(['Epic: Health checks', 'Without an epic'])
    expect(html).toContain('Story: A monitor asks')
  })

  test('an empty list says no items are assigned, or that none match the filters', () => {
    expect(draw([])).toContain('No work items are assigned to you.')
    expect(draw([], { ...DEFAULT, status: 'done' })).toContain('No work items match these filters.')
    // A list that could not be read does not say that it is empty
    const unread = draw([], DEFAULT, null, true)
    expect(unread).toContain('data-testid="work-items-status"')
    expect(unread).not.toContain('No work items')
  })
})

describe('ProblemNote', () => {
  test('a sign-in problem offers Sign in to Nexgile Cloud; a 503 says it is turned off', () => {
    const signIn = renderToStaticMarkup(<I18nextProvider i18n={i18n}><ProblemNote problem={{ code: 'not_signed_in' }} onSignIn={() => {}} /></I18nextProvider>)
    expect(signIn).toContain('Sign in to Nexgile Cloud')
    expect(signIn).toContain('role="status"')
    const disabled = renderToStaticMarkup(<I18nextProvider i18n={i18n}><ProblemNote problem={{ code: 'disabled' }} onRetry={() => {}} /></I18nextProvider>)
    expect(disabled).toContain('Turned off by Nexgile for now')
    expect(disabled).toContain('Retry')
  })
})
