/**
 * TRC-5: questions about sources, in words: whom one goes to and why, what a refusal says, the dialog before it knows whom it
 * asks, where a source offers it, and an entry of "Waiting for an answer".
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { SourceQuestionReason, WaitingSourceQuestion } from '@nexgile/platform-client'
import type { SettingsDialogProps } from '../../../settings/components/SettingsDialog'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SourceItem } from '../../sources/SourceList'
import { hidden, source } from '../../sources/__tests__/fixtures'
import { AskOwnerDialog } from '../AskOwnerDialog'
import { ageWords, askedWords, goesToWords, placeOfQuestion, questionProblem, reasonWords, type Words } from '../model'
import { QuestionList, QuestionRow, type QuestionListProps } from '../WaitingQuestionsPage'

const noop = () => undefined
const ME = '00000000-0000-4000-8000-000000000a01'
const KIM = '00000000-0000-4000-8000-000000000a02'
const AT = { orgSlug: 'acme', projectKey: 'SHOP' }
const say = (words: Words | null) => words && en(words.key, words.values)
const item = (over: Partial<WaitingSourceQuestion> = {}): WaitingSourceQuestion => ({
  threadId: '00000000-0000-4000-8000-000000000c01',
  question: 'Do weekends count?',
  askedAt: '2026-12-01T10:00:00.000Z',
  days: 3,
  askedBy: { userId: ME, name: 'Eve Editor' },
  to: { userId: KIM, name: 'Kim Keeper' },
  mine: false,
  reason: 'owner',
  ownerName: null,
  reminders: 0,
  document: { id: '00000000-0000-4000-8000-000000000d01', kind: 'requirements', name: null, title: 'Requirements', specId: '00000000-0000-4000-8000-000000000e01', specSlug: 'refunds', specTitle: 'Refunds', approved: false },
  anchor: '1.2',
  anchorText: 'THE SYSTEM SHALL pay',
  sourceName: 'Prices.md',
  ...over,
})

describe('whom a question goes to, and why', () => {
  test('its owner, the reader, somebody without a name, or nobody', () => {
    expect(say(goesToWords({ userId: KIM, name: 'Kim Keeper' }, ME, 'A person'))).toBe('The question goes to Kim Keeper.')
    expect(say(goesToWords({ userId: KIM, name: null }, ME, 'A person'))).toBe('The question goes to A person.')
    expect(say(goesToWords({ userId: ME, name: 'Eve' }, ME, 'A person'))).toBe('The question goes to you: you look after this document.')
    expect(say(goesToWords(null, ME, 'A person'))).toContain('There is nobody else to ask here.')
    expect([{ userId: KIM, name: 'Kim' }, { userId: ME, name: 'Eve' }, null].map((to) => say(askedWords({ to }, ME, 'A person')))).toEqual(['A question about a source, to Kim', 'A question about a source, to you', 'A question about a source'])
  })
  test('every reason that is not the owner is said, with the name only when it is there', () => {
    const why = (reason: SourceQuestionReason, ownerName: string | null) => say(reasonWords({ reason, ownerName }))
    expect(why('owner', null)).toBeNull()
    expect(why('no_account', 'Head of Billing')).toContain('Head of Billing keeps the file and has no account here')
    expect(why('no_access', 'Ada Apart')).toContain('Ada Apart keeps the file but may not read it or comment here')
    expect(why('no_access', null)).toContain('Who keeps the file may not read it')
    expect([why('no_owner', null), why('no_account', null)].map((s) => s!.startsWith('Nobody is known to keep the file'))).toEqual([true, true])
  })
  test('how long it waits, in whole days', () => {
    expect([0, 1, 12].map((days) => say(ageWords(days)))).toEqual(['Asked today', 'Waits for 1 day', 'Waits for 12 days'])
  })
  test('a refusal says what happened, and never a word of the server', () => {
    const problem = (code: string, reason?: string) => en(questionProblem({ code, message: 'secret words', ...(reason ? { details: { reason } } : {}) }).key)
    expect(problem('conflict', 'question_open')).toBe('Somebody asked about this source meanwhile.')
    expect(problem('conflict', 'your_own_file')).toContain('You keep this file yourself.')
    expect(problem('conflict', 'no_file')).toContain('This file is not here any more')
    expect(problem('forbidden')).toContain('You cannot open this file')
    expect(problem('feature_disabled')).toContain('turned off')
    for (const [code, reason] of [['conflict', 'constructor'], ['internal', undefined], ['conflict', undefined]] as const) expect(problem(code, reason)).not.toContain('secret')
  })
})

test('the dialog shows the passage and what it is about, and cannot be sent before it is known whom it goes to', () => {
  const Frame = ({ title, description, children, actions }: SettingsDialogProps) => createElement('form', null, title, description, children, actions)
  const markup = render(createElement(AskOwnerDialog, { client: { call: () => new Promise(() => undefined) } as never, orgId: 'o1', source: { id: 's1', documentId: 'd1', name: 'Prices <1>.md', quote: 'Within 14 days.\nNot later.' }, place: 'Criterion 1.2', hrefOf: () => null, onAsked: noop, onClose: noop, Frame: Frame as never }))
  for (const part of ['Ask the owner', 'About Prices &lt;1&gt;.md, the source of Criterion 1.2.', 'Within 14 days.\nNot later.', 'Looking up who keeps the file']) expect(markup).toContain(part)
  expect(markup).not.toContain('data-question-text')
  expect(markup.match(/<button[^>]*data-question-send=""[^>]*>/)![0]).toContain('disabled=""')
})

test('a source offers to ask only about a file that is here and that the reader may open', () => {
  const asks = (over: Parameters<typeof source>[0] | 'hidden', onAsk: (() => void) | null = noop) =>
    render(createElement(SourceItem, { orgId: 'o1', source: over === 'hidden' ? hidden() : source(over), pathname: '/o/acme/specs/SHOP/x', onRemove: null, onAsk } as never)).includes('data-source-ask')
  expect([asks({}), asks({}, null), asks({ fileState: 'deleted' }), asks('hidden')]).toEqual([true, false, false, false])
})

describe('an entry of the list', () => {
  const row = (over: Partial<WaitingSourceQuestion> = {}) => render(createElement('ul', null, createElement(QuestionRow, { item: item(over), at: AT, me: ME })))
  test('names the place with a link to its comments, the question, whom it went to and for how long, and the file', () => {
    const markup = row({ question: 'Do <b> count?', reminders: 1 })
    for (const part of ['Refunds: Requirements, Criterion 1.2', 'THE SYSTEM SHALL pay', 'Waits for 3 days', 'A question about a source, to Kim Keeper', 'Asked by Eve Editor on Dec 1, 2026', 'File: Prices.md', 'Reminded once']) expect(textOf(markup)).toContain(part)
    expect(markup).toContain('Do &lt;b&gt; count?')
    expect(markup).toMatch(/href="\/o\/acme\/specs\/SHOP\/[^"]*00000000-0000-4000-8000-000000000c01[^"]*"/)
    expect(placeOfQuestion(item(), AT, en as never).href).toContain('refunds')
  })
  test('of a file the reader may not open: neither its name nor its owner', () => {
    const text = textOf(row({ sourceName: null, reason: 'no_access', ownerName: null }))
    expect(text).not.toContain('File:')
    expect(text).toContain('Who keeps the file may not read it or comment here')
  })
  test('somebody whose account is gone, and a question that went to nobody', () => {
    const text = textOf(row({ askedBy: null, to: null, reason: 'no_owner', reminders: 0 }))
    expect(text).toContain('Nobody is known to keep the file')
    expect(text).not.toContain('Reminded')
  })
})

describe('the list', () => {
  const list = (over: Partial<QuestionListProps['list']>, mine = false) =>
    render(createElement(QuestionList, { list: { status: 'ready', items: [], hasMore: false, loadingMore: false, error: null, ...over } as QuestionListProps['list'], mine, at: AT, me: ME, onMore: noop, onRetry: noop }))
  test('empty for everybody and for the reader; while it loads; when it failed', () => {
    expect(textOf(list({}))).toBe('No question waits for an answer.')
    expect(textOf(list({}, true))).toBe('No question waits for you.')
    expect(list({ status: 'loading' } as never)).toContain('Loading the questions')
    expect(textOf(list({ status: 'error', error: { code: 'feature_disabled' } } as never))).toContain('turned off')
  })
  test('goes on where there are more, and keeps what it has when the next page fails', () => {
    const markup = list({ items: [item()], hasMore: true, error: { code: 'feature_disabled' } as never })
    expect([markup.includes('data-questions="1"'), markup.includes('data-questions-more'), textOf(markup).includes('turned off')]).toEqual([true, true, true])
    expect(list({ items: [item()], hasMore: true, loadingMore: true }).match(/<button[^>]*data-questions-more=""[^>]*>/)![0]).toContain('disabled=""')
  })
})
