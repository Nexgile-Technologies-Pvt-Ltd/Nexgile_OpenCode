/**
 * The board's subtask progress is named (axe `aria-progressbar-name`, WCAG 4.1.2), and the tile's Subtasks
 * button takes its name from what it shows, so the visible count is part of it (axe `label-content-name-mismatch`,
 * WCAG 2.5.3). Both were found by WEB-05's Tasks board test on a cloud workspace.
 */
import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { SubtaskProgress } from '../SubtaskProgress'
import type { KanbanSubtask } from '../types'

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

const subtasks = [
  { id: 'a', title: 'One', runState: 'done' },
  { id: 'b', title: 'Two', runState: 'running' },
] as unknown as KanbanSubtask[]

describe('subtask progress', () => {
  test('the progress bar is named Subtasks, with its value and the count beside it', () => {
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <SubtaskProgress subtasks={subtasks} total={3} />
      </I18nextProvider>,
    )
    expect(html).toContain('role="progressbar"')
    expect(html).toContain(`aria-label="${i18n.t('kanban.subtasks')}"`)
    expect(html).toContain('aria-valuenow="1"')
    expect(html).toContain('aria-valuemax="3"')
    expect(html).toContain('>1/3<')
  })

  test('the tile\'s Subtasks button has no aria-label of its own, so the count it shows is in its name', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'TaskTile.tsx'), 'utf8')
    const button = source.slice(source.indexOf('onToggleSubtasks?.()'), source.indexOf('<SubtaskProgress'))
    expect(button).toContain('aria-expanded={expanded}')
    expect(button).not.toContain('aria-label=')
    // A progress bar inside a button gives its value to the name, not its own name: the button read "1 1/3"
    expect(button).toContain("<span className=\"sr-only\">{t('kanban.subtasks')}</span>")
  })

  test('the tile\'s Run button leaves out the second click of a double click, which would be refused in red', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'TaskTile.tsx'), 'utf8')
    const button = source.slice(source.indexOf('{onRunSubtasks && ('), source.indexOf("title={t('kanban.runSubtasks')}"))
    expect(button).toContain('if (e.detail < 2) onRunSubtasks()')
  })
})
