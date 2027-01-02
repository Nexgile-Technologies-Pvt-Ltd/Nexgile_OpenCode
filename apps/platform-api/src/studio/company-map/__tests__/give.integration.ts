/** Giving entries of a project of Studio to the company map: a draft, or a proposal beside what is there (CMP-5). Run by `bun run test:platform studio/company-map/__tests__/give`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, fill, SMALL, type CopiesWorld } from './copies-world.ts'

setDefaultTimeout(60_000)

let t: CopiesWorld
let m: CopiesWorld['m']
beforeAll(async () => {
  t = await copiesWorld('map-give')
  ;({ m } = t)
}, 120_000)
beforeEach(async () => {
  await t.empty()
  await fill(t)
})
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})

const DISCOUNT = 'number/discount'
const discount = (formula = 'sum(rebate)', object = 'contract'): StudioFileInput => ({
  path: 'ontology/numbers/discount.yaml',
  content: `id: discount\ntitle: Discount\ndescription: What we give away.\nobject: ${object}\nformula: ${formula}\nunit: EUR\nday: day\nstate: draft\nsource: { kind: person, ref: "person:x@a.test" }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n`,
})
const contract = (connection = 'erp'): StudioFileInput => ({
  path: 'ontology/objects/contract.yaml',
  content: `id: contract\ntitle: Contracts\ndescription: One line for each contract.\ntable: sales.contract\nkey: [number]\nfields:\n  number: { type: string, title: Number, agents_may: [show] }\n  rebate: { type: string, format: decimal, currency: EUR, title: Rebate, agents_may: [show, add_up] }\n  day: { type: string, format: date, title: Day, agents_may: [show, group] }\nquestions:\n  connection: ${connection}\n  rows: [{ who: role:sales, all: true }]\nstate: draft\nsource: { kind: database, ref: ${connection}, place: sales.contract }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n`,
})
const connections = (name = 'erp'): StudioFileInput => ({ path: 'connections.yaml', content: `connections:\n  ${name}: { kind: sql, title: Our ERP, access: person }\n` })
const OWN = [...SMALL, connections(), contract(), discount()]
const becomes = (entries: ReadonlyArray<{ kind: string; id: string; becomes: string; chosen?: boolean }>) => entries.map((one) => `${one.kind}/${one.id} ${one.becomes}${one.chosen === false ? ' along' : ''}`).sort()

describe('giving to the company map', () => {
  test('a number of the project becomes a draft with the table that it is over, and nothing counts before somebody else approves it', async () => {
    const id = await t.project(OWN)
    expect((await t.ofProject(id)).own.map(({ kind, id: entry, inMap }) => [kind, entry, inMap])).toEqual([['object', 'contract', false], ['number', 'discount', false]])
    const effect = await t.given(id, [DISCOUNT])
    expect([becomes(effect.entries), effect.connections]).toEqual([['number/discount new', 'object/contract new along'], [{ name: 'erp', source: { key: 'erp', name: 'ERP' } }]])
    expect(effect.sources.map(({ name }) => name).sort()).toEqual(['CRM', 'ERP'])
    expect((await m.list('?state=draft')).total).toBe(0)

    const given = await t.give(id, [DISCOUNT], { note: 'We count it like this.' })
    expect(becomes(given.entries)).toEqual(['number/discount new', 'object/contract new'])
    const entry = await m.entry(DISCOUNT, m.owner)
    expect(entry).toMatchObject({ state: 'draft', counts: false, title: 'Discount', from: { project: { id, title: 'Sales desk' } }, content: { formula: 'sum(rebate)' } })
    expect((await m.entry('object/contract', m.owner)).content).toMatchObject({ questions: { connection: 'erp' } })
    for (const word of ['company_map', 'approved']) expect(entry.content).not.toHaveProperty(word)
    expect(await t.audits('company_map.given')).toEqual([{ projectId: id, entries: [DISCOUNT, 'object/contract'], added: 2, proposed: 0, unchanged: 0 }])
    // the project is as it was
    expect([await t.version(id), await t.states(id)]).toEqual([1, []])

    // whoever wrote it in the project does not approve it in the map, and neither does whoever gave it
    await m.give(m.editor, ['company_map.approve', 'data.ask'])
    const { digest, revision } = entry
    expect((await m.refused(m.send(DISCOUNT, { decision: 'approve', seen: digest, revision }, m.editor))).reason).toBe('you_wrote')
    await m.takeRights(m.editor)
    await m.approve('object/contract')
    expect((await m.approve(DISCOUNT)).entry).toMatchObject({ state: 'approved', counts: true })
    // and a project can take it from there
    const other = await t.project()
    expect(becomes((await t.effect(other, [DISCOUNT])).entries)).toEqual(['number/discount new', 'object/contract new along'])
  })

  test('somebody who wrote it in the project does not approve it in the map when another person gave it', async () => {
    const id = await t.project(OWN, m.admin)
    await t.give(id, [DISCOUNT])
    const { digest, revision } = await m.entry(DISCOUNT)
    expect((await m.refused(m.send(DISCOUNT, { decision: 'approve', seen: digest, revision }, m.admin))).reason).toBe('you_wrote')
  })

  test('of a table in which seventy fields have another name it shows fifty of them, and says how many more there are', async () => {
    const fields = (title: string) => Array.from({ length: 70 }, (_, n) => `  field_${n}: { type: string, title: ${title} ${n}, agents_may: [show] }\n`).join('')
    const wide = (title: string): StudioFileInput => ({ ...contract(), content: contract().content.replace('fields:\n', `fields:\n${fields(title)}`) })
    const files = (title: string) => OWN.map((file) => (file.path === contract().path ? wide(title) : file))
    await t.give(await t.project(files('Part')), ['object/contract'])
    await m.approve('object/contract')
    const [entry] = (await t.given(await t.project(files('Piece'), m.editor, 'Key customers'), ['object/contract'])).entries
    expect([entry!.becomes, entry!.changes.length, entry!.moreChanges]).toEqual(['beside', 50, 20])
  })

  test('two projects that say different things stand beside each other, each with the project that it comes from, and a person decides', async () => {
    const [one, two] = [await t.project(OWN), await t.project([...OWN.slice(0, -1), discount('sum(rebate) / 2')], m.editor, 'Key customers')]
    await t.give(one, [DISCOUNT])
    await m.approve('object/contract')
    await m.approve(DISCOUNT)
    const effect = await t.given(two, [DISCOUNT])
    expect(effect.entries[0]).not.toHaveProperty('moreChanges')
    expect([becomes(effect.entries), effect.entries[0]!.changes]).toEqual([['number/discount beside'], [{ path: ['formula'], before: 'sum(rebate)', after: 'sum(rebate) / 2' }]])
    await t.give(two, [DISCOUNT])
    const both = await m.entry(DISCOUNT)
    // what counts is as it was
    expect(both).toMatchObject({ state: 'approved', counts: true, content: { formula: 'sum(rebate)' }, proposals: [{ from: { project: { id: two, title: 'Key customers' } }, changes: [{ path: ['formula'], after: 'sum(rebate) / 2' }] }] })
    // the same again is there already, and another text of the same project takes the place of its first one
    expect(becomes((await t.give(two, [DISCOUNT])).entries)).toEqual(['number/discount same'])
    await t.edit(two, DISCOUNT, ['/ 2', '/ 3'])
    await t.give(two, [DISCOUNT])
    expect((await m.entry(DISCOUNT)).proposals.map(({ changes }) => changes.map(({ after }) => after))).toEqual([['sum(rebate) / 3']])
    // somebody who cannot open that project hears that it was one, and not which
    await m.w.t.admin`update studio_projects set access = 'people' where id = ${two}`
    expect((await m.entry(DISCOUNT, m.admin)).proposals[0]!.from).toEqual({ project: null })

    const { proposals: [found], revision } = await m.entry(DISCOUNT, m.editor)
    await m.decide(DISCOUNT, { decision: 'take', proposal: found!.digest, revision }, m.admin)
    const taken = await m.entry(DISCOUNT, m.owner)
    expect(taken).toMatchObject({ state: 'draft', content: { formula: 'sum(rebate) / 3' }, proposals: [] })
    // the words are of the editor, who wrote them in the project
    await m.give(m.editor, ['company_map.approve', 'data.ask'])
    expect((await m.refused(m.send(DISCOUNT, { decision: 'approve', seen: taken.digest, revision: taken.revision }, m.editor))).reason).toBe('you_wrote')
    await m.takeRights(m.editor)
  })

  test('a copy that goes back names the people as the map does, so nothing is different but what somebody changed', async () => {
    await m.addApproved('word/sales', { description: 'What we bill.', stands_for: { number: 'turnover' } }, m.owner)
    const id = await t.project()
    await t.take(id, ['word/sales'])
    const { origins } = await m.entry('word/sales')
    // a project names them by the address with which they sign in
    expect((await t.file(id, 'word/sales')).source.ref).toMatch(/^person:.+@a\.test$/)
    await t.edit(id, 'word/sales', ['What we bill.', 'What we bill, without tax.'])
    const changes = [{ path: ['description'], before: 'What we bill.', after: 'What we bill, without tax.' }]
    expect((await t.given(id, ['word/sales'])).entries).toMatchObject([{ becomes: 'beside', changes }])
    await t.give(id, ['word/sales'])
    const { proposals: [found], revision } = await m.entry('word/sales')
    expect(found!.changes).toMatchObject(changes)
    expect(found!.changes).toHaveLength(1)
    await m.decide('word/sales', { decision: 'take', proposal: found!.digest, revision }, m.owner)
    // and the page calls them by their name, as before
    expect((await m.approve('word/sales')).entry).toMatchObject({ content: { description: 'What we bill, without tax.' }, origins })
    expect(JSON.stringify(origins)).not.toContain('@a.test')
  })

  test('a connection with another name is asked for, and a table of a source that somebody may not ask stays out', async () => {
    const id = await t.project([...SMALL, connections('warehouse'), contract('warehouse'), discount()])
    const effect = await t.given(id, [DISCOUNT])
    expect([becomes(effect.entries), effect.connections]).toEqual([['number/discount missing', 'object/contract source along'], [{ name: 'warehouse', source: null }]])
    await t.refused(t.giveCall(id, [DISCOUNT]), 409, { reason: 'not_given', total: 2 })
    expect(becomes((await t.give(id, [DISCOUNT], { sources: { warehouse: 'erp' } })).entries)).toEqual(['number/discount new', 'object/contract new'])
    expect(await m.entry('object/contract', m.owner)).toMatchObject({ content: { questions: { connection: 'erp' } }, sources: ['database erp'] })

    // for somebody who may not ask the ERP it is no source, whatever they say
    const theirs = await t.project(OWN, t.other, 'Theirs')
    for (const sources of [{}, { erp: 'erp' }, { erp: 'nothing' }] as Array<Record<string, string>>) {
      const seen = await t.given(theirs, [DISCOUNT], { sources }, t.other)
      expect([becomes(seen.entries), seen.connections, seen.sources]).toEqual([['number/discount taken', 'object/contract taken along'], [{ name: 'erp', source: null }], [{ key: 'crm', name: 'CRM' }]])
    }
  })

  test('an entry of the map that somebody may not see, or that was taken out, has its name taken, and nothing more is said', async () => {
    const id = await t.project([...OWN.slice(0, -1), { ...discount(), path: 'ontology/numbers/turnover.yaml', content: discount().content.replace('id: discount', 'id: turnover') }], t.other)
    const seen = await t.given(id, ['number/turnover'], {}, t.other)
    expect(becomes(seen.entries)).toContain('number/turnover taken')
    expect(seen.entries.flatMap(({ changes }) => changes)).toEqual([])
    await t.refused(t.giveCall(id, ['number/turnover'], {}, t.other), 409, { reason: 'not_given' })
  })

  test('what the project does not have is 404, an old version is refused, and two people at once give it once', async () => {
    const id = await t.project(OWN)
    await t.refused(t.call(m.editor, 'POST', `/projects/${id}/company-map/given`, { entries: [{ kind: 'number', id: 'nothing' }] }), 404, { reason: 'no_such_entry' })
    await t.refused(t.giveCall(id, [DISCOUNT], { base: 7 }), 409, { reason: 'newer_version', currentVersion: 1 })
    const answers = await Promise.all([t.giveCall(id, [DISCOUNT]), t.giveCall(id, [DISCOUNT], {}, m.owner), t.giveCall(id, [DISCOUNT])])
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    expect(answers.map(({ body }) => body.entries.filter((one: any) => one.becomes === 'new').length).sort()).toEqual([0, 0, 2])
    expect((await m.list('?state=draft', m.owner)).total).toBe(2)
    expect((await t.audits('company_map.given')).filter(({ projectId }) => projectId === id)).toMatchObject([{ added: 2 }])
  })
})
