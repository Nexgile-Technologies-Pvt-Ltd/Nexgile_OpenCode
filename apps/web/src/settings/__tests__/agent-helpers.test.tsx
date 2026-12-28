/**
 * LIV-3: "Helpers of the agent" on the organisation's AI page (`AgentHelpersPanel.tsx`). Owners and admins choose from none to four and
 * save; editors and viewers read the number in words; a stored change says what the next answers do.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { AgentHelpersView, type AgentHelpersViewProps } from '../AgentHelpersPanel'

const view = (over: Partial<AgentHelpersViewProps> = {}) =>
  render(createElement(AgentHelpersView, { saved: 3, canEdit: true, busy: false, done: false, problem: null, onSave: () => {}, onChange: () => {}, ...over }))

describe('helpers of the agent (LIV-3)', () => {
  test('owners and admins choose from none to four, described by the help; nothing to save until another number is chosen', () => {
    const html = view()
    const options = [...html.matchAll(/<option value="(\d)"[^>]*>([^<]*)<\/option>/g)].map(m => [m[1], m[2]])
    expect(options).toEqual([['0', 'None: the agent reads everything itself'], ['1', '1'], ['2', '2'], ['3', '3 (standard)'], ['4', '4']])
    expect(html).toMatch(/<option value="3" selected="">/)
    expect(html).toContain('data-agent-helpers="3"')
    const described = /<select[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1]
    expect(html).toContain(`id="${described}"`)
    const labelled = /<select[^>]* id="([^"]+)"|<select id="([^"]+)"/.exec(html)
    expect(html).toContain(`for="${labelled?.[1] ?? labelled?.[2]}"`)
    expect(textOf(html)).toContain('Helpers only read, and what they cost is part of the cost of the answer.')
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*disabled=""/)
    expect(view({ busy: true })).toMatch(/<select[^>]*disabled=""/)
  })

  test('editors and viewers read the number in words, with who may change it, and get nothing to press', () => {
    const texts = [0, 1, 3].map(saved => view({ saved, canEdit: false }))
    for (const html of texts) expect(html).not.toMatch(/<select|<button|<form/)
    expect(texts.map(textOf).map(t => t.split('the answer. ').at(-1)!.replace(/^.*cost of the answer\./, '').trim())).toEqual([
      'The agent works without helpers. Only owners and admins can change this.',
      '1 helper reads at a time. Only owners and admins can change this.',
      'Up to 3 helpers read at the same time. Only owners and admins can change this.',
    ])
  })

  test('a stored change says what the next answers do', () => {
    expect(textOf(view({ done: true, saved: 2 }))).toContain('Saved. From the next answer on, up to 2 helpers read at the same time.')
    expect(textOf(view({ done: true, saved: 1 }))).toContain('Saved. From the next answer on, 1 helper reads at a time.')
    expect(textOf(view({ done: true, saved: 0 }))).toContain('Saved. From the next answer on, the agent reads everything itself.')
    expect(textOf(view())).not.toContain('Saved.')
    expect(view({ done: true })).toContain('role="status"')
  })
})
