import { describe, expect, test } from 'bun:test'
import { checkPackage } from '../../check/index.ts'
import { describeChanges, usesOf } from '../../changes/index.ts'
import { edit, undo, type Command } from '../../edit/index.ts'
import { example } from '../../files/__tests__/helpers.ts'
import { readPackage, type PackageFiles } from '../../files/index.ts'
import { digestOfSums, digestPackage, packPackage, unpackPackage } from '../../release/index.ts'
import { gzip, tarOf } from '../../release/tar.ts'
import { NoteSchema, PACKAGE_LIMITS, readPart, withoutNotes } from '../../schema/index.ts'
import { changesOfNotes, namedIn, newlyNamed, notesIn } from '../index.ts'

const [OLIVIA, EDDIE] = ['0193f1a0-0000-7000-8000-000000000001', '0193f1a0-0000-7000-8000-000000000002']
const encoder = new TextEncoder()
const refund = example('v1/refund')
const text = (files: PackageFiles, path: string) => new TextDecoder().decode(files.get(path))
const note = (id: string, more = '') => `id: ${id}\ntext: |\n  **Olivia:** does the letter say when?\nat: { workflow: refund, step: read-letter }\nby: Eddie Editor\non: 2026-12-28\n${more}`
const withNotes = (notes: Record<string, string>, files: PackageFiles = refund): Map<string, Uint8Array> => new Map([...files, ...Object.entries(notes).map(([id, said]): [string, Uint8Array] => [`notes/${id}.yaml`, encoder.encode(said)])])
const digestOf = async (files: PackageFiles) => {
  const result = await digestPackage(files)
  if (!result.ok) throw new Error(JSON.stringify(result.problems))
  return result
}

describe('no release has a note', () => {
  test('the digest and the archive are the same with and without notes', async () => {
    const files = withNotes({ 'when-said': note('when-said') })
    const [before, after] = [await digestOf(refund), await digestOf(files)]
    expect(after).toEqual(before)
    expect(after.list).not.toContain('notes/')
    const sums = await Promise.all([...files].map(async ([path, bytes]) => ({ path, bytes: bytes.length, sha256: new Bun.CryptoHasher('sha256').update(bytes).digest('hex') })))
    expect(`sha256:${await digestOfSums(sums)}`.replace(/^(sha256:)+/, '')).toBe(before.digest.replace(/^sha256:/, ''))

    const [plain, packed] = [packPackage(refund), packPackage(files)]
    if (!plain.ok || !packed.ok) throw new Error('not packed')
    expect(Buffer.compare(plain.archive, packed.archive)).toBe(0)
    const back = unpackPackage(packed.archive)
    expect(back.ok && [...back.files.keys()].sort()).toEqual([...refund.keys()].sort())
  })

  test('a note cannot break a release, whatever is in it, and however many there are', async () => {
    const before = await digestOf(refund)
    const notes = Object.fromEntries(Array.from({ length: PACKAGE_LIMITS.files }, (_, nth) => [`n-${nth}`, '{{ broken']))
    expect((await digestOf(withNotes({ ...notes, 'Not An Id': ':' }))).digest).toBe(before.digest)
  })

  test('an archive with a note is refused: nobody has signed it', () => {
    const entries = [...withNotes({ 'when-said': note('when-said') })].map(([path, bytes]) => ({ path, bytes })).sort((a, b) => (a.path < b.path ? -1 : 1))
    const back = unpackPackage(gzip(tarOf(entries)))
    expect(back.ok ? [] : back.problems.map(({ file }) => file)).toEqual(['notes/when-said.yaml'])
  })

  test('nothing changes for the agents, and the check says the same', () => {
    const [before, after] = [readPackage(refund), readPackage(withNotes({ 'when-said': note('when-said') }))]
    expect(after.ok).toBe(true)
    expect(describeChanges(before.package, after.package)).toMatchObject({ changes: [], unreadable: [] })
    expect(describeChanges(before.package, readPackage(withNotes({ x: '{{' })).package)).toMatchObject({ changes: [], unreadable: [] })
    expect(usesOf(after.package.model, { part: 'workflows', id: 'refund' })).toEqual(usesOf(before.package.model, { part: 'workflows', id: 'refund' }))
    expect(checkPackage(withNotes({ 'when-said': note('when-said') }))).toEqual(checkPackage(refund))
  })

  test('without a note the files are the same map', () => {
    expect(withoutNotes(refund)).toBe(refund)
    expect([...withoutNotes(withNotes({ a: note('a') })).keys()]).toEqual([...refund.keys()])
  })
})

describe('what a note can say', () => {
  const read = (value: Record<string, unknown>) => readPart(NoteSchema, { id: 'a', text: 'Hello', at: { workflow: 'refund', step: 'look' }, by: 'Eddie Editor', on: '2026-12-28', ...value })
  test('at a step or at a free place, with a colour, answers and an end', () => {
    expect(read({}).ok).toBe(true)
    expect(read({ at: { workflow: 'refund', x: 0, y: PACKAGE_LIMITS.notePlace }, colour: 'blue', answers: [{ text: 'Yes', by: 'Olivia Owner', on: '2026-12-29' }], closed: { by: 'Olivia Owner', on: '2026-12-29' } }).ok).toBe(true)
  })
  test.each([
    ['no text', { text: '' }, 'text'], ['a text that is too long', { text: 'x'.repeat(PACKAGE_LIMITS.noteText + 1) }, 'text'], ['another colour', { colour: 'pink' }, 'colour'],
    ['no place', { at: undefined }, 'at'], ['half a place', { at: { workflow: 'refund', x: 1 } }, 'at'], ['a step and a place', { at: { workflow: 'refund', step: 'look', x: 1, y: 1 } }, 'at'], ['outside of the picture', { at: { workflow: 'refund', x: -1, y: 0 } }, 'at'],
    ['a day that never was', { on: '2026-02-30' }, 'on'], ['nobody', { by: '' }, 'by'], ['two lines in a name', { by: 'Eddie\nEditor' }, 'by'], ['a field that nobody knows', { pinned: true }, 'pinned'],
    ['too many answers', { answers: Array.from({ length: PACKAGE_LIMITS.noteAnswers + 1 }, () => ({ text: 'Yes', by: 'Olivia', on: '2026-12-29' })) }, 'answers'],
  ])('%s is refused, with its place', (_, value, field) => {
    const result = read(value)
    expect(result.ok ? null : result.problems[0]!.path[0]).toBe(field)
  })
})

describe('what was done with the notes', () => {
  test('written, answered, closed, opened, changed and deleted', () => {
    const before = withNotes({ a: note('a'), b: note('b', 'closed: { by: Olivia Owner, on: 2026-12-28 }\n'), c: note('c'), d: note('d') })
    const after = withNotes({ a: note('a', 'answers:\n  - { text: Yes, by: Olivia Owner, on: 2026-12-29 }\nclosed: { by: Olivia Owner, on: 2026-12-29 }\n'), b: note('b'), c: note('c', 'colour: blue\n'), e: note('e') })
    const { written, answered, closed, opened, changed, deleted } = changesOfNotes(before, after)
    const ids = (notes: Array<{ id: string }>) => notes.map(({ id }) => id)
    expect([ids(written), answered.map((one) => [one.note.id, one.answers]), ids(closed), ids(opened), ids(changed), ids(deleted)]).toEqual([['e'], [['a', 1]], ['a'], ['b'], ['c'], ['d']])
    expect(Object.values(changesOfNotes(after, after)).flat()).toEqual([])
    // yellow is what a note without a colour has
    expect(changesOfNotes(withNotes({ a: note('a') }), withNotes({ a: note('a', 'colour: yellow\n') })).changed).toEqual([])
    // one that somebody spoils in the text is not deleted
    expect(changesOfNotes(withNotes({ a: note('a') }), withNotes({ a: '{{' })).deleted).toEqual([])
  })

  test('the oldest stands first, and one with a mistake is left out', () => {
    expect(notesIn(withNotes({ b: note('b'), a: note('a'), c: note('c').replace('2026-12-28', '2026-12-01'), x: 'text: [' })).map(({ id }) => id)).toEqual(['c', 'a', 'b'])
  })

  test('who is named hears it once, and not again when the note is changed', () => {
    const [olivia, eddie] = [`@[Olivia Owner](user:${OLIVIA})`, `@[Eddie](user:${EDDIE.toUpperCase()})`]
    expect(namedIn(`${olivia} and ${eddie}, ${olivia}. mail@[x](https://a.test) @[x](user:7)`)).toEqual([OLIVIA, EDDIE])
    const said = (more: string) => note('a').replace('**Olivia:**', olivia) + more
    const answer = `answers:\n  - { text: "${olivia} ${eddie}", by: Eddie Editor, on: 2026-12-29 }\n`
    expect(newlyNamed(refund, withNotes({ a: said('') })).map(({ people }) => people)).toEqual([[OLIVIA]])
    expect(newlyNamed(withNotes({ a: said('') }), withNotes({ a: said('colour: red\n') }))).toEqual([])
    expect(newlyNamed(withNotes({ a: said('') }), withNotes({ a: said(answer) }))).toMatchObject([{ note: 'a', by: 'Eddie Editor', people: [EDDIE] }])
    expect(newlyNamed(refund, withNotes({ a: said(answer) })).map(({ people }) => people)).toEqual([[OLIVIA], [EDDIE]])
  })

  test('a text that is new is told from one that somebody only changed', () => {
    const olivia = `@[Olivia Owner](user:${OLIVIA})`
    const [plain, named] = [note('a'), note('a').replace('**Olivia:**', olivia)]
    const answered = (text: string) => `${plain}answers:\n  - { text: "${text}", by: Mia, on: 2026-12-29 }\n`
    expect(newlyNamed(refund, withNotes({ a: named })).map(({ isNew }) => isNew)).toEqual([true])
    expect(newlyNamed(withNotes({ a: plain }), withNotes({ a: named })).map(({ isNew }) => isNew)).toEqual([false])
    expect(newlyNamed(withNotes({ a: plain }), withNotes({ a: answered(olivia) }))).toMatchObject([{ by: 'Mia', isNew: true }])
    expect(newlyNamed(withNotes({ a: answered('Later.') }), withNotes({ a: answered(olivia) }))).toMatchObject([{ by: 'Mia', isNew: false }])
  })
})

describe('a note goes with its step', () => {
  const files = withNotes({ a: note('a'), free: note('free').replace('step: read-letter', 'x: 10, y: 20'), other: note('other').replace('step: read-letter', 'step: invoice'), broken: '{{' })
  const done = (command: Command, on: PackageFiles = files) => {
    const result = edit(on, command)
    if (!result.ok) throw new Error(result.problem.message)
    return result
  }

  test('a step with another id takes its notes along, and undo brings all back', () => {
    const { files: after, change } = done({ do: 'renameStep', workflow: 'refund', step: 'read-letter', to: 'read-the-letter' })
    expect(notesIn(after).map(({ id, at }) => [id, 'step' in at ? at.step : null])).toEqual([['a', 'read-the-letter'], ['free', null], ['other', 'invoice']])
    // the comment and the order of the file stay
    expect(text(after, 'notes/a.yaml')).toBe(note('a').replace('read-letter', 'read-the-letter'))
    const back = undo(after, change)
    expect(back.ok && text(back.files, 'notes/a.yaml')).toBe(note('a'))
  })

  test('a workflow with another id too', () => {
    const { files: after } = done({ do: 'renameThing', part: 'workflows', id: 'refund', to: 'refunds' })
    expect(new Set(notesIn(after).map(({ at }) => at.workflow))).toEqual(new Set(['refunds']))
  })

  test('a deleted step or workflow asks nobody because of a note, and the note stays', () => {
    const extra = done({ do: 'addThing', part: 'workflows', id: 'extra', value: { title: 'Extra', steps: [] } }).files
    const noted = withNotes({ e: note('e').replace('refund', 'extra') }, extra)
    const { files: after } = done({ do: 'removeThing', part: 'workflows', id: 'extra' }, noted)
    expect(after.has('workflows/extra.yaml')).toBe(false)
    expect(notesIn(after).map(({ id }) => id)).toEqual(['a', 'e', 'free', 'other'])
  })

  test('a step from another project brings no notes', () => {
    const clip = { format: 'nexgile.studio/step/v1', step: { id: 'x', title: 'X', kind: 'end' }, files: { 'notes/a.yaml': note('a') }, connections: {}, models: {} } as never
    const result = edit(refund, { do: 'pasteStep', workflow: 'refund', where: { startOf: { path: ['steps'] } }, clip })
    expect(result.ok ? null : result.problem.code).toBe('bad_clip')
  })
})
