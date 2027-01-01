/** Files in "Try it" (FIL-1) as HTML: in the start, in the answers, and in what a try shows. In the browser: apps/web/e2e/studio/try-files.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { deskOf, FileDeskContext, KeptFiles, type FileDesk } from '../../given/kept-files'
import { Ask } from '../Asks'
import { InputForm } from '../InputForm'
import { StartForm, type Before } from '../StartForm'
import { StepCard } from '../StepCard'
import { namesOf } from '../steps'
import { tryProblem } from '../words'
import { area, AT, DONE, MODEL, ours, question, runtime, said, START, step, tried, TRY } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.(?:try|files|tests|canvas)|undefined|\[object|NaN/)
  return page
}
const KEPT = { id: '00000000-0000-4000-8000-0000000000f1', name: 'letter.pdf', type: 'application/pdf', bytes: 900, addedAt: AT, addedBy: null, goneAt: '2027-03-31T08:00:00.000Z' }
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => ({ status: 200, body: { files: [KEPT] } })).fetch })
const params = { orgId: IDS.acme, projectId: IDS.created }
const nothing = () => {}

const FILE = { type: 'string', format: 'file' } as const
const LETTER = { type: 'object', properties: { subject: { type: 'string', title: 'Subject' }, letter: { ...FILE, title: 'The letter', types: ['application/pdf'] }, photos: { type: 'array', title: 'Photos', items: { ...FILE, types: ['image/*'] }, maxItems: 2 } }, required: ['letter'] } as unknown as ObjectData
const model = {
  ...MODEL,
  workflows: { refund: { ...MODEL.workflows.refund!, input: LETTER } },
  agents: { 'letter-reader': { ...MODEL.agents['letter-reader']!, input: LETTER } },
} as typeof MODEL
const desk = async (): Promise<FileDesk> => {
  const kept = new KeptFiles(client, params)
  await kept.read()
  return deskOf(kept, model)
}
const inside = (given: FileDesk | 'not-here' | null, node: ReactNode) => whole(html(<FileDeskContext.Provider value={given}>{node}</FileDeskContext.Provider>))

describe('the start', () => {
  const runtimes = (more: object = {}) => ({ runtimes: [runtime({ areas: [area({ files: true, ...more })] })], limit: 5, ours: null })
  const show = async (more: Partial<ComponentProps<typeof StartForm>> = {}, given?: FileDesk | null) =>
    inside(given === undefined ? await desk() : given, <StartForm client={client} params={params} orgSlug="acme-dev" model={model} version={3} runtimes={runtimes()} before={null} mayManageRuntimes onStarted={nothing} onRefused={nothing} {...more} />)
  const before = (more: Partial<Before> = {}): Before => ({ one: tried(DONE), input: { subject: 'Broken' }, files: [{ path: ['letter'], name: 'letter.pdf', file: KEPT.id }], step: null, isStepGone: false, ...more })

  test('has a field for a file where the area takes files, and the files that Studio keeps below', async () => {
    const page = await show()
    expect(page.match(/data-files-field="[^"]+"/g)).toEqual(['data-files-field="letter"', 'data-files-field="photos"'])
    expect(page).toContain('data-handed-in="1"')
    expect(page).not.toContain('data-no-file')
    for (const part of ['The letter', 'A PDF, up to 20.0 MB.', 'A picture, up to 20.0 MB. At most 2 files.', 'letter.pdf (900 bytes']) expect(words(page), part).toContain(part)
  })
  test('takes a text where the area takes no files, and says so', async () => {
    const page = await show({ runtimes: runtimes({ files: false }) })
    expect(page).not.toContain('data-files-field')
    expect(page.match(/data-no-file/g)).toHaveLength(1)
    expect(words(page)).toContain('The area does not take files yet. Write what stands in it')
    // the one of Nexgile is an area as every other one
    expect(await show({ runtimes: { runtimes: [], limit: 5, ours: ours() } })).not.toContain('data-files-field')
    expect(await show({ runtimes: { runtimes: [], limit: 5, ours: ours({ areas: [{ id: 'try-out', isTest: true, models: [], files: true, chat: false, code: 'not_here', pins: false }] }) } })).toContain('data-files-field')
  })
  test('is as it was when the switch is off, whatever the area takes', async () => {
    const page = await show({}, null)
    expect(page).not.toMatch(/data-files-field|data-handed-in/)
    expect(words(page)).toContain('A try takes no file. Write what stands in it')
  })
  test('again has the files of the try before it, and says when one is gone', async () => {
    const page = await show({ before: before() })
    expect(page).toContain('data-given-kind="kept"')
    expect(page).not.toContain('data-file-problem')
    const gone = await show({ before: before({ files: [{ path: ['letter'], name: 'old.pdf', file: IDS.beta }, { path: ['photos', 0], name: 'a.jpg' }] }) })
    expect(gone).toContain('data-file-problem="gone"')
    expect(words(gone)).toContain('old.pdf is not here any more.')
    expect([...gone.matchAll(/data-given-kind="([^"]+)"/g)].map(([, kind]) => kind)).toEqual(['kept', 'made-up'])
  })
  test('again from a step has its files by their names, which only the Runtime has', async () => {
    const agentStep = { ...MODEL.workflows.refund!.steps.find(({ id }) => id === 'read-letter')! }
    const page = await show({ before: before({ step: { step: agentStep, input: { subject: 'Broken', letter: 'fil_1' }, files: { fil_1: 'letter.pdf' } } }) })
    expect(page).toContain('data-given-kind="earlier"')
    expect(words(page)).toContain('from the earlier try')
    expect(page).not.toContain('fil_1')
  })
})

describe('the form of the input', () => {
  const fields = fieldPlaces(LETTER)
  const show = async (more: Partial<ComponentProps<typeof InputForm>> = {}) => inside(await desk(), <InputForm schema={LETTER} fields={fields} draft={{ as: 'fields', typed: {} }} onChange={nothing} read={null} disabled={false} here={{ kept: [KEPT] }} {...more} />)
  test('says once what is wrong with a field, and with a file at the file', async () => {
    const missing = await show({ read: { ok: false, fields: new Map([['letter', { why: 'missing' }]]), other: [] } })
    expect(missing.match(/data-wrong=""/g)).toHaveLength(1)
    const id = /<p id="([^"]+-letter-wrong)"/.exec(missing)![1]!
    expect(missing).toMatch(new RegExp(`data-give=""|aria-describedby="[^"]* ${id}"`))
    expect(missing.split(id).length - 1).toBe(2)
    const wrong = { why: 'gone', name: 'old.pdf', takes: { most: 1, types: null, maxBytes: 1 } } as const
    const gone = await show({ draft: { as: 'fields', typed: {}, files: { letter: [{ name: 'old.pdf', file: IDS.beta }] } }, read: { ok: false, fields: new Map([['letter', { file: wrong }]]), other: [] } })
    expect(words(gone).split('is not here any more').length - 1).toBe(1)
  })
  test('as JSON says how a file is written, but only where there is one', async () => {
    expect(await show({ draft: { as: 'json', text: '{}' } })).toContain('data-file-in-json')
    const plain: ObjectData = { type: 'object', properties: { a: { type: 'string' } } }
    expect(await show({ schema: plain, fields: fieldPlaces(plain), draft: { as: 'json', text: '{}' } })).not.toContain('data-file-in-json')
    expect(await show({ here: 'texts', draft: { as: 'json', text: '{}' } })).not.toContain('data-file-in-json')
  })
})

describe('a question that asks for a file', () => {
  const FORM = { type: 'object', properties: { note: { type: 'string', title: 'Note' }, proof: { ...FILE, title: 'The proof', description: 'Of the payment.', types: ['application/pdf'], max_bytes: 1024 * 1024 } }, required: ['proof'] }
  const show = (given: FileDesk | 'not-here' | null, more: Partial<ComponentProps<typeof Ask>> = {}) => inside(given, <Ask model={MODEL} said={[]} onSay={async () => 1} ask={question(FORM)} {...more} />)
  test('has the field for it, with its words and its limits', async () => {
    const page = show(await desk())
    for (const part of ['The proof', 'Of the payment.', 'A PDF, up to 1.0 MB.', 'Write one', 'From this computer']) expect(words(page), part).toContain(part)
    expect(page).not.toContain('data-no-file')
  })
  test('says why it takes none: the area, or the switch', () => {
    expect(words(show('not-here'))).toContain('The area does not take files yet. If the question needs one, stop here')
    const off = show(null)
    expect(off).toContain('data-no-file')
    expect(words(off)).not.toContain('settings of this area')
  })
})

describe('what a try shows', () => {
  const card = (more: Parameters<typeof step>[0], given: FileDesk | null, over: Partial<ComponentProps<typeof StepCard>> = {}) => inside(given, <ul><StepCard tryId={TRY} step={step(more)} name={namesOf(MODEL, START)(step(more))} model={MODEL} now={Date.parse(AT)} said={[]} onSay={async () => 1} againHref={null} start={null} runsAt={null} onMove={nothing} {...over} /></ul>)
  test('a file by its name in what a step got, gave and handed to a tool, and not by its number', async () => {
    const page = card({
      key: 'read-letter', kind: 'agent', state: 'running', endedAt: null, files: { fil_1: 'letter <b>.pdf' }, input: { value: { letter: 'fil_1' } }, output: null,
      tools: [{ key: 't', kind: 'read', id: 'get-invoice', input: { value: { invoiceId: 'fil_1' } }, state: 'done', output: { value: { status: 'fil_1' } }, problem: null }],
    }, await desk())
    expect(words(page).split('letter <b>.pdf').length - 1).toBeGreaterThanOrEqual(3)
    expect(page).not.toMatch(/fil_1|letter <b>/)
    const done = card({ key: 'read-letter', kind: 'agent', files: { fil_2: 'answer.pdf' }, output: { value: { letter: 'fil_2' } } }, null)
    expect(words(done)).toContain('answer.pdf')
  })
  test('a wait for an event that brings a file has the field for it', async () => {
    const event = { key: 'news', kind: 'wait', state: 'waiting', endedAt: null, waits: { for: 'event', event: 'letter-came', brings: { type: 'object', properties: { letter: { ...FILE, types: ['application/pdf'] } }, required: ['letter'] } } } as unknown as Parameters<typeof step>[0]
    expect(card(event, await desk())).toContain('data-files-field="letter"')
    const off = card(event, null)
    expect(off).not.toContain('data-files-field')
    expect(off).toContain('data-input-field="letter"')
    // it was told, and its file with it: the button waits with the person
    const sent = card(event, await desk(), { said: [{ ...said(1, { do: 'go_on', step: 'news', brings: {} }, { heardAt: null }), what: { do: 'go_on', step: 'news', brings: {}, files: [{ path: ['letter'], name: 'letter.pdf', file: KEPT.id }] } }] })
    expect(sent).toMatch(/<button[^>]*aria-disabled="true"[^>]*data-go-on/)
  })
})

test('what the service refuses about files is said with what to do', () => {
  const t = i18n.t.bind(i18n)
  const of = (code: string, details: object, status = 409) => { const problem = tryProblem(t, { status, code, details }); return 'text' in problem ? problem.text : '' }
  expect(of('conflict', { reason: 'files_not_taken' })).toContain('An administrator of the area turns on the part “Files” there, on the page “New parts” of the Console.')
  expect(of('conflict', { reason: 'file_gone' })).toContain('A file is not here any more.')
  expect(of('conflict', { reason: 'pin_twice' })).toContain('Choose one of them.')
  expect(of('conflict', { reason: 'pin_elsewhere' })).toContain('is for another workflow')
})
