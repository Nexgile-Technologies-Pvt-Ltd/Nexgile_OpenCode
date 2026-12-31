/** AUT-1: a run that a message from outside started says so on its card and in its pane, with the task's name as it was typed. */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { ThreadStartedLine } from '../ThreadStarted'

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

const markup = (scheduled: unknown) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><ThreadStartedLine thread={{ id: 'thr_a', title: 'A run', scheduled } as unknown as ThreadRecord} /></I18nextProvider>)
const words = (html: string) => html.replace(/<[^>]*>/g, '').trim()
const run = { taskId: 'task1', name: 'Nightly check', trigger: 'wake_link' }

describe('ThreadStartedLine', () => {
  test('names the message and the task', () => {
    const html = markup({ ...run, start: { id: 's1', kind: 'address', number: 41 } })
    expect(words(html)).toBe('Started by message 41 to the address of “Nightly check”')
    expect(html).toMatch(/<button[^>]*>Nightly check<\/button>/)
  })
  test('a name with signs in it stands there as it was typed', () => {
    const html = markup({ ...run, name: '<b>Ü &amp; 😀</b> {{number}}', start: { id: 's1', kind: 'address', number: 1 } })
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;Ü &amp;amp; 😀&lt;/b&gt;')
  })
  test('AUT-2: a run that one of the task\'s triggers started', () => {
    const html = markup({ ...run, start: { id: 's1', kind: 'trigger', number: 42 } })
    expect(words(html)).toBe('Started by a trigger of “Nightly check”')
    expect(html).toContain('data-start-kind="trigger"')
  })
  test('a kind that this release does not know', () => {
    expect(words(markup({ ...run, start: { id: 's1', kind: 'phone', number: 3 } }))).toBe('Started from outside for “Nightly check”')
  })
  test('nothing for a run of its schedule, of a wake link, and for any other thread', () => {
    expect([markup(run), markup({ ...run, trigger: 'schedule' }), markup(undefined)]).toEqual(['', '', ''])
  })
})
