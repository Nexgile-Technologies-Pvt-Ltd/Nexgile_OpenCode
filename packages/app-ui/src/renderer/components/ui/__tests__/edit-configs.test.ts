/** The words of the small windows in which an agent is asked to add something. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json'
import { EDIT_CHANNELS } from '../edit-channels'

// EditPopover.tsx takes in the whole chat, which only the app's build can load: its configurations are read as text
const source = readFileSync(join(import.meta.dir, '../EditPopover.tsx'), 'utf-8')
const configOf = (key: string) => {
  const start = source.indexOf(`  '${key}': (location) => ({`)
  return start < 0 ? '' : source.slice(start, source.indexOf('\n  }),\n', start))
}
const words = en as Record<string, string>

describe('asking an agent to add something', () => {
  test('asks what to add, not "What would you like to change?"', () => {
    const adding = Object.keys(EDIT_CHANNELS).filter(key => key.startsWith('add-'))
    expect(adding).toContain('add-automation')
    for (const key of adding) {
      const asks = /overridePlaceholderKey: '([^']+)'/.exec(configOf(key))?.[1]
      expect({ key, asks: words[asks ?? ''] }).toEqual({ key, asks: expect.stringMatching(/^What .+\?$/) })
      expect(words[asks!]).not.toBe(words['editPopover.whatToChange'])
    }
  })

  test('an automation that is added leaves the others, and the file is checked', () => {
    const config = configOf('add-automation')
    expect(config).toContain('Keep the automations that are there')
    expect(config).toContain('config_validate with target "automations"')
  })
})
