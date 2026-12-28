/** Documents and presentations from a template at the made-up Google: every place is filled, or there is no file at all. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { EDDIE, googleWorld, MIA } from './google-world.ts'

const w = googleWorld()
const template = async (text: string, more: JsonObject = {}): Promise<string> => (await w.tell('file', { in: 'mia', name: 'Offer', type: 'document', text, ...more })).id
const fill = (of: string, values: Record<string, string>, more: JsonObject = {}): JsonObject => ({ template: of, name: 'Offer for Kim', values: Object.entries(values).map(([place, value]) => ({ place, value })), ...more })
const textOf = async (file: string): Promise<string> => {
  const { body } = await w.google.call(await w.google.asService(MIA, 'drive'), 'GET', `docs.googleapis.com/v1/documents/${file}?includeTabsContent=true`)
  const texts: string[] = []
  JSON.stringify(body, (name, value) => {
    if (name === 'content' && typeof value === 'string') texts.push(value)
    return value
  })
  return texts.join('')
}
const named = async (name: string): Promise<any[]> => (await w.google.call(await w.google.asService(MIA, 'drive'), 'GET', `www.googleapis.com/drive/v3/files?corpora=allDrives&includeItemsFromAllDrives=true&supportsAllDrives=true&fields=files(id,name,parents,trashed)&q=${encodeURIComponent(`name = '${name}'`)}`)).body.files

describe('a document', () => {
  test('has every place filled, also in a table, with blanks inside, in parts of bold letters and behind an emoji', async () => {
    const of = await template('# Offer {{number}}\n\n🎉 Dear {{ customer }}, dear {{customer}}\n\nIt costs {{amo**unt**}}.\n\n| Part | Price |\n|---|---|\n| Ink | {{price of ink}} |')
    expect((await w.out('find-places', { template: of })).map((one: any) => one.place).sort()).toEqual(['amount', 'customer', 'number', 'price of ink'])
    const { file, link, name } = await w.out('fill-template', fill(of, { number: 'A-1 & <b>', customer: 'Kim "K" $& \\1', amount: '1.250,00 €', 'price of ink': '7' }))
    const text = await textOf(file)
    expect([name, link]).toEqual(['Offer for Kim', `https://docs.google.com/document/d/${file}/edit`])
    for (const one of ['Offer A-1 & <b>', '🎉 Dear Kim "K" $& \\1, dear Kim "K" $& \\1', 'It costs 1.250,00 €', '7']) expect(text).toContain(one)
    expect(text).not.toContain('{{')
    // the template stays a template
    expect(await textOf(of)).toContain('{{number}}')
  })
  test('is not made when a value is missing, too many, twice, or holds a place itself', async () => {
    const of = await template('Dear {{customer}}, it costs {{amount}}.')
    for (const [values, says] of [
      [{ customer: 'Kim' }, 'has places without a value: "amount"'], [{ customer: 'Kim', amount: '1', Customer: 'x' }, 'has no such place: "Customer". It has "customer", "amount".'], [{ customer: '{{amount}}', amount: '1' }, 'holds a place in double braces itself'],
      [{ customer: 'Kim', '{{ customer }}': 'Vera', amount: '1' }, '"customer" has two values.'],
    ] as Array<[Record<string, string>, string]>) expect(await w.ask('fill-template', fill(of, values))).toMatchObject({ kind: 'not_sent', message: expect.stringContaining(says) })
    expect(await w.ask('fill-template', fill(of, { customer: 'Kim', amount: '1' }, { name: ' ' }))).toMatchObject({ kind: 'not_sent' })
    expect(await named('Offer for Kim')).toEqual([])
  })
  test('goes into a folder, and not beside another one of its name', async () => {
    const { id: folder } = await w.tell('file', { in: 'mia', name: 'Offers', type: 'folder' })
    const of = await template('Dear {{customer}}')
    const { output } = await w.done('fill-template', fill(of, { customer: 'Kim' }, { folder }))
    expect((await named('Offer for Kim'))[0]).toMatchObject({ id: (output as any).file, parents: [folder] })
    expect(await w.ask('fill-template', fill(of, { customer: 'Kim' }, { folder }))).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('has something with the name') })
    expect((await w.done('fill-template', fill(of, { customer: 'Vera' }, { folder, sameName: 'keep_both' }))).output).toMatchObject({ name: 'Offer for Kim' })
    await w.done('trash-file', { file: (output as any).file })
    expect((await named('Offer for Kim')).map((one) => one.trashed).sort()).toEqual([false, true])
  })
  test.each(['document', 'presentation'])('of the kind %s is there once and filled after a broken line, wherever it broke', async (type) => {
    const runs = await w.broken('fill-template', async () => fill(await template('Dear {{customer}}\n\nBye {{customer}}', { type }), { customer: 'Kim' }), async (output, where) => {
      expect([where, (await named('Offer for Kim')).map((one) => one.id)]).toEqual([where, [output.file]])
      expect((await w.out('find-places', { template: output.file })).length).toBe(0)
    })
    expect(runs).toBeGreaterThanOrEqual(10)
  }, 120_000)
})

test('a presentation has every place filled', async () => {
  const of = await template('# {{title}}\n\nFor {{customer}}', { type: 'presentation' })
  expect((await w.out('find-places', { template: of })).map((one: any) => one.place).sort()).toEqual(['customer', 'title'])
  const { file, link } = await w.out('fill-template', fill(of, { title: 'Plan', customer: 'Kim' }))
  expect(link).toBe(`https://docs.google.com/presentation/d/${file}/edit`)
  expect(await w.out('find-places', { template: file })).toEqual([])
  expect((await w.out('find-files', { words: 'Plan' })).map((one: any) => one.file)).toContain(file)
})
test('a file of Word, a sheet, and a template of somebody else are none, and a shortcut to one is', async () => {
  for (const [name, more] of [['Offer.docx', { text: 'x' }], ['Numbers', { type: 'spreadsheet' }]] as Array<[string, JsonObject]>) {
    const { id } = await w.tell('file', { in: 'mia', name, ...more })
    expect(await w.ask('fill-template', fill(id, {}))).toMatchObject({ kind: 'not_sent', message: expect.stringContaining('is no document and no presentation of Google') })
    expect(await w.ask('find-places', { template: id })).toMatchObject({ kind: 'refused' })
  }
  expect((await w.ask('fill-template', fill(await template('{{a}}', { in: 'eddie' }), { a: 'b' }))).kind).toBe('not_sent')
  const { id } = await w.tell('file', { in: 'mia', name: 'Short', leads_to: await template('Dear {{customer}}') })
  expect(await w.out('find-places', { template: id })).toEqual([{ place: 'customer' }])
  expect(await textOf((await w.out('fill-template', fill(id, { customer: 'Kim' }))).file)).toContain('Dear Kim')
})
test('the normal way: a free hour for three people, the meeting, and its agenda', async () => {
  const of = await template('# {{title}}\n\nWhen: {{when}}\n\nWho: {{who}}')
  await w.tell('event', { person: 'eddie', summary: 'Customer', start: '2027-03-23T09:00:00', end: '2027-03-23T11:00:00', zone: 'Europe/Berlin' })
  const people = [MIA, EDDIE, 'admin@acme.test']
  const [free] = await w.out('find-free-times', { people, minutes: 60, zone: 'Europe/Berlin', from: '2027-03-23T00:00:00+01:00', until: '2027-03-24T00:00:00+01:00', dayFrom: '09:00', dayUntil: '17:00' })
  expect(free.from).toBe('2027-03-23T11:00:00+01:00')
  const agenda = await w.out('fill-template', fill(of, { title: 'Planning', when: free.from, who: people.join(', ') }, { name: 'Agenda' }))
  const event = await w.out('make-event', { title: 'Planning', from: free.from, until: '2027-03-23T12:00:00+01:00', guests: people.slice(1), text: agenda.link })
  expect([event.guests.length, event.text, await textOf(agenda.file)]).toEqual([2, agenda.link, expect.stringContaining('Who: member@acme.test, editor@acme.test, admin@acme.test')])
})
