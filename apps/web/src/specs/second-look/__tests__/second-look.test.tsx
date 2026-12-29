/** RUL-6: the page **Second look** (component tests; the presses are tried in `specs-second-look.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { AGENT_JOB_ERRORS, SECOND_LOOK_REFUSALS, SecondLook, SecondLookPair } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { failedKey, foundAgain, groupsOf, lookProblem, takesTogether } from '../model'
import { SecondLookView } from '../SecondLookPage'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = '2026-12-20T10:00:00.000Z'
const first = (over: object = {}) => ({ ruleId: id(7), ref: 'REQ-REF-001', text: 'Refunds above 500 euros need a second person.', confirmed: false, now: 'same', ...over })
const second = (over: object = {}) => ({ section: 'requirements', text: 'Refunds above 300 euros need a second person.', code: [{ path: 'src/refund.ts', lineFrom: 12, lineTo: 14, url: 'https://github.com/acme/shop/blob/c/src/refund.ts#L12-L14' }], concluded: null, ...over })
const pair = (over: object = {}): SecondLookPair => SecondLookPair.parse({ n: 0, first: null, second: null, by: null, difference: null, elsewhere: false, suggestion: null, point: null, may: [], ...over })
const different = (over: object = {}) => pair({ first: first(), second: second(), by: 'code', difference: 'number', may: ['suggestion', 'point'], ...over })
const more = (over: object = {}) => pair({ n: 1, second: second({ text: 'A refund is sent to the card that paid.' }), may: ['suggestion'], ...over })
const less = (over: object = {}) => pair({ n: 2, first: first({ ruleId: id(8), ref: null, text: 'Gift cards are never refunded.' }), ...over })
const same = (over: object = {}) => pair({ n: 3, first: first({ ruleId: id(10), ref: 'REQ-REF-002', text: 'A refund needs a reason.' }), second: second({ text: 'Every refund needs a reason.' }), by: 'words', ...over })
const result = (pairs: SecondLookPair[], over: object = {}) => ({ jobId: id(9), at: T0, repository: 'acme/shop', commit: 'c'.repeat(40), otherRepositories: [], pairs, left: 0, ...over })
const look = (over: object = {}): SecondLook => SecondLook.parse({ state: 'none', jobId: null, startedAt: null, startedBy: null, errorCode: null, costUsd: 0, result: null, approved: false, enabled: true, mayStart: true, mayStop: false, ...over })
const done = (pairs: SecondLookPair[], over: object = {}, of: object = {}) => look({ state: 'done', jobId: id(9), startedAt: T0, startedBy: 'Eddie Editor', costUsd: 0.42, result: result(pairs, of), ...over })
const nothing = () => {}
const view = (data: SecondLook) => render(<SecondLookView look={data} place={{ orgSlug: 'acme-dev', projectId: 'p', projectKey: 'NEX', href: '/o/acme-dev/specs/NEX/features/refunds' }} busy={false} onTake={nothing} onStart={nothing} onStop={nothing} />)
const problem = (code: string, status: number, details?: object) => lookProblem(Object.assign(new Error(code), { name: 'PlatformError', code, status, details }))

describe('before and while somebody looks', () => {
  test('nobody has looked: who may suggest is offered it, who only reads is told who can', () => {
    const editor = view(look())
    expect([editor.includes('data-look-start'), textOf(editor).includes(en('specs.secondLook.noneHow'))]).toEqual([true, true])
    const reader = view(look({ mayStart: false }))
    expect(textOf(reader)).toContain(en('specs.secondLook.noneReader'))
    expect(reader).not.toContain('<button')
  })
  test('while the agent reads, the result of the one before stays, and only who may stop it can', () => {
    const reading = { state: 'reading', mayStart: false, mayStop: true }
    const html = view(done([more()], reading))
    expect(textOf(html)).toContain(`${en('specs.secondLook.run.reading')} ${en('specs.secondLook.run.before')}`)
    expect([html.includes('data-look-stop'), html.includes('data-look-start'), html.includes('data-look-group="more"')]).toEqual([true, false, true])
    // who started the one that reads now did not start the one that is shown
    expect(textOf(html)).not.toContain('Eddie Editor')
    expect(view(done([more()], { ...reading, mayStop: false }))).not.toContain('data-look-stop')
  })
  test('one that failed says why and can be started again', () => {
    const html = view(look({ state: 'failed', errorCode: 'cost_limit' }))
    expect(textOf(html)).toContain(`${en('specs.secondLook.run.failed')} ${en(AGENT_JOB_ERRORS.cost_limit)}`)
    expect(html).toContain('data-look-start')
    expect([failedKey(null), failedKey('constructor')]).toEqual([AGENT_JOB_ERRORS.turn_failed, AGENT_JOB_ERRORS.turn_failed])
  })
})

describe('what was found', () => {
  test('what does not say the same comes first, what does is closed at the end', () => {
    const pairs = [same(), less({ n: 5, elsewhere: true }), less(), more(), different()]
    expect(groupsOf(pairs).map((g) => [g.group, g.pairs.map((p) => p.n)])).toEqual([['different', [0]], ['more', [1]], ['less', [2]], ['elsewhere', [5]], ['same', [3]]])
    const html = view(done(pairs))
    expect([...html.matchAll(/<(section|details)[^>]*data-look-group="(\w+)"/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['section different', 'section more', 'section less', 'section elsewhere', 'details same'])
    // the rule whose code nobody read is not counted as one that was not found
    expect(foundAgain(pairs)).toEqual({ found: 2, of: 3 })
    // and one that the second look wrote as two rules is one rule of the document
    const split = [...pairs, same({ n: 6, second: second({ text: 'The reason of a refund is kept.' }) })]
    expect(foundAgain(split)).toEqual({ found: 2, of: 3 })
    // so it stands there once, with both that the second look wrote
    expect(groupsOf(split).at(-1)).toMatchObject({ group: 'same', pairs: [{ n: 3 }] })
    expect(textOf(view(done(split))).split('A refund needs a reason.')).toHaveLength(2)
    for (const said of ['Every refund needs a reason.', 'The reason of a refund is kept.']) expect(textOf(view(done(split)))).toContain(`${en('specs.secondLook.row.second')} ${said}`)
    expect(textOf(html)).toContain(en('specs.secondLook.found.again_other', { found: '2', number: '3' }))
    expect(textOf(html)).toContain(en('specs.secondLook.readBy', { name: 'Eddie Editor', date: 'Dec 20, 2026' }).split(' on ')[0]!)
  })
  test('nothing to do is said in a sentence; a document without rules too', () => {
    expect(textOf(view(done([same()])))).toContain(en('specs.secondLook.found.same'))
    // one more rule in the second look is not "the same", though all of the document was found
    expect(textOf(view(done([same(), more()])))).not.toContain(`${en('specs.secondLook.found.again_one', { found: '1', number: '1' })} ${en('specs.secondLook.found.same')}`)
    expect(textOf(view(done([more()])))).toContain(en('specs.secondLook.found.nothing'))
  })
  test('two that differ stand beside each other with the difference and the lines', () => {
    const html = view(done([different()]))
    const text = textOf(html)
    for (const part of [`REQ-REF-001 · ${en('specs.secondLook.difference.number')}`, `${en('specs.secondLook.row.document')} Refunds above 500`, `${en('specs.secondLook.row.second')} Refunds above 300`, `src/refund.ts , ${en('specs.sources.code.lines', { from: 12, to: 14 })}`]) expect(text).toContain(part)
    expect(html).toContain('href="https://github.com/acme/shop/blob/c/src/refund.ts#L12-L14"')
    expect(html).toMatch(/rel="noopener noreferrer nofollow"/)
  })
  test('an address that is none, and none at all, is only a name', () => {
    const lines = (url: string | null) => view(done([more({ second: second({ code: [{ path: 'a.ts', lineFrom: 3, lineTo: 3, url }] }) })]))
    for (const url of [null, 'javascript:alert(1)']) expect(lines(url)).not.toContain('target="_blank"')
    expect(textOf(lines(null))).toContain(`a.ts , ${en('specs.sources.code.line', { line: 3 })}`)
  })
  test('of a rule in both, other words of the second look stand below it, and the same words once; nothing is offered', () => {
    // the comparison reads words and not meaning: whoever reads the page sees what it took for the same rule
    const html = view(done([same()]))
    expect(textOf(html)).toContain(`${en('specs.secondLook.row.document')} A refund needs a reason. ${en('specs.secondLook.row.second')} Every refund needs a reason.`)
    expect(textOf(html)).toContain(en('specs.secondLook.group.sameHelp'))
    expect(html).not.toContain('data-look-take')
    const alike = view(done([same({ second: second({ text: 'A  refund needs a Reason.' }) })]))
    expect(alike).not.toContain('data-look-second')
    expect(textOf(alike)).not.toContain(en('specs.secondLook.row.document'))
  })
  test('a rule people confirmed says so and offers the question only', () => {
    const html = view(done([different({ first: first({ confirmed: true }), may: ['point'] })]))
    expect(textOf(html)).toContain(en('specs.secondLook.row.confirmed'))
    expect([html.includes('data-look-take'), html.includes('data-look-ask')]).toEqual([false, true])
  })
  test('what was made of a rule: the suggestion with what became of it, the point with its state', () => {
    const waiting = view(done([more({ suggestion: { id: id(5), status: 'pending' }, may: [] })]))
    expect(waiting).toMatch(/data-look-suggestion="pending"><a[^>]*href="\/o\/acme-dev\/specs\/NEX\/features\/refunds\?suggestion=[0-9a-f-]{36}"/)
    expect(view(done([more({ suggestion: { id: id(5), status: 'accepted' }, may: [] })]))).not.toMatch(/data-look-suggestion="accepted"><a/)
    const asked = view(done([different({ point: { number: 12, state: 'proposed' }, may: ['suggestion'] })]))
    expect(asked).toMatch(/href="\/o\/acme-dev\/specs\/NEX\/open-points\/OP-12"/)
    expect(textOf(asked)).toContain(`OP-12 (${en('specs.openPoints.state.proposed')})`)
  })
  test('a rule that changed since, or is gone, says so', () => {
    expect(textOf(view(done([different({ first: first({ now: 'changed' }), may: [] })])))).toContain(en('specs.secondLook.row.changed'))
    expect(textOf(view(done([less({ first: first({ now: 'gone' }) })])))).toContain(en('specs.secondLook.row.gone'))
    // that its own suggestion changed it is said by the suggestion
    expect(view(done([different({ first: first({ now: 'changed' }), suggestion: { id: id(5), status: 'accepted' }, may: [] })]))).not.toContain('data-look-now')
  })
  test('what was not read, what did not fit and what was concluded', () => {
    const html = view(done([more({ second: second({ code: [], concluded: 'The names of the two queues.' }) })], {}, { otherRepositories: ['acme/mail', 'acme/pay'], left: 4 }))
    for (const words of [en('specs.secondLook.others', { names: 'acme/mail and acme/pay' }), en('specs.secondLook.left_other', { number: '4' }), `${en('specs.secondLook.row.concluded')} The names of the two queues.`]) expect(textOf(html)).toContain(words)
  })
  test('an approved document says why nothing is offered', () => {
    expect(textOf(view(done([more({ may: [] })], { approved: true })))).toContain(en('specs.secondLook.approved'))
  })
})

describe('taking over', () => {
  test('all together: only what is new, at most as many as one call takes, and only when it is more than one', () => {
    const many = Array.from({ length: 60 }, (_, n) => more({ n }))
    expect(takesTogether([...many, different({ n: 99 }), more({ n: 98, may: [] })])).toEqual(Array.from({ length: 50 }, (_, n) => n))
    expect(view(done(many))).toContain('data-look-take-all="50"')
    expect(view(done([more()]))).not.toContain('data-look-take-all')
  })
  test('the button of a rule names the rule for who does not see it', () => {
    expect(view(done([more()]))).toContain(`aria-label="${en('specs.secondLook.take.ruleOf', { rule: 'A refund is sent to the card that paid.' })}"`)
  })
  test('a reader gets no buttons', () => {
    expect(view(done([different({ may: [] }), more({ may: [] }), same()], { mayStart: false }))).not.toContain('<button')
  })
})

describe('refusals', () => {
  test('each reason has its own sentence, and the page is read again', () => {
    const said = SECOND_LOOK_REFUSALS.map((reason) => problem('conflict', 409, { reason }))
    expect(new Set(said.map((p) => p.key)).size).toBe(SECOND_LOOK_REFUSALS.length)
    expect(said.every((p) => p.stale === true && en(p.key).length > 0)).toBe(true)
  })
  test('the switch, a job at work and an agent that is not connected', () => {
    expect(problem('feature_disabled', 403, { flag: 'specs.second_look' })).toMatchObject({ key: 'specs.secondLook.off', stale: true })
    expect(problem('job_running', 409, { requestedByName: 'Adam' })).toMatchObject({ values: { name: 'Adam' }, stale: true })
    expect(problem('agent_not_ready', 409).stale).toBeUndefined()
    expect(problem('forbidden', 403)).toMatchObject({ notAllowed: true, stale: true })
  })
})
