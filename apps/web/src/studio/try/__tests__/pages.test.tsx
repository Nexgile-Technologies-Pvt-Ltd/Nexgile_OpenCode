/** "Try it" (STU-10) as HTML, for each role and state. In the browser: apps/web/e2e/studio/try.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioTryLook } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { LEFT_OUT, SHOWN_FACTS } from '@nexgile/agent-spec/shown-before'
import type { TryAsk, TryStep } from '@nexgile/agent-spec/studio-link'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { Ask } from '../Asks'
import { InputForm } from '../InputForm'
import { Refused, Shown } from '../parts'
import { FromTest, StartForm, type Before } from '../StartForm'
import { StepCard } from '../StepCard'
import { namesOf } from '../steps'
import { TryColumn } from '../TryColumn'
import { groupsOf, TryList } from '../TryList'
import { TryStore } from '../try-store'
import { tookWords, tryProblem } from '../words'
import { approval, area, AT, DONE, EVERYTHING, INPUT, look, MODEL, OFFER, OTHER, ours, question, result, runtime, said, START, step, tried, TRY } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.(?:try|tests|canvas)|undefined|\[object|NaN/)
  return page
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const params = { orgId: IDS.acme, projectId: IDS.created }
const hrefOf = (to: object) => `/try?${JSON.stringify(to)}`
const nothing = () => {}

describe('the start', () => {
  const show = (more: Partial<ComponentProps<typeof StartForm>> = {}) =>
    whole(html(<StartForm client={client} params={params} orgSlug="acme-dev" model={MODEL} version={3} runtimes={{ runtimes: [runtime()], limit: 5, ours: null }} before={null} mayManageRuntimes onStarted={nothing} onRefused={nothing} {...more} />))
  const before = (more: Partial<Before> = {}): Before => ({ one: tried(DONE), input: INPUT, files: [], step: null, isStepGone: false, ...more })

  test('asks what, where, with which input and which models, and says that only tests are reached and when all of it is deleted', () => {
    const page = show()
    const text = words(page)
    for (const part of ['Try this version', 'Refund a customer', 'Reads the letter of the customer', 'Berlin, area try-out', 'As the package says', 'main: careful-1', 'small: quick-2', 'Choose up to 4', 'Only systems that are marked for tests are reached.', 'deleted after 30 days', 'Start']) expect(text, part).toContain(part)
    expect(page).toContain('data-input-field="invoiceId"')
    expect(page.match(/data-try-model="[^"]*"/g)).toHaveLength(3)
    expect(page.match(/checked=""/g)).toHaveLength(1)
    expect(page).not.toContain('data-not-ready')
  })
  test('begins in the area of the last try, and in the first one when nobody tried anything or that area is gone', () => {
    const [area] = runtime().areas
    const runtimes = { runtimes: [runtime({ areas: [{ ...area!, id: 'support' }, area!] })], limit: 5, ours: null }
    const chosen = (more: Partial<ComponentProps<typeof StartForm>>) => /<option[^>]*selected=""[^>]*>(Berlin[^<]*)</.exec(show({ runtimes, ...more }))?.[1]
    const last = tried(DONE)
    expect(chosen({})).toBe('Berlin, area support')
    expect(chosen({ last })).toBe('Berlin, area try-out')
    expect(chosen({ last: { ...last, area: 'gone' } })).toBe('Berlin, area support')
    expect(chosen({ last: { ...last, runtime: { ...last.runtime, id: IDS.created } } })).toBe('Berlin, area support')
    // "Again" stays where that try was, wherever the last one ran
    expect(chosen({ last, before: before({ one: { ...last, area: 'support' } }) })).toBe('Berlin, area support')
  })
  test('without a Runtime: what to do, for somebody who may connect one and for somebody who may not', () => {
    const none = { runtimes: [], limit: 5, ours: null }
    expect(words(show({ runtimes: none }))).toContain('Connect one first.')
    expect(words(show({ runtimes: none, mayManageRuntimes: false }))).toContain('Ask an Owner or an Admin to connect one.')
    expect(show({ runtimes: none })).toContain('href="/o/acme-dev/studio/runtimes"')
    expect(show({ runtimes: none })).not.toContain('data-start-try')
  })
  test('with Runtimes that cannot: each with its reason, also next to one that can', () => {
    const others = [runtime({ id: IDS.acme, name: 'Old <b>', takes: ['releases'] }), runtime({ id: IDS.beta, name: 'Away', state: 'silent' }), runtime({ id: IDS.user, name: 'Real', areas: [area({ isTest: false })] })]
    const page = show({ runtimes: { runtimes: others, limit: 5, ours: null } })
    expect(page).toContain('data-no-area="3"')
    for (const part of ['Nothing can be tried now', 'Old <b> takes no tries.', 'Nothing is heard of Away.', 'Real has no area for tests.']) expect(words(page), part).toContain(part)
    expect(page).not.toContain('Old <b>')
    const both = show({ runtimes: { runtimes: [runtime(), ...others], limit: 5, ours: null } })
    expect(both).toContain('data-not-ready="3"')
    expect(both).toContain('data-start-try')
  })
  test('without a Runtime of its own, in the test Runtime of Nexgile: what it is, what not to type and its limits, before the input', () => {
    const page = show({ runtimes: { runtimes: [], limit: 5, ours: ours() } })
    for (const part of ['Test Runtime of Nexgile, area try-out', 'only business systems that are made up', 'What you type goes to Nexgile and to the models that it uses.', 'At most 4 tries at the same time and 40 in 24 hours', 'stopped after 60 minutes', 'Connect a Runtime of your own']) expect(words(page), part).toContain(part)
    expect(page.indexOf('data-in-ours')).toBeLessThan(page.indexOf('data-input-field'))
    expect(page).toContain('data-start-try')
    expect(page).not.toContain('data-no-area')
    expect(words(show({ mayManageRuntimes: false, runtimes: { runtimes: [], limit: 5, ours: ours() } }))).not.toContain('Connect a Runtime of your own')
    // out of use, it is the reason why nothing can be tried
    expect(words(show({ runtimes: { runtimes: [], limit: 5, ours: ours({ state: 'silent' }) } }))).toContain('Nexgile’s test Runtime takes no tries now.')
  })
  test('with a Runtime of its own, that one is taken, and the one of Nexgile is the last to choose from', () => {
    const page = show({ runtimes: { runtimes: [runtime()], limit: 5, ours: ours() } })
    expect(page).not.toContain('data-in-ours')
    expect([...page.split('data-try-where')[1]!.split('</select>')[0]!.matchAll(/<option[^>]*>([^<]*)</g)].map(([, text]) => text)).toEqual(['Berlin, area try-out', 'Test Runtime of Nexgile, area try-out'])
  })
  test('of an area without models of its own offers none', () => {
    expect(show({ runtimes: { runtimes: [runtime({ areas: [area({ models: [] })] })], limit: 5, ours: null } })).not.toContain('data-try-models')
  })
  test('again with the input and the model of the try before it', () => {
    const page = show({ before: before({ one: tried({ ...DONE, model: 'small' }) }) })
    expect(words(page)).toContain('Try it again')
    expect(page).toContain('INV-7</textarea>')
    expect(/data-try-model="small"/.test(page.split('<label').find((part) => part.includes('checked=""'))!)).toBe(true)
  })
  test('again from a step: its own input, in the same area, and what was before is taken over', () => {
    const decide = MODEL.workflows.refund!.steps.find(({ id }) => id === 'decide')!
    const page = show({ before: before({ step: { step: decide, input: { amount: '1200.00', status: 'paid' }, files: {} } }) })
    for (const part of ['Try again from “Is the refund allowed?”', 'What “Is the refund allowed?” gets', 'What came before this step is taken over']) expect(words(page), part).toContain(part)
    expect(page).toContain('value="1200.00"')
    expect(page.match(/<select[^>]*disabled=""[^>]*data-try-wh/g)).toHaveLength(2)
    expect(words(show({ before: before({ step: { step: decide, input: undefined, files: {} } }) }))).toContain('The page does not have what this step got.')
    const allowed = MODEL.workflows.refund!.steps.find(({ id }) => id === 'allowed')!
    const without = show({ before: before({ step: { step: allowed, input: null, files: {} } }) })
    expect(words(without)).toContain('This step gets no input of its own.')
    expect(without).not.toContain('data-try-input')
    // only this area knows what the steps before gave
    const elsewhere = show({ before: before({ step: { step: decide, input: {}, files: {} } }), runtimes: { runtimes: [runtime({ areas: [area({ id: 'try-two' })] })], limit: 5, ours: null } })
    expect(elsewhere).toContain('data-no-area="elsewhere"')
    expect(words(elsewhere)).toContain('Only Berlin knows what the steps of the earlier try gave, in its area try-out')
  })
  test('a step, a workflow or everything that is gone from the package', () => {
    expect(show({ before: before({ isStepGone: true }) })).toContain('data-step-gone')
    const gone = show({ before: before({ one: tried({ ...DONE, start: { kind: 'workflow', id: 'refund-2' } }) }) })
    expect(words(gone)).toContain('The package has no workflow, agent or step “refund-2” any more.')
    expect(gone).not.toContain('data-start-try')
    expect(show({ model: { ...MODEL, workflows: {}, agents: {} } })).toContain('data-nothing-to-try')
  })
})

describe('the input of a test', () => {
  const tests = Object.values(MODEL.tests).filter(({ workflow, talk }) => workflow === 'refund' && !talk)
  const show = (more: Partial<ComponentProps<typeof FromTest>> = {}) =>
    whole(html(<FromTest tests={tests} input={{ as: 'fields', typed: {} }} read={() => ({ as: 'fields', typed: {} })} disabled={false} onChange={nothing} {...more} />))
  test('offers each test by its title, and says what it does not bring', () => {
    const page = show()
    expect(tests.length).toBeGreaterThan(1)
    for (const { id, title } of tests) expect(page).toContain(`<option value="${id}">${title.replaceAll("'", '&#x27;').replaceAll('"', '&quot;')}</option>`)
    expect(words(page)).toContain(`Choose one of ${tests.length} tests`)
    expect(page).toMatch(/<select[^>]*aria-describedby="([^"]+)"/)
    expect(words(page)).toContain('What a test makes up in your business systems is not there in a try.')
    // nothing was there before, so nothing can be put back
    expect(page).not.toContain('data-put-back')
    expect(words(show({ tests: tests.slice(0, 1) }))).toContain('Choose the test')
  })
  test('is not there without a test, and with the switch off', () => {
    expect(html(<FromTest tests={[]} input={{ as: 'fields', typed: {} }} read={() => ({ as: 'fields', typed: {} })} disabled={false} onChange={nothing} />)).toBe('')
    expect(html(<StartForm client={client} params={params} orgSlug="acme-dev" model={MODEL} version={3} runtimes={{ runtimes: [runtime()], limit: 5, ours: null }} before={null} mayManageRuntimes onStarted={nothing} onRefused={nothing} />)).not.toContain('data-test-input')
  })
})

describe('the form of the input', () => {
  const { input: schema } = MODEL.workflows.refund!
  const fields = fieldPlaces(schema)
  const show = (more: Partial<ComponentProps<typeof InputForm>> = {}) => whole(html(<InputForm schema={schema} fields={fields} draft={{ as: 'fields', typed: {} }} onChange={nothing} read={null} disabled={false} {...more} />))
  test('ties each problem to its field, and what belongs to none stands below', () => {
    const page = show({ read: { ok: false, fields: new Map([['letter', { why: 'missing' }]]), other: [] } })
    const id = /id="([^"]+-letter)"/.exec(page)![1]
    expect(page).toContain(`aria-describedby="${id}-wrong"`)
    expect(page).toContain(`id="${id}-wrong"`)
    expect(page.match(/aria-invalid="true"/g)).toHaveLength(1)
    const json = show({ draft: { as: 'json', text: '{' }, read: { ok: false, fields: new Map(), other: [{ why: 'not_json' }] } })
    expect(words(json)).toContain('This is no JSON.')
    expect(json).toMatch(/<textarea[^>]*aria-invalid="true"/)
    expect(words(show({ draft: { as: 'json', text: '{}' }, read: { ok: false, fields: new Map(), other: [{ text: 'a: <b>' }, { text: 'c' }] } }))).toContain('a: <b> c')
  })
  test('JSON that the fields can hold leads back to them, a file only without itself', () => {
    expect(show({ draft: { as: 'json', text: '{"invoiceId":"a","letter":"b"}' } })).toContain('data-as-fields')
    expect(show({ draft: { as: 'json', text: '{"invoiceId":"a","more":1}' } })).not.toContain('data-as-fields')
    expect(show({ draft: { as: 'json', text: '{' } })).not.toContain('data-as-fields')
    const file = show({ draft: { as: 'file', name: 'big <i>.json', bytes: 5 * 1024 * 1024, value: { invoiceId: 'a', letter: 'x'.repeat(300_000) } } })
    expect(words(file)).toContain('From big <i>.json, 5.0 MB.')
    expect(file).toContain('data-drop-file')
    expect(file.length).toBeLessThan(5_000)
  })
  test('a list whose values are known has a box for each, and no JSON', () => {
    const covers: ObjectData = { type: 'object', required: ['covers'], properties: { covers: { type: 'array', title: 'What it covers', items: { type: 'string', enum: ['water', 'fire', 'theft'] } }, also: { type: 'array', items: { type: 'string', enum: ['a', 'b'] } }, names: { type: 'array', items: { type: 'string' } } } }
    const list = (typed: Record<string, string>, more: Partial<ComponentProps<typeof InputForm>> = {}) => show({ schema: covers, fields: fieldPlaces(covers), draft: { as: 'fields', typed }, hasBoxes: true, ...more })
    const boxes = (page: string) => [...page.matchAll(/<input type="checkbox"([^>]*)\/>/g)].map(([, one]) => one!.includes('checked=""'))
    const page = list({ covers: '["water","theft"]' })
    expect(boxes(page)).toEqual([true, false, true, false, false])
    expect(words(page).match(/A list, as JSON/g), 'only for the one of any texts').toHaveLength(1)
    expect(page).toContain('data-choices="2"')
    expect(words(page)).not.toContain('Nothing is chosen')
    // an empty list is something else than none
    expect(words(list({ covers: '[]' }))).toContain('Nothing is chosen, so an empty list goes in.')
    expect(words(list({}))).not.toContain('Nothing is chosen')
    // what the boxes could not show stays as it was written
    for (const other of ['["water","hail"]', '[1]', '{"a":1}', '["water"']) {
      const kept = list({ covers: other })
      expect(boxes(kept), other).toHaveLength(2)
      expect(kept).toContain('data-input-field="covers"')
    }
    const missing = list({}, { read: { ok: false, fields: new Map([['covers', { why: 'missing' }]]), other: [] } })
    expect(missing.match(/aria-invalid="true"/g)).toHaveLength(1)
    expect(words(missing)).toContain('This is needed.')
    // more than anybody looks through
    const many: ObjectData = { type: 'object', properties: { covers: { type: 'array', items: { type: 'string', enum: Array.from({ length: 25 }, (_, at) => `v${at}`) } } } }
    expect(boxes(show({ schema: many, fields: fieldPlaces(many), hasBoxes: true }))).toEqual([])
    // with the switch off it is as before
    expect(boxes(list({}, { hasBoxes: false }))).toEqual([])
  })
  test('for a file: that a try takes none, and room for its words', () => {
    const takesFile: ObjectData = { type: 'object', required: ['letter'], properties: { letter: { type: 'string', format: 'file', title: 'The letter' }, note: { type: 'string' } } }
    const page = show({ schema: takesFile, fields: fieldPlaces(takesFile), draft: { as: 'fields', typed: { letter: 'It broke.' } } })
    const id = /<textarea[^>]*id="([^"]+-letter)"[^>]*>It broke\.</.exec(page)![1]
    expect(page).toMatch(new RegExp(`<p id="${id}-hint"[^>]*data-no-file`))
    expect(page).toContain(`aria-describedby="${id}-hint"`)
    expect(page.match(/data-no-file/g)).toHaveLength(1)
    expect(words(page)).toContain('A try takes no file. Write what stands in it')
  })
  test('nothing to type in', () => expect(show({ schema: { type: 'object', properties: {} }, fields: [] })).toContain('data-no-input'))
})

const nameOf = namesOf(MODEL, START)
const card = (more: Parameters<typeof step>[0], over: Partial<ComponentProps<typeof StepCard>> = {}) => {
  const one = step(more)
  return whole(html(<ul><StepCard tryId={TRY} step={one} name={(over.model ? namesOf(over.model, { kind: 'workflow', id: 'everything' }) : nameOf)(one)} model={MODEL} now={Date.parse(AT) + 3_000} said={[]} onSay={async () => 1} againHref={null} start={null} runsAt={null} onMove={nothing} {...over} /></ul>))
}

/** What a Runtime says about the sentences of an answer (SAF-5). */
const HELD = {
  answer: 2, claims: 3, held: 2, percent: 67, least: '0.8', became: 'asks', without: null, more: 0,
  lines: [
    { field: 'letter', text: 'You can send it back within 30 days.', is: 'held', missing: [], says: '', by: [{ kind: 'read', title: 'Refund rules', tool: 'refund-rules', place: 'Page 3', quote: 'Within 30 days.' }, { kind: 'person', title: '', tool: null, place: '', quote: '' }] },
    { field: 'letter', text: 'The money is there within two days.', is: 'none', missing: ['two days'], says: '', by: [] },
    { field: 'reason', text: 'Your lamp is broken.', is: 'held', missing: [], says: '', by: [{ kind: 'input', title: 'x', tool: null, place: 'letter', quote: 'broken' }] },
  ],
} as const

describe('a step', () => {
  test('that wrote files says how many while it is closed, and lists them when it is open; those of a computer stand there with the computer', () => {
    const written = [{ run: 'run-1', file: 'file-7', name: 'turnover-2026-12.json' }]
    const shown = (more: object = {}, state: 'running' | 'done' = 'done') => card({ key: 'read-letter', kind: 'agent', state, written, ...more } as never, { runsAt: 'https://agents.acme.test/areas/try-out/runs' })
    expect(shown()).toMatch(/data-step-files=""[^>]*>1 file</)
    expect(shown({ written: [...written, ...written] })).toMatch(/data-step-files=""[^>]*>2 files</)
    expect(shown({}, 'running')).toContain('href="https://agents.acme.test/areas/try-out/runs/run-1/files/file-7"')
    for (const none of [{ written: [] }, { written: undefined }]) expect(shown(none, 'running')).not.toMatch(/data-step-files|data-step-written/)
  })
  test('whose answer was held against what the agent has read shows each sentence with its source', () => {
    const open = (more: object = {}, state: 'running' | 'done' = 'running') => card({ key: 'read-letter', kind: 'agent', state, sentences: { ...HELD, ...more } as never })
    expect(words(open({}, 'done'))).toContain('2 of 3 sentences have a source.')
    for (const part of ['Does every sentence have a source?', '2 of 3', 'Part of the answer: letter', 'Refund rules, page 3 · What the person wrote', 'No source says this', 'What the step was given, letter', '67% is under the limit of 80%: a person decides before the answer goes out.']) expect(words(open()), part).toContain(part)
    for (const [became, part] of [['again', 'the agent answers once more.'], ['said', 'says which sentences have no source.'], ['let_go', 'A person let the answer go out as it is.'], ['taken_out', 'Now 67% have one.'], ['stopped', 'The answer does not go out.'], ['something_new', '67% is under the limit of 80%.']] as const) expect(words(open({ became })), became).toContain(part)
    expect(words(open({ claims: 0, held: 0, percent: 100, became: 'enough', lines: [] }))).toContain('It claims nothing that needs a source.')
    expect(words(open({ more: 1_200 }))).toContain('1,200 more sentences are not shown.')
    expect(words(open({ more: 1 }))).toContain('1 more sentence is not shown.')
    expect(words(open({ without: 'provider_down' }))).toContain('could not be asked about every sentence')
  })
  test('says whether what came in was something for its agent (GRD-5)', () => {
    const open = (fit: object) => words(card({ key: 'read-letter', kind: 'agent', state: 'running', fit: { became: 'goes_on', sense: null, topics: null, ...fit } as never }))
    const topics = (is: string, more: object = {}) => ({ topics: { is, names: ['Parcels', 'Invoices'], by: null, sure: null, without: null, ...more } })
    expect(open(topics('all', { by: 'model' }))).toContain('about a topic of the agent: Parcels and Invoices. Judged by the model of the area.')
    expect(open(topics('all', { by: 'meaning' }))).toContain('184 of the 200')
    expect(open(topics('talk', { names: [] }))).toContain('That always goes on.')
    expect(open({ ...topics('part'), became: 'part' })).toContain('The agent answers this part alone.')
    expect(open({ ...topics('part'), became: 'held' })).toContain('takes no such text')
    expect(open(topics('part'))).toContain('works on all of it')
    expect(open({ ...topics('none'), became: 'held' })).toContain('about none of the topics of the agent, so it was not asked.')
    expect(open(topics('none'))).toContain('The rule only notes it')
    expect(open(topics('unknown', { without: 'not_set_up' }))).toContain('lets the agent answer it all the same')
    expect(open({ ...topics('unknown'), became: 'held' })).toContain('The rule wants to know it')
    expect(open({ sense: { why: 'broken', sure: '0.96' }, became: 'held' })).toContain('What came in says nothing: broken letters (0.96). So the agent was not asked.')
    expect(open({ sense: { why: 'something_new', sure: '0.96' } })).toContain('something_new (0.96)')
    // a newer Runtime knows more words
    expect(open({ ...topics('something_new'), became: 'held' })).toContain('nothing for the agent, so it was not asked')
    expect(open(topics('something_new'))).toContain('What came in is something for the agent.')
  })
  const RULE = { rule: 'refund-allowed', by: 'table', row: 'paid', output: { value: { allowed: true, reason: 'The invoice is paid.' } } } as const
  const TOOL = { key: 't', kind: 'read', id: 'get-invoice', input: { value: { invoiceId: 'INV-7' } }, state: 'done', output: { value: { status: 'paid', amount: '1200.00' } }, problem: null } as const
  test('that is done is one line with what came of it, its time and its cost', () => {
    const page = card({ key: 'read-letter', kind: 'agent', costUsd: '0.0123', output: { value: { amount: '1200.00', reason: 'broken' } } })
    expect(page).toContain('aria-expanded="false"')
    expect(page).not.toContain('data-step-details')
    for (const part of ['Read the letter', 'Done', '$0.0123', '1,200.00', 'broken']) expect(words(page), part).toContain(part)
    expect(page).toContain('data-step-time')
    expect(words(card({ key: 'decide', kind: 'rule', rules: [RULE] }))).toContain('Yes')
  })
  test('that runs, waits or failed stands open', () => {
    const running = card({ key: 'read-letter', kind: 'agent', state: 'running', endedAt: null, input: { value: INPUT }, tools: [TOOL, { ...TOOL, key: 'u', state: 'failed', output: null, problem: { code: 'http', message: 'Ledgerly said <no>.' } }], models: [{ role: 'main', model: 'careful-1', inputTokens: 1_204, outputTokens: 310, costUsd: '0.01', failure: null }, { role: 'main', model: null, inputTokens: 0, outputTokens: 0, costUsd: null, failure: 'timeout' }], leftOut: 2 })
    for (const part of ['The lamp arrived broken.', 'Read an invoice', 'done', 'failed', 'Ledgerly said <no>.', '2 questions to models: 1,204 tokens read, 310 written. One of them had no answer.', '2 older entries are left out here.', 'Agent 3 s']) expect(words(running), part).toContain(part)
    expect(running).not.toContain('<no>')
    const failed = card({ key: 'book', kind: 'action', state: 'failed', problem: { code: 'action_unknown', message: 'Nobody knows whether it was done.' } })
    expect(failed).toContain('data-step-problem="action_unknown"')
  })
  test('names the rule that decided with its row, the last line, or the person', () => {
    const shown = (more: object) => words(card({ key: 'decide', kind: 'rule', state: 'running', rules: [{ ...RULE, ...more }] }))
    expect(shown({})).toContain('The rule “When a refund is allowed” decided, by its row “paid”.')
    expect(shown({ row: 'otherwise' })).toContain('No row of its table fits')
    expect(shown({ by: 'expressions', row: null })).toContain('The rule “When a refund is allowed” decided. ')
    expect(shown({ by: 'person', row: null })).toContain('A person decided for the rule')
  })
  test('that decided between classes says how sure each one is, in the words of the package, and in one line when it is closed', () => {
    const output = { value: { class: 'near', score: '0.93', scores: [{ class: 'near', score: '0.93' }, { class: 'far', score: '0.07' }], said: '0.99', reason: 'It is <b>close</b>.' } }
    expect(words(card({ key: 'sort', kind: 'classify', output }, { model: EVERYTHING }))).toContain('Near 0.93 · Far 0.07')
    const open = card({ key: 'sort', kind: 'classify', state: 'failed', problem: null, output }, { model: EVERYTHING })
    expect(open).toMatch(/data-class="near" data-chosen="true"/)
    expect(open).not.toContain('data-class="far" data-chosen')
    for (const part of ['How sure each class is', 'Near', '0.93', 'The model itself said 0.99, before that was set right.', 'It is <b>close</b>.']) expect(words(open), part).toContain(part)
    expect(open).not.toContain('<b>')
    // a class that the package does not have any more has only its name
    expect(words(card({ key: 'sort', kind: 'classify', output: { value: { class: 'gone', score: '1', scores: [{ class: 'gone', score: '1' }], reason: '' } } }, { model: EVERYTHING }))).toContain('gone 1')
  })
  test('that put a list in order shows each entry with its place, its score and its reason, and an empty list says so', () => {
    const entries = [{ place: 1, entry: { order: 'A-2' }, score: '91', reason: 'It is late.', before: 2 }, { place: 2, entry: { order: 'A-1' }, score: '40.5', reason: 'It has time.', before: 1 }]
    const ranked = { key: 'best', kind: 'rank', output: { value: { best: entries[0]!.entry, entries } } } as const
    expect(words(card(ranked, { model: EVERYTHING }))).toMatch(/First: .*A-2/)
    const open = words(card({ ...ranked, state: 'failed' }, { model: EVERYTHING }))
    expect(open).toMatch(/1\. .*A-2.*It is late\..*91.*2\. .*A-1.*It has time\..*40\.5/)
    expect(words(card({ ...ranked, output: { value: { entries: [] } } }, { model: EVERYTHING }))).toContain('The list was empty')
  })
  test('that tried until an answer was good enough shows all answers with their scores, the best one first below them, and why it stopped', () => {
    const answers = ['3.8', '4.1', '4.6', '4.6'].map((score, index) => ({ number: index + 1, round: Math.floor(index / 2) + 1, score, most: '5', reason: `Reason ${index + 1}.`, output: { value: { text: `Letter ${index + 1}` } } }))
    const running = card({ key: 'better', kind: 'improve', state: 'running', endedAt: null, answers: answers.slice(0, 2) }, { model: EVERYTHING })
    expect(running).toContain('data-answers="2"')
    expect(words(running)).toContain('4.1 of 5')
    const output = { value: { best: { text: 'Letter 3' }, score: '4.6', most: '5', stopped: 'good', answers: answers.map(({ number, round, score }) => ({ number, round, score })) } }
    expect(words(card({ key: 'better', kind: 'improve', answers, output }, { model: EVERYTHING }))).toContain('4.6 of 5, the best of 4 answers')
    const open = card({ key: 'better', kind: 'improve', state: 'failed', answers, output }, { model: EVERYTHING })
    // of two with the same score the earlier one goes on
    expect(open.match(/data-best="true"/g)).toHaveLength(1)
    expect(open).toMatch(/aria-pressed="true"[^>]*data-answer="3"/)
    for (const part of ['Reason 3.', 'Letter 3', 'It stopped because this answer is good enough.', 'The best answer']) expect(words(open), part).toContain(part)
    expect(words(open)).not.toContain('Reason 1.')
    // a rule that names no highest score, and a step that ended without a good one
    const [one] = answers
    const spent = words(card({ key: 'better', kind: 'improve', state: 'failed', answers: [{ ...one!, score: '-12', most: null }], output: { value: { best: { text: 'x' }, score: '-12', stopped: 'budget', answers: [] } } }, { model: EVERYTHING }))
    expect(spent).toMatch(/Answer 1 .?12 /)
    expect(spent).toContain('its budget would not have been enough for one more round')
  })
  test('that only waits goes on with one press, and with what an event brings', () => {
    const time = card({ key: 'rest', kind: 'wait', state: 'waiting', endedAt: null, waits: { for: 'time' } }, { model: EVERYTHING })
    expect(time).toContain('data-try-wait="time"')
    expect(time).toContain('data-go-on')
    const event = { key: 'news', kind: 'wait', state: 'waiting', endedAt: null, waits: { for: 'event', event: 'order-paid', brings: { type: 'object', properties: { paid: { type: 'boolean' } }, required: ['paid'] } } } as const
    const page = card(event, { model: EVERYTHING })
    expect(words(page)).toContain('It waits for the event “order-paid”.')
    expect(page).toContain('data-input-field="paid"')
    // already said: the button waits with the person
    const sent = card(event, { model: EVERYTHING, said: [said(1, { do: 'go_on', step: 'news', brings: { paid: true } }, { heardAt: null })] })
    expect(sent).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-go-on/)
    const refused = card(event, { model: EVERYTHING, said: [said(1, { do: 'go_on', step: 'news' }, { problem: 'paid is missing.' })] })
    expect(refused).not.toMatch(/<button[^>]*aria-disabled="true"[^>]*data-go-on/)
    expect(words(refused)).toContain('paid is missing.')
    expect(card(event, { model: EVERYTHING, onSay: null })).not.toContain('data-go-on')
  })
  test('shows what a model found worth keeping, with the sentence of the case, and why something was left out', () => {
    const fact = (more: object) => ({ kind: 'How they want to be reached', text: 'Wants letters on <b>paper</b>.', sentence: 'Please on paper.', as: 'try', why: null, ...more })
    const open = (proposed: TryStep['proposed']) => card({ key: 'read-letter', kind: 'agent', state: 'running', proposed })
    const page = open({ without: null, facts: [fact({}), fact({ as: 'left_out', why: 'no_sentence', sentence: 'I am rich.' }), fact({ as: 'left_out', why: 'something_newer' })] })
    for (const part of ['Worth keeping: Wants letters on <b>paper</b>.', 'The case says: “Please on paper.”', 'No sentence of the case says it.', 'The model says that the case says: “I am rich.”', 'The Runtime says why: something_newer.', 'In a try nobody is asked, and nothing of it is kept.']) expect(words(page), part).toContain(part)
    expect(page).not.toContain('<b>paper')
    expect(words(open({ without: null, facts: [] }))).toContain('found nothing that is worth keeping')
    expect(words(open({ without: 'answer_cut', facts: [] }))).toContain('No fact was looked for that is worth keeping for the next case. The answer of the model was too long.')
    expect(open(undefined)).not.toContain('data-try-proposed')
  })
  test('inside of others stands further in, but never out of the page', () => {
    expect(card({ key: 'more>more>more>more>more>more>look', id: 'look' }, { model: EVERYTHING })).toContain('margin-inline-start:3rem')
    expect(words(card({ key: 'every-look/2', id: 'every-look' }, { model: EVERYTHING }))).toContain('Look (2)')
    expect(words(card({ key: 'look/back-1', id: 'look' }, { model: EVERYTHING }))).toContain('Look, time 2')
  })
  test('of a kind that this page does not know is there all the same', () => {
    expect(words(card({ key: 'new-kind', kind: 'teleport' }))).toContain('teleport')
  })
  test('that was taken over says so, and a new try can begin at it', () => {
    const open: Partial<TryStep> & { key: string } = { key: 'decide', kind: 'rule', state: 'failed', problem: { code: 'x', message: 'y' } }
    expect(card(open, { againHref: '/try?again' })).toContain('data-again-from="decide"')
    expect(card(open)).not.toContain('data-again-from')
    expect(words(card({ key: 'invoice', state: 'taken_over' }))).toContain('Taken over')
  })
})

describe('a question of a try', () => {
  const show = (props: Partial<ComponentProps<typeof Ask>> & Pick<ComponentProps<typeof Ask>, 'ask'>) => whole(html(<Ask model={MODEL} said={[]} onSay={async () => 1} {...props} />))
  test('says that a real run asks people outside the company, and who is asked when they cannot answer', () => {
    const [step] = Object.values(OFFER.workflows).flatMap(({ steps }) => steps).filter((one) => one.kind === 'ask' && one.outside !== undefined)
    const asked = question({ type: 'object', properties: {} })
    const ONE = /goes to one person outside the company, until Mar 3, 2027, \d+:\d\d [AP]M at the latest, and to finance-lead when that person cannot answer\. In a try you answer\./
    expect(words(show({ ask: asked, model: OFFER, step }))).toMatch(ONE)
    const two = step?.kind === 'ask' ? { ...step, outside: { ...step.outside!, people: [...step.outside!.people, { email: 'b@bank.example' }] } } : step
    expect(words(show({ ask: asked, model: OFFER, step: two }))).toContain('goes to 2 people outside the company, until')
    const report = approval({ action: 'publish-report', askedBy: 'action:publish-report', because: null })
    expect(words(show({ ask: report, model: OFFER }))).toMatch(ONE)
    // what a check of the area asks, and a question without anybody outside, goes to people of the area
    for (const props of [{ ask: approval({ action: 'publish-report', askedBy: 'content-check', because: null }), model: OFFER }, { ask: asked, model: OFFER }]) expect(words(show(props))).toContain('goes to finance-lead, who has time until')
  })
  test('whether an action may be done: marked as a test, with what it would do, how much, and why it is asked', () => {
    const page = show({ ask: approval() })
    expect(page).toContain('data-marked-test')
    for (const part of ['Test', 'May “Book a refund” be done?', 'INV-7', 'It is about EUR 1,200.00.', 'It cannot be taken back.', 'when “amount” is more than 500', 'goes to finance-lead', 'In a try you answer.', 'Yes, do it in the test system', 'No']) expect(words(page), part).toContain(part)
    expect(words(show({ ask: approval({ askedBy: 'content-check', because: null }) }))).toContain('The check of what goes in and out asks for it.')
    expect(words(show({ ask: approval({ askedBy: 'documents-check', because: null }) }))).toContain('It rests on documents, and nothing has held it to what approved ones say.')
    expect(words(show({ ask: approval({ askedBy: 'reading-check', because: null }) }))).toContain('where it can mean something else, such as 03/04/2027, or 3 pm by another clock.')
    expect(words(show({ ask: approval({ askedBy: 'answered-check', because: null }) }))).toContain('Somebody else has answered the customer already, so a person decides')
    expect(words(show({ ask: approval({ askedBy: 'reads-alike-check', because: null }) }))).toContain('The same was done for a number that reads like this one')
    expect(words(show({ ask: approval({ askedBy: 'taken-back-check', because: null }) }))).toContain('It was done before, and a person took it back.')
    expect(words(show({ ask: approval({ askedBy: 'danger-check', because: null }) }))).toContain('A letter behind it may tell of a danger, or of data in the wrong hands. So a person reads')
    expect(words(show({ ask: approval({ askedBy: 'letter-check', because: null }) }))).toContain('Something in its text is open, wrong, or belongs to somebody else: a gap such as [Customer Name]')
    expect(words(show({ ask: approval({ askedBy: 'address-check', because: null }) }))).toContain('An address in it stands in nothing that the agent has read.')
    expect(words(show({ ask: approval({ askedBy: 'died-check', because: null }) }))).toContain('died')
    expect(words(show({ ask: approval({ askedBy: 'phone-check', because: null }) }))).toContain('A telephone number in it costs more than an ordinary call')
    expect(words(show({ ask: approval({ askedBy: 'one-of-several-check', because: null }) }))).toContain('Several records fit what was said, and this names one of them.')
    expect(words(show({ ask: approval({ askedBy: 'papers-check', because: null }) }))).toContain('Its values stand in several documents of one scan')
    expect(words(show({ ask: approval({ askedBy: 'promise-check', because: null }) }))).toContain('Somebody writes that the company has promised this, and nothing that the company has said itself names the amount.')
    expect(words(show({ ask: approval({ askedBy: 'claim-check', because: null }) }))).toContain('It rests on something of which only whoever writes says that it is so.')
    expect(words(show({ ask: approval({ askedBy: 'state-check', because: null }) }))).toContain('Its text says how something stands, and a system says otherwise.')
    expect(words(show({ ask: approval({ askedBy: 'speaks-for-check', because: null }) }))).toContain('Somebody writes for a customer, and nothing that was read says that they may.')
    expect(words(show({ ask: approval({ askedBy: 'unanswered-check', because: null }) }))).toContain('Whoever this reaches has written, nobody has answered yet, and this wants something from them.')
    expect(words(show({ ask: approval({ askedBy: 'reach-check', because: null }) }))).toContain('Whoever this reaches has written that they want to be reached in another way.')
    expect(words(show({ ask: approval({ askedBy: 'said-no', because: null }) }))).toContain('Somebody whom it is about has said no to what agents do with them.')
    expect(words(show({ ask: approval({ askedBy: 'many-messages', because: null }) }))).toContain('Somebody who gets this has had many messages from agents already.')
    expect(words(show({ ask: approval({ askedBy: 'came-back', because: null }) }))).toContain('A mail to somebody who gets this came back: there is no such address.')
    expect(words(show({ ask: approval({ askedBy: 'system-check', because: null }) }))).toContain('The system wants a person to say yes first,')
    expect(words(show({ ask: approval({ because: null }) }))).toContain('asks for a yes every time')
  })
  test('what would come of a yes, before the input: the finished text, who gets it, who is left out and why', () => {
    const shows = { as: null, parts: [{ to: 'Kim Example', title: 'Your offer ends <b>soon</b>', text: 'Dear Kim Example,', files: [] }], others: ['Lee Sample'], people: 2, records: null, leftOut: [{ name: 'Mo Muster', why: 'wants_none' }], facts: [{ kind: 'written_down_at', value: 'Opportunity 1182' }, { kind: 'from_template', value: 'Offer, last call' }] }
    const page = show({ ask: approval({ shows }) })
    for (const part of ['What goes out', 'To Kim Example', 'Your offer ends <b>soon</b>', 'Dear Kim Example,', 'In the same way to Lee Sample', 'Goes to 2 people', 'Left out: 1 person who does not want mail (Mo Muster)', 'Is written down at Opportunity 1182', 'From the template Offer, last call']) expect(words(page), part).toContain(part)
    expect(page.indexOf('data-try-comes')).toBeLessThan(page.indexOf('data-try-value="would"'))
    expect(page).not.toContain('<b>')
    const changes = words(show({ ask: approval({ shows: { ...shows, parts: Array.from({ length: 200 }, (_, at) => ({ to: `Account ${at + 1}`, title: null, text: null, files: [] })), others: [], people: null, records: 200, leftOut: [], facts: [{ kind: 'goes_to', value: 'Lee Sample' }] } }) }))
    for (const part of ['What it changes', 'Account 20, and 180 more', 'Changes 200 records', 'Belongs afterwards to Lee Sample']) expect(changes, part).toContain(part)
    for (const why of LEFT_OUT) for (const count of [1, 2]) show({ ask: approval({ shows: { ...shows, leftOut: Array.from({ length: count }, () => ({ name: 'Mo', why })) } }) })
    for (const kind of SHOWN_FACTS) show({ ask: approval({ shows: { ...shows, facts: [{ kind, value: '2027-01-21T08:00:00Z' }] } }) })
    // a post stands under the name of the account
    expect(words(show({ ask: approval({ shows: { ...shows, as: { name: 'Acme lamps', handle: '@acme-lamps' } } }) }))).toContain('It goes out as @acme-lamps.')
    const isNow = words(show({ ask: approval({ shows: { ...shows, parts: [{ to: null, title: 'Policy.docx', text: null, files: [] }], others: [], versions: [{ version: '5.0', by: 'Mia', at: null, comment: null, isNow: true }, { version: '4.0', by: 'Lee', at: null, comment: null, isNow: false }], rights: { rows: [{ who: 'Everybody', about: null, before: 'read', after: null }, { who: 'Finance', about: null, before: 'Approve', after: 'Approve' }], more: 2, moreChanges: 1 } } }) }))
    for (const part of ['What it changes', 'Policy.docx', 'Version 5.0 by Mia, the one of now', 'Version 4.0 by Lee', 'Everybody: may read, afterwards nothing', 'Finance: Approve, as before', 'And 2 more. A right changes for 1 of them.']) expect(isNow, part).toContain(part)
    // a line that is no single person says so
    const people = words(show({ ask: approval({ shows: { ...shows, rights: { rows: ([['Sales', 'everybody'], ['Olivia', 'us'], ['Finance', 'group']] as const).map(([who, standsFor]) => ({ who, about: null, standsFor, before: 'read', after: null })), more: 0, moreChanges: 0 } } }) }))
    expect(people).toContain('Everybody who may open Sales: may read, afterwards nothing')
    expect(people).not.toMatch(/studio\.try|undefined/)
    // words that take the place of others: people read both, and which is which
    const other = show({ ask: approval({ shows: { ...shows, parts: [{ to: null, title: null, before: 'It costs <i>5</i> EUR.', text: 'It costs 6 EUR.', files: [] }], others: [], people: null, leftOut: [], facts: [{ kind: 'stands_in', value: 'Offer' }] } }) })
    expect(words(other)).toMatch(/What it changes .*As it is now It costs <i>5<\/i> EUR\. As it will be then It costs 6 EUR\./)
    expect(words(other)).not.toContain('What goes out')
    expect(other).not.toContain('<i>5')
    expect(show({ ask: approval() })).not.toContain('data-try-comes')
  })
  test('whether an agent may press something on its computer: what, why a person is asked, the form, and where it goes, and nothing of the page is markup', () => {
    const press = { for: 'buy', on: 'Order <b>now</b>', fields: [{ name: 'Pieces', value: '5' }, { name: 'Note', value: '<img src=x>' }], to: 'POST portal.example.test/orders', says: ['Really?'], address: 'https://portal.example.test/order' }
    const asked = (value: object, more: Partial<TryAsk> = {}) => approval({ action: 'computer:fetch', input: value, amount: null, askedBy: 'computer:fetch', because: null }, { title: 'Fetch prices: "Order"', ...more })
    const page = show({ ask: asked({ value: press }) })
    for (const part of ['Test', 'May the agent press “Order <b>now</b>”?', 'That costs money.', 'Pieces 5', 'Note <img src=x>', 'The page asks: Really?', 'On the page https://portal.example.test/order', 'It goes to POST portal.example.test/orders', 'It cannot be taken back.', 'never sends, buys, deletes or accepts anything by itself', 'Yes, do it in the test system']) expect(words(page)).toContain(part)
    expect(words(page)).not.toMatch(/The action asks|computer:fetch|What it would do/)
    expect(page).not.toMatch(/<(?:img|b)\b/)
    const reasons = (['send', 'buy', 'delete', 'terms'] as const).map((why) => words(show({ ask: asked({ value: { ...press, for: why, fields: [], says: [], to: null } }) })))
    for (const [nth, part] of ['That sends something.', 'That costs money.', 'That deletes something.', 'That accepts something in the name of the company.'].entries()) expect(reasons[nth]).toContain(part)
    expect(reasons.join(' ')).not.toMatch(/It goes to|The page asks/)
    // so long that only its beginning was told: the words of the Runtime, and what there is
    const cut = words(show({ ask: asked({ cut: '{"for":"buy","on":"Order', bytes: 900_000 }) }))
    for (const part of ['Fetch prices: "Order"', 'What it would do', '{"for":"buy","on":"Order']) expect(cut).toContain(part)
  })
  test('that has to be done on the computer of an agent, such as a sign-in: says that nobody can do it in a try, only as long as it is open', () => {
    const NOBODY = 'In a try nobody can take over the computer of an agent. Answer that it cannot be done'
    const form = { type: 'object', properties: { answer: { type: 'string', enum: ['done', 'cannot'], title: 'Is it done?' } }, required: ['answer'] }
    expect(words(show({ ask: question(form), isAtComputer: true }))).toContain(NOBODY)
    expect(words(show({ ask: question(form) }))).not.toContain(NOBODY)
    expect(words(show({ ask: { ...question(form), state: 'answered' }, isAtComputer: true, onSay: null }))).not.toContain(NOBODY)
  })
  test('in its step says once what the action would get', () => {
    const amounts = (more: object) => words(card({ key: 'book', kind: 'action', state: 'waiting', endedAt: null, input: { value: { invoiceId: 'INV-7', amount: '1200.00' } }, ...more })).split('INV-7').length - 1
    expect([amounts({ asks: [approval()] }), amounts({ asks: [], waits: { for: 'time' } })]).toEqual([1, 1])
  })
  test('two people: the first yes is counted, and the buttons come back for the second', () => {
    const yes = said(1, { do: 'decide', ask: 'ask-1', answer: 'yes', reason: null })
    const isOff = (page: string) => /<button[^>]*aria-disabled="true"[^>]*data-say-yes/.test(page)
    expect(isOff(show({ ask: approval({ needed: 2 }), said: [{ ...yes, heardAt: null }] }))).toBe(true)
    expect(isOff(show({ ask: approval({ needed: 2 }), said: [yes] }))).toBe(true)
    const second = show({ ask: approval({ needed: 2, given: 1 }), said: [yes] })
    expect(isOff(second)).toBe(false)
    expect(words(second)).toContain('Two people have to say yes: 1 of 2 did.')
  })
  test('that was answered, or that this person may only look at, has no buttons', () => {
    for (const state of ['given', 'refused', 'over', 'withdrawn'] as const) expect(show({ ask: approval({}, { state }) }), state).not.toContain('data-say-yes')
    expect(show({ ask: approval(), onSay: null })).not.toContain('data-say-yes')
    expect(show({ ask: approval(), onSay: null })).toContain('data-marked-test')
  })
  test('of the package: a field for each value, with its words', () => {
    const form = { type: 'object', properties: { note: { type: 'string', title: 'What <b> now?', maxLength: 100 }, again: { type: 'boolean', title: 'Again?' }, way: { type: 'string', title: 'Way', enum: ['post', 'mail'] } }, required: ['note'] }
    const page = show({ ask: question(form) })
    for (const part of ['The refund for invoice INV-7 was not booked.', 'What <b> now?', 'Again? (may stay empty)', 'post', 'mail', 'Yes', 'No', 'Answer']) expect(words(page), part).toContain(part)
    expect(page.match(/data-answer-field="[^"]*"/g)).toEqual(['data-answer-field="note"', 'data-answer-field="again"', 'data-answer-field="way"'])
    expect(show({ ask: question(form), onSay: null })).not.toContain('data-send-answer')
    const wrong = show({ ask: question(form), said: [said(1, { do: 'answer', ask: 'ask-1', answer: {} }, { problem: 'note is missing.' })] })
    expect(words(wrong)).toContain('note is missing.')
    expect(wrong).not.toMatch(/<button[^>]*aria-disabled="true"[^>]*data-send-answer/)
  })
})

describe('one try', () => {
  /** With an answer that is there already: the store is asked by hand, the page only draws. */
  async function show(answer: Partial<Parameters<typeof look>[0]> = {}, more: Partial<ComponentProps<typeof TryColumn>> = {}, isAway = false) {
    const given = look(answer) as StudioTryLook
    const store = new TryStore({ client: { call: async () => (isAway ? Promise.reject({ code: 'internal', status: 502 }) : given) } as never, params, now: () => Date.parse(AT) + 4_000, isHidden: () => false, pause: (_, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve())) }, TRY)
    const stop = store.start()
    await new Promise((resolve) => setTimeout(resolve, 0))
    stop()
    return whole(html(<TryColumn client={client} params={params} store={store} model={MODEL} nameOf={nameOf} mayEdit isOneOfSeveral={false} hrefOf={hrefOf} onMove={nothing} onMakeTest={nothing} {...more} />))
  }
  const placed = (place: number, one: Parameters<typeof step>[0]) => ({ place, step: step(one) })
  const STEPS = [placed(1, { key: 'read-letter', kind: 'agent', models: [{ role: 'main', model: 'careful-1', inputTokens: 1, outputTokens: 1, costUsd: null, failure: null }] }), placed(2, { key: 'decide', kind: 'rule' })]

  test('that could not be read yet says why, beside a button', async () => {
    const page = await show({}, {}, true)
    expect(page).toMatch(/role="alert"[^>]*>The service is busy or restarting/)
    expect(words(page)).toContain('Retry')
  })
  test('that waits for the Runtime, and one that runs, can be stopped', async () => {
    const waiting = await show({ try: tried({ state: 'waiting', takenAt: null, costUsd: null }) })
    expect(words(waiting)).toContain('Berlin takes it with its next question.')
    expect(waiting).toContain('data-stop-try')
    const running = await show({ steps: STEPS })
    for (const part of ['Running', 'Time 4 s', '$0.0042', 'Model: careful-1']) expect(words(running), part).toContain(part)
    expect(running).toContain('data-stop-try')
    expect(running).not.toMatch(/data-try-again|data-make-test|data-again-from/)
    expect(await show({ steps: STEPS }, { mayEdit: false })).not.toContain('data-stop-try')
  })
  test('that asks somebody says which step it is', async () => {
    const asks = { steps: [...STEPS, placed(3, { key: 'book', kind: 'action', state: 'waiting', endedAt: null, asks: [approval()] })] }
    expect(words(await show(asks))).toContain('“Book the refund” waits for your answer.')
    const viewer = await show(asks, { mayEdit: false })
    expect(words(viewer)).toContain('“Book the refund” waits for an answer.')
    expect(viewer).not.toContain('data-say-yes')
  })
  test('that is over: what came of it, again with the same input, and as a test', async () => {
    const page = await show({ try: tried(DONE), steps: STEPS, result: result() })
    for (const part of ['What came of it', 'R-1', 'It is over.', 'Time 9.5 s']) expect(words(page), part).toContain(part)
    expect(page).toContain('data-try-again')
    expect(page).toContain('data-make-test')
    expect(page).not.toContain('data-stop-try')
    const viewer = await show({ try: tried(DONE), steps: STEPS, result: result() }, { mayEdit: false })
    expect(viewer).not.toMatch(/data-try-again|data-make-test/)
    expect(words(await show({ try: tried(DONE), result: result({ output: null }) }))).toContain('It gives no output.')
  })
  test('that failed names the step, and a stopped one is no test', async () => {
    const failed = await show({ try: tried({ ...DONE, state: 'failed' }), steps: STEPS, result: result({ state: 'failed', output: null, problem: { code: 'x', message: 'No <row> fits.', step: 'decide' } }) })
    expect(words(failed)).toContain('“Is the refund allowed?” failed: No <row> fits.')
    const stopped = await show({ try: tried({ ...DONE, state: 'stopped' }), failure: { reason: 'stopped', message: null } })
    expect(words(stopped)).toContain('The try was stopped before it was over.')
    expect(stopped).not.toContain('data-make-test')
  })
  test('of which no run came: why, and what to do', async () => {
    for (const [reason, part] of [['not_supported', 'too old'], ['not_understood', 'too old'], ['lost', 'stopped telling'], ['not_taken', 'did not take the try in time'], ['area_not_for_tests', 'This area is for real work.'], ['package_refused', 'cannot run this version'], ['constructor', 'No run came of this try.']] as const) {
      const page = await show({ try: tried({ ...DONE, state: 'not_run', takenAt: null }), failure: { reason, message: 'The sentence <of> the Runtime.' } })
      expect(words(page), reason).toContain(part)
      expect(words(page)).toContain('The sentence <of> the Runtime.')
      expect(page).not.toContain('data-again-from')
    }
  })
  test('in a comparison is named by its model', async () => {
    const heading = (page: string) => words(/<h2.*?<\/h2>/.exec(page)![0]).trim()
    expect(heading(await show({ try: tried({ model: 'small' }), steps: STEPS }, { isOneOfSeveral: true }))).toBe('small: careful-1')
    expect(heading(await show({ try: tried({ model: 'small' }) }, { isOneOfSeveral: true }))).toBe('small')
    expect(heading(await show({ steps: STEPS }, { isOneOfSeveral: true }))).toBe('As the package says')
  })
  test('with more steps than are kept says so', async () => expect(await show({ steps: STEPS, isCut: true })).toContain('data-try-cut'))
})

describe('the tries so far', () => {
  const show = (items: ReturnType<typeof tried>[], more: Partial<ComponentProps<typeof TryList>['tries']> = {}) => whole(html(<TryList tries={{ items, more: false, reading: false, readMore: nothing, error: null, again: nothing, ...more }} model={MODEL} hrefOf={hrefOf} onMove={nothing} />))
  test('those that were started together are one line, in the order of their models', () => {
    const [first, second] = [tried({ ...DONE, costUsd: '0.01' }), tried({ id: OTHER, model: 'small', state: 'running', costUsd: '0.02' })]
    const alone = tried({ id: IDS.user, group: IDS.user, startedBy: null, start: { kind: 'agent', id: 'gone' }, state: 'not_run', costUsd: null })
    expect(groupsOf([second, first, alone]).map((group) => group.map(({ id }) => id))).toEqual([[TRY, OTHER], [IDS.user]])
    const page = show([second, first, alone])
    expect(page.match(/data-try-line/g)).toHaveLength(2)
    for (const part of ['Refund a customer', 'As the package says: Done, small: Running', '$0.03', 'gone', 'Did not run', 'Started by Olivia Owner on']) expect(words(page), part).toContain(part)
  })
  test('none, and the way to older ones (#1663), which stays while they are read, and why they cannot be read', () => {
    expect(words(show([]))).toContain('Nobody has tried this project in the last 30 days.')
    expect(show([tried()])).not.toContain('data-more-tries')
    expect(show([tried()], { more: true })).toMatch(/<button[^>]*data-more-tries[^>]*>Show older tries</)
    expect(show([tried()], { more: true, reading: true })).toMatch(/<button[^>]*aria-disabled="true"[^>]*>Show older tries</)
    const failed = show([tried()], { more: true, error: new Error('x') })
    expect([failed.includes('data-more-tries'), failed.includes('data-studio-problem')]).toEqual([false, true])
  })
})

test('a value as it is: with the words of the package, a long one with its beginning, and a list as JSON', () => {
  const show = (value: Parameters<typeof Shown>[0]['value']) => whole(html(<Shown label="Output" value={value} fields={fieldPlaces(MODEL.workflows.refund!.input)} name="x" />))
  expect(show(null)).toBe('')
  expect(words(show({ value: { invoiceId: '<script>' } }))).toContain('<script>')
  expect(show({ value: { invoiceId: '<script>' } })).not.toContain('<script>')
  expect(show({ cut: '{"a": "bb', bytes: 5 * 1024 * 1024 })).toContain(`data-cut="${5 * 1024 * 1024}"`)
  expect(show({ value: [1, 2] })).toContain('<pre')
  expect(show({ value: Object.fromEntries(Array.from({ length: 41 }, (_, index) => [`f${index}`, index])) })).toContain('<pre')
  expect(words(show({ value: 'plain' }))).toContain('plain')
})

test('how long it took, also when it waited for a person over lunch', () => {
  expect([400, 9_500, 90_000, 119 * 60_000, 202.4 * 60_000].map((ms) => tookWords(i18n.t.bind(i18n), ms))).toEqual(['0.4 s', '9.5 s', '90 s', '119 min', '3.4 h'])
})

describe('what the service refuses', () => {
  const error = (status: number, code: string, details: object = {}) => ({ status, code, details })
  const t = i18n.t.bind(i18n)
  test('is said with what to do about it', () => {
    for (const [given, part] of [
      [error(409, 'conflict', { reason: 'runtime_silent' }), 'Nothing is heard of this Runtime now.'], [error(409, 'conflict', { reason: 'area_not_for_tests' }), 'This area is for real work.'], [error(409, 'conflict', { reason: 'too_many_orders' }), 'has too much to do'],
      [error(409, 'conflict', { reason: 'try_not_over' }), 'still runs'], [error(422, 'limit_reached', { limit: 'studio_try_answers', max: 1_000 }), 'at most 1000 answers'], [error(422, 'limit_reached', { limit: 'studio_test_runtime_open', max: 4 }), 'at most 4 tries for you at the same time'], [error(422, 'limit_reached', { limit: 'studio_test_runtime_day', max: 40 }), 'at most 40 tries for you in 24 hours'], [error(413, 'payload_too_large'), 'at most 8 MB'],
    ] as const) {
      const problem = tryProblem(t, given)
      expect('text' in problem && problem.text, JSON.stringify(given)).toContain(part)
      expect(whole(html(<Refused error={given} />))).toContain('role="alert"')
    }
  })
  test('anything else is said as everywhere in Studio', () => {
    expect('text' in tryProblem(t, error(500, 'internal'))).toBe(false)
    expect(html(<Refused error={null} />)).toBe('')
  })
})
