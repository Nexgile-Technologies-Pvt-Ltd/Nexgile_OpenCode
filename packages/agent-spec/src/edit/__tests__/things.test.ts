import { describe, expect, test } from 'bun:test'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import type { PackageFiles } from '../../files/index.ts'
import { partOfPath, type PartName } from '../../schema/index.ts'
import { edit, usesOfThing, type Command } from '../index.ts'
import { after, difference, done, everything, findings, refund, refused, REFUND, textIn, valueIn } from './helpers.ts'

const rename = (part: PartName, id: string, to: string): Command => ({ do: 'renameThing', part, id, to })

describe('a new thing', () => {
  test('is a file with its id, or an entry of the connections or the models', () => {
    const files = after(refund,
      { do: 'addThing', part: 'agents', id: 'helper', value: { title: 'Helper', model: 'main' } },
      { do: 'addThing', part: 'skills', id: 'polite', value: { description: 'How to be polite.', body: 'Say please.\n' } },
      { do: 'addThing', part: 'connections', id: 'shop', value: { kind: 'http', access: 'itself' } },
      { do: 'addThing', part: 'policies', id: 'more', value: '// Nothing yet.\n' })
    expect(textIn(files, 'agents/helper.yaml')).toBe('id: helper\ntitle: Helper\nmodel: main\n')
    expect(textIn(files, 'skills/polite/SKILL.md')).toBe('---\nname: polite\ndescription: How to be polite.\n---\n\nSay please.\n')
    expect(difference(textIn(refund, 'connections.yaml'), textIn(files, 'connections.yaml'))).toEqual(['+  shop: { kind: http, access: itself }'])
    expect(textIn(files, 'policies/more.cedar')).toBe('// Nothing yet.\n')
  })
  test('is refused with an id that is taken or none, and a package has one head', () => {
    const code = (part: PartName, id: string) => refused(edit(refund, { do: 'addThing', part, id, value: {} }))
    expect(code('agents', 'letter-reader')).toMatchObject({ code: 'id_taken', message: 'This package already has the agent "letter-reader". Choose another id.' })
    expect([code('connections', 'ledgerly').code, code('agents', 'Letter Reader').code, code('agents', '../x').code, code('manifest', 'x').code]).toEqual(['id_taken', 'bad_id', 'bad_id', 'not_there'])
  })
  test('the id that it was given wins over one in its value', () => {
    expect(valueIn(after(refund, { do: 'addThing', part: 'agents', id: 'helper', value: { id: 'other', title: 'A' } }), 'agents/helper.yaml')).toEqual({ id: 'helper', title: 'A' })
  })
  test('of a package without connections makes the file', () => {
    const files = new Map(refund)
    files.delete('models.yaml')
    expect(textIn(after(files, { do: 'addThing', part: 'models', id: 'main', value: { description: 'Does it.' } }), 'models.yaml')).toBe('models:\n  main: { description: Does it. }\n')
  })
})

describe('another id', () => {
  test('the formula of a number over several sources names the same number and the same tables afterwards (#2462)', () => {
    const SHARE = 'ontology/numbers/freight-share.yaml'
    const COST = 'ontology/numbers/freight-cost.yaml'
    const customers = after(good('one-customer'),
      { do: 'setField', file: SHARE, path: ['formula'], value: '100 * freight_cost / turnover - sum(invoice.net_amount, invoice.state == "turnover")' },
      { do: 'setField', file: SHARE, path: ['where'], value: 'customer.country != "invoice.x"' },
      { do: 'setField', file: COST, path: ['formula'], value: 'sum(parcel.cost) + 0 * sum(order_line.cost)' },
      { do: 'setField', file: COST, path: ['rates', 'day'], value: 'parcel.sent_on' })
    const formula = (files: PackageFiles, file = SHARE) => valueIn(files, file).formula
    expect(formula(after(customers, rename('numbers', 'freight-cost', 'cost-of-freight')))).toBe('100 * cost_of_freight / turnover - sum(invoice.net_amount, invoice.state == "turnover")')
    const invoices = after(customers, rename('objects', 'invoice', 'bill-of-erp'))
    expect(formula(invoices)).toBe('100 * freight_cost / turnover - sum(bill_of_erp.net_amount, bill_of_erp.state == "turnover")')
    expect(valueIn(invoices, SHARE).where).toBe('customer.country != "invoice.x"')
    expect(valueIn(after(customers, rename('things', 'customer', 'client-of-us')), SHARE)).toMatchObject({ thing: 'client-of-us', where: 'client_of_us.country != "invoice.x"' })
    const parcels = after(customers, rename('objects', 'parcel', 'sent-parcel'))
    expect(valueIn(parcels, COST)).toMatchObject({ formula: 'sum(sent_parcel.cost) + 0 * sum(order_line.cost)', rates: { object: 'rate', day: 'sent_parcel.sent_on' } })
    // a thing and an object have the same id: the field is the one of the thing
    expect(formula(after(customers, rename('things', 'order-line', 'line')), COST)).toBe('sum(parcel.cost) + 0 * sum(line.cost)')
    expect(formula(after(customers, rename('objects', 'order-line', 'line')), COST)).toBe('sum(parcel.cost) + 0 * sum(order_line.cost)')
    for (const files of [invoices, parcels]) expect(findings(files)).toEqual(findings(customers))
  })
  test('an amount whose currency stands in another table names the same table afterwards (#2462)', () => {
    const LINE = 'ontology/objects/order-line.yaml'
    const holder = (files: PackageFiles) => (valueIn(files, LINE).fields as Record<string, { currency_field?: string }>).cost!.currency_field
    const say = (table: string) => after(good('one-customer'), { do: 'setField', file: LINE, path: ['fields', 'cost'], value: { type: 'string', format: 'decimal', currency_field: `${table}.state`, agents_may: ['show', 'add_up'] } })
    expect(usesOfThing(say('invoice'), 'objects', 'invoice').some(({ file, path }) => file === LINE && path.join('.') === 'fields.cost.currency_field')).toBe(true)
    expect(holder(after(say('invoice'), rename('objects', 'invoice', 'bill-of-erp')))).toBe('bill_of_erp.state')
    expect(holder(after(say('invoice'), rename('objects', 'parcel', 'sent-parcel')))).toBe('invoice.state')
  })
  test('and so does a quantity whose unit stands there', () => {
    const LINE = 'ontology/objects/order-line.yaml'
    const files = after(good('one-customer'), { do: 'setField', file: LINE, path: ['fields', 'pieces'], value: { type: 'integer', unit_field: 'invoice.state', agents_may: ['show', 'add_up'] } })
    expect(usesOfThing(files, 'objects', 'invoice').some(({ file, path }) => file === LINE && path.join('.') === 'fields.pieces.unit_field')).toBe(true)
    expect((valueIn(after(files, rename('objects', 'invoice', 'bill-of-erp')), LINE).fields as Record<string, unknown>).pieces).toEqual({ type: 'integer', unit_field: 'bill_of_erp.state', agents_may: ['show', 'add_up'] })
  })
  const NAMES: [PartName, string][] = [
    ['agents', 'letter-reader'], ['actions', 'book-refund'], ['reads', 'get-invoice'], ['reads', 'get-refund'], ['rules', 'refund-allowed'], ['objects', 'invoice'],
    ['skills', 'refund-letters'], ['workflows', 'refund'], ['connections', 'ledgerly'], ['models', 'main'], ['models', 'reserve'], ['tests', 'small-refund'], ['policies', 'refund'],
  ]
  test.each(NAMES)('of %s "%s": the check finds nothing, nothing has the old one, and back again every file is as before', (part, id) => {
    const renamed = done(edit(refund, rename(part, id, 'a-new-name')))
    expect(findings(renamed.files)).toEqual([])
    expect(usesOfThing(renamed.files, part, id)).toEqual([])
    expect(usesOfThing(renamed.files, part, 'a-new-name')).toHaveLength(usesOfThing(refund, part, id).length)
    const back = after(renamed.files, rename(part, 'a-new-name', id))
    expect([...back.keys()].sort()).toEqual([...refund.keys()].sort())
    for (const file of refund.keys()) expect([file, textIn(back, file)]).toEqual([file, textIn(refund, file)])
  })
  test('each thing of the package with everything', () => {
    const before = findings(everything).sort()
    for (const file of everything.keys()) {
      const { part, id } = partOfPath(file)!
      if (id === undefined) continue
      const to = part === 'templates' ? `a-new-name${id.slice(id.lastIndexOf('.'))}` : 'a-new-name'
      const renamed = after(everything, rename(part, id, to))
      const said = findings(renamed).map((line) => line.replaceAll(to, id)).sort()
      expect([file, said, usesOfThing(renamed, part, id)]).toEqual([file, before, []])
    }
  }, 30_000)
  test('of a template: its bytes and its ending stay, and every step that fills it names the new one', () => {
    const claims = good('supplier-claims')
    const next = after(claims, rename('templates', 'claim.docx', 'letter.docx'))
    expect(next.get('templates/letter.docx')).toEqual(claims.get('templates/claim.docx')!)
    expect([next.has('templates/claim.docx'), usesOfThing(next, 'templates', 'letter.docx').map(({ file }) => file), findings(next)]).toEqual([false, ['workflows/claim-delivery.yaml'], []])
    for (const to of ['claim.xlsx', 'claim', 'Claim.docx', 'week.pptx']) expect(edit(claims, rename('templates', 'claim.docx', to))).toMatchObject({ ok: false })
    expect(edit(claims, { do: 'removeThing', part: 'templates', id: 'week.pptx' })).toMatchObject({ ok: false, problem: { code: 'is_used' } })
  })
  test('goes into the rights, not into their comments, and not into another kind of thing', () => {
    const files = new Map(refund).set('policies/refund.cedar', bytes(`${textIn(refund, 'policies/refund.cedar')}\n// Workflow::"refund" stays\nforbid (principal == Agent::"refund", action, resource) when { context.note == "Workflow::\\"refund\\"" };\n`))
    const lines = difference(textIn(files, 'policies/refund.cedar'), textIn(after(files, rename('workflows', 'refund', 'money-back')), 'policies/refund.cedar'))
    expect(lines.filter((line) => line.startsWith('+') && line.includes('money-back'))).toEqual(['+  principal == Workflow::"money-back",', '+  principal == Workflow::"money-back",'])
    const text = textIn(after(files, rename('workflows', 'refund', 'money-back')), 'policies/refund.cedar')
    expect(text).toEndWith('// Workflow::"refund" stays\nforbid (principal == Agent::"refund", action, resource) when { context.note == "Workflow::\\"refund\\"" };\n')
  })
  test('of a file with comments: they go along, and only the id is another one', () => {
    const next = after(refund, rename('workflows', 'refund', 'money-back'))
    expect(difference(textIn(refund, REFUND), textIn(next, 'workflows/money-back.yaml'))).toEqual(['-id: refund', '+id: money-back'])
    expect(next.has(REFUND)).toBe(false)
  })
  test('of a workflow that starts itself goes into its own steps too', () => {
    expect(textIn(after(everything, rename('workflows', 'everything', 'all-of-it')), 'workflows/all-of-it.yaml')).toContain('workflow: all-of-it')
  })
  test('of a connection keeps its place, its comments and what it holds at the start of a test', () => {
    const files = new Map(refund).set('connections.yaml', bytes('connections:\n  # The books\n  ledgerly:   # since 2020\n    kind: http\n    access: itself\n  shop: { kind: http, access: itself } # the shop\n'))
    const next = after(files, rename('connections', 'ledgerly', 'books'), rename('connections', 'shop', 'store'))
    expect(textIn(next, 'connections.yaml')).toBe('connections:\n  # The books\n  books:   # since 2020\n    kind: http\n    access: itself\n  store: { kind: http, access: itself } # the shop\n')
    const test = 'tests/small-refund.yaml'
    expect(difference(textIn(files, test), textIn(next, test)).filter((line) => line.startsWith('+') && !line.includes('books')).filter((line) => !textIn(files, test).split('\n').includes(line.slice(1)))).toEqual([])
    expect(Object.keys(valueIn(next, test).start as object)).toEqual(['books'])
  })
  test('the account that another workflow works with stands under the new name of the connection too, and the word for it stays', () => {
    expect(usesOfThing(everything, 'connections', 'finance').filter(({ file }) => file === 'workflows/everything.yaml').map(({ path, step }) => [path.at(-2), step?.id])).toContainEqual(['connections', 'more'])
    const before = textIn(everything, 'workflows/everything.yaml')
    const next = after(everything, rename('connections', 'finance', 'books'))
    expect(difference(before, textIn(next, 'workflows/everything.yaml')).filter((line) => line.startsWith('+') && line.includes('id: more')).join()).toContain('connections: { books: second }')
  })
  test('through the field "id" is the same', () => {
    const [byField, byName] = [after(refund, { do: 'setField', file: 'agents/letter-reader.yaml', path: ['id'], value: 'reader' }), after(refund, rename('agents', 'letter-reader', 'reader'))]
    expect([...byField].map(([file]) => [file, textIn(byField, file)])).toEqual([...byName].map(([file]) => [file, textIn(byName, file)]))
    expect(after(refund, { do: 'setField', file: 'skills/refund-letters/SKILL.md', path: ['name'], value: 'letters' }).has('skills/letters/SKILL.md')).toBe(true)
  })
  test('is refused when it is taken, none, or of something that is gone, and the same one changes nothing', () => {
    const code = (command: Command) => refused(edit(refund, command)).code
    expect([code(rename('reads', 'get-invoice', 'get-refund')), code(rename('reads', 'get-invoice', 'Get it')), code(rename('reads', 'gone', 'x')), code(rename('models', 'main', 'reserve'))]).toEqual(['id_taken', 'bad_id', 'not_there', 'id_taken'])
    expect([...done(edit(refund, rename('reads', 'get-invoice', 'get-invoice'))).change]).toEqual([])
  })
})

describe('taking a thing away', () => {
  test('that others use: it says who, and does it when the person says so', () => {
    const problem = refused(edit(refund, { do: 'removeThing', part: 'reads', id: 'get-invoice' }))
    expect(problem).toMatchObject({ code: 'is_used', message: expect.stringContaining('The read "get-invoice" is used in ') })
    expect(new Set(problem.places!.map(({ file }) => file))).toEqual(new Set(usesOfThing(refund, 'reads', 'get-invoice').map(({ file }) => file)))
    expect(problem.places).toContainEqual({ file: REFUND, path: ['steps', 1, 'read'], uses: 'get-invoice', step: { id: 'invoice', title: 'Look at the invoice' } })
    const gone = after(refund, { do: 'removeThing', part: 'reads', id: 'get-invoice', anyway: true })
    expect([...refund.keys()].filter((file) => !gone.has(file))).toEqual(['ontology/reads/get-invoice.yaml'])
    expect(findings(gone).length).toBeGreaterThan(0)
  })
  test('that nobody uses, and one entry of a file', () => {
    expect(after(refund, { do: 'removeThing', part: 'tests', id: 'small-refund' }).has('tests/small-refund.yaml')).toBe(false)
    expect(difference(textIn(refund, 'models.yaml'), textIn(after(refund, { do: 'removeThing', part: 'models', id: 'reserve', anyway: true }), 'models.yaml'))).toEqual(['-  reserve:', '-    description: Used when the main model cannot be reached.'])
    expect(refused(edit(refund, { do: 'removeThing', part: 'models', id: 'reserve' })).places).toEqual([{ file: 'models.yaml', path: ['models', 'main', 'reserve'], uses: 'reserve' }])
    expect(refused(edit(refund, { do: 'removeThing', part: 'agents', id: 'gone' })).code).toBe('not_there')
  })
})

test('files that are half-written or broken stay as they are, and stop nothing', () => {
  const files: PackageFiles = new Map(refund).set('agents/half.yaml', bytes('id: half\ntools: get-invoice\nskills:\n')).set('workflows/broken.yaml', bytes('id: [\n')).set('workflows/half.yaml', bytes('id: half\nsteps:\n  - read: get-invoice\n  - 5\n'))
  const next = after(files, rename('reads', 'get-invoice', 'look-up'))
  for (const file of ['agents/half.yaml', 'workflows/broken.yaml']) expect(textIn(next, file)).toBe(textIn(files, file))
  expect(textIn(next, REFUND)).toContain('    read: look-up\n')
  const broken = new Map(refund).set('connections.yaml', bytes('connections: [\n')).set('agents/letter-reader.yaml', bytes('id: [\n'))
  expect(refused(edit(broken, { do: 'addThing', part: 'connections', id: 'x', value: {} }))).toMatchObject({ code: 'unreadable', message: expect.stringContaining('It is not written over.') })
  expect(refused(edit(broken, rename('agents', 'letter-reader', 'x'))).code).toBe('unreadable')
  // A file that says nothing is one that nobody can read, as in the check
  expect(refused(edit(new Map(refund).set('connections.yaml', bytes('# none yet\n')), { do: 'addThing', part: 'connections', id: 'x', value: { kind: 'http' } })).code).toBe('unreadable')
})
