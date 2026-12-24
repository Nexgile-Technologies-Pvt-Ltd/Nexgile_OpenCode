/**
 * TRC-4: the days of a knowledge file: in words, in which period it is, who says so, what its text names as a question, who may
 * answer, and the form with its two days.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { KnowledgeFileValidity, KnowledgeHit } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { DaysForm, FileValidity, ValidityBadge, type DaysFormProps } from '../FileValidity'
import { badgeWords, dayWords, isBackwards, periodWords } from '../validity-model'

const noop = () => undefined
const set = async () => null
const days = (over: Partial<KnowledgeFileValidity> = {}): KnowledgeFileValidity => ({ from: null, to: null, holds: 'now', by: null, personName: null, at: null, found: null, ...over })
const row = (validity: KnowledgeFileValidity | undefined, maySet = true, busy = false) => render(createElement(FileValidity, { file: { name: 'Returns.md', validity }, busy, ...(maySet ? { onSet: set } : {}) }))
const actions = (markup: string) => [...markup.matchAll(/data-knowledge-days-(yes|no|undo|change)=""/g)].map((m) => m[1])
const said = (words: ReturnType<typeof badgeWords>) => words && en(words.key, words.values)
const FOUND = { from: null, to: '2027-06-30', words: 'valid until 30 June 2027' }

describe('the words of a period', () => {
  test('a day is that day in every time zone, with its month as a word', () => {
    expect(dayWords('2027-07-01')).toBe('Jul 1, 2027')
    expect(dayWords('2028-02-29')).toBe('Feb 29, 2028')
  })
  test('from, until and both; nothing for no days', () => {
    expect(said(periodWords({ from: '2027-07-01', to: null }))).toBe('from Jul 1, 2027')
    expect(said(periodWords({ from: null, to: '2027-06-30' }))).toBe('until Jun 30, 2027')
    expect(said(periodWords({ from: '2027-01-01', to: '2027-06-30' }))).toBe('from Jan 1, 2027 until Jun 30, 2027')
    expect(periodWords({ from: null, to: null })).toBeNull()
  })
  test('the badge says that it is over, and else its period', () => {
    expect(said(badgeWords({ from: '2026-01-01', to: '2026-06-30', holds: 'ended' }))).toBe('Ended on Jun 30, 2026')
    expect(said(badgeWords({ from: '2027-07-01', to: null, holds: 'not_yet' }))).toBe('Valid from Jul 1, 2027')
    expect(said(badgeWords({ from: null, to: '2027-06-30', holds: 'now' }))).toBe('Valid until Jun 30, 2027')
    expect(render(createElement(ValidityBadge, { mark: { from: null, to: null, holds: 'now' } }))).toBe('')
  })
  test('an end before the start; one day alone is a period', () => {
    expect(isBackwards({ from: '2027-07-01', to: '2027-06-30' })).toBe(true)
    expect(isBackwards({ from: '2027-07-01', to: '2027-07-01' })).toBe(false)
    expect(isBackwards({ from: '2027-07-01', to: null })).toBe(false)
  })
})

describe('the row of a file', () => {
  test('without days it says nothing and offers to set them; who only reads, or with the switch off, sees nothing', () => {
    expect(actions(row(undefined))).toEqual(['change'])
    expect(row(undefined)).toContain('aria-label="Set from when until when it is valid: Returns.md"')
    expect(row(undefined, false)).toBe('')
  })
  test('what a person said: the period, who and when; it can be changed and taken back', () => {
    const markup = row(days({ to: '2027-06-30', by: 'person', personName: 'Ana <Editor>', at: '2026-12-01T10:00:00.000Z' }))
    expect(textOf(markup)).toContain('Valid until Jun 30, 2027')
    expect(markup).toContain('Ana &lt;Editor&gt; said so on Dec 1, 2026.')
    expect(actions(markup)).toEqual(['undo', 'change'])
    // somebody whose account is gone
    expect(textOf(row(days({ to: '2027-06-30', by: 'person', at: '2026-12-01T10:00:00.000Z' })))).toContain('Someone said so on Dec 1, 2026.')
    // that it has none is an answer too
    const none = row(days({ by: 'person', personName: 'Ana Editor', at: '2026-12-01T10:00:00.000Z' }))
    expect(textOf(none)).toContain('It has no first or last day, Ana Editor said on Dec 1, 2026.')
    expect(none).not.toContain('data-knowledge-holds')
  })
  test('what its source says can be changed, and not taken back', () => {
    const markup = row(days({ from: '2027-07-01', holds: 'not_yet', by: 'source' }))
    expect(textOf(markup)).toContain('Its source says so.')
    expect(markup).toContain('data-knowledge-holds="not_yet"')
    expect(actions(markup)).toEqual(['change'])
  })
  test('what its text names is a question with the words, and no badge: it does not count yet', () => {
    const markup = row(days({ found: FOUND }))
    expect(markup).not.toContain('data-knowledge-holds')
    expect(textOf(markup)).toContain('The text says “valid until 30 June 2027”. Are these its days?')
    expect(textOf(markup)).toContain('Yes, until Jun 30, 2027')
    expect(actions(markup)).toEqual(['yes', 'no', 'change'])
    expect(textOf(markup)).toContain('Other days')
    // a reader reads the question, without its buttons
    expect(actions(row(days({ found: FOUND }), false))).toEqual([])
    expect(row(days({ found: FOUND }), true, true).match(/<button[^>]*disabled=""/g)).toHaveLength(3)
  })
  test('a search hit has the same type of badge', () => {
    const hit: Pick<KnowledgeHit, 'validity'> = { validity: { from: null, to: '2026-06-30', holds: 'ended' } }
    expect(textOf(render(createElement(ValidityBadge, { mark: hit.validity! })))).toBe('Ended on Jun 30, 2026')
  })
})

describe('the form', () => {
  const form = (over: Partial<DaysFormProps> = {}) => render(createElement(DaysForm, { label: 'Set from when until when Returns.md is valid', days: { from: null, to: null }, mayBeNone: false, busy: false, error: null, onSave: noop, onCancel: noop, ...over }))
  const save = (markup: string) => markup.match(/<button[^>]*data-knowledge-days-save=""[^>]*>/)![0]
  test('has two days with their names, and nothing to save while both are empty', () => {
    const markup = form()
    for (const part of ['First day', 'Last day', 'Both days belong to the period.']) expect(textOf(markup)).toContain(part)
    expect(markup.match(/type="date"/g)).toHaveLength(2)
    expect(save(markup)).toContain('disabled=""')
    expect(save(form({ days: { from: '2027-07-01', to: null } }))).not.toContain('disabled=""')
  })
  test('two empty fields say that there are no days, where something names some', () => {
    expect(save(form({ mayBeNone: true }))).not.toContain('disabled=""')
    expect(textOf(form({ mayBeNone: true }))).toContain('or both if there is none')
  })
  test('an end before the start is said at the field and cannot be saved', () => {
    const markup = form({ days: { from: '2027-07-01', to: '2027-06-30' } })
    expect(markup).toContain('data-knowledge-days-backwards=""')
    expect(textOf(markup)).toContain('The last day is before the first one.')
    expect(markup).toContain('aria-invalid="true"')
    expect(save(markup)).toContain('disabled=""')
  })
  test('why the server refused it stands in the form', () => {
    expect(form({ error: 'The file is gone.' })).toMatch(/role="alert"[^>]*>The file is gone\./)
  })
})
