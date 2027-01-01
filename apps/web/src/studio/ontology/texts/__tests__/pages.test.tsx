/** How the page of better texts is drawn (TOL-3): each text of a call before and after, what a person wrote, what is not clear, and what somebody without the right sees. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PlatformApiError, STUDIO_ANSWER_ERRORS, STUDIO_TOOL_TEXTS_REFUSALS } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Findings, Measure, Written } from '../Beside'
import { CallCard, type CallCardProps } from '../CallCard'
import { firstOf, writtenIn } from '../CallForm'
import { BeforeRound, RoundPart } from '../RoundPart'
import { endedWords, textsProblem } from '../words'
import { callOf, EDDIE, lookOf, measureOf, proposal, roundOf, texts } from './made-up'

setupI18n()
const t = i18n.t
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ')
const RAW = /studio\.(changes|words|map)|\{\{|\}\}|undefined|\[object|NaN/
const ACTIONS = { take: () => {}, change: () => {}, leave: () => {}, ask: () => {} }
const card = (call = callOf(), over: Partial<CallCardProps> = {}) => html(<CallCard call={call} at={0} total={19} heading={null} busy={false} actions={ACTIONS} isRunning={false} onShow={() => {}} form={null} {...over}>{null}</CallCard>)
const row = (markup: string, name: string) => textOf(markup.split('data-texts-row="').find((one) => one.startsWith(`${name}"`))!.split('</tr>')[0]!.replace(/^[^>]*>/, ''))
const buttons = (markup: string) => [...markup.matchAll(/<button[^>]*data-texts-(take|leave|open|change|ask|go-on|stop|measure-now)=/g)].map(([, name]) => name)

describe('one call', () => {
  test('shows each text of the file and the proposed one beside it', () => {
    const page = card(callOf({ state: 'open', proposal: proposal() }))
    expect(row(page, 'title')).toContain('ord-st-get')
    expect(row(page, 'title')).toContain('read-state-of-order')
    expect(row(page, 'when')).toMatch(/When In the file “returns st” Proposed Tells where an order is\./)
    expect(row(page, 'whenNot')).toContain('Not for returns. Take read-return for it.')
    // the other tool and the example stand out
    expect(page).toMatch(/<(strong|b)[^>]*>(<bdi>)?read-return/)
    expect(page).toMatch(/<(strong|b)[^>]*>(<bdi>)?SO-10422/)
    expect(row(page, 'input.st')).toMatch(/not clear .*(file|person)/i)
    expect(buttons(page)).toEqual(['leave', 'change', 'take'])
    expect(textOf(page)).toContain('1 of 19')
    expect(page).not.toMatch(RAW)
  })

  test('what a person wrote stands there as it is, and says so', () => {
    const page = card(callOf({ state: 'open', now: texts({ when: 'By Eddie: where the parcel is.' }), mine: ['when'], proposal: proposal({ changed: ['title', 'whenNot'] }) }))
    expect(row(page, 'when')).toContain('By Eddie: where the parcel is.')
    expect(row(page, 'when')).not.toContain('Tells where an order is.')
    expect(page).toContain('data-texts-mine="when"')
    // what the proposal leaves alone is said too
    expect(row(page, 'words')).not.toContain('parcel')
  })

  test('a call without a proposal says why its texts are weak, and can be asked about', () => {
    const page = card(callOf({ weak: ['no_text', 'fields', 'short_forms'] }))
    expect(page).toContain('data-texts-said="weak"')
    expect(page).not.toContain('scope="col">Proposed')
    expect(buttons(page)).toEqual(['change', 'ask'])
    expect(buttons(card(callOf({ state: 'waiting' }), { isRunning: true }))).toEqual(['change'])
    expect(card(callOf({ state: 'none' }))).toContain('data-texts-said="none"')
    expect(buttons(card(callOf({ state: 'left', proposal: proposal() })))).toEqual(['open', 'change'])
  })

  test('who may change nothing gets the texts and no button', () => {
    const page = card(callOf({ state: 'open', proposal: proposal() }), { actions: null })
    expect(buttons(page)).toEqual([])
    expect(row(page, 'when')).toContain('Tells where an order is.')
  })

  test('what a program found, and what it took out, is said in words', () => {
    const page = card(callOf({
      kind: 'action', isApproved: true, state: 'open', promises: { does: 'deletes', word: 'removes' },
      proposal: proposal({ nameStays: 'in_use', thrown: [{ place: 'when', why: 'order' }, { place: 'input.st', why: 'example' }] }),
    }))
    expect(page.match(/data-texts-said="[a-z]+"/g)).toEqual(['data-texts-said="promises"', 'data-texts-said="from"', 'data-texts-said="thrown"', 'data-texts-said="thrown"', 'data-texts-said="approved"'])
    expect(page).toContain('data-texts-name-stays')
    expect(textOf(page)).not.toMatch(RAW)
  })

  test('a field says where it stands: what has to be given, a part of something, and what comes back', () => {
    const page = card(callOf({ fields: [{ place: 'input.lines[].qty', name: 'qty', needed: false }, { place: 'input.id', name: 'id', needed: true }, { place: 'output[].address.zip', name: 'zip', needed: false }] }))
    expect(row(page, 'input.lines[].qty')).toMatch(/^ qty part of lines /)
    expect(row(page, 'input.id')).toMatch(/^ id needed /)
    expect(row(page, 'output[].address.zip')).toMatch(/^ zip part of address in the answer /)
  })

  test('strange texts of a file are text, and nothing else', () => {
    const page = card(callOf({ place: 'GET /<b>x</b>', now: texts({ when: '<script>alert(1)</script> مرحبا 🙂', title: '<img src=x>' }), state: 'open', proposal: proposal({ when: 'a <i>b</i>' }) }))
    expect(page).not.toMatch(/<script|<img|<i>|<b>x/)
  })
})

describe('texts written by hand', () => {
  const call = callOf({ state: 'open', proposal: proposal() })

  test('begin with the proposal, and only what is new is sent', () => {
    expect(firstOf(call)).toEqual({ name: 'read-state-of-order', title: 'Read the state of an order', when: 'Tells where an order is.', whenNot: 'Not for returns. Take read-return for it.', words: 'order, parcel', 'field input.id': 'The number of the order, such as SO-10422', 'field input.st': '' })
    expect(writtenIn(call, firstOf(call))).toEqual({
      name: 'read-state-of-order', title: 'Read the state of an order', when: 'Tells where an order is.', whenNot: 'Not for returns. Take read-return for it.', words: ['order', 'parcel'],
      fields: [{ place: 'input.id', text: 'The number of the order, such as SO-10422' }],
    })
    expect(writtenIn(call, { ...firstOf(callOf()), when: ' Where it is.  ' })).toEqual({ when: 'Where it is.' })
  })

  test('nothing new is nothing to send, and an emptied text is something', () => {
    const plain = callOf({ now: texts({ words: ['a', 'b'] }) })
    expect(writtenIn(plain, firstOf(plain))).toBeNull()
    expect(writtenIn(plain, { ...firstOf(plain), words: 'b;  a\nb,', when: '' })).toEqual({ words: ['b', 'a'], when: '' })
    // signs that nobody sees do not come in
    expect(writtenIn(plain, { ...firstOf(plain), whenNot: 'Not\u202e this\u0000' })?.whenNot).toBe('Not this')
  })
})

describe('the round', () => {
  const before = (over: Partial<Parameters<typeof BeforeRound>[0]> = {}) => html(
    <BeforeRound look={lookOf()} estimate={{ calls: 'weak', said: { calls: 19, written: 2, questions: 6, costUsd: 0.031, mostUsd: 0.5, model: 'Small one' } }} named={null} error={null} busy={false} onFor={() => {}} onStart={() => {}} onClose={() => {}} {...over} />,
  )
  test('says before it begins for which calls, with which model, and what it costs', () => {
    const page = before()
    expect([...page.matchAll(/data-texts-for="([a-z]+)"/g)].map(([, name]) => name)).toEqual(['weak', 'all'])
    expect(textOf(page)).toMatch(/19 .*Small one.*0\.04.*0\.50/)
    expect(textOf(page)).not.toMatch(RAW)
    expect(page).toMatch(/<button(?![^>]*disabled="")[^>]*data-texts-round-start/)
  })
  test('cannot begin without a price, and names what it would replace', () => {
    expect(before({ estimate: { calls: 'weak', said: null } })).toMatch(/<button[^>]*disabled=""[^>]*data-texts-round-start/)
    expect(textOf(before({ estimate: { calls: 'all', said: { calls: 46, written: 0, questions: 12, costUsd: null, mostUsd: 0.5, model: null } }, look: lookOf({ round: roundOf({ open: 7 }) }) }))).toMatch(/7 /)
    expect([...before({ named: [{ kind: 'read', id: 'a' }] }).matchAll(/data-texts-for="([a-z]+)"/g)].map(([, name]) => name)).toEqual(['chosen', 'weak', 'all'])
  })
  const part = (over: Parameters<typeof roundOf>[0], mayWork = true) => html(<RoundPart round={roundOf(over)} busy={false} onWork={mayWork ? () => {} : null} />)
  test('says how far it is, can be stopped, and goes on with what is left', () => {
    const running = part({ state: 'running', asked: 80, waiting: 50 })
    expect(running).toMatch(/role="progressbar"[^>]*aria-valuemax="80" aria-valuenow="30"/)
    expect(running).toContain('width:37.5%')
    expect(buttons(running)).toEqual(['stop'])
    const stopped = part({ error: 'stopped', asked: 80, waiting: 50 })
    expect(buttons(stopped)).toEqual(['go-on'])
    expect(textOf(stopped)).toMatch(/50/)
    expect(buttons(part({ error: 'stopped', asked: 80, waiting: 50 }, false))).toEqual([])
    expect(textOf(part({ asked: 80 })).trim()).toBe('')
  })
  test('every reason why it ended, and every refusal, has words', () => {
    for (const error of [...STUDIO_ANSWER_ERRORS, 'stopped', 'no_measure'] as const) expect(endedWords(t, roundOf({ error })), error).toMatch(/^[A-Z][^{}]*\.$/)
    expect(endedWords(t, roundOf())).toBeNull()
    for (const reason of STUDIO_TOOL_TEXTS_REFUSALS) {
      const said = textsProblem(t, new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason } } as never))
      expect('text' in said && said.text, reason).toMatch(/^[A-Z][^{}]*[.?]$/)
    }
  })
})

describe('beside the calls', () => {
  const measure = (over: Parameters<typeof lookOf>[0], onMeasure: (() => void) | null = () => {}) => html(<Measure look={lookOf(over)} busy={false} onMeasure={onMeasure} />)
  test('how often an agent chose the right tool, before and after, with every question', () => {
    const page = measure({ round: roundOf({ taken: 3, measure: measureOf(11, 19) }) })
    expect(textOf(page)).toMatch(/11 of 20 .*19 of 20/)
    expect([page.includes('width:55%'), page.includes('width:95%'), page.match(/<li/g)?.length]).toEqual([true, true, 20])
    expect(buttons(page)).toEqual(['measure-now'])
    expect(textOf(page)).not.toMatch(RAW)
  })
  test('nothing to measure without proposals, while the model works, or without the right', () => {
    expect(buttons(measure({}))).toEqual([])
    expect(buttons(measure({ round: roundOf({ state: 'running', work: 'measure', open: 3 }) }))).toEqual([])
    expect(buttons(measure({ round: roundOf({ open: 3 }) }, null))).toEqual([])
    expect(buttons(measure({ round: roundOf({ open: 3 }) }))).toEqual(['measure-now'])
  })
  test('texts that are too close and texts that promise too much are named, and whose texts stay', () => {
    const a = { kind: 'read', id: 'a' } as const
    const page = html(<Findings look={lookOf({ close: [{ names: ['read-item', 'read-article'], keys: [a, { kind: 'read', id: 'b' }] }], promises: [{ ...a, name: 'sync-stock', does: 'changes', word: 'updates' }] })} onOpen={() => {}} />)
    expect(textOf(page)).toMatch(/Promises too much sync-stock.*updates.*Too close read-item and read-article say almost the same\./)
    expect(page.match(/<button/g)).toHaveLength(3)
    expect(html(<Written look={lookOf()} />)).toBe('')
    expect(textOf(html(<Written look={lookOf({ written: { texts: 4, people: [EDDIE] } })} />))).toMatch(/Eddie Editor.*4 texts/)
  })
})
