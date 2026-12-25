/** Taking a change back, alone and while others work on the same package. */
import { describe, expect, test } from 'bun:test'
import { bytes } from '../../check/__tests__/helpers.ts'
import { randomFrom } from '../../files/__tests__/random.ts'
import type { PackageFiles } from '../../files/index.ts'
import { edit, redo, turned, undo, type Command, type Undone } from '../index.ts'
import { stepsIn } from '../raw.ts'
import { after, done, everything, refund, REFUND, textIn, valueIn } from './helpers.ts'

const texts = (files: PackageFiles) => Object.fromEntries([...files].map(([file, content]) => [file, new TextDecoder('utf-8', { ignoreBOM: true }).decode(content)]).sort())
function undone(result: Undone) {
  if (!result.ok) throw new Error(JSON.stringify(result.places))
  return result
}
const title = (step: string, value: string): Command => ({ do: 'setField', file: REFUND, step, path: ['title'], value })

const KINDS: Command[] = [
  { do: 'addStep', workflow: 'refund', where: { before: 'decide' }, step: { title: 'Wait', kind: 'wait', for: '1h' } },
  { do: 'moveStep', workflow: 'refund', step: 'invoice', where: { before: 'read-letter' } },
  { do: 'copyStep', workflow: 'refund', step: 'allowed' },
  { do: 'removeStep', workflow: 'refund', step: 'allowed', anyway: true },
  { do: 'renameStep', workflow: 'refund', step: 'read-letter', to: 'read-it' },
  title('invoice', 'Look it up'),
  { do: 'setField', file: REFUND, step: 'invoice', path: ['retry', 'attempts'], value: 3 },
  { do: 'addThing', part: 'agents', id: 'helper', value: { title: 'Helper' } },
  { do: 'renameThing', part: 'actions', id: 'book-refund', to: 'pay-back' },
  { do: 'renameThing', part: 'connections', id: 'ledgerly', to: 'books' },
  { do: 'removeThing', part: 'agents', id: 'letter-reader', anyway: true },
  { do: 'setField', file: 'policies/refund.cedar', path: [], value: '// Nobody\n' },
]

describe('alone', () => {
  test.each(KINDS.map((command) => [command.do, command] as const))('%s: undo gives the same bytes as before, and redo the same as after', (_, command) => {
    const next = done(edit(refund, command))
    expect(next.change.size).toBeGreaterThan(0)
    const back = undone(undo(next.files, next.change))
    expect(texts(back.files)).toEqual(texts(refund))
    expect(back.change).toEqual(turned(next.change))
    expect(texts(undone(redo(back.files, next.change)).files)).toEqual(texts(next.files))
  })
  test('line ends, the mark at the beginning and a missing last line end stay', () => {
    const files = new Map(refund).set(REFUND, bytes(`\uFEFF${textIn(refund, REFUND).trimEnd().replaceAll('\n', '\r\n')}`))
    for (const command of KINDS) {
      const next = done(edit(files, command))
      expect([command.do, texts(undone(undo(next.files, next.change)).files)]).toEqual([command.do, texts(files)])
    }
  })
  test('200 random changes, all the way back and forward again', () => {
    const random = randomFrom(5)
    let files: PackageFiles = everything
    const changes: ReturnType<typeof turned>[] = []
    const file = 'workflows/everything.yaml'
    while (changes.length < 200) {
      const steps = stepsIn(valueIn(files, file)).map(({ step }) => String(step.id))
      const step = steps[random(steps.length)]!
      const other = steps[random(steps.length)]!
      const next = edit(files, ([
        { do: 'setField', file, step, path: ['title'], value: `Title ${changes.length}` },
        { do: 'moveStep', workflow: 'everything', step, where: random(2) ? { after: other } : { before: other } },
        { do: 'copyStep', workflow: 'everything', step },
        { do: 'removeStep', workflow: 'everything', step, anyway: true },
        { do: 'renameStep', workflow: 'everything', step, to: `s${changes.length}` },
      ] satisfies Command[])[steps.length > 60 ? 3 : steps.length < 8 ? 2 : random(5)]!)
      if (!next.ok || next.change.size === 0) continue
      changes.push(next.change)
      files = next.files
    }
    const last = texts(files)
    for (const change of changes.toReversed()) files = undone(undo(files, change)).files
    expect(texts(files)).toEqual(texts(everything))
    for (const change of changes) files = undone(redo(files, change)).files
    expect(texts(files)).toEqual(last)
  }, 30_000)
})

describe('while somebody else works on it', () => {
  test('on another step, another field, another file: their change stays', () => {
    const mine = done(edit(refund, title('invoice', 'Look it up')))
    const now = after(mine.files, title('decide', 'Decide'), { do: 'setField', file: REFUND, step: 'invoice', path: ['timeout'], value: '9m' }, { do: 'setField', file: 'agents/letter-reader.yaml', path: ['title'], value: 'Reader' })
    const back = undone(undo(now, mine.change))
    expect(texts(back.files)).toEqual(texts(after(refund, title('decide', 'Decide'), { do: 'setField', file: REFUND, step: 'invoice', path: ['timeout'], value: '9m' }, { do: 'setField', file: 'agents/letter-reader.yaml', path: ['title'], value: 'Reader' })))
    expect([...back.change.keys()]).toEqual([REFUND])
    expect(texts(undone(redo(back.files, mine.change)).files)).toEqual(texts(now))
  })
  test('on the same field of the same step: nothing happens, and the place is named', () => {
    const mine = done(edit(refund, title('invoice', 'Look it up')))
    const now = after(mine.files, title('invoice', 'Check the invoice'))
    const result = undo(now, mine.change)
    if (result.ok) throw new Error('It was taken back.')
    expect(result.places).toHaveLength(1)
    expect(result.places[0]).toMatchObject({ file: REFUND })
    expect(JSON.stringify(result.places[0])).toContain('Check the invoice')
  })
  test('they have taken the step away that I changed', () => {
    const mine = done(edit(refund, title('booked', 'Done')))
    const result = undo(after(mine.files, { do: 'removeStep', workflow: 'refund', step: 'booked', anyway: true }), mine.change)
    expect(result.ok).toBe(false)
  })
  test('they have filled in the step that I added, or used it: it does not vanish under them', () => {
    const mine = done(edit(refund, { do: 'addStep', workflow: 'refund', where: { after: 'invoice' }, step: { id: 'pause', title: 'Wait', kind: 'wait', for: '1h' } }))
    expect(undo(after(mine.files, title('pause', 'Wait an hour')), mine.change).ok).toBe(false)
    // Beside it is another place
    const beside = undone(undo(after(mine.files, title('decide', 'Decide')), mine.change))
    expect(texts(beside.files)).toEqual(texts(after(refund, title('decide', 'Decide'))))
  })
  test('they have done the same already: there is nothing left to do', () => {
    const mine = done(edit(refund, title('invoice', 'Look it up')))
    const back = undone(undo(refund, mine.change))
    expect([back.change.size, texts(back.files)]).toEqual([0, texts(refund)])
  })
  test('their file with a mistake in it is not written over', () => {
    const mine = done(edit(refund, title('invoice', 'Look it up')))
    expect(undo(new Map(mine.files).set(REFUND, bytes('id: [\n')), mine.change).ok).toBe(false)
  })
})
