/** The four questions of an action (STU-5) and what no policy allows, as HTML: what is asked, what is answered, and in which words. */
import { describe, expect, test } from 'bun:test'
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { checkPackage } from '@nexgile/agent-spec/check'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '@nexgile/agent-picture'
import { contextOf, factWords } from '../../canvas/facts'
import { AllowIt, toolsOfAgent } from '../AllowIt'
import { FourQuestions } from '../FourQuestions'
import { newStep, newThing } from '../new-things'
import type { Editing } from '../use-editing'
import { example } from './examples'

setupI18n()
const FLOW = 'workflows/refund.yaml'
const ACTION = 'ontology/actions/write-note.yaml'
const refund = example('refund')
function after(files: PackageFiles, ...commands: Command[]): PackageFiles {
  return commands.reduce((now, command) => {
    const done = edit(now, command)
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }, files)
}
const set = (file: string, path: (string | number)[], value: Extract<Command, { do: 'setField' }>['value']): Command => ({ do: 'setField', file, path, value })
/** A step for an action that does not say anything yet. */
const begun = after(refund, { do: 'addThing', part: 'actions', id: 'write-note', value: newThing('actions', 'write-note', { title: 'Write a note', files: refund, day: '2027-01-31' }) }, { do: 'addStep', workflow: 'refund', where: { after: 'invoice' }, step: newStep('action', 'Note it', { action: 'write-note' }) })

const at = (files: PackageFiles, id: string) => {
  const { findings } = checkPackage(files, { cedar })
  const picture = pictureOf(FLOW, lookAt(files, FLOW)?.value, findings)
  const step = picture.steps.find((one) => one.id === id)!
  return { findings, step, context: contextOf(i18n.t, readPackage(files).package.model, picture, files) }
}
const pageOf = (files: PackageFiles, findings: Editing['findings'] = []) => ({ files, findings, isLocked: false, others: { ask: () => {} }, groupsOn: new Set(), run: () => null }) as unknown as Editing
function questionsOf(files: PackageFiles, id: string) {
  const { findings, step, context } = at(files, id)
  const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><FourQuestions editing={pageOf(files, findings)} context={context} step={step} at={step.id} path={FLOW} onOpenThing={() => {}} onNewThing={() => {}} /></I18nextProvider>)
  const parts = html.split('data-question="').slice(1).map((part) => /^(\w+)" data-answered="(\w+)"/.exec(part)!.slice(1).join(' '))
  return { html, left: Number(/data-questions="(\d)"/.exec(html)![1]), parts, text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }
}

describe('the four questions', () => {
  test('of a finished action are answered in words', () => {
    const { left, parts, text } = questionsOf(refund, 'book')
    expect([left, parts]).toEqual([0, ['what yes', 'limit yes', 'approval yes', 'failure yes']])
    expect(text).toContain('All 4 questions are answered.')
    expect(text).toContain('At most EUR 5,000.00 a day for each agent.')
    expect(text).toContain('Changes “Invoice” in ledgerly')
  })

  test('of a new action are open, each with an empty field', () => {
    const { left, parts, text, html } = questionsOf(begun, 'note-it')
    expect([left, parts]).toEqual([4, ['what no', 'limit no', 'approval no', 'failure no']])
    expect(text).toContain('4 of 4 questions are open.')
    expect(html).toContain('data-action-needs-more')
    for (const name of ['object', 'connection', 'effect', 'undo', 'limit', 'approval']) expect(html).toMatch(new RegExp(`data-field="${name}".*?${i18n.t('studio.form.isMissing')}.*?<option value="" disabled="" selected="">`))
    // "Missing" stands there once, and not again as a sentence about a field
    expect(text).not.toContain('is missing')
  })

  test('without an action ask for it first', () => {
    const files = after(refund, { do: 'addStep', workflow: 'refund', where: { after: 'invoice' }, step: newStep('action', 'Note it') })
    const { left, text } = questionsOf(files, 'note-it')
    expect(left).toBe(4)
    expect(text.split('Choose or make the action first.')).toHaveLength(3)
  })

  test('are answered one by one, and the card says each answer at once', () => {
    const limit = after(begun, set(ACTION, ['limit'], { count_of: 'actions', max: 20, for: 'workflow', per: 'day' }))
    expect(questionsOf(limit, 'note-it').parts).toEqual(['what no', 'limit yes', 'approval no', 'failure no'])
    const { step, context } = at(limit, 'note-it')
    expect([factWords(context, step, 'what'), factWords(context, step, 'limit'), factWords(context, step, 'approval')]).toEqual(['“Write a note” is not finished yet', 'At most 20 times a day for each workflow.', 'Who approves is not known.'])
    const failure = after(limit, { do: 'setField', file: FLOW, step: 'note-it', path: ['on_failure'], value: 'stop' }, set(ACTION, ['approval'], { when: 'never', reason: 'It is a note.' }))
    expect(questionsOf(failure, 'note-it').parts).toEqual(['what no', 'limit yes', 'approval yes', 'failure yes'])
    const what = after(failure, set(ACTION, ['object'], 'invoice'), set(ACTION, ['connection'], 'ledgerly'), set(ACTION, ['effect'], 'final'), set(ACTION, ['undo'], null))
    expect(questionsOf(what, 'note-it').left).toBe(0)
    // The name of something that is not there is no answer, and neither is one that the check has something against
    expect(questionsOf(after(what, set(ACTION, ['connection'], 'elsewhere')), 'note-it').parts[0]).toBe('what no')
    expect(questionsOf(after(refund, set('ontology/actions/book-refund.yaml', ['limit', 'currency'], 'USD')), 'book').parts).toEqual(['what yes', 'limit no', 'approval yes', 'failure yes'])
  })

  test('say who else has the same answers', () => {
    const twice = after(refund, { do: 'copyStep', workflow: 'refund', step: 'book' })
    expect(questionsOf(refund, 'book').html).not.toContain('data-shared-action')
    expect(questionsOf(twice, 'book').text).toContain('Another step uses “Book a refund” too.')
  })
})

describe('what no policy allows', () => {
  const htmlOf = (files: PackageFiles, who: Parameters<typeof AllowIt>[0]['who'], tools: string[]) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><AllowIt editing={pageOf(files)} who={who} tools={tools} /></I18nextProvider>)
  const WHO = { part: 'workflows', id: 'refund' } as const
  test('is offered to be allowed, and nothing else is said', () => {
    expect(htmlOf(refund, WHO, ['book-refund'])).toBe('')
    expect(htmlOf(refund, WHO, [])).toBe('')
    // A name that nobody has given to anything is another mistake
    expect(htmlOf(refund, WHO, ['nothing'])).toBe('')
    expect(htmlOf(begun, WHO, ['write-note'])).toContain('data-allow-it="write-note"')
    expect(htmlOf(after(begun, { do: 'allow', who: WHO, id: 'write-note' }), WHO, ['write-note'])).toBe('')
  })
  test('is not offered against a policy that forbids it', () => {
    const forbids = after(begun, set('policies/refund.cedar', [], 'forbid (principal, action == Action::"write-note", resource);'))
    expect(htmlOf(forbids, WHO, ['write-note'])).toContain('data-not-allowed="write-note"')
    expect(htmlOf(forbids, WHO, ['write-note'])).not.toContain('data-allow-it')
  })
  test('is known for each agent with its helpers', () => {
    const agent = after(refund, { do: 'addThing', part: 'agents', id: 'clerk', value: { id: 'clerk', title: 'Clerk', mode: 'act', tools: ['read:get-invoice', 'action:book-refund', 'connection:ledgerly/x'], team: { tools: ['read:get-refund', 'read:get-invoice'] } } })
    expect(toolsOfAgent(agent, 'clerk')).toEqual(['get-invoice', 'book-refund', 'get-refund'])
    expect(toolsOfAgent(after(agent, set('agents/clerk.yaml', ['mode'], 'read')), 'clerk')).toEqual(['get-invoice', 'get-refund'])
    expect(toolsOfAgent(agent, 'nobody')).toEqual([])
  })
})
