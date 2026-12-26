/**
 * The dropdown of the settings pages by keyboard. It opened on its first option whatever was chosen, and the arrow
 * keys did nothing, so "arrow down, Enter" took the first option instead of the next one.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { nextOptionIndex, SettingsMenuSelect, SettingsMenuSelectRow } from '../SettingsMenuSelect'

describe('nextOptionIndex', () => {
  test('the arrow keys go to the next and the previous option and stop at the ends', () => {
    expect(nextOptionIndex('ArrowDown', 0, 3)).toBe(1)
    expect(nextOptionIndex('ArrowDown', 2, 3)).toBe(2)
    expect(nextOptionIndex('ArrowUp', 2, 3)).toBe(1)
    expect(nextOptionIndex('ArrowUp', 0, 3)).toBe(0)
    expect(nextOptionIndex('Home', 2, 3)).toBe(0)
    expect(nextOptionIndex('End', 0, 3)).toBe(2)
  })

  test('from the search field, arrow down goes to the first option', () => {
    expect(nextOptionIndex('ArrowDown', -1, 3)).toBe(0)
  })

  test('other keys, and a search without results, stay with the browser', () => {
    expect(nextOptionIndex('Enter', 1, 3)).toBeNull()
    expect(nextOptionIndex('Tab', 1, 3)).toBeNull()
    expect(nextOptionIndex('ArrowDown', -1, 0)).toBeNull()
  })
})

describe('the name of a dropdown', () => {
  const options = [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]

  test('is what it chooses, then the choice it shows', () => {
    const html = renderToStaticMarkup(<SettingsMenuSelect aria-label="Theme" value="dark" onValueChange={() => {}} options={options} />)
    expect(html).toContain('aria-label="Theme: Dark"')
  })

  // "Default theme for creations: Follow the app: Follow the app" was read out by a screen reader
  test('nobody adds the choice to it a second time', () => {
    const root = join(import.meta.dir, '../../..')
    const twice = [...new Glob('**/*.tsx').scanSync({ cwd: root })].flatMap((file) => {
      const code = readFileSync(join(root, file), 'utf8')
      return [...code.matchAll(/<SettingsMenuSelect\b[^]*?\/>/g)].filter(([element]) => /aria-label=\{(?!t\((?:'[^']*'|"[^"]*"|`[^`]*`)(?:, \{[^}]*\})?\)\}|label\}|ariaLabel\})/.test(element)).map(() => file)
    })
    expect(twice).toEqual([])
  })
})

describe('a row with a dropdown', () => {
  test('the button that says only the value is tied to the row\'s label', () => {
    const html = renderToStaticMarkup(
      <SettingsMenuSelectRow label="Send message with" value="enter" onValueChange={() => {}} options={[{ value: 'enter', label: 'Enter' }, { value: 'cmd-enter', label: 'Ctrl+Enter' }]} />,
    )
    const label = html.match(/<div id="([^"]+)"[^>]*>Send message with<\/div>/)?.[1]
    expect(label).toBeTruthy()
    expect(html).toContain(`aria-describedby="${label}"`)
  })
})
