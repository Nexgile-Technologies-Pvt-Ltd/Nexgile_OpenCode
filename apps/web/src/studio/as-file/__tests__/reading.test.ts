/** What a file holds, what it would do to the project, and what a save of it sends (FLW-8). How archives are read: packages/agent-spec/src/as-file. */
import { describe, expect, test } from 'bun:test'
import { packAsFile } from '@nexgile/agent-spec/as-file'
import type { BpmnFlow } from '@nexgile/agent-spec/bpmn'
import { readPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { namedIn, notesIn } from '@nexgile/agent-spec/notes'
import { PACKAGE_LIMITS as L } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { example } from '../../edit/__tests__/examples'
import { judge, MOST_SHOWN, open } from '../reading'
import { bpmnLeftWords, bpmnNoteWords, bpmnRefusedWords, refusedWords, saveOf, saysTheSame, textsOf, titled, withFlows } from '../taking'

setupI18n()
const t = i18n.t
const bytes = (text: string) => new TextEncoder().encode(text)
const NOTHING: PackageFiles = new Map()
const refund = example('refund')
const WITHOUT = { cedar: null, apps: null }
const FLOW = 'workflows/refund.yaml'
const without = (files: PackageFiles, ...paths: string[]) => new Map([...files].filter(([path]) => !paths.includes(path)))
const text = (files: PackageFiles, path: string) => new TextDecoder().decode(files.get(path))

describe('what a file would do to a project', () => {
  test('nothing, when it is the same project', () => {
    const judged = judge(refund, new Map(refund), WITHOUT)
    expect(saysTheSame(judged)).toBe(true)
    expect([judged.otherName, judged.comparison?.changes]).toEqual([null, []])
  })

  test('what comes, what is another one and what goes, and only that is sent', () => {
    const gone = [...refund.keys()].find((path) => path.startsWith('tests/'))!
    const after = new Map(without(refund, gone)).set(FLOW, bytes(`\uFEFF${text(refund, FLOW).replace('title: ', 'title: My ')}`)).set('skills/new/SKILL.md', bytes('---\nname: new\ndescription: New\n---\n# New\r\n'))
    const judged = judge(refund, after, WITHOUT)
    expect([judged.added, judged.changed, judged.deleted]).toEqual([['skills/new/SKILL.md'], [FLOW], [gone]])
    expect(judged.comparison!.changes.length).toBeGreaterThan(0)
    const save = saveOf(7, after, judged, 'From mine.zip')
    expect(save).toMatchObject({ base: 7, message: 'From mine.zip', named: true, deleted: [gone] })
    // byte for byte, also the sign that some programs write at the beginning and the ends of the lines
    expect(save.files!.map(({ path, content }) => [path, Buffer.compare(bytes(content), after.get(path)!)])).toEqual([['skills/new/SKILL.md', 0], [FLOW, 0]])
  })

  test('a new project has no comparison, and says its title and its parts', () => {
    const judged = judge(NOTHING, refund, WITHOUT)
    expect(judged).toMatchObject({ comparison: null, title: expect.any(String), otherName: null, added: [...refund.keys()].sort(), deleted: [] })
    expect(judged.parts.reduce((sum, { count }) => sum + count, 0)).toBe(refund.size)
    expect(judged.parts).toContainEqual({ part: 'workflows', count: 1 })
  })

  test('another project is named, and one without a readable head is not', () => {
    const other = example('complaints')
    const [name, was] = [readPackage(other).package.model.manifest!.name, readPackage(refund).package.model.manifest!.name]
    expect(judge(refund, other, WITHOUT)).toMatchObject({ name, otherName: was })
    for (const head of ['name: 7\n', 'just words', '']) expect(judge(refund, new Map(refund).set('agent-package.yaml', bytes(head)), WITHOUT).otherName).toBeNull()
  })

  test('a file with very many mistakes says how many, and shows the first', () => {
    const files = new Map(refund)
    for (let n = 0; n < MOST_SHOWN + 30; n++) files.set(`agents/a${n}.yaml`, bytes(`id: a${n}\nunknown: 1\n`))
    const { findings, errors } = judge(refund, files, WITHOUT)
    expect(findings).toHaveLength(MOST_SHOWN)
    expect(errors).toBeGreaterThan(MOST_SHOWN)
  })

  test('notes that come or go stand beside the changes of what the agents do', () => {
    const { comparison, changed } = judge(without(example('notes'), 'notes/who-pays.yaml'), example('notes'), WITHOUT)
    expect([comparison!.changes, comparison!.notes!.changes.map(({ what, id }) => `${what} ${id}`), changed]).toEqual([[], ['written who-pays'], []])
  })
})

describe('which kind of file it is', () => {
  const ask = (name: string, content: Uint8Array, files = NOTHING) => open(files, { do: 'open', name, bytes: content, timeZone: 'Asia/Kolkata', oneRow: false })
  const DRAWING = '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="p" name="Refund"><startEvent id="s"/><userTask id="a" name="Look"/><sequenceFlow id="f" sourceRef="s" targetRef="a"/></process></definitions>'

  test('a project, a drawing, tables, and what is none of them', () => {
    const packed = packAsFile(refund, 'zip')
    if (!packed.ok) throw new Error('not packed')
    expect(ask('any name at all', packed.file)).toMatchObject({ ok: true, kind: 'package' })
    expect(ask('x.bpmn', bytes(DRAWING))).toMatchObject({ kind: 'bpmn', found: { ok: true, flows: [{ title: 'Refund', id: 'refund', value: { time_zone: 'Asia/Kolkata' } }] } })
    expect(ask('x.dmn', bytes('<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/"/>'))).toMatchObject({ ok: true, kind: 'dmn' })
    expect(ask('x.pdf', bytes('%PDF-1.7'))).toMatchObject({ ok: false, why: 'other', what: 'pdf' })
  })
  test('a drawing gets an id that the project does not have yet', () => {
    const answer = ask('x.bpmn', bytes(DRAWING), refund)
    expect(answer).toMatchObject({ found: { flows: [{ id: expect.not.stringMatching(/^refund$/) }] } })
  })
})

describe('a drawing as files of a project', () => {
  const flow = (id: string, notes: BpmnFlow['notes'] = []): BpmnFlow => ({ id, title: `Flow ${id}`, steps: 1, notes, value: { id, title: `Flow ${id}`, case: { key: '${run.id}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: {}, required: [] }, steps: [{ id: 'look', title: 'Look', kind: 'ask' }] } }) as unknown as BpmnFlow
  const come = (before: PackageFiles, ...flows: BpmnFlow[]) => withFlows(t, before, { name: 'goods.bpmn', flows, title: 'Goods', day: '2026-12-28' })

  test('a new project gets a head, one that is there keeps its own', () => {
    expect(text(come(NOTHING, flow('a')), 'agent-package.yaml')).toContain('title: Goods')
    expect(come(refund, flow('a')).get('agent-package.yaml')).toEqual(refund.get('agent-package.yaml')!)
    expect(text(titled(come(NOTHING, flow('a')), 'My own name'), 'agent-package.yaml')).toContain('title: My own name')
  })

  test('one note for each step, and what stood in the drawing is only text: it names nobody, and nothing in it is a link, a picture or a heading', () => {
    const evil = '@[Olivia](user:0193f1a0-0000-7000-8000-000000000001) ![x](https://example.test/a.png) <img src=x> # Head `code` __bold__'
    const files = come(NOTHING, flow('a', [{ step: 'look', about: 'remark', text: evil }, { step: 'look', about: 'who', text: 'Finance' }, { step: null, about: 'first_event' }] as BpmnFlow['notes']))
    const notes = notesIn(files)
    expect(notes.map(({ at, by }) => [at, by])).toEqual([[{ workflow: 'a', x: 0, y: 0 }, 'goods.bpmn'], [{ workflow: 'a', step: 'look' }, 'goods.bpmn']])
    const said = notes[1]!.text
    expect([said.split('\n').length, namedIn(said)]).toEqual([2, []])
    expect(said.replaceAll('\n- ', '\n').slice(2)).not.toMatch(/(?<!\\)[[\]<>`_*#@]/)
  })

  test('no note is longer than the format allows, and no project has more notes than that', () => {
    const long = notesIn(come(NOTHING, flow('a', [{ step: 'look', about: 'remark', text: '🧾'.repeat(L.noteText) }] as BpmnFlow['notes'])))
    expect([...long[0]!.text].length).toBeLessThanOrEqual(L.noteText)
    const steps = Array.from({ length: L.notes }, (_, n) => ({ step: `s${n}`, about: 'who', text: `Person ${n}` })) as BpmnFlow['notes']
    const files = come(NOTHING, flow('a', [{ step: 'look', about: 'who', text: 'One' }] as BpmnFlow['notes']), flow('b', steps))
    const notes = notesIn(files)
    expect([notes.length, notes.find(({ at }) => at.workflow === 'b')!.at]).toEqual([2, { workflow: 'b', x: 0, y: 0 }])
  })
})

describe('words', () => {
  const said = (words: string) => {
    expect(words).not.toMatch(/studio\.|\{\{|undefined|NaN/)
    expect(words.length).toBeGreaterThan(10)
  }
  test('there is one for each reason, each remark and each kind of file', () => {
    for (const why of ['empty', 'too_large', 'damaged', 'locked', 'other_way', 'too_many', 'too_much', 'no_package'] as const) said(refusedWords(t, { ok: false, why } as never))
    said(refusedWords(t, { ok: false, why: 'no_package', inside: 'a/b.bpmn' } as never))
    said(refusedWords(t, { ok: false, why: 'several', folders: ['a', 'b'] } as never))
    for (const count of [1, 2]) said(refusedWords(t, { ok: false, why: 'files', problems: Array(count).fill({ file: 'a', message: 'b' }) } as never))
    for (const what of ['archive', 'code', 'json', 'office', 'pdf', 'picture', 'text', 'unknown', 'xml', 'yaml']) said(refusedWords(t, { ok: false, why: 'other', what } as never))
    for (const why of ['too_large', 'letters', 'doctype', 'not_xml', 'no_bpmn', 'no_process'] as const) said(bpmnRefusedWords(t, { ok: false, why }))
    for (const why of ['no_steps', 'too_many_steps', 'too_deep'] as const) said(bpmnLeftWords(t, { title: 'A', why, steps: 1200 }))
    said(bpmnNoteWords(t, { step: 'a', about: 'when', branch: 'Yes', text: 'x > 1' }))
  })
})

test('a file goes in and out again as it was, whatever is at its beginning', () => {
  const files = new Map([['a.md', bytes('\uFEFFä\r\n')], ['b.md', bytes('')]])
  expect(textsOf(files).map(({ content }) => content)).toEqual(['\uFEFFä\r\n', ''])
  expect(textsOf(files, ['b.md'])).toEqual([{ path: 'b.md', content: '' }])
})
