/** Finds that are entries by their own id, such as the files of a map (USE-9). */
import { expect, test } from 'bun:test'
import { contentText, EMPTY_MAP, mergeByName, proposedContent, removeEntry, takeProposal, textDigest, turnDown, type BusinessMap, type Find, type MapEntry } from '../index.ts'
import { approved, AT, content, draft, FINDER, LATER, LENA, table, TOM } from './helpers.ts'

const find = (id: string, more: Record<string, unknown> = {}): Find => ({ kind: 'object', content: content(id, more) })
const join = (entries: MapEntry[], ...finds: Find[]) => mergeByName({ ...EMPTY_MAP, entries }, finds, FINDER, LATER)
const only = ({ entries }: BusinessMap) => { expect(entries).toHaveLength(1); return entries[0]! }

test('a find is the entry of its id, also when its source is that of another one', async () => {
  const { map, report } = await join([draft('invoice'), draft('order')], find('order', { source: table('public.invoice'), title: 'Orders' }), find('parcel', { source: table('public.invoice') }))
  expect([report.updated, report.added, report.unchanged, report.placed]).toEqual([['object/order'], ['object/parcel'], [], ['object/order', 'object/parcel']])
  expect(map.entries.map(({ content: { id, title } }) => [id, title])).toEqual([['invoice', 'invoice'], ['order', 'Orders'], ['parcel', 'parcel']])
})

test('what it says already stays as it is: what is written, and what counts while somebody writes on', async () => {
  const counts = await approved(draft('invoice', { title: 'Invoices' }))
  expect((await join([counts], find('invoice', { title: 'Invoices' }))).report.unchanged).toEqual(['object/invoice'])
  const writing: MapEntry = { ...draft('invoice', { title: 'Bills' }), writtenBy: TOM, inUse: { content: counts.content, approved: counts.approved! } } as MapEntry
  for (const title of ['Bills', 'Invoices']) { const { map, report } = await join([writing], find('invoice', { title })); expect([report.unchanged, only(map)]).toEqual([['object/invoice'], writing]) }
})

test('what a person approved stays, and the other content waits beside it as a whole, once', async () => {
  const counts = await approved(draft('invoice', { description: 'With tax.', fields: { no: { type: 'integer' } } }))
  const first = await join([counts], find('invoice', { title: 'Bills' }))
  const entry = only(first.map)
  expect([first.report.proposed, entry.content, entry.proposals]).toEqual([['object/invoice'], counts.content, [{ content: content('invoice', { title: 'Bills' }), digest: await textDigest(contentText(content('invoice', { title: 'Bills' }))), at: LATER, whole: true }]])
  expect((await join([entry], find('invoice', { title: 'Bills' }))).report).toMatchObject({ unchanged: ['object/invoice'], proposed: [] })
  // what the file does not say any more is gone when somebody takes it: the description, and the fields
  const proposal = entry.proposals![0]!
  expect(proposedContent(proposal, counts.content)).toEqual(content('invoice', { title: 'Bills' }))
  expect(takeProposal(entry, proposal.digest, LENA, LATER)!.content).toEqual(content('invoice', { title: 'Bills' }))
  // a find of another program says a part, and what only people say stays
  const { owner: _owner, ...part } = proposal.content
  expect([proposedContent({ content: part }, counts.content).owner, proposedContent({ content: part, whole: true }, counts.content).owner]).toEqual([counts.content.owner, undefined])
})

test('what somebody took out stays out', async () => {
  const gone = removeEntry({ ...EMPTY_MAP, entries: [draft('invoice')] }, 'object', 'invoice', TOM, AT)
  if (!gone.ok) throw new Error(gone.message)
  const { map, report } = await mergeByName(gone.map, [find('invoice')], FINDER, LATER)
  expect([map.entries, report.stayRemoved, report.placed]).toEqual([[], ['object/invoice'], [null]])
})

test('a whole one that is turned down is remembered, the last twenty of them', async () => {
  let entry = await approved(draft('invoice'))
  for (let n = 0; n < 22; n++) {
    entry = only((await join([entry], find('invoice', { title: `Title ${n}` }))).map)
    entry = turnDown(entry, entry.proposals![0]!.digest)
  }
  expect([entry.proposals ?? [], entry.turnedDown?.length]).toEqual([[], 20])
  expect(entry.turnedDown!.at(-1)).toBe(await textDigest(contentText(content('invoice', { title: 'Title 21' }))))
  // a find of another program can always come again with more
  const part = { ...entry, proposals: [{ content: content('invoice', { title: 'x' }), digest: 'sha256:x', at: AT }] }
  expect(turnDown(part, 'sha256:x').turnedDown).toEqual(entry.turnedDown!)
})

test('a find without an id is a mistake of the program', async () => {
  await expect(join([], { kind: 'object', content: { ...content('a'), id: undefined } as never })).rejects.toThrow('has an id')
})
