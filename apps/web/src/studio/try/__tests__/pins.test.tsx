/** Pinned answers on the pages of a project (FLW-10), for each role and state. In the browser: apps/web/e2e/studio/try-pins.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { pictureOf } from '@nexgile/agent-picture'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import { StudioTryPin } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { chosenPins, PinChoice, PinHere, usePinMarks } from '../Pins'
import { isSame, pinnableOf, pinsAtStep, pinsInDraft, placeOfPin, titleOfPinned } from '../pin-model'
import { StartForm } from '../StartForm'
import { StepCard } from '../StepCard'
import { namesOf } from '../steps'
import { TryColumn } from '../TryColumn'
import { TryStore } from '../try-store'
import { PinDeskContext, type PinDesk } from '../use-pins'
import { area, AT, DONE, EVERYTHING, look, MODEL, OLIVIA, result, runtime, START, step, tried, TRY } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.(?:try|tests|canvas)|undefined|\[object|NaN/)
  return page
}
const INVOICE = { invoiceId: 'INV-7', amount: '1200.00', status: 'paid' }
const LETTER = { amount: '1200.00', reason: 'broken' }
const READ = { kind: 'read', read: 'get-invoice' } as const
const LETTER_STEP = { kind: 'step', workflow: 'refund', step: 'read-letter' } as const
const idOf = (number: number) => `00000000-0000-4000-8000-0000000000${number + 10}`
const pinned = (number: number, more: object = {}): StudioTryPin => StudioTryPin.parse({
  id: idOf(number), what: READ, for: 'me', output: INVOICE, from: { tryId: TRY, at: AT }, pinnedAt: AT, pinnedBy: OLIVIA, ...more,
})
const desk = (pins: readonly StudioTryPin[] | null, more: Partial<PinDesk> = {}): PinDesk => ({ pins, error: null, again: () => {}, mayEdit: true, busy: null, refused: null, pin: async () => true, takeOut: async () => true, ...more })
const at = (one: PinDesk | null, node: ReactNode) => whole(html(<PinDeskContext.Provider value={one}>{node}</PinDeskContext.Provider>))
const refusal = (reason: string, details: object = {}) => ({ code: 'validation_failed', status: 422, details: { reason, ...details } })

describe('what is pinned', () => {
  test('two answers are the same whatever the order of their fields', () => {
    expect(isSame({ a: [1, { b: null, c: 'x' }], d: true }, { d: true, a: [1, { c: 'x', b: null }] })).toBe(true)
    for (const [a, b] of [[{ a: 1 }, { a: 1, b: 2 }], [{ a: undefined }, { b: undefined }], [[1, 2], [2, 1]], [[1], { 0: 1 }], [null, {}], ['1', 1], [[1], [1, 2]]]) expect(isSame(a, b), JSON.stringify([a, b])).toBe(false)
  })
  test('has the name of its step or read, with the round, and its id where the draft has it no more', () => {
    const title = (what: StudioTryPin['what'], model = MODEL) => titleOfPinned(i18n.t, model, what)
    expect(title(READ)).toBe('Read an invoice')
    expect(title(LETTER_STEP)).toBe('Read the letter')
    expect(title({ kind: 'read', read: 'old-read' })).toBe('old-read')
    expect(title({ kind: 'step', workflow: 'refund', step: 'old-step' })).toBe('old-step')
    expect(title({ kind: 'step', workflow: 'gone', step: 'old-step' })).toBe('old-step')
    expect(title({ kind: 'step', workflow: 'everything', step: 'every-look/2' }, EVERYTHING)).toBe('Look (2)')
  })
  test('of the person goes before that of the project, in whatever order they come', () => {
    const [mine, theirs, letter] = [pinned(1), pinned(2, { for: 'project' }), pinned(3, { what: LETTER_STEP, output: LETTER, for: 'project' })]
    for (const list of [[mine, theirs, letter], [letter, theirs, mine]]) {
      const { pins, behind } = pinsInDraft(MODEL, list)
      expect(new Set(pins.map(({ pin }) => pin.id))).toEqual(new Set([mine.id, letter.id]))
      expect([...behind]).toEqual(['read:get-invoice'])
      expect(pins.every(({ problem }) => problem === null)).toBe(true)
    }
  })
  test('has a reason where the draft can use it no more', () => {
    const problem = (more: object, model = MODEL) => pinsInDraft(model, [pinned(1, more)]).pins[0]!.problem
    expect(problem({ what: { kind: 'read', read: 'old-read' } })).toBe('gone')
    expect(problem({ what: { ...LETTER_STEP, step: 'old-step' } })).toBe('gone')
    expect(problem({ output: { ...INVOICE, status: 'lost' } })).toBe('shape')
    expect(problem({ what: { kind: 'step', workflow: 'everything', step: 'close' }, output: {} }, EVERYTHING)).toBe('changes')
    expect(problem({ what: { kind: 'read', read: 'by-search' }, output: {} }, EVERYTHING)).toBe('documents')
  })
  test('counts in a try of its workflow, not at the step where the try begins, and never in a try of one step alone', () => {
    const letter = pinned(1, { what: LETTER_STEP, output: LETTER })
    expect(placeOfPin(letter, START, null)).toBe('takes')
    expect(placeOfPin(letter, START, 'read-letter')).toBe('begins_here')
    expect(placeOfPin(letter, START, 'decide')).toBe('takes')
    expect(placeOfPin(letter, { kind: 'workflow', id: 'other' }, null)).toBe('elsewhere')
    expect(placeOfPin(letter, { kind: 'agent', id: 'letter-reader' }, null)).toBe('elsewhere')
    expect(placeOfPin(pinned(1), { kind: 'agent', id: 'letter-reader' }, null)).toBe('takes')
    expect(placeOfPin(pinned(1), { kind: 'step', id: 'refund', step: 'invoice' }, null)).toBe('elsewhere')
    // inside of the step at which the try begins
    expect(placeOfPin(pinned(1, { what: { kind: 'step', workflow: 'everything', step: 'more>look' } }), { kind: 'workflow', id: 'everything' }, 'more')).toBe('begins_here')
  })
  test('can be the answer of a step or a read that is over, whole, and changes nothing', () => {
    const can = (one: TryStep, tool: TryStep['tools'][number] | null = null, start: Parameters<typeof pinnableOf>[1] = START) => pinnableOf(MODEL, start, one, tool)?.what ?? null
    const read = step({ key: 'read-letter', kind: 'agent', output: { value: LETTER } })
    expect(can(read)).toEqual(LETTER_STEP)
    for (const state of ['taken_over', 'pinned'] as const) expect(can({ ...read, state }), state).toEqual(LETTER_STEP)
    for (const state of ['running', 'waiting', 'failed', 'skipped', 'canceled'] as const) expect(can({ ...read, state }), state).toBeNull()
    expect(can({ ...read, output: null })).toBeNull()
    expect(can({ ...read, output: { cut: '{"amount":', bytes: 190_000 } })).toBeNull()
    expect(can(read, null, { kind: 'agent', id: 'letter-reader' })).toBeNull()
    expect(can(step({ key: 'book', kind: 'action', output: { value: { refundId: 'R-1' } } }))).toBeNull()
    const tool = { key: 't', kind: 'read', id: 'get-invoice', input: { value: { invoiceId: 'INV-7' } }, state: 'done', output: { value: INVOICE }, problem: null } as const
    expect(can(read, tool)).toEqual(READ)
    expect(can(read, tool, { kind: 'agent', id: 'letter-reader' })).toEqual(READ)
    expect(can(read, { ...tool, state: 'failed', output: null })).toBeNull()
    expect(can(read, { ...tool, kind: 'action', id: 'book-refund' })).toBeNull()
  })
  test('is met at the step itself, and where a step or its agent asks the read', () => {
    const { steps } = pictureOf('workflows/refund.yaml', MODEL.workflows.refund)
    const { pins } = pinsInDraft(MODEL, [pinned(1), pinned(2, { what: LETTER_STEP, output: LETTER }), pinned(3, { what: { kind: 'read', read: 'old' } })])
    const met = (id: string) => pinsAtStep(MODEL, 'refund', steps.find((one) => one.id === id)!, pins).map(({ key }) => key)
    expect(met('invoice')).toEqual(['read:get-invoice'])
    expect(met('read-letter')).toEqual(['step:refund:read-letter', 'read:get-invoice'])
    expect(met('decide')).toEqual([])
  })
})

describe('at a step of a try', () => {
  const READ_LETTER = step({ key: 'read-letter', kind: 'agent', output: { value: LETTER } })
  const TOOL = { key: 't', kind: 'read', id: 'get-invoice', input: { value: { invoiceId: 'INV-7' } }, state: 'done', output: { value: INVOICE }, problem: null } as const
  const here = (one: PinDesk | null, more: Partial<ComponentProps<typeof PinHere>> = {}) => at(one, <PinHere tryId={TRY} start={START} step={READ_LETTER} model={MODEL} {...more} />)
  test('it can be pinned for the person or for the project, and the page says what that does', () => {
    const page = here(desk([]))
    expect(page.match(/data-pin-for="[^"]*"/g)).toEqual(['data-pin-for="me"', 'data-pin-for="project"'])
    expect(words(page)).toContain('this step gives this answer in the next tries at once. It is not done')
    expect(page).toContain('aria-label="Pin the answer of “Read the letter”"')
    expect(words(here(desk([]), { tool: TOOL }))).toContain('this system gives this answer to every step of the next tries')
  })
  test('what is pinned says for whom, and has a button that takes it out', () => {
    const page = here(desk([pinned(1, { what: LETTER_STEP, output: { reason: 'broken', amount: '1200.00' } })]))
    expect(words(page)).toContain('Pinned for your tries.')
    expect(page).toContain(`data-take-out="${idOf(1)}"`)
    expect(page.match(/data-pin-for="[^"]*"/g)).toEqual(['data-pin-for="project"'])
    const both = here(desk([pinned(2, { what: LETTER_STEP, output: LETTER, for: 'project' }), pinned(1, { what: LETTER_STEP, output: LETTER })]))
    expect(both).not.toContain('data-pin-for')
    expect(both.indexOf(idOf(1))).toBeLessThan(both.indexOf(idOf(2)))
    expect(words(both)).toContain('Pinned for the project by Olivia Owner.')
  })
  test('another answer that is pinned is named, and this one can take its place', () => {
    const page = here(desk([pinned(1, { what: LETTER_STEP, output: { ...LETTER, reason: 'late' }, for: 'project', pinnedBy: null })]))
    expect(words(page)).toMatch(/Another answer is pinned here, that of [^.]*2027[^.]*\. Pinned for the project\./)
    expect(page.match(/data-pin-for="[^"]*"/g)).toEqual(['data-pin-for="me"', 'data-pin-for="project"'])
  })
  test('a viewer sees what is pinned and has no button; without the part, or for an action, there is nothing', () => {
    const viewer = here(desk([pinned(1, { what: LETTER_STEP, output: LETTER, for: 'project' })], { mayEdit: false }))
    expect(viewer).toContain('data-pin-here')
    expect(viewer).not.toContain('<button')
    expect(here(desk([], { mayEdit: false }))).toBe('')
    expect(here(null)).toBe('')
    expect(here(desk(null))).toBe('')
    expect(here(desk([]), { step: step({ key: 'book', kind: 'action', output: { value: { refundId: 'R-1' } } }) })).toBe('')
  })
  test('a refusal stands at the place of the press, in words', () => {
    const refused = (error: unknown, place = 'read-letter ') => here(desk([], { refused: { at: place, error } }))
    expect(words(refused(refusal('pin_too_large')))).toContain('This answer is too long to be pinned.')
    expect(words(refused(refusal('not_pinnable')))).toContain('This has no answer that can be pinned.')
    expect(refused(refusal('pin_too_large'), 'decide ')).not.toContain('too long')
    expect(here(desk([], { busy: 'read-letter ' }))).toMatch(/<button[^>]*disabled=""/)
  })
  test('that did not run says that its answer is pinned, and a new try from it is offered', () => {
    const one = step({ key: 'read-letter', kind: 'agent', state: 'pinned', output: { value: LETTER } })
    const page = at(desk([]), <ul><StepCard tryId={TRY} start={START} step={one} name={namesOf(MODEL, START)(one)} model={MODEL} now={Date.parse(AT)} said={[]} onSay={async () => 1} againHref="/try?again" runsAt={null} onMove={() => {}} /></ul>)
    expect(page).toContain('data-step-state="pinned"')
    expect(words(page)).toContain('Pinned answer')
  })
})

describe('in the form of the next try', () => {
  const PROPS: ComponentProps<typeof PinChoice> = { model: MODEL, start: START, from: null, isTaken: true, disabled: false, left: new Set(), onLeave: () => {} }
  const choice = (one: PinDesk | null, more: Partial<typeof PROPS> = {}) => at(one, <PinChoice {...PROPS} {...more} />)
  const PINS = [pinned(1), pinned(2, { what: LETTER_STEP, output: LETTER, for: 'project' })]
  test('each pin that fits is ticked, says when its answer is from, and is sent', () => {
    const page = choice(desk(PINS))
    expect(words(page)).toMatch(/“Read an invoice” always gives the answer of [^“]*2027/)
    expect(page.match(/checked=""/g)).toHaveLength(2)
    expect(words(page)).toContain('Only tries know pinned answers. A release never has one.')
    expect(words(page)).toContain('1,200.00')
    expect(chosenPins(desk(PINS), PROPS)).toEqual([idOf(1), idOf(2)])
  })
  test('one that is left out is not sent, and stays pinned', () => {
    const left = new Set([idOf(1)])
    expect(choice(desk(PINS), { left }).match(/checked=""/g)).toHaveLength(1)
    expect(choice(desk(PINS), { left })).toContain(`data-pin-line="${idOf(1)}"`)
    expect(chosenPins(desk(PINS), { ...PROPS, left })).toEqual([idOf(2)])
  })
  test('one that does not fit stands apart with its reason, and is never sent', () => {
    const list = [...PINS, pinned(3, { what: { kind: 'read', read: 'old-read' } }), pinned(4, { what: { ...LETTER_STEP, workflow: 'gone' } })]
    const page = choice(desk(list), { from: 'read-letter' })
    expect(words(page)).toContain('The draft does not have this any more.')
    expect(words(page)).toContain('The try begins at this step, so it is done.')
    expect(words(page)).toContain('2 pinned answers that this try cannot take')
    expect(chosenPins(desk(list), { ...PROPS, from: 'read-letter' })).toEqual([idOf(1)])
    const agent = { start: { kind: 'agent', id: 'letter-reader' } as const }
    expect(words(choice(desk(PINS), agent))).toContain('It is for the workflow “Refund a customer”.')
    expect(chosenPins(desk(PINS), { ...PROPS, ...agent })).toEqual([idOf(1)])
  })
  test('the pin of the person stands for the one of the project behind it, once', () => {
    const both = [pinned(5, { for: 'project' }), pinned(1)]
    const page = choice(desk(both))
    expect(page.match(/data-pin-line=/g)).toHaveLength(1)
    expect(words(page)).toContain('The project has another one for it. Yours counts in your tries.')
    expect(chosenPins(desk(both), PROPS)).toEqual([idOf(1)])
  })
  test('a Runtime that is too old takes none, and the page says so', () => {
    const page = choice(desk(PINS), { isTaken: false })
    expect(page).toContain('data-pins-too-old')
    expect(page).not.toContain('type="checkbox"')
    expect(chosenPins(desk(PINS), { ...PROPS, isTaken: false })).toEqual([])
  })
  test('nothing is there without a pin or without the part, and a list that cannot be read has a button', () => {
    expect(choice(desk([]))).toBe('')
    expect(choice(null)).toBe('')
    expect(choice(desk(null))).toBe('')
    expect(chosenPins(null, PROPS)).toEqual([])
    expect(words(choice(desk(null, { error: { code: 'internal', status: 502 } })))).toContain('Retry')
    expect(choice(desk(PINS, { mayEdit: false }))).not.toContain('data-take-out')
  })
  test('the form asks the area whether it knows pins', () => {
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })
    const form = (pins: boolean) => at(desk(PINS), <StartForm client={client} params={{ orgId: IDS.acme, projectId: IDS.created }} orgSlug="acme-dev" model={MODEL} version={3} runtimes={{ runtimes: [runtime({ areas: [area({ pins })] })], limit: 5, ours: null }} before={null} mayManageRuntimes onStarted={() => {}} onRefused={() => {}} />)
    expect(form(true)).not.toContain('data-pins-too-old')
    expect(form(true)).toContain('data-take-pin')
    expect(form(false)).toContain('data-pins-too-old')
  })
})

describe('elsewhere on the page', () => {
  test('the picture marks the steps, and the open step names what is pinned', () => {
    const { steps } = pictureOf('workflows/refund.yaml', MODEL.workflows.refund)
    function Marks({ of }: { of: PinDesk | null }) {
      const marks = usePinMarks(of, MODEL, 'refund')
      return <>{marks ? steps.map((one) => <div key={one.key} data-at={one.id}>{marks.wordOf(one) ?? '-'}{marks.about(one)}</div>) : 'none'}</>
    }
    const page = whole(html(<Marks of={desk([pinned(1)])} />))
    const part = (id: string) => words(`<i ${page.split(`data-at="${id}"`)[1]!.split('data-at=')[0]}`)
    expect(part('invoice')).toContain('Pinned in a try “Read an invoice” always gives the answer of')
    expect(part('invoice')).toContain('Take the pin out')
    expect(part('read-letter')).toContain('Pinned')
    expect(part('decide')).not.toContain('Pinned')
    expect(html(<Marks of={desk([])} />)).toBe('none')
    expect(html(<Marks of={null} />)).toBe('none')
  })
  test('a try says how many of its answers were pinned', async () => {
    const show = async (pins: number) => {
      const store = new TryStore({ client: { call: async () => look({ try: tried({ ...DONE, pins }), result: result() }) } as never, params: { orgId: IDS.acme, projectId: IDS.created }, now: () => Date.parse(AT) + 4_000, isHidden: () => false, pause: (_, signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve())) }, TRY)
      const stop = store.start()
      await new Promise((resolve) => setTimeout(resolve, 0))
      stop()
      const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })
      return words(whole(html(<TryColumn client={client} params={{ orgId: IDS.acme, projectId: IDS.created }} store={store} model={MODEL} nameOf={namesOf(MODEL, START)} mayEdit isOneOfSeveral={false} hrefOf={() => '/try'} onMove={() => {}} onMakeTest={() => {}} />)))
    }
    expect(await show(0)).not.toContain('pinned')
    expect(await show(1)).toContain('One answer in it was pinned.')
    expect(await show(3)).toContain('3 answers in it were pinned.')
  })
})
