/** A step that goes through the clipboard into another project. */
import { describe, expect, test } from 'bun:test'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import type { PackageFiles } from '../../files/index.ts'
import { stepsBefore, type Step } from '../../schema/index.ts'
import { clipOf, edit, readClip, stepsInClip, type Clip, type StepAt } from '../index.ts'
import { after, done, everything, findings, refund, refused, REFUND, shapeOf, textIn, valueIn } from './helpers.ts'

const OTHER = 'workflows/letters.yaml'
/** A project with one small workflow and nothing else. */
const other: PackageFiles = new Map([
  ['agent-package.yaml', bytes('format: nexgile.agents/v1\nname: other\nversion: "1.0.0"\ntitle: Another project\nowner: role:someone\n')],
  [OTHER, bytes('id: letters\ntitle: Letters\ntime_zone: Europe/Berlin\ndeadline: 1d\ncase: { key: "${input.invoiceId}", keep: 1d }\ntriggers: [{ id: by-hand, kind: manual }]\ninput: { type: object, properties: { invoiceId: { type: string }, letter: { type: string } }, required: [invoiceId, letter] }\nsteps:\n  # The first one\n  - { id: wait, title: Wait a moment, kind: wait, for: 1h }\n')],
])
/** What the clipboard makes of it: a text, and back. */
const clip = (step: StepAt, files = refund, file = REFUND): Clip => readClip(JSON.stringify(clipOf(files, valueIn(files, file), step)))!
const paste = (files: PackageFiles, what: Clip) => edit(files, { do: 'pasteStep', workflow: 'letters', where: { after: 'wait' }, clip: what })

describe('into a project that has nothing of it', () => {
  test('an action comes with all that it needs, also a connection, and as drafts', () => {
    const pasted = done(paste(other, clip('book')))
    expect(pasted.step).toEqual(['steps', 1])
    expect(shapeOf(pasted.files, OTHER)).toBe('wait book | ask-finance')
    expect(pasted.pasted!.brought.map(({ part, id }) => `${part}/${id}`).sort()).toEqual(['actions/book-refund', 'connections/ledgerly', 'objects/invoice', 'reads/get-refund'])
    expect(pasted.pasted!.different).toEqual([])
    expect(valueIn(pasted.files, 'connections.yaml')).toEqual(valueIn(refund, 'connections.yaml'))
    const action = valueIn(pasted.files, 'ontology/actions/book-refund.yaml')
    expect([action.state, action.approved, action.title]).toEqual(['draft', undefined, valueIn(refund, 'ontology/actions/book-refund.yaml').title])
    // Nothing that has a comment or a person's approval of the other project
    expect(textIn(pasted.files, 'ontology/actions/book-refund.yaml')).not.toContain('approved')
    expect(textIn(pasted.files, OTHER)).toStartWith(textIn(other, OTHER))
  })
  test('an agent comes with its model and the reserve of it, its skills and its reads', () => {
    const pasted = done(paste(other, clip('read-letter')))
    expect(pasted.pasted!.brought.map(({ part, id }) => `${part}/${id}`).sort()).toEqual(['agents/letter-reader', 'connections/ledgerly', 'models/main', 'models/reserve', 'objects/invoice', 'reads/get-invoice', 'skills/refund-letters'])
    expect(valueIn(pasted.files, 'models.yaml')).toEqual(valueIn(refund, 'models.yaml'))
    expect(findings(pasted.files).filter((line) => line.includes('UNKNOWN_NAME'))).toEqual([])
  })
  test('a step of many steps comes with all of them, and the count says so', () => {
    const all = clip('allowed')
    expect(stepsInClip(all)).toBe(5)
    expect(shapeOf(done(paste(other, all)).files, OTHER)).toBe('wait allowed | book booked | ask-finance | refused')
  })
  test('a step with code comes with its script, sign by sign, and beside another script of that name it is said that they differ', () => {
    const deliveries = good('deliveries')
    const [file, script] = ['workflows/late-delivery.yaml', 'scripts/days-late.py']
    const late = clip('days-late', deliveries, file)
    const pasted = done(paste(other, late))
    expect(pasted.pasted).toEqual({ brought: [{ part: 'python', id: 'days-late' }], different: [] })
    expect(textIn(pasted.files, script)).toBe(textIn(deliveries, script))
    // another program under the same name stays as it is: nobody's code is overwritten by a paste
    const theirs: PackageFiles = new Map([...other, [script, bytes('def run(input):\n    return {"days": 1, "claim": "1.00"}\n')]])
    const beside = done(paste(theirs, late))
    expect(beside.pasted).toEqual({ brought: [], different: [{ part: 'python', id: 'days-late' }] })
    expect(textIn(beside.files, script)).toBe(textIn(theirs, script))
    // the one in JavaScript stands in a branch, and comes along with it
    expect(done(paste(other, clip('worth-it', deliveries, file))).pasted!.brought.filter(({ part }) => part === 'javascript')).toEqual([{ part: 'javascript', id: 'supplier-record' }])
  })
  test('a step that writes a file comes with its template, to the last byte', () => {
    const claims = good('supplier-claims')
    const template = 'templates/claim.docx'
    const letter = clip('letter', claims, 'workflows/claim-delivery.yaml')
    const pasted = done(paste(other, letter))
    expect(pasted.pasted).toEqual({ brought: [{ part: 'templates', id: 'claim.docx' }], different: [] })
    expect(pasted.files.get(template)).toEqual(claims.get(template)!)
    const theirs: PackageFiles = new Map([...other, [template, claims.get('templates/week.pptx')!]])
    const beside = done(paste(theirs, letter))
    expect(beside.pasted).toEqual({ brought: [], different: [{ part: 'templates', id: 'claim.docx' }] })
    expect(beside.files.get(template)).toEqual(theirs.get(template)!)
  })
  test('whom it waited for stays behind, and what it uses is named by the check', () => {
    const files = after(refund, { do: 'setField', file: REFUND, step: 'decide', path: ['after'], value: ['read-letter', 'invoice'] })
    const pasted = done(paste(other, clip('decide', files)))
    const steps = valueIn(pasted.files, OTHER).steps as Step[]
    expect(steps[1]).not.toHaveProperty('after')
    expect(stepsBefore(steps).get('decide')).toEqual(['wait'])
    expect(findings(pasted.files).filter((line) => line.startsWith(OTHER)).join('\n')).toContain('read-letter')
  })
  test('each step of the package with everything', () => {
    const file = 'workflows/everything.yaml'
    for (const { id } of valueIn(everything, file).steps as Step[]) {
      const pasted = done(paste(other, clip(id, everything, file)))
      // "customer" is named by the example and there is none
      expect([id, findings(pasted.files).filter((line) => line.includes('UNKNOWN_NAME') && !line.includes('"customer"') && !line.includes('step'))]).toEqual([id, []])
    }
  })
})

describe('into a project that has some of it', () => {
  test('what is there stays as it is, and what is another thing here is named', () => {
    const files = after(good('refund'), { do: 'setField', file: 'ontology/reads/get-refund.yaml', path: ['title'], value: 'Another one' }, { do: 'setField', file: 'connections.yaml', path: ['connections', 'ledgerly', 'kind'], value: 'mcp' })
    const pasted = done(edit(files, { do: 'pasteStep', workflow: 'refund', where: { after: 'invoice' }, clip: clip('book') }))
    expect(pasted.pasted).toEqual({ brought: [], different: [{ part: 'reads', id: 'get-refund' }, { part: 'connections', id: 'ledgerly' }] })
    expect([...pasted.change.keys()]).toEqual([REFUND])
    expect(shapeOf(pasted.files)).toStartWith('read-letter invoice book-2 decide')
  })
  test('the approval of an entry says nothing about what it does', () => {
    const files = after(good('refund'), { do: 'setField', file: 'ontology/actions/book-refund.yaml', path: ['state'], value: 'draft' }, { do: 'setField', file: 'ontology/actions/book-refund.yaml', path: ['approved'] })
    expect(done(edit(files, { do: 'pasteStep', workflow: 'refund', where: { after: 'invoice' }, clip: clip('book') })).pasted).toEqual({ brought: [], different: [] })
  })
  test('pasted twice: the second one has ids of its own and brings nothing', () => {
    const once = done(paste(other, clip('book')))
    const twice = done(paste(once.files, clip('book')))
    expect(shapeOf(twice.files, OTHER)).toBe('wait book-2 book | ask-finance-2 | ask-finance')
    expect(twice.pasted).toEqual({ brought: [], different: [] })
  })
  test('a connection beside one that is there: the file keeps its comments', () => {
    const files = new Map(other).set('connections.yaml', bytes('# Ours\nconnections:\n  shop: { kind: http, access: itself } # the shop\n'))
    expect(textIn(done(paste(files, clip('invoice'))).files, 'connections.yaml')).toStartWith('# Ours\nconnections:\n  shop: { kind: http, access: itself } # the shop\n  ledgerly:')
  })
})

describe('what somebody else has put on the clipboard', () => {
  const real = clip('book')
  test('no step: nothing is offered', () => {
    for (const text of ['', 'Hello', '{}', '[1]', JSON.stringify({ format: 'nexgile.step/v1' }), JSON.stringify({ ...real, format: 'nexgile.step/v2' }), JSON.stringify({ ...real, step: 'book' }), JSON.stringify({ ...real, step: { id: 'x' } }), JSON.stringify({ ...real, more: 1 }), `${JSON.stringify(real)} `.repeat(2), `nexgile.step/v1 ${'x'.repeat(100)}`]) expect([text.slice(0, 60), readClip(text)]).toEqual([text.slice(0, 60), null])
  })
  test('files that do not belong there are refused, and nothing is written', () => {
    const files = (more: Record<string, string>) => refused(paste(other, { ...real, files: { ...real.files, ...more } }))
    for (const path of ['../outside.yaml', '/etc/passwd', 'agents/../../x.yaml', 'agents/Big Name.yaml', 'readme.txt', 'agent-package.yaml', 'connections.yaml']) expect([path, files({ [path]: 'id: x\n' }).code]).toEqual([path, 'bad_clip'])
    expect(files({ 'agents/x.yaml': 'id: [\n' })).toMatchObject({ code: 'bad_clip', message: expect.stringContaining('"agents/x.yaml" cannot be read') })
  })
  test('ids that are none, and names that are part of every object', () => {
    expect(refused(paste(other, { ...real, connections: { 'Not One': {} } })).code).toBe('bad_id')
    const odd = readClip(`{"format":"nexgile.step/v1","step":{"kind":"wait","id":"__proto__","title":"x","for":"1h"},"files":{},"connections":{},"models":{}}`)!
    const pasted = done(paste(other, odd))
    expect((valueIn(pasted.files, OTHER).steps as Step[])[1]!.id).toBe('proto')
    expect(refused(paste(other, { ...real, connections: JSON.parse('{"__proto__":{"kind":"http"}}') as Clip['connections'] })).code).toBe('bad_id')
  })
})

test('a step that is half-written goes too, with as much as it names', () => {
  const files = new Map(refund).set(REFUND, bytes('id: refund\nsteps:\n  - { id: a, kind: action, title: A }\n  - { id: b, kind: read, read: get-invoice, with: }\n  - { id: c, kind: choose, title: C }\n'))
  expect(done(paste(other, clip('a', files))).pasted!.brought).toEqual([])
  expect(done(paste(other, clip('b', files))).pasted!.brought.map(({ id }) => id)).toContain('get-invoice')
  expect(shapeOf(done(paste(other, clip('c', files))).files, OTHER)).toBe('wait c')
})
