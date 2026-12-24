import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** "Created .nexgile/hooks.json. Review a…": the half that says what to do next was cut off after one line. */
test('the title of a notice wraps, so that all of it can be read', () => {
  const css = readFileSync(join(import.meta.dir, '../../../index.css'), 'utf8')
  const title = /\n\[data-sonner-toast\] \[data-title\] \{([^}]*)\}/.exec(css)?.[1] ?? ''
  expect(title).toContain('white-space: normal !important')
  expect(title).toMatch(/-webkit-line-clamp: [3-9] !important/)
})
