/** What a person says would have been right, between the form of the page and what the Runtime takes (docs/agents/case-tests.md). */
import { describe, expect, test } from 'bun:test'
import { formOf, movedTo, type RightForm, rightOf } from '../right.ts'
import type { OpenCase, ShownField } from '../words.ts'

type Open = Pick<OpenCase, 'shown' | 'right' | 'judges'>
type Action = OpenCase['shown']['end']['actions'][number]

const field = (name: string, plain?: ShownField['plain'], shown = String(plain)): ShownField => ({ name: [{ text: name }], value: [{ text: shown }], ...(plain !== undefined && { plain }) })
const booked = (amount: string | number, times = 1): Action => ({
  action: 'book', title: 'Book the refund', times,
  fields: [field('amount', amount), field('express', true), field('note', 'two\nlines'), field('lines', undefined, '[…]')],
} as Action)
const caseWith = (actions: Action[], part: { results?: string[]; right?: OpenCase['right']; judges?: OpenCase['judges'] } = {}): Open => ({
  shown: { end: { result: 'refunded', actions }, could: { results: part.results ?? ['refunded', 'declined'], actions: [{ id: 'book', title: 'Book the refund' }, { id: 'write', title: 'Write to the customer' }] } } as unknown as OpenCase['shown'],
  right: part.right ?? null,
  judges: part.judges ?? [],
})
const typed = (open: Open, part: Partial<RightForm>): RightForm => ({ ...formOf(open), text: 'Half of it.', result: 'refunded', ...part })
const rightFor = (open: Open, part: Partial<RightForm>) => {
  const said = rightOf(typed(open, part), open)
  if ('wrong' in said) throw new Error([...said.wrong].join())
  return said.right
}

describe('a new form', () => {
  test('says nothing yet, but which judge found something wrong, and the only end that there is', () => {
    const open = caseWith([booked('40.00')], { judges: [{ judge: 'polite', title: 'Is polite' }, { judge: 'short', title: 'Is short' }] })
    expect(formOf(open)).toEqual({ asItWas: false, text: '', result: '', actions: ['open'], values: [{ amount: '40.00', express: 'true' }], more: [], unasked: [], judge: 'polite' })
    expect(formOf(caseWith([], { results: ['done'] })).result).toBe('done')
  })
  test('cannot be sent: what would have been right and how it ends is missing', () => {
    const open = caseWith([])
    expect(rightOf(formOf(open), open)).toEqual({ wrong: new Map([['text', 'caseTests.right.text.missing'], ['result', 'caseTests.right.result.missing']] as const) })
    // a workflow without a result has none to choose
    const none = caseWith([], { results: [] })
    expect(rightOf({ ...formOf(none), text: ' x ' }, none)).toEqual({ right: { asItWas: false, text: 'x', actions: [], unasked: [] } })
  })
  test('can be sent as it is where everything was right, with a reason or without', () => {
    const open = caseWith([booked('40.00')])
    expect(rightOf({ ...formOf(open), asItWas: true }, open)).toEqual({ right: { asItWas: true, text: '' } })
  })
})

describe('an action', () => {
  const open = caseWith([booked(40)])
  test('that nobody says something about is not looked at', () => expect(rightFor(open, {}).actions).toEqual([]))
  test('was right', () => expect(rightFor(open, { actions: ['same'] }).actions).toEqual([{ action: 'book', times: 1, at: 0 }]))
  test('was right with other values: only what is another one is said, as what it was', () => {
    expect(rightFor(open, { actions: ['other'], values: [{ amount: ' 12.5 ', express: 'false' }] }).actions).toEqual([{ action: 'book', times: 1, at: 0, with: { amount: 12.5, express: false } }])
    expect(rightFor(caseWith([booked('40.00')]), { actions: ['other'], values: [{ amount: '12,50', express: 'true' }] }).actions).toEqual([{ action: 'book', times: 1, at: 0, with: { amount: '12,50' } }])
  })
  test('with the same values is not another one, and a word is no number', () => {
    expect(rightOf(typed(open, { actions: ['other'] }), open)).toEqual({ wrong: new Map([['value 0 amount', 'caseTests.right.value.same']] as const) })
    expect(rightOf(typed(open, { actions: ['other'], values: [{ amount: 'a lot', express: 'true' }] }), open)).toEqual({ wrong: new Map([['value 0 amount', 'caseTests.right.value.number']] as const) })
  })
  test('a number is written with a comma or a point, and one that can be read in two ways is asked again', () => {
    expect(rightFor(open, { actions: ['other'], values: [{ amount: '12,5', express: 'true' }] }).actions).toEqual([{ action: 'book', times: 1, at: 0, with: { amount: 12.5 } }])
    for (const amount of ['1.000', '1,250']) expect(rightOf(typed(open, { actions: ['other'], values: [{ amount, express: 'true' }] }), open)).toEqual({ wrong: new Map([['value 0 amount', 'inbox.field.unclear']] as const) })
  })
  test('should not have been done, and another one should', () => {
    expect(rightFor(open, { actions: ['not'], more: ['write'] }).actions).toEqual([{ action: 'book', times: 0 }, { action: 'write', times: 1 }])
  })
  test('was done twice, and once was too often: the number of the others says it', () => {
    const twice = caseWith([booked('40.00'), booked('41.00')])
    expect(rightFor(twice, { actions: ['same', 'not'] }).actions).toEqual([{ action: 'book', times: 1, at: 0 }, { action: 'book', times: 1 }])
    expect(rightFor(twice, { actions: ['not', 'not'] }).actions).toEqual([{ action: 'book', times: 0 }])
    expect(rightFor(caseWith([booked('40.00', 3), booked('41.00')]), { actions: ['open', 'not'] }).actions).toEqual([{ action: 'book', times: 3 }])
  })
})

test('what came back after the second look stands in the form as it was sent', () => {
  const actions = [booked('40.00'), booked('41.00'), booked('42.00')]
  for (const part of [
    { actions: ['same', 'other', 'open'], values: [{ amount: '40.00', express: 'true' }, { amount: '4.10', express: 'false' }, { amount: '42.00', express: 'true' }] },
    { actions: ['same', 'not', 'not'], more: ['write'] },
    { actions: ['open', 'open', 'not'], unasked: [1], judge: 'polite', result: 'declined' },
  ] satisfies Partial<RightForm>[]) {
    const open = caseWith(actions)
    const { asItWas, text, result, actions: said, unasked, judge } = rightFor(open, part) as Required<ReturnType<typeof rightFor>>
    const right = { asItWas, text, result: result ?? null, actions: said!.map(({ at = null, with: given = {}, ...one }) => ({ ...one, at, with: given })), unasked: unasked!, judge: judge ?? null } as unknown as OpenCase['right']
    expect(formOf(caseWith(actions, { right }))).toEqual(typed(open, part))
  }
})

describe('the test has changed while somebody writes', () => {
  const before = caseWith([booked('40.00')])
  const form = typed(before, { actions: ['other'], values: [{ amount: '12.50', express: 'true' }] })
  test('what they have typed stays, and what they have not is as the test has it now', () => {
    const now = caseWith([{ ...booked('77.00'), fields: [field('amount', '77.00'), field('express', false), field('number', 'made-up')] }])
    expect(movedTo(form, before, now)).toEqual({ ...form, values: [{ amount: '12.50', express: 'false', number: 'made-up' }] })
  })
  test('with other actions nothing that was said fits any more', () => expect(movedTo(form, before, caseWith([]))).toEqual(formOf(caseWith([]))))
})
