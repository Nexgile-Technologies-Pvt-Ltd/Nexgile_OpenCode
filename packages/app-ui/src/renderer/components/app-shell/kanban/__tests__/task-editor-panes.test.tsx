/**
 * The task editor where there is no room for its two halves side by side: on a phone, or beside an open editor, the
 * subtasks were cut off at the edge and nothing scrolled to them (#1121).
 */
import { expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { TaskEditorPanes } from '../TaskEditor'

// As workflow-panes.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

test('without room for two, the definition and the subtasks stand one under the other and scroll together', () => {
  const html = renderToStaticMarkup(<TaskEditorPanes definition={<i>the task</i>} subtasks={<b>the subtasks</b>} />)
  const [box, both, definition, subtasks] = [...html.matchAll(/class="([^"]*)"/g)].map(m => m[1]!.split(' '))
  expect(box).toContain('@container/task-editor')
  // Side by side by default; the second column gives way before it runs over the edge
  expect(both).toContain('grid-cols-[minmax(360px,2fr)_minmax(0,3fr)]')
  expect(both).toEqual(expect.arrayContaining(['@max-2xl/task-editor:flex', '@max-2xl/task-editor:flex-col', '@max-2xl/task-editor:overflow-y-auto']))
  // One scroll for both: neither is squeezed or scrolls by itself
  expect(definition).toEqual(expect.arrayContaining(['@max-2xl/task-editor:shrink-0', '@max-2xl/task-editor:overflow-visible']))
  expect(subtasks).toContain('@max-2xl/task-editor:shrink-0')
  expect(html.indexOf('the task')).toBeLessThan(html.indexOf('the subtasks'))
})
