/** Where notes stand on the picture, what their cards say, and what each thing that a person does with one changes in the package (FLW-8). */
import { describe, expect, test } from 'bun:test'
import { edit, type Command } from '@nexgile/agent-spec/edit'
import { lookAt, readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { notesIn } from '@nexgile/agent-spec/notes'
import { PACKAGE_LIMITS as L, type PackageNote } from '@nexgile/agent-spec/schema'
import { arrange, type Box } from '../../canvas/arrange'
import { pictureOf } from '../../canvas/picture'
import { example } from '../../edit/__tests__/examples'
import { answerNote, BEYOND, CARD_OF_NOTE, closeNote, deleteNote, droppedAt, forTheList, isOwn, newNoteId, openNoteAgain, placeIn, placeNotes, plainOf, setOfNote, stepOf, workflowOfNote, writeNote } from '../model'

const picture = (files: PackageFiles, id: string) => pictureOf(`workflows/${id}.yaml`, lookAt(files, `workflows/${id}.yaml`)?.value)
const everything = example('everything')
const FLOWS = [...everything.keys()].flatMap((path) => /^workflows\/(.+)\.yaml$/.exec(path)?.[1] ?? [])
const note = (id: string, at: object, more: Partial<PackageNote> = {}): PackageNote => ({ id, text: `Note ${id}`, at: { workflow: 'w', ...at }, by: 'Olivia', on: '2026-12-28', ...more }) as PackageNote
const meets = (a: Box, b: Box) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

describe('the words of a card', () => {
  test('are those of the Markdown without its signs', () => {
    expect(plainOf('# Plant *Kiel*\n\n**@[Olivia Owner](user:0193f1a0-0000-7000-8000-000000000001):** is `closed`\nuntil [Monday](https://example.test)\n\n- one\n  - two\n\n1. first\n2. [x] done\n\n> said')).toBe('Plant Kiel\n@Olivia Owner: is closed\nuntil Monday\n• one\n• two\n1. first\n2. ☑ done\nsaid')
  })
  test('HTML is a text, and an image is only its words', () => {
    expect(plainOf('<b>bold</b> ![a chart](https://example.test/a.png) <script>alert(1)</script>')).toBe('<b>bold</b> a chart <script>alert(1)</script>')
  })
  test('nothing at all', () => expect(plainOf('')).toBe(''))
})

describe('where notes stand', () => {
  test.each(FLOWS)('none covers a step, the start or another note, whatever the workflow looks like: %s', (flow) => {
    const shown = picture(everything, flow)
    const arrangement = arrange(shown)
    const at = (n: number) => shown.steps[n % shown.steps.length]!.id
    const notes = [
      ...Array.from({ length: 60 }, (_, n) => note(`s${n}`, { step: at(n) }, { text: 'A long question about this step, with many words. '.repeat(1 + (n % 7)), ...(n % 3 === 0 && { answers: [{ text: 'a', by: 'b', on: '2026-12-28' }] }) })),
      ...Array.from({ length: 40 }, (_, n) => note(`f${n}`, { x: (n * 137) % 900, y: (n * 211) % 1400 })), note('gone', { step: 'not-there' }),
    ]
    const { notes: placed, width, height } = placeNotes(arrangement, shown, notes)
    expect(placed.map(({ note: { id } }) => id)).toEqual(notes.map(({ id }) => id))
    const solid: Array<[string, Box]> = [['start', arrangement.start], ...arrangement.steps.map((step): [string, Box] => [step.step.key, step])]
    for (const [index, one] of placed.entries()) {
      for (const [name, box] of solid) expect(`${one.note.id} on ${name}: ${meets(one, box)}`).toBe(`${one.note.id} on ${name}: false`)
      for (const other of placed.slice(index + 1)) expect(`${one.note.id} on ${other.note.id}: ${meets(one, other)}`).toBe(`${one.note.id} on ${other.note.id}: false`)
      expect(one.x >= 0 && one.y >= 0 && one.x + one.width <= width && one.y + one.height <= height).toBe(true)
    }
    expect(placed.at(-1)).toMatchObject({ isGone: true, line: null })
    expect([width >= arrangement.width, height >= arrangement.height]).toEqual([true, true])
  })

  test('at a step it stands beside it, as high as its card, the second one on the other side, and the next one farther away with a line', () => {
    const shown = picture(example('refund'), 'refund')
    const arrangement = arrange(shown)
    const step = arrangement.steps[0]!
    const [first, second, third] = placeNotes(arrangement, shown, ['a', 'b', 'c'].map((id) => note(id, { step: step.step.id }))).notes
    expect(first).toMatchObject({ x: step.x + step.width + 20, y: step.y, line: null, isGone: false })
    expect(second).toMatchObject({ x: step.x - 20 - CARD_OF_NOTE.width, y: step.y, line: null })
    expect([third!.line?.[0], third!.isGone, third!.x > arrangement.width - 30]).toEqual([{ x: step.x + step.width, y: step.y + 20 }, false, true])
  })

  test('at a free place it stands there, and one from far away comes nearer', () => {
    const shown = picture(example('refund'), 'refund')
    const arrangement = arrange(shown)
    const free = arrangement.width + 100
    const [near, far, corner] = placeNotes(arrangement, shown, [note('a', { x: free, y: 300 }), note('b', { x: L.notePlace, y: L.notePlace }), note('c', { x: Math.round(arrangement.start.x), y: 0 })]).notes
    expect(near).toMatchObject({ x: free, y: 300 })
    expect(far).toMatchObject({ x: arrangement.width + BEYOND, y: arrangement.height + BEYOND })
    // The start stands there, so it is moved to its right
    expect([corner!.y, corner!.x > arrangement.start.x + arrangement.start.width]).toEqual([0, true])
  })

  test('without notes, and without steps, nothing changes and nothing breaks', () => {
    const shown = picture(new Map([['workflows/w.yaml', new TextEncoder().encode('id: w\nsteps: []\n')]]), 'w')
    const arrangement = arrange(shown)
    expect(placeNotes(arrangement, shown, [])).toEqual({ width: arrangement.width, height: arrangement.height, notes: [] })
    expect(placeNotes(arrangement, shown, [note('a', { step: 'x' })]).notes[0]!.isGone).toBe(true)
  })

  test('500 notes are placed at once', () => {
    const shown = picture(everything, FLOWS[0]!)
    const arrangement = arrange(shown)
    const notes = Array.from({ length: L.notes }, (_, n) => note(`n${n}`, n % 2 ? { step: shown.steps[n % shown.steps.length]!.id } : { x: 5, y: 5 }, { text: 'word '.repeat(700) }))
    const from = performance.now()
    const placed = placeNotes(arrangement, shown, notes)
    expect(performance.now() - from).toBeLessThan(3_000)
    expect(Math.max(...placed.notes.map(({ height }) => height))).toBeLessThan(200)
  })

  test('let go on a step it is about the step, on a free place it is there, and on a step without an id too', () => {
    const shown = picture(example('refund'), 'refund')
    const arrangement = arrange(shown)
    const { x, y, step } = arrangement.steps[1]!
    expect(droppedAt(arrangement, { x: x + 5, y: y + 5 }, { x: 1, y: 2 })).toEqual({ step: step.id })
    expect(droppedAt(arrangement, { x: x - 5, y: y + 5 }, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 })
    expect(droppedAt({ ...arrangement, steps: [{ ...arrangement.steps[1]!, step: { ...step, id: '' } }] }, { x: x + 5, y: y + 5 }, { x: 1, y: 2 })).toEqual({ x: 1, y: 2 })
    expect(placeIn('w', { x: -12.4, y: 1e9 })).toEqual({ workflow: 'w', x: 0, y: L.notePlace })
  })
})

describe('what a person does with a note', () => {
  const me = { name: '  Eddie\n Editor ', day: '2026-12-29' }
  const done = (files: PackageFiles, ...commands: Command[]) => commands.reduce((before, command) => {
    const after = edit(before, command)
    if (!after.ok) throw new Error(after.problem.message)
    return after.files
  }, files)
  const one = (files: PackageFiles, id: string) => notesIn(files).find((found) => found.id === id)!
  const refund = example('refund')

  test('write, answer twice, colour, move, close, open and delete: the package stays right, and only the file of the note is another one', () => {
    const steps = picture(refund, 'refund').steps
    let files = done(refund, writeNote('note-1', { text: 'Is it: *right*?\n- yes', colour: 'yellow', at: { workflow: 'refund', step: steps[0]!.id } }, me))
    expect(one(files, 'note-1')).toEqual({ id: 'note-1', text: 'Is it: *right*?\n- yes', at: { workflow: 'refund', step: steps[0]!.id }, by: 'Eddie Editor', on: '2026-12-29' })
    files = done(files, answerNote(one(files, 'note-1'), 'No.', { name: 'Mia', day: '2026-12-30' }))
    files = done(files, answerNote(one(files, 'note-1'), 'Yes.', me))
    files = done(files, setOfNote(one(files, 'note-1'), 'colour', 'green'), setOfNote(one(files, 'note-1'), 'at', { workflow: 'refund', x: 4, y: 5 }), closeNote(one(files, 'note-1'), me))
    expect(one(files, 'note-1')).toMatchObject({ colour: 'green', at: { x: 4 }, answers: [{ text: 'No.', by: 'Mia' }, { text: 'Yes.', by: 'Eddie Editor' }], closed: { by: 'Eddie Editor', on: '2026-12-29' } })
    expect(readPackage(files).problems).toEqual(readPackage(refund).problems)
    files = done(files, openNoteAgain(one(files, 'note-1')))
    expect(one(files, 'note-1').closed).toBeUndefined()
    files = done(files, deleteNote(one(files, 'note-1')))
    expect([...files]).toEqual([...refund])
  })

  test('a person without a name, and one with a very long one', () => {
    expect(writeNote('n', { text: 'a', colour: 'yellow', at: { workflow: 'w', x: 0, y: 0 } }, { name: ' ', day: '2026-12-28' })).toMatchObject({ value: { by: '?' } })
    const long = '🧾'.repeat(400)
    const written = writeNote('n', { text: 'a', colour: 'yellow', at: { workflow: 'refund', x: 0, y: 0 } }, { name: long, day: '2026-12-28' })
    expect(notesIn(done(refund, written))).toHaveLength(1)
    expect(isOwn(notesIn(done(refund, written))[0]!, long)).toBe(true)
  })

  test('only its author writes the text anew', () => {
    expect([isOwn({ by: 'Eddie Editor' }, me.name), isOwn({ by: 'Mia' }, me.name), isOwn({ by: '?' }, '')]).toEqual([true, false, false])
  })

  test('a new id is one that no note has', () => {
    const ids = ['aaaaaaaa-aa', 'bbbbbbbb-bb']
    const files = new Map([['notes/note-aaaaaaaaaa.yaml', new Uint8Array()]])
    expect(newNoteId(files, () => ids.shift()!)).toBe('note-bbbbbbbbbb')
  })

  test('the list: open ones first, and the newest first', () => {
    const closed = { closed: { by: 'a', on: '2026-12-30' } }
    expect(forTheList([note('a', { x: 0, y: 0 }, { on: '2026-12-01' }), note('b', { x: 0, y: 0 }, { on: '2026-12-31', ...closed }), note('c', { x: 0, y: 0 }, { on: '2026-12-05' })]).map(({ id }) => id)).toEqual(['c', 'a', 'b'])
  })

  test('a link that names only a note leads to its workflow', () => {
    const files = example('notes')
    expect([workflowOfNote(files, 'who-pays'), workflowOfNote(files, 'nobody'), workflowOfNote(files, null)]).toEqual(['spare-part', null, null])
    expect(stepOf(picture(files, 'spare-part'), one(files, 'who-pays'))?.id).toBe('look')
  })
})
