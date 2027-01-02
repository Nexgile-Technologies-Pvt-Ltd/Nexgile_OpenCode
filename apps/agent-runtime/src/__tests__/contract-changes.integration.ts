/**
 * The scenario of FIL-5 in the real program: the last contract comes out of SharePoint with the account of a person, an agent compares it with the new
 * one, and the comparison goes into a folder there and to a ticket in ServiceNow. The new contract goes to the archive over SFTP.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { sha256 } from '@nexgile/agent-runtime/store'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { lookAtApproval } from '../inbox/cards/approval.ts'
import { CardWriter } from '../inbox/cards/values.ts'
import { call } from './callers.ts'
import { AREA, ChangesDesk, HIDDEN, SITE } from './changes-desk.ts'
import { everyRow } from './killed-letters.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(90_000)

const paper = (...lines: string[]): Uint8Array => pdfFile([{ lines }])
let desk: ChangesDesk
beforeAll(async () => {
  desk = await ChangesDesk.open({ tickets: 12 })
  expect(await desk.activate()).toBeNull()
  await desk.connect(desk.mia, 'mia')
  await desk.connect(desk.victor, 'victor')
})
afterAll(() => desk?.close())
beforeEach(() => {
  desk.asked.length = 0
  desk.onTheWay = (_, send) => send()
})

const sent = async (runId: string) => (await desk.events(runId)).filter(({ type }) => type === 'file.sent')
const supplierWith = async (supplier: string, last = paper(`${supplier} delivers for 10 EUR.`)): Promise<Uint8Array> => {
  await desk.put(`Contracts/${supplier}/Contract.pdf`, last)
  return last
}

test('the last contract is fetched, compared, and what was found stands in the folder and at the ticket', async () => {
  const last = await supplierWith('Nordwind')
  const mine = paper('Nordwind delivers for 12 EUR.')
  const runId = await desk.begin('Nordwind', mine)
  const run = await desk.toTheEnd(runId)
  expect([run.state, await desk.whyFailed(runId)]).toEqual(['done', ''])
  // the digest on both sides, of all four ways
  const events = await desk.events(runId)
  expect(events.filter(({ type }) => type === 'file.came')).toMatchObject([{ connection: 'contracts', name: 'Contract.pdf', digest: sha256(last), size: last.length }])
  const written = events.find(({ type }) => type === 'file.written')
  const there = desk.inSharePoint().get('Comparisons Nordwind/Comparison Nordwind.docx')!
  expect([there.sha256, there.by]).toEqual([written.digest, 'mia'])
  expect(desk.atTicket()).toMatchObject([{ name: 'Comparison Nordwind.docx', sha256: written.digest }])
  expect(sha256(desk.inArchive('Nordwind.pdf')!)).toBe(sha256(mine))
  expect((await sent(runId)).map(({ connection, name, digest }) => [connection, name, digest])).toEqual([['contracts', 'Comparison Nordwind.docx', written.digest], ['tickets', 'Comparison Nordwind.docx', written.digest], ['archive', 'New contract.pdf', sha256(mine)]])
  // where they are now, for the people of the case
  expect(events.filter(({ type }) => type === 'file.placed')).toMatchObject([
    { connection: 'contracts', kind: 'sharepoint', file: written.file, folder: 'Comparisons Nordwind', table: null, record: null, name: 'Comparison Nordwind.docx', address: `${SITE}/Contracts/Comparisons%20Nordwind/Comparison%20Nordwind.docx`, isNew: true },
    { connection: 'tickets', kind: 'servicenow', file: written.file, folder: null, table: 'incident', record: 'INC0010001', name: 'Comparison Nordwind.docx', address: expect.stringContaining('/incident.do?sys_id='), isNew: true },
    { connection: 'archive', kind: 'sftp', folder: '/', table: null, record: null, name: 'Nordwind.pdf', there: 'Nordwind.pdf', address: null, isNew: true },
  ])
  // the last contract is as it was
  expect(desk.inSharePoint().get('Contracts/Nordwind/Contract.pdf')!.sha256).toBe(sha256(last))
  // nobody of another area gets the run or a file of it
  for (const path of [`/runs/${runId}`, `/files/${written.file}/content`]) expect((await call(desk.program, desk.sven, 'GET', `${AREA}${path}`)).status).toBe(404)
})

test('whoever may read there and not write gets the contract, and nothing is left anywhere', async () => {
  await supplierWith('Eastwind')
  const runId = await desk.begin('Eastwind', paper('Eastwind delivers for 12 EUR.'), { by: desk.victor, ticket: 'INC0010002' })
  const run = await desk.toTheEnd(runId)
  expect(run.state).toBe('failed')
  expect(await desk.whyFailed(runId, desk.victor)).toMatch(/^not_allowed: The account of the connection may not do this in the system "contracts" \(HTTP 403\)/)
  expect([...desk.inSharePoint().keys()].filter((path) => path.includes('Comparison Eastwind'))).toEqual([])
  expect(desk.atTicket().filter(({ name }) => name.includes('Eastwind'))).toEqual([])
  expect(desk.inArchive('Eastwind.pdf')).toBeNull()
})

test('the archive says no at the end: what was put into the folder and beside the ticket is taken away again, and the record says both', async () => {
  await supplierWith('Northwind')
  desk.sftp.fault('OPEN', 'no_right')
  const runId = await desk.begin('Northwind', paper('Northwind delivers.'), { ticket: 'INC0010005' })
  expect((await desk.toTheEnd(runId)).state).toBe('failed')
  expect([...desk.inSharePoint().keys()].filter((path) => path.includes('Comparison Northwind'))).toEqual([])
  expect(desk.atTicket().filter(({ name }) => name.includes('Northwind'))).toEqual([])
  const events = await desk.events(runId)
  const [placed, gone] = ['file.placed', 'file.taken_away'].map((which) => events.filter(({ type }) => type === which).map(({ connection, there }) => `${connection} ${there}`).sort())
  expect(placed).toHaveLength(2)
  expect(gone).toEqual(placed!)
})

test('what a colleague has written into the comparison meanwhile is not taken away with it, and the record says why it stays', async () => {
  await supplierWith('Eastsea')
  desk.sftp.fault('OPEN', 'no_right')
  const runId = await desk.begin('Eastsea', paper('Eastsea delivers.'), { ticket: 'INC0010007' })
  const path = 'Comparisons Eastsea/Comparison Eastsea.docx'
  // it is in the folder while the ticket waits for a yes
  const run = await desk.toTheEnd(runId, async () => void (await desk.put(path, paper('With the notes of Olivia.'))))
  expect(run.state).toBe('failed')
  expect(desk.inSharePoint().get(path)).toMatchObject({ sha256: sha256(paper('With the notes of Olivia.')), by: 'olivia' })
  // beside the ticket nobody has changed it
  expect(desk.atTicket().filter(({ name }) => name.includes('Eastsea'))).toEqual([])
  expect(await desk.whyFailed(runId)).toContain('data_changed: The file "Comparison Eastsea.docx" of the system "contracts" has changed since this run put it there. It was not taken away.')
})

test('a name that is there already, and one with signs that the systems do not take', async () => {
  const supplier = 'Grüße & Söhne: 100% #1'
  // the folder of a supplier has no colon in SharePoint, so somebody has put it there with another sign
  await desk.put('Contracts/Westwind/Contract.pdf', paper('Westwind delivers.'))
  await desk.put('Comparisons Westwind/Comparison Westwind.docx', new TextEncoder().encode('from last year'))
  const second = await desk.begin('Westwind', paper('Westwind delivers more.'), { ticket: 'INC0010003' })
  expect((await desk.toTheEnd(second)).state).toBe('done')
  const names = [...desk.inSharePoint()].filter(([path]) => path.startsWith('Comparisons Westwind/')).map(([path]) => path)
  expect(names).toEqual(['Comparisons Westwind/Comparison Westwind.docx', expect.stringMatching(/^Comparisons Westwind\/Comparison Westwind.+\.docx$/)])
  expect(desk.inSharePoint().get(names[0]!)!.sha256).toBe(sha256(new TextEncoder().encode('from last year')))

  // the folder of this supplier has no colon in SharePoint, so somebody has put another sign there
  await desk.put('Contracts/Grüße & Söhne_ 100% #1/Contract.pdf', paper('They deliver.'))
  const odd = await desk.begin(supplier, paper('They deliver more.'), { ticket: 'INC0010004', folder: 'Odd: 100% #1' })
  expect((await desk.toTheEnd(odd)).state).toBe('done')
  expect([...desk.inSharePoint().keys()].filter((path) => path.startsWith('Odd'))).toEqual(['Odd_ 100% #1/Comparison Grüße & Söhne- 100% #1.docx'])
  expect(desk.atTicket().map(({ name }) => name)).toContain('Comparison Grüße & Söhne: 100% #1.docx')
  expect(desk.inArchive('Grüße & Söhne: 100% #1.pdf')).not.toBeNull()
})

test('a contract with something in it that the area hides waits for an operator, who reads which file it is and what was found', async () => {
  await supplierWith('Southwind')
  const mine = paper('Southwind delivers.', 'Pay to DE89 3704 0044 0532 0130 00.')
  const runId = await desk.begin('Southwind', mine, { ticket: 'INC0010006' })
  const seen: any[] = []
  const cards: string[][] = []
  const run = await desk.toTheEnd(runId, async (approval) => {
    seen.push(approval)
    if (approval.askedBy !== 'content-check') return
    // a card in a chat program says it too, in the language of who is asked
    for (const language of ['en', 'de'] as const) {
      const card = await lookAtApproval(desk.program.runtime, { areaId: 'finance', channel: 'teams', personId: desk.olga.id, about: 'approval', id: approval.id, language, onlyName: false }, new CardWriter(language, 'Europe/Berlin', new Date()), { approvals: 'all', alsoForGood: true, questions: true, tellsWhatWaits: true }, false)
      cards.push(card.kind === 'open' ? card.card.notes : [card.kind])
    }
  })
  expect(run.state).toBe('done')
  const asked = seen.find(({ askedBy }) => askedBy === 'content-check')
  expect(asked).toMatchObject({ action: 'hand-to-archive', role: 'operator', inFiles: [{ name: 'New contract.pdf', found: [{ kind: 'iban', by: null, count: 1 }], isUnread: false }] })
  expect(cards[0]).toContain('In the file "New contract.pdf" stands something that the rules of this area hide or ask about. A file goes out as it is, with that in it.')
  expect(cards[1]).toContain('In der Datei „New contract.pdf“ steht etwas, das die Regeln dieses Bereichs verbergen oder nach dem sie fragen. Eine Datei geht hinaus, wie sie ist, samt dem.')
  expect(withoutIds([asked, cards])).not.toContain('3704')
  expect(sha256(desk.inArchive('Southwind.pdf')!)).toBe(sha256(mine))
})

test('no password and no token stands in an answer, in the log or in a table', async () => {
  const texts = [['the log', JSON.stringify(desk.t.lines)]]
  for await (const { table, text } of everyRow(desk.t.owner)) texts.push([`the table ${table}`, text])
  for (const secret of [...Object.values(HIDDEN), '3704 0044']) expect(texts.filter(([, text]) => text!.includes(secret)).map(([where]) => where)).toEqual([])
})
