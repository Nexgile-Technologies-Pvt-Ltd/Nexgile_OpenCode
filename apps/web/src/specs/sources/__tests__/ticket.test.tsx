/**
 * JSY-3 (#1092): a ticket in Jira or a comment of it in the Sources tab, in the form and as a side of an open point: its
 * name in words, the link that opens the comment in Jira, who wrote it and when, what became of its words, and text of
 * others that tries to be markup.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { RequirementSource, RequirementSourceTicket } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SIDE_KINDS, sideName } from '../../open-points/model'
import { ADD_KINDS, emptyValues } from '../add-source'
import { groupSources, placesOfList, sourceProblem, ticketName, ticketStateKey } from '../model'
import { SourcesPanelView } from '../SourcesPanel'
import { TargetFields } from '../SourceTarget'
import { A, hidden, ORG, places, PROJECT, text, ticket } from './fixtures'

const noop = () => undefined
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const anchors = places(text([1, A]))
const view = (...sources: RequirementSource[]) =>
  render(createElement(SourcesPanelView, { status: 'ready', problem: null, versionName: null, groups: groupSources(sources, placesOfList(sources, new Map(), anchors), anchors), waiting: [], mayEdit: true, locked: false, notice: null, orgId: ORG, projectId: PROJECT, onAdd: noop, onRemove: noop, onRetry: noop, onPlace: noop, onOpenComment: noop } as never))

describe('in the Sources tab', () => {
  test('the fixtures are what the API answers', () => {
    for (const one of [ticket(), ticket({ comment: null, author: null, at: null }), ticket({ state: null })]) expect(RequirementSource.parse(one)).toEqual(one)
  })

  test('a comment: the ticket with its number, the words, who wrote it and when, and the way to this comment in Jira', () => {
    const html = view(ticket())
    for (const part of ['SHOP-14, comment 14', 'Written by Lena Lead on', 'Refunds over €500 need an approval.']) expect(textOf(html)).toContain(part)
    expect(html).toMatch(/<a href="https:\/\/fabrikam\.atlassian\.net\/browse\/SHOP-14\?focusedCommentId=10203" target="_blank" rel="noopener noreferrer nofollow"/)
    // nothing to say while the comment still says it
    expect(html).not.toContain('data-source-ticket="')
  })

  test("the ticket's own text has no comment, and one whose author is not known has only its day", () => {
    const own = textOf(view(ticket({ comment: null, author: null, at: null })))
    expect([own.includes('SHOP-14'), own.includes('comment 14'), own.includes('Written')]).toEqual([true, false, false])
    expect(textOf(view(ticket({ author: null })))).toContain('Written on')
  })

  test('what became of the words: each state has its sentence, for a ticket and for a comment; none while nobody looks', () => {
    const said = (state: RequirementSourceTicket['state'], comment: number | null) => /data-source-ticket="(\w+)">([^<]+)</.exec(view(ticket({ state, comment })))?.slice(1) ?? null
    expect(said('changed', 14)).toEqual(['changed', 'The comment does not say these words any more.'])
    expect(said('changed', null)).toEqual(['changed', 'The ticket does not say these words any more.'])
    expect(said('gone', 14)![1]).toStartWith('This comment is no longer in the copy')
    expect(said('gone', null)).toEqual(['gone', 'This ticket is no longer in the copy.'])
    for (const comment of [14, null]) expect([said('here', comment), said(null, comment)]).toEqual([null, null])
    const states = RequirementSourceTicket.shape.state.unwrap().options
    expect(states.filter((state) => ticketStateKey({ comment: 1, state }) === null)).toEqual(['here'])
  })

  test('a reader without the project sees that there is a source, not which ticket', () => {
    const html = view(hidden({ kind: 'ticket' }))
    expect([html.includes('SHOP'), html.includes('atlassian'), textOf(html).includes(en('specs.sources.notOpen'))]).toEqual([false, false, true])
  })

  test('names and words from Jira are text', () => {
    const bad = '<img src=x onerror=alert(1)>'
    const html = view(ticket({ author: bad }, { quote: bad }))
    expect([html.includes('<img'), textOf(html).split(bad).length]).toEqual([false, 3])
  })
})

describe('its name', () => {
  test('the number of a comment in words; a key alone, and anything else, as it is', () => {
    expect([ticketName('SHOP-14 #3', t), ticketName('SHOP-14', t), ticketName('SHOP-14 #x', t), ticketName('', t)]).toEqual(['SHOP-14, comment 3', 'SHOP-14', 'SHOP-14 #x', ''])
  })
  test('REG-1: a side of an open point is called the same', () => {
    expect(SIDE_KINDS).toContain('ticket')
    expect(sideName({ kind: 'ticket', name: 'SHOP-14 #3', readable: true } as never, t)).toBe('SHOP-14, comment 3')
  })
})

describe('in the form', () => {
  test('a refusal says what of the ticket is wrong, not of a file', () => {
    const words = (problem: string) => en(sourceProblem({ status: 422, code: 'source_refused', details: { problem } }).key)
    expect([words('ticket_not_found').includes('no such ticket or comment'), words('ticket_words_not_found').includes('does not say these words')]).toEqual([true, true])
  })

  const fields = (faults: Record<string, { key: string }> = {}) =>
    render(createElement(TargetFields, { values: { ...emptyValues('1.1', 'ticket' as const), ticket: 'SHOP-14' }, kinds: ['web', 'ticket'], faults, lists: null, change: noop }))
  test('two fields with their hints, the fault of each under it', () => {
    expect(ADD_KINDS).toContain('ticket')
    const html = fields()
    for (const key of ['ticket', 'ticketHint', 'ticketQuote', 'ticketQuoteHint']) expect(textOf(html)).toContain(en(`specs.sources.add.${key}`))
    const wrong = fields({ ticket: { key: 'specs.sources.add.ticketInvalid' }, ticketQuote: { key: 'specs.sources.add.ticketQuoteMissing' } })
    expect(wrong.match(/aria-invalid="true"/g)).toHaveLength(2)
    for (const key of ['ticketInvalid', 'ticketQuoteMissing']) expect(textOf(wrong)).toContain(en(`specs.sources.add.${key}`))
  })
})
