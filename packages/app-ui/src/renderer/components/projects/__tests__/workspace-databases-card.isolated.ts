/** MCH-6: the card "Databases beside the workspace" of a workstream's settings, as it is drawn for each state. Pressing is in `apps/web/e2e/workspace-databases.e2e.ts`. */
import { beforeAll, describe, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { usualChoice, type SideServiceKind, type SideServiceState } from '@nexgile/shared/protocol'
import type { WorkspaceDatabasesViewProps } from '../WorkspaceDatabases'

// In a process of its own (`*.isolated.ts`): Vite's `?url` import and pdfjs-dist's DOMMatrix do not load under bun test
mock.module('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }))
mock.module('pdfjs-dist', () => ({ GlobalWorkerOptions: { workerSrc: '' }, getDocument: () => ({}) }))
mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))

let View: typeof import('../WorkspaceDatabases').WorkspaceDatabasesView
beforeAll(async () => {
  setupI18n([initReactI18next])
  View = (await import('../WorkspaceDatabases')).WorkspaceDatabasesView
})

const service = (kind: SideServiceKind, over: Partial<SideServiceState> = {}): SideServiceState => ({ ...usualChoice(kind), kind, status: 'off', bytes: 0, threads: 0, names: [], ...over })
const card = (postgres: Partial<SideServiceState> = {}, over: Partial<WorkspaceDatabasesViewProps> = {}) =>
  renderToStaticMarkup(React.createElement(View, {
    workspaceId: 'w-1', state: { isOffered: true, services: [service('redis'), service('postgres', postgres), service('mysql')] },
    mayEdit: true, mayReadLog: true, busy: null, onChoose: async () => true, onEmpty: async () => {}, readLog: async () => [], ...over,
  }))
const said = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

describe('the card', () => {
  test('all three with a switch each, in their order, and nothing more while they are off', () => {
    const markup = card()
    expect(markup.match(/role="switch" aria-checked="false"/g)).toHaveLength(3)
    expect(said(markup)).toMatch(/PostgreSQL.*MySQL.*8\.4.*Redis.*7/)
    expect(said(markup)).not.toMatch(/Fill with|Empty and fill|Each thread/)
  })
  test('ready: its size, how it was filled, and where programs find it', () => {
    const markup = card({ isOn: true, status: 'ready', bytes: 48 * 1024 ** 2, fill: 'db/seed.sql', filled: { path: 'db/seed.sql', at: '2026-12-31T10:00:00.000Z', ms: 1400 }, names: ['DATABASE_URL', 'PGHOST'] })
    expect(markup).toMatch(/role="status"[^>]*data-status="ready"/)
    expect(said(markup)).toMatch(/Ready · 48\sMB/)
    expect(said(markup)).toMatch(/Filled with db\/seed\.sql.*1\.4 sec/)
    expect(said(markup)).toContain('DATABASE_URL')
    expect(markup).toContain('value="db/seed.sql"')
  })
  test('a mistake in the file stands there as an alert, with its line; so does a server that did not start', () => {
    const error = 'line 300: column "x" does not exist'
    expect(card({ isOn: true, status: 'ready', fill: 'a.sql', filled: { path: 'a.sql', at: '2026-12-31T10:00:00.000Z', ms: 5, error } })).toMatch(/role="alert"[^>]*>[^<]*a\.sql[^<]*line 300/)
    expect(card({ isOn: true, status: 'failed', reason: 'The disk is full.' })).toMatch(/role="alert"[^>]*>The disk is full\./)
  })
  test('a file that was named later waits until the database is emptied', () => {
    expect(said(card({ isOn: true, status: 'ready', fill: 'b.sql', filled: { path: 'a.sql', at: '2026-12-31T10:00:00.000Z', ms: 5 } }))).toContain('b.sql')
  })
  test('turned off with data on the disk: it can still be emptied', () => {
    expect(card({ bytes: 1 })).toContain('data-testid="database-empty-postgres"')
    expect(card()).not.toContain('data-testid="database-empty-postgres"')
  })
  test('who may not change the workspace reads all of it, and no control works', () => {
    const markup = card({ isOn: true, status: 'ready', bytes: 5, fill: 'a.sql' }, { mayEdit: false })
    expect(markup.match(/role="switch"/g)).toHaveLength(3)
    expect(markup.match(/role="switch"[^>]*disabled=""/g)).toHaveLength(3)
    expect(markup).not.toMatch(/database-empty|role="combobox"/)
    expect(markup).toMatch(/<input[^>]*disabled=""[^>]*value="a\.sql"|<input[^>]*value="a\.sql"[^>]*disabled=""/)
  })
  test('where none can be, one sentence says why, and there is no switch', () => {
    const reason = 'The image of this workspace has no databases yet.'
    const markup = card({}, { state: { isOffered: true, services: (['postgres', 'mysql', 'redis'] as const).map(kind => service(kind, { status: 'unsupported', reason })) } })
    expect(said(markup).split(reason)).toHaveLength(2)
    expect(markup).not.toContain('role="switch"')
  })
  test('a choice on its way says so, only at its own database, and nothing there can be pressed again', () => {
    const markup = card({ isOn: true, status: 'ready', bytes: 5 }, { busy: 'postgres' })
    expect(markup).toContain('data-testid="database-saving-postgres"')
    expect(markup.match(/data-testid="database-saving-/g)).toHaveLength(1)
    expect(markup.match(/role="switch"[^>]*disabled=""/g)).toHaveLength(1)
  })
  test('a container has the same port: the card says who answers', () => {
    expect(said(card({ isOn: true, status: 'ready', sharesPort: true }))).toContain('5432')
  })
})
