import { describe, expect, test } from 'bun:test'
import type { RunChoices } from '@nexgile/agent-runtime/store'
import { filterOfModel, isRead, Known, timesOfModel, timeWords, withWords } from '../filter-of-model.ts'

const NOW = new Date('2026-12-28T15:00:00Z')
const ZONE = 'Europe/Berlin'
const choices = {
  workflows: [{ package: 'refunds', workflow: 'refund' }, { package: 'refunds', workflow: 'letters' }, { package: 'help', workflow: 'letters' }], agents: [{ package: 'refunds', name: 'clerk' }],
  tools: [{ package: 'refunds', name: 'read-invoice' }, { package: 'help', name: 'read-page' }], models: ['house/large', 'house/small'], errors: ['unavailable'],
  releases: [{ package: 'refunds', id: 'r-180', version: '1.8.0' }, { package: 'refunds', id: 'r-172', version: '1.7.2' }, { package: 'help', id: 'h-180', version: '1.8.0' }],
} as unknown as RunChoices
const title = (titles: Record<string, string>) => (_: string, id: string) => titles[id] ?? null
const known = new Known(choices, { workflow: title({ refund: 'Refund a customer' }), agent: title({}), tool: title({ 'read-invoice': 'Read an invoice' }), package: (id) => (id === 'refunds' ? 'Refunds' : null) })
const read = (given: unknown, page = {}) => filterOfModel(given, known, { timeZone: ZONE, now: NOW }, page)
const said = (given: unknown): string => {
  try {
    return JSON.stringify(read(given))
  } catch (error) {
    return (error as Error).message
  }
}
const END = { to: NOW.toISOString() }

describe('a filter of the model', () => {
  test.each<[string, unknown, object]>([
    ['nothing', undefined, END],
    ['empty fields', { package: '', tool: null }, END],
    ['a title in place of an id, and its package with it', { tool: 'read an Invoice' }, { package: 'refunds', tool: 'read-invoice', ...END }],
    ['a workflow of two packages, with one of them', { workflow: 'letters', package: 'help' }, { package: 'help', workflow: 'letters', ...END }],
    ['a release as people call it', { release: 'Refunds 1.7.2' }, { release: 'r-172', ...END }],
    ['a release by its number alone', { release: '1.7.2' }, { release: 'r-172', ...END }],
    ['a model without its connection', { model: 'small' }, { model: 'house/small', ...END }],
    ['states', { state: 'bad' }, { state: 'failed,overdue', ...END }],
    ['a time and an amount', { longer_than_seconds: 10, dearer_than_usd: '0.05' }, { longerThanMs: '10000', dearerThanUsd: '0.05', ...END }],
    ['the last days', { last: '7d' }, { from: '2026-12-22', ...END }],
    ['a day that is over', { from: '2026-12-25', to: '2026-12-25' }, { from: '2026-12-25', to: '2026-12-25' }],
    ['until today', { from: '2026-12-25', to: '2026-12-28' }, { from: '2026-12-25', ...END }],
    ['until a day that comes', { to: '2027-01-31' }, END],
  ])('with %s', (_, given, wanted) => expect(read(given)).toEqual(wanted as never))

  test('of a page with "or" and "not" holds as it is, and what the model asks for itself is meant as it stands', () => {
    const page = { agent: 'refunds/clerk,help/clerk', state: 'done', tag: 'late', not: 'state,tag', moreTokensThan: '4000' }
    expect(read({ as_page: true }, page)).toEqual({ ...page, ...END })
    expect(read({ as_page: true, state: 'bad' }, page)).toEqual({ ...page, state: 'failed,overdue', not: 'tag', ...END })
    // what goes with another package goes with its "not" too
    expect(read({ as_page: true, package: 'help' }, { package: 'refunds', tool: 'read-invoice', not: 'tool' })).toEqual({ package: 'help', ...END })
    // "all but this package" is no package in which the model finds a tool
    expect(read({ as_page: true, tool: 'read-page' }, { package: 'refunds', not: 'package' })).toEqual({ package: 'help', tool: 'read-page', ...END })
    expect(withWords({ agent: 'a', tool: 't', not: 'agent,tool' }, { agent: 'b' })).toEqual({ agent: 'b', tool: 't', not: 'tool' })
    expect(['agent', 'state', 'tag', 'moreTokensThan'].map((field) => isRead(page, field))).toEqual([false, false, false, false])
    expect([isRead({ agent: 'clerk' }, 'agent'), isRead({ state: 'failed,overdue' }, 'state')]).toEqual([true, true])
  })

  test('takes over what the page shows, when it asks for it, and changes it', () => {
    const page = { who: 'person:ada', tag: 'late', search: 'INV-1', state: 'done' }
    expect(read({ as_page: true, state: 'bad' }, page)).toEqual({ who: 'person:ada', tag: 'late', search: 'INV-1', state: 'failed,overdue', ...END })
    expect(read({ state: 'bad' }, page)).toEqual({ state: 'failed,overdue', ...END })
    expect(read({ as_page: true }, { last: '7d', longerThanMs: '5000', package: 'refunds', tool: 'read-invoice' })).toEqual({ longerThanMs: '5000', package: 'refunds', tool: 'read-invoice', from: '2026-12-22', ...END })
    expect(read({ as_page: true, last: '24h' }, { last: '7d', state: 'done' })).toMatchObject({ state: 'done', ...read({ last: '24h' }) as object })
    expect(read({ as_page: true }, { from: '2026-12-20', to: '2026-12-21' })).toEqual({ from: '2026-12-20', to: '2026-12-21' })
    // no run is of two packages
    expect(read({ as_page: true, package: 'help' }, { package: 'refunds', tool: 'read-invoice', release: 'r-172' })).toEqual({ package: 'help', ...END })
  })

  test.each<[unknown, string]>([
    [[], '"filter" is an object.'],
    [{ person: 'Ada', colour: 1 }, '"filter" has no field "person", "colour". It has: package,'],
    [{ package: 'erp' }, 'There is no package "erp" in these runs. There are: refunds, help.'],
    [{ workflow: 'letters' }, 'The packages refunds, help all have a workflow "letters". Say in "package" which one is meant.'],
    [{ release: '1.8.0' }, 'Several packages have a release "1.8.0"'],
    [{ tool: 'read-page', package: 'refunds' }, 'There is no tool "read-page" in these runs. There are: read-invoice.'],
    [{ state: 'slow' }, '"state" is one of open, bad'],
    [{ last: '2w' }, '"last" is one of 24h, 7d, 30d, 90d'],
    [{ longer_than_seconds: 'long' }, '"longer_than_seconds" is a number'],
    [{ dearer_than_usd: -1 }, '"dearer_than_usd" is a number'],
    [{ from: 'Friday' }, '"Friday" is not a time'],
    [{ from: '2026-02-30' }, '"2026-02-30" is not a time'],
    [{ from: '2026-12-29' }, 'This time is still to come'],
    [{ from: '2026-12-20', to: '2026-12-10' }, '"to" is not after "from".'],
    [{ tool: 7 }, '"tool" is a text.'],
    [{ as_page: 'yes' }, '"as_page" is true or left out.'],
  ])('%j is told what is wrong', (given, words) => expect(said(given)).toContain(words))
})

describe('a time on the clock of the area', () => {
  test.each([
    ['2026-12-25 09:30', ZONE, '2026-12-25T08:30:00.000Z'], ['2026-07-01T09:30:00', ZONE, '2026-07-01T07:30:00.000Z'], ['2026-12-25T09:30:00Z', ZONE, '2026-12-25T09:30:00.000Z'],
    // the two days on which the clocks change
    ['2026-03-29 01:30', ZONE, '2026-03-29T00:30:00.000Z'], ['2026-03-29 12:00', ZONE, '2026-03-29T10:00:00.000Z'], ['2026-10-25 01:30', ZONE, '2026-10-24T23:30:00.000Z'], ['2026-10-25 12:00', ZONE, '2026-10-25T11:00:00.000Z'],
    ['2026-10-25 23:59', ZONE, '2026-10-25T22:59:00.000Z'], ['2026-11-01 12:00', 'America/New_York', '2026-11-01T17:00:00.000Z'], ['2026-12-25 00:15', 'Asia/Kolkata', '2026-12-24T18:45:00.000Z'],
  ])('%s in %s', (text, zone, wanted) => expect(timeWords(text, zone)).toBe(wanted))
  test('that is a day stays one', () => expect(timesOfModel({ from: '2026-03-29', to: '2026-03-30' }, { timeZone: ZONE, now: NOW })).toEqual({ from: '2026-03-29', to: '2026-03-30' }))
})
