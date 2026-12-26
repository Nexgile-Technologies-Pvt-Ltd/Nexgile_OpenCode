import { expect, test } from 'bun:test'
import { en } from '../session-checks.ts'

test('en() writes how many there are of something as the app does, and leaves every other value alone', () => {
  // `{{max}}` and `{{min}}` are quantities by their name, `{{version}}` is none
  expect(en('specs.standards.settings.costInvalid', { min: 0.1, max: 1000 })).toBe('Enter an amount from 0.1 to 1,000.')
  expect(en('specs.ai.sets.downloadVersion', { version: 1200 })).toBe('Download CSV of version 1200')
  expect(en('specs.standards.settings.costInvalid', { min: 1 })).toBe('Enter an amount from 1 to {{max}}.')
})
