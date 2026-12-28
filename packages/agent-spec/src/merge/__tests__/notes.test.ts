/** Two people at one note at the same moment (FLW-8): answers come together, and what nobody can have meant is asked. */
import { describe, expect, test } from 'bun:test'
import { edit } from '../../edit/index.ts'
import type { PackageFiles } from '../../files/index.ts'
import type { Json } from '../../schema/index.ts'
import { joinPackages } from '../index.ts'

const FILE = 'notes/kiel.yaml'
const NOTE = '# for the finance team\nid: kiel\ntext: Plant Kiel is closed until 6 January.\nat: { workflow: refund, step: check }\nby: Olivia Owner\non: 2026-12-28\n'
const after = (text: string, ...changes: Array<[path: Array<string | number>, value: Json]>): string => {
  const files = changes.reduce<PackageFiles>((before, [path, value]) => {
    const done = edit(before, { do: 'setField', file: FILE, path, value })
    if (!done.ok) throw new Error(done.problem.message)
    return done.files
  }, new Map([[FILE, new TextEncoder().encode(text)]]))
  return new TextDecoder().decode(files.get(FILE))
}
const said = (by: string, text = `${by} says yes.`) => ({ text, by, on: '2026-12-29' })
const joined = (base: string, theirs: string, mine: string, file = FILE) => {
  const done = joinPackages(new Map([[file, base]]), new Map([[file, theirs]]), new Map([[file, mine]]))
  return done.kind === 'joined' ? (Bun.YAML.parse(done.files.get(file)!) as Record<string, Json>) : done.conflicts.map(({ path, what }) => `${what} ${path.join('.')}`)
}

describe('two people at one note', () => {
  test('both write the first answer, and both the next one: all of them stand there, in one order', () => {
    const [ben, eddie] = [after(NOTE, [['answers'], [said('Ben')]]), after(NOTE, [['answers'], [said('Eddie', 'Two\nlines, and a "quote": yes')]])]
    expect(joined(NOTE, ben, eddie)).toMatchObject({ answers: [said('Ben'), said('Eddie', 'Two\nlines, and a "quote": yes')] })
    const [mia, victor] = [after(ben, [['answers', 1], said('Mia')], [['answers', 2], said('Mia', 'And no.')]), after(ben, [['answers', 1], said('Victor')])]
    expect(joined(ben, mia, victor)).toMatchObject({ text: 'Plant Kiel is closed until 6 January.', answers: [said('Ben'), said('Mia'), said('Mia', 'And no.'), said('Victor')] })
    expect(joined(ben, victor, mia)).toMatchObject({ answers: [said('Ben'), said('Victor'), said('Mia'), said('Mia', 'And no.')] })
  })
  test('one answers while the other closes it, moves it or writes another text', () => {
    const [answered, closed, moved] = [after(NOTE, [['answers'], [said('Ben')]]), after(NOTE, [['closed'], { by: 'Eddie', on: '2026-12-29' }]), after(NOTE, [['at'], { workflow: 'refund', x: 10, y: 20 }], [['text'], 'Until 7 January.'])]
    expect(joined(NOTE, answered, closed)).toMatchObject({ answers: [said('Ben')], closed: { by: 'Eddie', on: '2026-12-29' } })
    expect(joined(NOTE, moved, answered)).toMatchObject({ text: 'Until 7 January.', at: { x: 10 }, answers: [said('Ben')] })
  })
  test('both close it: the first one has done it', () => {
    const [ben, eddie] = ['Ben', 'Eddie'].map((by) => after(NOTE, [['closed'], { by, on: '2026-12-29' }]))
    expect(joined(NOTE, ben!, eddie!)).toMatchObject({ closed: { by: 'Ben', on: '2026-12-29' } })
  })
  test('what does not go together is asked: two texts, two places, an answer that the other one changed or took away', () => {
    const base = after(NOTE, [['answers'], [said('Ben')]])
    const more = after(base, [['answers', 1], said('Mia')])
    expect(joined(base, after(base, [['answers', 0], said('Ben', 'No, wait.')]), more)).toEqual(['value answers'])
    expect(joined(base, after(base, [['text'], 'A']), after(base, [['text'], 'B']))).toEqual(['value text'])
    expect(joined(base, after(base, [['at'], { workflow: 'refund', x: 1, y: 1 }]), after(base, [['at'], { workflow: 'refund', x: 2, y: 2 }]))).toEqual(['value at'])
    expect(joined(after(base, [['closed'], { by: 'A', on: '2026-12-29' }]), after(base, [['closed'], { by: 'B', on: '2026-12-29' }]), after(base, [['closed'], { by: 'C', on: '2026-12-29' }]))).toEqual(['value closed'])
  })
  test('a field of that name in another file is a value like every other one', () => {
    const list = (...items: string[]) => `id: a\nanswers:\n${items.map((item) => `  - ${item}\n`).join('')}`
    expect(joined(list('one'), list('one', 'two'), list('one', 'three'), 'tests/a.yaml')).toEqual(['value answers'])
  })
})
