/** What the assistant proposes for a sentence that needs a system (CNX-12): how it stands in the project, its card in the chat, and the addresses that lead to it. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { StudioChatMessage, StudioFit, StudioNeed } from '@nexgile/platform-client'
import { Conversation, liveWords } from '../../assistant/Conversation'
import { message, writing } from '../../assistant/__tests__/made-up'
import { example } from '../../edit/__tests__/examples'
import { readyName, standingOf, whatOfName } from '../standing'

setupI18n()
const tasks = example('tasks')
const refund = example('refund')
const ready = (id: string, does: 'action' | 'start' = 'action', app = 'todoist'): StudioFit => ({ kind: 'ready', app, does, id, name: 'Todoist', title: `Title of ${id}` })
const entry: StudioFit = { kind: 'entry', entry: 'action/book-refund', title: 'Book a refund' }
const without = (files: PackageFiles, path: string): PackageFiles => new Map([...files].filter(([one]) => one !== path))
const written = (files: PackageFiles, path: string, text: string): PackageFiles => new Map([...files, [path, new TextEncoder().encode(text)]])

describe('how a proposal stands in the project', () => {
  test('a system without a connection, one with, and something that the project does already', () => {
    expect(standingOf(refund, ready('make-task'))).toEqual({ is: 'notConnected' })
    expect(standingOf(tasks, ready('comment-on-task'))).toEqual({ is: 'connected' })
    const there = standingOf(tasks, ready('make-task'))
    expect(there).toMatchObject({ is: 'there', thing: { part: 'actions' } })
    expect(standingOf(refund, entry)).toEqual({ is: 'inMap' })
  })
  test('a start stands with the workflow that it starts, and is no action of the same name', () => {
    expect(standingOf(tasks, ready('task-finished', 'start'))).toMatchObject({ is: 'there', thing: { part: 'workflows' } })
    expect(standingOf(refund, ready('task-finished', 'start'))).toEqual({ is: 'notConnected' })
    expect(standingOf(refund, ready('make-task', 'start'))).toEqual({ is: 'gone' })
    expect(standingOf(refund, ready('task-finished'))).toEqual({ is: 'gone' })
  })
  test('what the catalogue has no more, and files that nobody can read', () => {
    expect(standingOf(refund, ready('send', 'action', 'post-office'))).toEqual({ is: 'gone' })
    for (const text of ['', ': : :', 'connections: 3', '- a', 'connections:\n  a: null\n']) expect(standingOf(written(tasks, 'connections.yaml', text), ready('make-task')), text).toEqual({ is: 'notConnected' })
    expect(standingOf(without(tasks, 'connections.yaml'), ready('make-task'))).toEqual({ is: 'notConnected' })
    const { thing } = standingOf(tasks, ready('make-task')) as { thing: { id: string } }
    for (const text of ['', '- a', 'call: 3']) expect(standingOf(written(tasks, `ontology/actions/${thing.id}.yaml`, text), ready('make-task')), text).toEqual({ is: 'connected' })
  })
})

test('an address names one of the catalogue, and nothing else', () => {
  expect(whatOfName('todoist/action/make-task')).toEqual({ app: 'todoist', kind: 'action', id: 'make-task' })
  expect(readyName(whatOfName('todoist/start/task-finished')!)).toBe('todoist/start/task-finished')
  for (const name of ['', 'all', 'todoist', 'todoist/action', 'todoist/action/', 'todoist/action/no-such', 'todoist/start/make-task', 'todoist/action/make-task/more', 'constructor/action/name', '../action/make-task', 'todoist/action/constructor']) {
    expect(whatOfName(name), name).toBeNull()
  }
})

describe('the card in the chat', () => {
  const needs: StudioNeed[] = [{ sentence: 'tell <b>the customer</b>', fits: [ready('make-task'), entry] }, { sentence: 'ring the bell', fits: [] }]
  const show = (messages: StudioChatMessage[], { isOn = true, isSending = false } = {}) =>
    renderToStaticMarkup(<I18nextProvider i18n={i18n}><Conversation messages={messages} isSending={isSending} versionPath={() => ''} onAnswer={() => {}} onGoOn={() => {}} proposals={isOn ? { files: refund, ownHref: '/service', onUse: () => {} } : null} /></I18nextProvider>)
  const answer = message(2, 'assistant', { text: 'I looked.', proposals: needs })
  const buttons = (page: string) => [...page.matchAll(/<button[^>]*data-proposal-use=""[^>]*>/g)].map(([tag]) => tag)

  test('has the words of the person as they are, what fits, what nobody knows a system for, and a service of their own', () => {
    const page = show([message(1, 'person', { text: 'Go' }), answer])
    expect(page).toContain('You wrote “tell &lt;b&gt;the customer&lt;/b&gt;”. No step of this project does this yet. These fit:')
    expect(page).toContain('You wrote “ring the bell”. Neither the ready connections nor your business map can do this.')
    expect(page).toContain('Todoist: Title of make-task')
    expect([...page.matchAll(/data-standing="(\w+)"/g)].map(([, one]) => one)).toEqual(['notConnected', 'inMap'])
    expect(page).toMatch(/data-proposal="own">.*An HTTP service of yours.*href="\/service"/)
    expect(buttons(page)).toHaveLength(2)
    expect(buttons(page)[0]).toContain('aria-label="Use it: Todoist: Title of make-task"')
  })
  test('nobody presses while a message is on its way or an answer is written, and what was chosen says so', () => {
    for (const page of [show([answer], { isSending: true }), show([answer, message(3, 'person', { text: 'And?' }), writing(4)])]) for (const tag of buttons(page)) expect(tag).toContain('disabled=""')
    const chosen = message(3, 'person', { text: 'Use “Todoist: Title of make-task” for “tell <b>the customer</b>”.' })
    const page = show([answer, chosen, message(4, 'assistant', { text: 'Done.' })])
    expect(page.match(/data-proposal-chosen=""/g)).toHaveLength(1)
    // the other one can still be chosen instead
    expect(buttons(page)).toHaveLength(1)
    expect(buttons(page)[0]).not.toContain('disabled=""')
  })
  test('is not there while this part of Studio is off, and not before the answer is whole', () => {
    expect(show([answer], { isOn: false })).not.toContain('data-proposals')
    expect(show([writing(2, { proposals: needs })])).not.toContain('data-proposals')
  })
  test('is said to whoever hears the page', () => {
    expect(liveWords(i18n.t, [answer], false)).toBe('The assistant proposes systems that fit. Choose one on the card.')
  })
})
