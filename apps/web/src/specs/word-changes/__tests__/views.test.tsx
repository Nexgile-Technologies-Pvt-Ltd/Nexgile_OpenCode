/** OLD-6: what the form, the preview, a change and one text show. Presses and requests are in `specs-word-changes.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { WordChange, WordChangeLook, WordChangeText } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { ChangeView } from '../ChangeView'
import { emptyForm, type WordsForm as Form } from '../model'
import { OneText, Sides } from '../TextList'
import { EarlierChanges } from '../WordChangesPage'
import { WhatItDoes, WordsForm } from '../WordsForm'
import { change, CHANGE, counts, look, text, uid } from './world'

const nothing = () => {}
const RAW_KEY = /specs\.[a-z]+[A-Z]?[\w.]*\.[\w.]+|\{\{|undefined|NaN/
const client = { call: () => new Promise(() => {}) } as unknown as SpecsClient
const params = { orgId: ORG_ID, projectId: PROJECT_ID }
const at = { orgSlug: 'acme-dev', projectKey: 'POL' }
const marked = (html: string, name: string) => [...html.matchAll(new RegExp(`${name}="([^"]*)"`, 'g'))].map((m) => m[1])

const found = (over: Partial<WordChangeLook> = {}, props: Partial<Parameters<typeof WhatItDoes>[0]> = {}) => render(<WhatItDoes found={look(over)} isOld={false} words={['policy']} isRewrite={false} {...props} />)
describe('what it finds', () => {
  test('how many rules, why some need a person, what is confirmed, what else has the word, and what stays', () => {
    const says = textOf(found())
    expect(says).toStartWith('1,204 rules use “policy”. 15 need a person. 15: The rule says the new word already. With both the same, two things would have one name. 40 were confirmed by people. Their new words wait as suggestions. Also with the word: 12 names and 1 test case. You decide about them afterwards. 31 uses stay: they stand in quotations, in code or in names. Examples REQ-POL-117 · Premiums')
    expect(says).not.toMatch(RAW_KEY)
  })
  test('one is one', () => {
    expect(textOf(found({ using: 1, change: 1, person: [], confirmed: 1, names: 1, tests: 0, left: 1, examples: [] }))).toBe('1 rule uses “policy”. 1 was confirmed by people. Its new words wait as a suggestion. Also with the word: 1 name and 0 test cases. You decide about them afterwards. 1 use stays: it stands in a quotation, in code or in a name.')
  })
  test('no rule uses the word; several words are named; rules that are written again are all rules', () => {
    const none = { using: 0, change: 0, person: [], confirmed: 0, names: 0, tests: 0, left: 0, examples: [] }
    expect(textOf(found(none))).toBe('No rule uses “policy”.')
    expect(textOf(found(none, { words: ['policy', 'claim'] }))).toBe('No rule uses “policy” or “claim”.')
    expect(textOf(found({ ...none, change: 8_420 }, { words: [], isRewrite: true }))).toBe('All 8,420 rules are written again.')
    expect(textOf(found(none, { words: [], isRewrite: true }))).toBe('There are no rules yet.')
  })
  test('only rules for a person are rules too', () => {
    const html = found({ using: 2, change: 0, person: [{ reason: 'both_words', rules: 2 }], confirmed: 0, names: 0, tests: 0, left: 0, examples: [] })
    expect(textOf(html)).toStartWith('2 rules use “policy”. 2 need a person.')
    expect(marked(html, 'data-words-look')).toEqual(['2'])
  })
  test('an answer to other words is dimmed and says that it is being read again', () => {
    expect(found({}, { isOld: true })).toMatch(/opacity-60[^>]*aria-busy="true"/)
    expect(found()).not.toContain('aria-busy')
  })
})

const theForm = (form: Partial<Form> = {}, otherId: string | null = null) => render(<WordsForm {...{ client, params, seq: 0, otherId }} form={{ ...emptyForm(), ...form }} onForm={nothing} onOther={nothing} onMade={nothing} onStale={nothing} />)
const wrongFields = (html: string) => [...html.matchAll(/<(?:input|textarea)[^>]*aria-invalid="true"[^>]*data-words-field="(\w+)"/g)].map((m) => m[1])
describe('the form', () => {
  test('begins with one word, the way that costs little, and nothing that is wrong yet', () => {
    const html = theForm()
    expect(marked(html, 'data-words-field')).toEqual(['from', 'to', 'meaning'])
    expect(marked(html, 'data-words-form')).toEqual(['exchange'])
    expect(marked(html, 'data-words-tick')).toEqual(['grammar', 'keep'])
    expect(wrongFields(html)).toEqual([])
    expect(textOf(html)).toContain('Name a word, and see how many rules use it.')
    expect(textOf(html)).toContain('No document changes yet. You see ten rules first, then all, and then you decide.')
    expect(textOf(html)).not.toMatch(RAW_KEY)
  })
  test('rules that are written again ask how, and not for the grammar', () => {
    const html = theForm({ way: 'rewrite' })
    expect(marked(html, 'data-words-field')).toEqual(['from', 'to', 'meaning', 'writing'])
    expect(marked(html, 'data-words-tick')).toEqual(['keep'])
  })
  test('each of several rows can go, and there are at most twenty', () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, from: `w${i}`, to: `n${i}`, meaning: '' }))
    expect(marked(theForm({ rows: rows(3) }), 'data-words-remove')).toEqual(['1', '2', '3'])
    expect(marked(theForm({ rows: rows(1) }), 'data-words-remove')).toEqual([])
    expect(theForm({ rows: rows(19) })).toContain('data-words-more')
    expect(theForm({ rows: rows(20) })).not.toContain('data-words-more')
  })
  test('what is wrong already stands at its field while somebody types; what is only missing does not', () => {
    const html = theForm({ rows: [{ id: 1, from: '...', to: '', meaning: '' }] })
    expect(wrongFields(html)).toEqual(['from'])
    expect(textOf(html)).toContain('There is no word in it.')
    expect(wrongFields(theForm({ rows: [{ id: 1, from: 'policy', to: '', meaning: '' }] }))).toEqual([])
  })
  test('while another change is under way, the form says so and leads there', () => {
    const html = theForm({}, CHANGE)
    expect(html).toContain('data-words-other')
    expect(html).toMatch(/aria-disabled="true"[^>]*data-words-try/)
    expect(theForm()).not.toContain('data-words-other')
  })
})

const one = (over: Partial<WordChange> = {}, onNew: (() => void) | null = null) => render(<ChangeView {...{ client, params, at, seq: 0, onNew }} change={change(over)} onChange={nothing} onStale={nothing} />)
const buttons = (html: string) => ['make', 'put', 'stop', 'back', 'new'].filter((name) => new RegExp(`data-words-${name}=""`).test(html))
describe('one change', () => {
  test('the trial: what became what, the numbers, and what comes next', () => {
    const html = one()
    const says = textOf(html)
    expect(says).toStartWith('“policy” becomes “contract” 10 rules are done as a trial. Look at them below. If they are right, have the rest done.')
    expect(says).toContain('Do the rest')
    expect(says).toContain('Drop this change')
    expect(buttons(html)).toEqual(['make', 'stop'])
    expect(html).not.toContain('<progress')
    expect(says).not.toMatch(RAW_KEY)
    expect(marked(html, 'data-words-show').toSorted()).toEqual(['agent', 'all', 'person', 'trial'])
    expect(html).toMatch(/aria-pressed="true"[^>]*data-words-show="trial"/)
  })
  test('the meaning and the wish are shown as text', () => {
    const html = one({ way: 'rewrite', words: [{ from: 'policy', to: 'contract', meaning: 'What <b>people</b> sign', language: 'en' }], writing: 'Short sentences.' })
    expect(textOf(html)).toContain('“contract”: What <b>people</b> sign Short sentences.')
    expect(html).not.toContain('<b>')
  })
  test('while it works: how far it is, and nothing but to stop', () => {
    const html = one({ state: 'making', allowed: ['stop'], spentUsd: 0.12, budgetUsd: 0.5 })
    expect(html).toMatch(/<progress[^>]*value="24"[^>]*max="1204"|<progress[^>]*max="1204"[^>]*value="24"/)
    expect(buttons(html)).toEqual(['stop'])
    expect(textOf(html)).toContain('$0.12 of $0.50')
    expect(one({ trial: counts({ all: 10, waiting: 4, made: 6 }), allowed: ['stop'] })).toContain('value="6"')
  })
  test('ready: how many rules go into the documents', () => {
    const html = one({ state: 'ready', rules: counts({ all: 1_204, made: 1_189, person: 15 }), allowed: ['put', 'stop', 'decide'] })
    expect(textOf(html)).toContain('Put 1,189 rules into the documents')
    expect(buttons(html)).toEqual(['put', 'stop'])
  })
  test('paused: why, and that it can go on', () => {
    const html = one({ state: 'making', pause: 'budget', allowed: ['make', 'stop'] })
    expect(textOf(html)).toContain('The amount is spent. 1,180 rules are left. Allow more to go on.')
    expect(textOf(html)).toContain('Go on')
    expect(html).not.toContain('<progress')
  })
  test('done: names, test cases, the handbook and the list of terms, each with its number and what it costs', () => {
    const html = one({ state: 'done', rules: counts({ all: 9, changed: 8, proposed: 1 }), handbook: 6, terms: 'kept', allowed: ['follow', 'decide', 'back'] }, nothing)
    const says = textOf(html)
    expect(marked(html, 'data-words-follow')).toEqual(['name', 'test', 'handbook', 'terms'])
    expect(says).toContain('12 names Titles of features and headings that have the old word. No agent is needed, so it costs nothing. Change 12 names')
    expect(says).toContain('1 test case Test cases of the project that have the old word. No agent is needed, so it costs nothing. Change 1 test case')
    expect(says).toContain('6 rules to compare with the handbook again They say something else now. The step Compare shows what it costs before it starts. To the step Compare')
    expect(says).toContain('The new word is on the list of terms')
    expect(marked(html, 'href').filter((h) => h!.includes('old-system') || h!.includes('settings'))).toEqual(['/o/acme-dev/specs/POL/old-system?step=compare', '/o/acme-dev/specs/POL/settings/terms'])
    expect(buttons(html)).toEqual(['back', 'new'])
  })
  test('what followed already has no button; what does not exist is not named', () => {
    const html = one({ state: 'done', names: counts({ all: 12, changed: 11, person: 1 }), tests: counts(), terms: 'refused', allowed: ['follow', 'back'] })
    expect(marked(html, 'data-words-follow')).toEqual(['name', 'terms'])
    expect(html).not.toContain('data-words-follow-do')
    expect(textOf(html)).toContain('12 names 11 are changed. 1 needs a person.')
    expect(textOf(html)).toContain('The new word is not on the list of terms')
    expect(one({ state: 'done', names: counts(), tests: counts(), terms: 'not_asked', allowed: ['back'] })).not.toContain('data-words-follows')
  })
  test('a reader sees how far it is, and neither a button nor what it costs', () => {
    const html = one({ state: 'done', spentUsd: null, budgetUsd: null, estimate: null, allowed: [], terms: 'waiting' })
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('data-words-follow-do')
    expect(textOf(html)).not.toContain('$')
  })
  test('rules that an agent wrote again have no "grammar"', () => {
    expect(textOf(one())).toContain('Grammar by the agent')
    const html = one({ way: 'rewrite', byAgent: 9 })
    expect(textOf(html)).not.toContain('Grammar')
    expect(marked(html, 'data-words-show')).not.toContain('agent')
  })
})

const row = (over: Partial<WordChangeText> = {}, props: Partial<Parameters<typeof OneText>[0]> = {}) => render(<OneText {...{ client, params, at, change: change(), mayDecide: true, isNew: false }} text={text(over)} onText={nothing} onHold={nothing} onMeanwhile={nothing} onStale={nothing} {...props} />)
describe('one text', () => {
  test('the old and the new words, those that are others marked, with the way to its feature', () => {
    const html = row()
    expect(textOf(html)).toStartWith('REQ-POL-117 · Premiums · Reminders Ready Before A policy ends when nobody pays for the policy . After A contract ends when nobody pays for the contract . Write it myself')
    expect([...html.matchAll(/<mark[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual(['policy', 'policy', 'contract', 'contract'])
    expect(marked(html, 'href')).toEqual(['/o/acme-dev/specs/POL/features/premiums'])
  })
  test('what a person may say: take only what is not taken, write it, leave it', () => {
    const says = (over: Partial<WordChangeText>, props = {}) => marked(row(over, props), 'data-words-decide')
    expect(says({ state: 'person', reason: 'both_words' })).toEqual(['take', 'write', 'leave'])
    expect(says({ state: 'person', reason: 'no_answer', after: null })).toEqual(['write', 'leave'])
    expect(says({})).toEqual(['write', 'leave'])
    expect(says({ state: 'left' })).toEqual(['take', 'write'])
    expect(says({ kind: 'test', state: 'person', caseId: uid(5), caseNumber: 7 })).toEqual(['take', 'leave'])
    for (const state of ['waiting', 'proposed', 'changed', 'back', 'kept'] as const) expect(says({ state })).toEqual([])
    expect(says({ state: 'person' }, { mayDecide: false })).toEqual([])
  })
  test('why it needs a person, and what the agent said, as text', () => {
    const html = row({ state: 'person', reason: 'against_code', why: 'The code says <script>30</script> days.', by: 'agent' })
    expect(textOf(html)).toContain('The agent that read it beside the code did not agree. The agent says: The code says <script>30</script> days.')
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain('Grammar by the agent')
    expect(textOf(row({ by: 'agent' }, { change: change({ way: 'rewrite' }) }))).toContain('Written by the agent')
  })
  test('a suggestion is a click away, and one that waits says for whom', () => {
    const html = row({ state: 'proposed', isConfirmed: true, suggestionId: uid(9) })
    expect(textOf(html)).toContain('Was confirmed Suggested')
    expect(html).toContain('data-words-suggestion')
    expect(textOf(row({ state: 'waiting', after: null, afterSpans: [] }))).toContain('After An agent writes it.')
    expect(textOf(row({ state: 'person', after: null, afterSpans: [] }))).toContain('After There are no new words.')
  })
  test('a test case leads to its page, and a document that is gone nowhere', () => {
    expect(marked(row({ kind: 'test', caseId: uid(5), caseNumber: 7, documentId: null, documentName: null, ref: null }), 'href')).toEqual([expect.stringContaining('/7')])
    expect(marked(row({ documentId: null, documentName: null }), 'href')).toEqual([])
    expect(marked(row({ kind: 'test', caseId: null, caseNumber: null, documentName: null }), 'href')).toEqual([])
  })
  test('the title of a feature and the heading in its text say which they are', () => {
    expect(textOf(row({ kind: 'name', ref: null, heading: null }))).toStartWith('Title · Premiums')
    expect(textOf(row({ kind: 'name', ref: null, heading: 'Reminders' }))).toStartWith('Heading · Premiums Ready')
  })
  test('an example of rules that are written again has no new words yet', () => {
    expect(textOf(render(<Sides text={{ ...text(), after: null, afterSpans: [] }} waits />))).toEndWith('After An agent writes it.')
  })
})

test('the changes of before, without the one that is open, each with who and when', () => {
  const list = (changes: WordChange[]) => render(<EarlierChanges changes={changes} open={CHANGE} hrefOf={(id) => `/words?change=${id}`} />)
  expect(list([change()])).toBe('')
  const html = list([change(), change({ id: uid(101), state: 'back', rules: counts({ all: 1 }) }), change({ id: uid(102), state: 'done', createdBy: null, words: [], way: 'rewrite' })])
  expect(marked(html, 'href')).toEqual([`/words?change=${uid(101)}`, `/words?change=${uid(102)}`])
  expect(textOf(html)).toMatch(/^Changes of before “policy” becomes “contract” Taken back · 1 rule · Eddie Editor, .+ The rules are written another way Done · 1,204 rules · /)
  expect(en('specs.wordChanges.earlier.title')).toBe('Changes of before')
})
