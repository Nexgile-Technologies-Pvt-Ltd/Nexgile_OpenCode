/** What a person does with the steps of a workflow, on the files of the refund example. */
import { describe, expect, test } from 'bun:test'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import { largePackage } from '../../check/__tests__/large.ts'
import { PACKAGE_LIMITS } from '../../schema/index.ts'
import { edit, tryMoves, type Command, type NewStep } from '../index.ts'
import { stepsIn } from '../raw.ts'
import { after, difference, done, everything, findings, refund, refused, REFUND, shapeOf, textIn, valueIn } from './helpers.ts'

const on = (command: object) => edit(refund, { workflow: 'refund', ...command } as Command)
const changed = (command: object) => difference(textIn(refund, REFUND), textIn(done(on(command)).files, REFUND))
const wait: NewStep = { title: 'Wait a day', kind: 'wait', for: '1d' }
const SHAPE = 'read-letter invoice decide allowed | book booked | ask-finance | refused'
/** The refund example with other steps, in one list. */
const withSteps = (...steps: string[]) => new Map(refund).set(REFUND, bytes(`id: refund\nsteps:\n${steps.map((step) => `  - { ${step} }\n`).join('')}`))
const simple = (id: string, more = '') => `id: ${id}, title: ${id}, kind: wait, for: 1h${more}`

test('the example stands as these tests expect it', () => {
  expect([shapeOf(refund), findings(refund)]).toEqual([SHAPE, []])
})

describe('a new step', () => {
  test('stands after another one, and nothing else in the file is different', () => {
    const added = done(on({ do: 'addStep', where: { after: 'invoice' }, step: wait }))
    expect(shapeOf(added.files)).toBe('read-letter invoice wait-a-day decide allowed | book booked | ask-finance | refused')
    expect(added.step).toEqual(['steps', 2])
    expect(difference(textIn(refund, REFUND), textIn(added.files, REFUND))).toEqual(['+  - id: wait-a-day', '+    title: Wait a day', '+    kind: wait', '+    for: 1d', '+'])
    expect(findings(added.files)).toEqual([])
  })
  test('before another one, at the beginning and at the end of a list', () => {
    expect(shapeOf(after(refund, { do: 'addStep', workflow: 'refund', where: { before: 'read-letter' }, step: wait }))).toStartWith('wait-a-day read-letter invoice')
    expect(shapeOf(after(refund, { do: 'addStep', workflow: 'refund', where: { startOf: { path: ['steps'] } }, step: wait }))).toStartWith('wait-a-day read-letter invoice')
    expect(shapeOf(after(refund, { do: 'addStep', workflow: 'refund', where: { endOf: { path: ['steps'] } }, step: wait }))).toStartWith('read-letter invoice decide allowed wait-a-day |')
    expect(shapeOf(after(refund, { do: 'addStep', workflow: 'refund', where: { startOf: { step: 'allowed', path: ['branches', 0, 'steps'] } }, step: wait }))).toContain('| wait-a-day book booked |')
  })
  test('the first step of a way that is not there yet', () => {
    const files = after(refund, { do: 'addStep', workflow: 'refund', where: { endOf: { step: 'invoice', path: ['on_failure', 'steps'] } }, step: wait }, { do: 'addStep', workflow: 'refund', where: { endOf: { path: ['on_failure', 'steps'] } }, step: { ...wait, title: 'In the end' } })
    const { steps, on_failure } = valueIn(files, REFUND) as { steps: { on_failure?: unknown }[]; on_failure: unknown }
    expect(steps[1]!.on_failure).toEqual({ steps: [{ id: 'wait-a-day', ...wait }], then: 'stop' })
    expect(on_failure).toEqual({ steps: [{ id: 'in-the-end', ...wait, title: 'In the end' }] })
    // what the step said before stays: the run goes on
    const goesOn = after(refund, { do: 'setField', file: REFUND, step: 'invoice', path: ['on_failure'], value: 'continue' }, { do: 'addStep', workflow: 'refund', where: { startOf: { step: 'invoice', path: ['on_failure', 'steps'] } }, step: wait })
    expect(valueIn(goesOn, REFUND)).toMatchObject({ steps: [{}, { on_failure: { then: 'continue' } }, {}, {}] })
    // also when a person has chosen steps, and what comes after them, before the first one is there
    const chosen = after(refund, { do: 'setField', file: REFUND, step: 'invoice', path: ['on_failure'], value: { steps: '', then: 'continue' } }, { do: 'addStep', workflow: 'refund', where: { startOf: { step: 'invoice', path: ['on_failure', 'steps'] } }, step: wait })
    expect(valueIn(chosen, REFUND)).toMatchObject({ steps: [{}, { on_failure: { steps: [{ title: wait.title }], then: 'continue' } }, {}, {}] })
    const without = after(refund, { do: 'setField', file: REFUND, step: 'allowed', path: ['otherwise'] }, { do: 'addStep', workflow: 'refund', where: { endOf: { step: 'allowed', path: ['otherwise', 'steps'] } }, step: wait })
    expect(shapeOf(without)).toBe('read-letter invoice decide allowed | book booked | ask-finance | wait-a-day')
  })
  test('gets an id from its title that nobody else has', () => {
    const idOf = (step: NewStep) => {
      const added = done(on({ do: 'addStep', where: { endOf: { path: ['steps'] } }, step }))
      return valueIn(added.files, REFUND).steps instanceof Array ? (valueIn(added.files, REFUND).steps as { id: string }[]).at(-1)!.id : ''
    }
    expect(['Prüfe die Größe!', 'Book', 'العنوان', '退款', '-', 'Con', 'A very long title that goes on and on and on for ever'].map((title) => idOf({ ...wait, title }))).toEqual([
      'prufe-die-grosse', 'book-2', 'wait', 'wait', 'wait', 'wait', 'a-very-long-title-that-goes-on-and-on-an'])
    expect(idOf({ ...wait, id: 'my-own' })).toBe('my-own')
  })
  test('a second press does not make a second step', () => {
    const command: Command = { do: 'addStep', workflow: 'refund', where: { endOf: { path: ['steps'] } }, step: { id: 'wait', ...wait } }
    const once = after(refund, command)
    expect(refused(edit(once, command))).toEqual({ code: 'id_taken', message: 'There is already a step "wait" in this workflow. Every step has its own id, also inside other steps.' })
    expect(refused(edit(refund, { ...command, step: { ...wait, id: 'ask-finance' } } as Command)).code).toBe('id_taken')
  })
  test('is refused with an id that is none, in a list that no step has, and beside a step that is gone', () => {
    const add = (where: object, step: object = wait) => refused(on({ do: 'addStep', where, step })).code
    expect(add({ endOf: { path: ['steps'] } }, { ...wait, id: 'Not An Id' })).toBe('bad_id')
    expect(add({ endOf: { path: ['steps'] } }, { ...wait, kind: 'dance' })).toBe('not_there')
    expect(add({ after: 'nobody' })).toBe('not_there')
    expect(add({ after: ['steps', 9] })).toBe('not_there')
    expect(add({ endOf: { step: 'invoice', path: ['steps'] } })).toBe('not_there')
    expect(add({ endOf: { step: 'booked', path: ['on_failure', 'steps'] } })).toBe('not_there')
    expect(add({ endOf: { step: 'allowed', path: ['branches', 4, 'steps'] } })).toBe('not_there')
    expect(add({ endOf: { path: ['triggers'] } })).toBe('not_there')
    expect(refused(edit(refund, { do: 'addStep', workflow: 'other', where: { endOf: { path: ['steps'] } }, step: wait })).message).toBe('This package has no file "workflows/other.yaml" any more.')
  })
  test('200 steps are the most', () => {
    const large = largePackage()
    const count = stepsIn(valueIn(large, 'workflows/large.yaml')).length
    const add: Command = { do: 'addStep', workflow: 'large', where: { startOf: { path: ['steps'] } }, step: wait }
    const files = after(large, ...Array.from({ length: PACKAGE_LIMITS.steps - count }, () => add))
    expect(refused(edit(files, add))).toMatchObject({ code: 'too_large', message: expect.stringContaining('This would be 201.') })
  })
})

describe('the order', () => {
  test('a step between two that name each other in "after"', () => {
    const files = withSteps(simple('a'), simple('b', ', after: []'), simple('c', ', after: [a, b]'), simple('d'))
    const add = (where: object) => shapeOf(after(files, { do: 'addStep', workflow: 'refund', where, step: { ...wait, id: 'x' } } as Command))
    expect(add({ after: 'a' })).toBe('a x b< c<x+b d')
    expect(add({ after: 'c' })).toBe('a b< c<a+b x d')
    expect(add({ before: 'c' })).toBe('a b< x<a+b c d')
    expect(add({ before: 'b' })).toBe('a x< b c<a+b d')
    expect(add({ startOf: { path: ['steps'] } })).toBe('x a b<x c<a+b d')
    expect(add({ endOf: { path: ['steps'] } })).toBe('a b< c<a+b d x')
  })
  test('at the end, a step waits for everything that is still open', () => {
    const files = withSteps(simple('a'), simple('b', ', after: [a]'), simple('c', ', after: [a]'))
    expect(shapeOf(after(files, { do: 'addStep', workflow: 'refund', where: { endOf: { path: ['steps'] } }, step: { ...wait, id: 'x' } }))).toBe('a b<a c<a x<b+c')
  })
  test('without a step, the others keep the order that they had', () => {
    const files = withSteps(simple('a'), simple('b'), simple('c', ', after: [a]'), simple('d', ', after: [b, c]'), simple('e'))
    const without = (step: string) => shapeOf(after(files, { do: 'removeStep', workflow: 'refund', step }))
    expect(without('b')).toBe('a c<a d<a+c e')
    expect(without('a')).toBe('b c< d<b+c e')
    expect(without('d')).toBe('a b c<a e<b+c')
    expect(without('e')).toBe('a b c<a d<b+c')
  })
  test('a name in "after" that no step has stays, for the check to name it', () => {
    const files = withSteps(simple('a'), simple('b', ', after: [a, gone]'))
    expect(shapeOf(after(files, { do: 'addStep', workflow: 'refund', where: { after: 'a' }, step: { ...wait, id: 'x' } }))).toBe('a x b<x+gone')
  })
})

describe('moving a step', () => {
  const move = (step: string, where: object) => on({ do: 'moveStep', step, where })
  test('with its comments, its fields and everything in it', () => {
    const moved = done(move('read-letter', { after: 'invoice' }))
    expect(shapeOf(moved.files)).toBe('invoice read-letter decide allowed | book booked | ask-finance | refused')
    expect(moved.step).toEqual(['steps', 1])
    expect(findings(moved.files)).toEqual([])
    expect(textIn(moved.files, REFUND).length).toBe(textIn(refund, REFUND).length)
    const files = new Map(refund).set(REFUND, bytes(textIn(refund, REFUND).replace('          - id: booked\n', '          # The customer reads this.\n          - id: booked   # the good end\n            x-later: [1, 2]\n')))
    const outside = after(files, { do: 'moveStep', workflow: 'refund', step: 'booked', where: { endOf: { path: ['steps'] } } })
    expect(textIn(outside, REFUND)).toContain('\n  # The customer reads this.\n  - id: booked   # the good end\n    x-later: [1, 2]\n    title: The refund is booked\n')
  })
  test('before the step whose result it uses: a sentence that names both, and the file stays', () => {
    expect(refused(move('decide', { before: 'invoice' }))).toEqual({
      code: 'too_early',
      message: '"Is the refund allowed?" uses the result of "Look at the invoice", which would not be finished at that place. Move the other step first, or take its result out of "Is the refund allowed?".',
      places: [{ file: REFUND, path: ['steps', 1, 'with', 'status'], step: { id: 'decide', title: 'Is the refund allowed?' }, uses: 'invoice' }],
    })
    // the other way round: what the others use may not come later than they do
    expect(refused(move('read-letter', { after: 'decide' }))).toMatchObject({ code: 'too_early', places: [{ step: { id: 'decide' }, uses: 'read-letter' }] })
    const last = refused(move('read-letter', { endOf: { path: ['steps'] } }))
    expect(last.message).toContain('The same goes for')
    expect(last.places!.map(({ step }) => step!.id)).toEqual(['decide', 'booked', 'book'].sort((a, b) => last.places!.findIndex(({ step }) => step!.id === a) - last.places!.findIndex(({ step }) => step!.id === b)))
  })
  test('a result that only a branch has cannot be used outside of it', () => {
    expect(refused(move('decide', { startOf: { step: 'read-letter', path: ['on_failure', 'steps'] } })).code).toBe('too_early')
  })
  test('out of a loop whose item it uses', () => {
    const files = withSteps('id: all, title: All, kind: each, items: "${input.list}", at_once: 1, max: 9, steps: [{ id: one, title: One, kind: read, read: get-invoice, with: { invoiceId: "${item}" } }, { id: two, title: Two, kind: wait, for: 1h }]', simple('next'))
    expect(refused(edit(files, { do: 'moveStep', workflow: 'refund', step: 'one', where: { after: 'next' } }))).toMatchObject({ code: 'too_early', message: '"One" uses "${item}" or "${index}", which are only known inside the loop around it. Take them out of it first.' })
    expect(shapeOf(after(files, { do: 'moveStep', workflow: 'refund', step: 'two', where: { after: 'next' } }))).toBe('all next two | one')
    expect(shapeOf(after(files, { do: 'moveStep', workflow: 'refund', step: 'one', where: { after: 'two' } }))).toBe('all next | two one')
  })
  test('what was wrong before is no reason to refuse', () => {
    const files = withSteps('id: a, title: A, kind: read, read: get-invoice, with: { invoiceId: "${steps.c.output.x}" }', simple('b'), 'id: c, title: C, kind: read, read: get-invoice')
    expect(shapeOf(after(files, { do: 'moveStep', workflow: 'refund', step: 'b', where: { startOf: { path: ['steps'] } } }))).toBe('b a c')
    expect(shapeOf(after(files, { do: 'moveStep', workflow: 'refund', step: 'a', where: { after: 'b' } }))).toBe('b a c')
    expect(shapeOf(after(files, { do: 'moveStep', workflow: 'refund', step: 'a', where: { after: 'c' } }))).toBe('b c a')
  })
  test('to where it stands already: nothing is different', () => {
    for (const where of [{ after: 'invoice' }, { before: 'invoice' }, { after: 'read-letter' }, { before: 'decide' }]) expect([...done(move('invoice', where)).change]).toEqual([])
  })
  test('never into itself', () => {
    expect(refused(move('allowed', { before: 'book' }))).toEqual({ code: 'into_itself', message: '"Allowed or not" cannot stand inside itself.' })
    expect(refused(move('allowed', { endOf: { step: 'book', path: ['on_failure', 'steps'] } })).code).toBe('into_itself')
    expect(refused(move('book', { startOf: { step: 'book', path: ['on_failure', 'steps'] } })).code).toBe('into_itself')
    expect(refused(move('invoice', { startOf: { step: 'invoice', path: ['on_failure', 'steps'] } })).code).toBe('into_itself')
  })
  test('the only step of a way for failure leaves what comes after it', () => {
    const files = done(move('ask-finance', { after: 'refused' })).files
    expect(shapeOf(files)).toBe('read-letter invoice decide allowed | book booked | refused ask-finance')
    expect(textIn(files, REFUND)).toContain('on_failure: stop')
    expect(refused(edit(files, { do: 'moveStep', workflow: 'refund', step: 'ask-finance', where: { endOf: { step: 'booked', path: ['on_failure', 'steps'] } } })).code).toBe('not_there')
  })
})

describe('asking a place before a step is moved', () => {
  test('says what the command says, writes nothing, and can be asked again', () => {
    const check = tryMoves(refund, 'refund', 'decide')
    for (const where of [{ before: 'invoice' }, { after: 'allowed' }, { startOf: { step: 'read-letter', path: ['on_failure', 'steps'] } }, { before: 'invoice' }, { after: 'gone' }, { after: 'decide' }]) {
      const moved = edit(refund, { do: 'moveStep', workflow: 'refund', step: 'decide', where })
      expect(check(where)).toEqual(moved.ok ? null : moved.problem)
    }
    expect(tryMoves(refund, 'refund', 'invoice')({ after: 'read-letter' })).toBeNull()
  })
  test('of a workflow that is gone, or that cannot be read, says why at every place', () => {
    expect(tryMoves(refund, 'gone', 'decide')({ after: 'invoice' })).toMatchObject({ code: 'not_there' })
    expect(tryMoves(refund, 'refund', 'gone')({ after: 'invoice' })).toMatchObject({ code: 'not_there', message: 'There is no step "gone" in this workflow any more.' })
    expect(tryMoves(new Map([...refund, [REFUND, bytes('steps: [')]]), 'refund', 'decide')({ after: 'invoice' })).toMatchObject({ code: 'unreadable' })
  })
})

describe('copying a step', () => {
  test('gives everything in it an id of its own, and the copy speaks of its own steps', () => {
    const files = after(refund, { do: 'setField', file: REFUND, step: 'booked', path: ['message'], value: '${steps.book.output.refundId} and ${steps.read-letter.output.amount}' }, { do: 'copyStep', workflow: 'refund', step: 'allowed' })
    expect(shapeOf(files)).toBe('read-letter invoice decide allowed allowed-2 | book booked | ask-finance | refused | book-2 booked-2 | ask-finance-2 | refused-2')
    expect(textIn(files, REFUND)).toContain('${steps.book-2.output.refundId} and ${steps.read-letter.output.amount}')
    const [first, second] = (valueIn(files, REFUND).steps as { title: string }[]).slice(3)
    expect(second!.title).toBe(first!.title)
  })
  test('in another place, and a third time', () => {
    const files = after(refund, { do: 'copyStep', workflow: 'refund', step: 'invoice' }, { do: 'copyStep', workflow: 'refund', step: 'invoice-2', where: { startOf: { path: ['steps'] } } })
    expect(shapeOf(files)).toStartWith('invoice-3 read-letter invoice invoice-2 decide')
    expect(findings(files)).toEqual([])
  })
})

describe('deleting a step', () => {
  test('that nobody uses', () => {
    expect(changed({ do: 'removeStep', step: 'booked' })).toEqual(['-          - id: booked', '-            title: The refund is booked', '-            kind: end', '-            result: booked', '-            message: You get ${steps.read-letter.output.amount} euros back.'])
  })
  test('that others use: it says who, and does it when the person says so', () => {
    const problem = refused(on({ do: 'removeStep', step: 'read-letter' }))
    expect(problem).toMatchObject({ code: 'is_used', message: expect.stringMatching(/^"Read the letter" is used in \d places\. Without it, these places have nothing to work with\.$/) })
    expect(problem.places!.map(({ step, uses }) => `${step?.id} ${uses}`)).toEqual(expect.arrayContaining(['decide read-letter', 'book read-letter', 'booked read-letter']))
    expect(shapeOf(done(on({ do: 'removeStep', step: 'read-letter', anyway: true })).files)).toStartWith('invoice decide')
  })
  test('with others in it: also what they give, and what a test says about them', () => {
    const problem = refused(on({ do: 'removeStep', step: 'allowed' }))
    const answering = [...refund.keys()].filter((path) => path.startsWith('tests/') && /step: (?:book|ask-finance)/.test(textIn(refund, path)))
    expect(problem.places!.map(({ file, uses }) => `${file} ${uses}`)).toEqual([`${REFUND} book`, ...answering.flatMap((file) => [`${file} book`, `${file} ask-finance`])])
    expect(answering.length).toBeGreaterThan(0)
  })
  test('the last one of each list', () => {
    const last = after(refund, { do: 'removeStep', workflow: 'refund', step: 'ask-finance', anyway: true }, { do: 'removeStep', workflow: 'refund', step: 'refused' })
    expect(valueIn(last, REFUND)).toMatchObject({ steps: [{}, {}, {}, { branches: [{ steps: [{ on_failure: 'stop' }, {}] }], otherwise: { steps: [] } }] })
    const none = ['allowed', 'decide', 'invoice', 'read-letter'].reduce((files, step) => after(files, { do: 'removeStep', workflow: 'refund', step, anyway: true }), refund)
    expect(valueIn(none, REFUND).steps).toEqual([])
    // the comments and the rest of the file are still there, and a step can be added again
    expect(textIn(none, REFUND)).toContain('# Two letters about one invoice are one case.')
    expect(shapeOf(after(none, { do: 'addStep', workflow: 'refund', where: { endOf: { path: ['steps'] } }, step: wait }))).toBe('wait-a-day')
  })
})

describe('another id for a step', () => {
  test('goes into twelve expressions, and into nothing that only looks like one', () => {
    const uses = Array.from({ length: 12 }, (_, index) => `id: u${index}, title: "The \${steps.look.output.status} stays", kind: ${index % 3 === 0 ? 'read, read: get-invoice, with: { invoiceId: "${ steps.look.output.invoiceId }-${steps.look-2.output.x}" }' : index % 3 === 1 ? 'wait, for: 1h, when: "${steps.look.output.status} == \'paid\' and ${steps.look.output.amount} > 1"' : 'end, result: x, message: "${steps.look.output.amount}", when: "true"'}`)
    const files = withSteps('id: look, title: Look, kind: read, read: get-invoice', simple('look-2'), simple('b', ', after: [look, look-2]'), ...uses)
    const now = textIn(after(files, { do: 'renameStep', workflow: 'refund', step: 'look', to: 'invoice' }), REFUND)
    expect(now.match(/steps\.look\./g)?.length).toBe(12)
    expect(now.match(/The \$\{steps\.look\.output\.status\} stays/g)?.length).toBe(12)
    expect(now.match(/steps\.invoice\./g)?.length).toBe(4 + 8 + 4)
    expect([now.includes('${ steps.invoice.output.invoiceId }-${steps.look-2.output.x}'), now.includes('after: [invoice, look-2]')]).toEqual([true, true])
  })
  test('in the example: the check finds nothing, and the tests of the workflow know the new one', () => {
    const renamed = done(on({ do: 'renameStep', step: 'book', to: 'pay-back' }))
    expect(findings(renamed.files)).toEqual([])
    expect([...renamed.change.keys()].sort()).toEqual([...refund.keys()].filter((path) => textIn(refund, path).includes('step: book') || path === REFUND).sort())
    expect(renamed.step).toEqual(['steps', 3, 'branches', 0, 'steps', 0])
    expect(textIn(renamed.files, REFUND)).toContain('refundId: ${steps.pay-back.output.refundId}')
  })
  test('is refused when another step has it, or when it is none, and the same one changes nothing', () => {
    expect(refused(on({ do: 'renameStep', step: 'book', to: 'refused' })).code).toBe('id_taken')
    expect(refused(on({ do: 'renameStep', step: 'book', to: 'Pay back' })).message).toContain('"pay-back"')
    expect([...done(on({ do: 'renameStep', step: 'book', to: 'book' })).change]).toEqual([])
  })
  test('of two steps with one id, only that one changes, and nobody guesses what a reference meant', () => {
    const files = withSteps('id: a, title: One, kind: read, read: get-invoice', 'id: a, title: Two, kind: read, read: get-invoice', 'id: b, title: B, kind: end, result: x, message: "${steps.a.output.amount}"', 'title: None, kind: wait, for: 1h')
    expect(refused(edit(files, { do: 'renameStep', workflow: 'refund', step: 'a', to: 'c' })).code).toBe('bad_id')
    const now = after(files, { do: 'renameStep', workflow: 'refund', step: ['steps', 1], to: 'c' }, { do: 'renameStep', workflow: 'refund', step: ['steps', 3], to: 'd' })
    expect([shapeOf(now), textIn(now, REFUND).includes('${steps.a.output.amount}')]).toEqual(['a c b d', true])
  })
})

test('a file that nobody can read, and one with half a workflow', () => {
  const broken = new Map(refund).set(REFUND, bytes('id: refund\nsteps: [\n'))
  expect(refused(edit(broken, { do: 'removeStep', workflow: 'refund', step: 'book' }))).toMatchObject({ code: 'unreadable', message: expect.stringContaining('has a mistake that has to be repaired first') })
  for (const text of ['id: refund\n', 'title: "Refund"   # soon more\nsteps:\n', 'steps: hello\n', 'steps: []\n']) {
    const added = done(edit(new Map(refund).set(REFUND, bytes(text)), { do: 'addStep', workflow: 'refund', where: { endOf: { path: ['steps'] } }, step: wait }))
    expect([text, shapeOf(added.files)]).toEqual([text, 'wait-a-day'])
    expect(textIn(added.files, REFUND)).toStartWith(text.startsWith('steps') ? 'steps:' : text)
  }
})

test('a command changes neither the files nor itself', () => {
  const command: Command = { do: 'addStep', workflow: 'everything', where: { startOf: { path: ['steps'] } }, step: wait }
  const [files, before] = [new Map(everything), structuredClone(command)]
  after(files, command, { do: 'copyStep', workflow: 'everything', step: ['steps', 0] })
  expect(command).toEqual(before)
  for (const [path, value] of good('everything')) expect(files.get(path)).toBe(value)
})
