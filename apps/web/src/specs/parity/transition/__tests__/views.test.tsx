/** RPL-3: what the table of the transition steps and its problems show, and who gets a grid with buttons. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { Transition } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { tableOf } from '../model'
import { TransitionTable } from '../TransitionTable'
import { Problems, RecordList } from '../TransitionView'
import { uid } from '../../__tests__/fixtures'
import { F, R, S, transition } from './fixtures'

const table = (over: Partial<Transition> = {}, mayEdit = true) => {
  const t = transition(over)
  const of = tableOf(t)
  return render(createElement(TransitionTable, { transition: t, table: of, shown: of, mayEdit, day: (d) => d, onOpen: () => {} }))
}
const cell = (html: string, id: string, step: string) => textOf(new RegExp(`data-cell="\\w+:${id}:${step}"[^>]*>(.*?)</(?:button|div)></td>`, 's').exec(html)![1]!)

describe('the table', () => {
  test('says each cell in words: the use with its groups, the owner, what the other system gets, and what is as before', () => {
    const html = table()
    expect(cell(html, F.checkout, S[0])).toBe('Old system (As in the step before)')
    expect(cell(html, F.checkout, S[2])).toBe('New system')
    expect(cell(html, F.payment, S[1])).toMatch(/^Both systems ?: the pilot shops: new$/)
    expect(cell(html, R.address, S[1])).toContain('The old system owns it')
    expect(cell(html, R.address, S[1])).toContain('The new system reads it there')
    expect(cell(html, R.address, S[2])).toContain('Changes in the old system are copied back')
    expect(cell(html, R.address, S[2])).toContain('Delay: one minute')
    const text = textOf(html)
    for (const words of ['1. Catalogue', 'Done on 2027-01-03', 'Planned for 2027-02-01', 'Today', 'Stock', 'no longer there', 'Dropped', 'Kinds of record']) expect(text).toContain(words)
    expect([...html.matchAll(/aria-current="step"/g)]).toHaveLength(1)
  })

  test('is a grid with one stop for the Tab key for who may change it, and a plain table that scrolls by keyboard for others', () => {
    const html = table()
    expect(html).toContain('role="grid"')
    expect([...html.matchAll(/<button/g)]).toHaveLength(15)
    expect([...html.matchAll(/<button[^>]*tabindex="0"/g)]).toHaveLength(1)
    const read = table({}, false)
    expect(read).not.toContain('role="grid"')
    expect(read).not.toContain('<button')
    expect(read).toMatch(/role="region"[^>]*tabindex="0"/)
    expect(cell(read, F.checkout, S[2])).toBe('New system')
  })

  test('marks a cell that has a problem, with a word for people who do not see the sign', () => {
    const html = table()
    expect([...html.matchAll(/data-problem="([^"]+)"/g)].map((m) => m[1])).toEqual(['no_copy_back', 'no_copy_back', 'copy_unclear'])
    expect(html).toContain('aria-label="Does not fit together"')
  })

  test('names and conditions are text', () => {
    const evil = '<img src=x onerror=alert(1)>'
    const t = transition()
    const html = table({ features: t.features.map((f) => ({ ...f, name: evil })), records: t.records.map((r) => ({ ...r, name: evil })), steps: t.steps.map((s) => ({ ...s, name: evil })) })
    expect(html).not.toContain('<img')
  })
})

describe('the problems', () => {
  test('each is one sentence with its step, its record and its feature; none shows nothing', () => {
    const t = transition()
    const { findings } = tableOf(t)
    const text = textOf(render(createElement(Problems, { transition: t, findings })))
    expect(text).toContain('3 things do not fit together')
    expect(text).toContain('From step 2 (Orders) on, people change Address in the new system with Payment. The old system owns it, and nothing copies the change back.')
    expect(text).toContain('There is no way back from step 3 (The end).')
    expect(text).toContain('In step 3 (The end), Address is copied back. Nobody wrote what holds after a conflict.')
    expect(render(createElement(Problems, { transition: t, findings: [] }))).toBe('')
  })
})

describe('the kinds of record', () => {
  test('a list of features that is cut says how many it leaves out', () => {
    const features = ['List', 'Editing', 'Stock take', 'Orders'].map((name, i) => ({ itemId: uid(61 + i), name, depth: 1, state: 'kept' as const, gone: false }))
    const words = (n: number) => {
      const records = [{ id: R.address, version: 1, name: 'Address', features: features.slice(0, n).map((f) => f.itemId) }]
      return textOf(render(createElement(RecordList, { records, transition: transition({ features, records }), onChange: () => {}, onDelete: () => {} })))
    }
    expect(words(0)).toContain('no feature that changes it is named')
    expect(words(1)).toContain('changed by List')
    expect(words(3)).toContain('changed by 3 features: List, Editing, Stock take')
    expect(words(3)).not.toContain('more')
    expect(words(4)).toContain('changed by 4 features: List, Editing, Stock take and 1 more')
  })
})
