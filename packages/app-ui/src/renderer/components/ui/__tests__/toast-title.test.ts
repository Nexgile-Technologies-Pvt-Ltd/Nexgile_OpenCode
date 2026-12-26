import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json'

/** "Created .nexgile/hooks.json. Review a…": the half that says what to do next was cut off after one line. */
test('the title of a notice wraps, so that all of it can be read', () => {
  const css = readFileSync(join(import.meta.dir, '../../../index.css'), 'utf8')
  const title = /\n\[data-sonner-toast\] \[data-title\] \{([^}]*)\}/.exec(css)?.[1] ?? ''
  expect(title).toContain('white-space: normal !important')
  const lines = Number(/-webkit-line-clamp: (\d+) !important/.exec(title)?.[1])
  // A line holds about 36 characters, and this notice ends with the two commands to run
  expect(lines).toBeGreaterThanOrEqual(Math.ceil(en['sourceControl.noIdentity'].length / 36))
})
