/** What the small window of "Edit" and "Add" asks before anything was written in it. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { CompactEmptyState } from '../TranscriptStates'

describe('the empty chat of an edit window', () => {
  test('asks what to add where something is added', () => {
    const html = renderToStaticMarkup(<CompactEmptyState question="What should happen, and when?" />)
    expect(html).toContain('What should happen, and when?')
    expect(html).not.toContain('whatToChange')
    expect(html).not.toContain('What would you like to change?')
  })

  test('asks what to change everywhere else', () => {
    expect(renderToStaticMarkup(<CompactEmptyState />)).toMatch(/whatToChange|What would you like to change\?/)
  })
})
