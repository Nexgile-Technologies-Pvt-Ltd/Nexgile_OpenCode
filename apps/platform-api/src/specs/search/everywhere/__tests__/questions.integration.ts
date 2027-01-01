/**
 * EAS-5: 60 made-up questions, as people type them, over the pages, files, messages, items and names of one made-up product (invoices that
 * people approve, and a shop that takes vouchers). The right hit is among the first three for at least 55. The questions were written before
 * the first run, and none was taken out because it failed.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { indexThread, indexWorkItem } from '../../indexer.ts'
import { idOf, newId, searchWorld, type Made, type SearchWorld } from './world.ts'

setDefaultTimeout(120_000)

let s: SearchWorld
let p: Made
/** The id of each thing by the name that the questions use. */
const ids = new Map<string, string>()

const PAGES: Record<string, { title: string; rules: Array<[string, string[]]> }> = {
  requirements: {
    title: 'Invoices',
    rules: [
      ['Approve an invoice', ['WHEN an approver opens an invoice THE SYSTEM SHALL show who approved it before.', 'WHILE an approver is away THE SYSTEM SHALL ask their deputy and show both names.', 'IF the amount is above 5,000 euros THEN THE SYSTEM SHALL ask for a second approval.']],
      ['Reject an invoice', ['WHEN an approver rejects an invoice THE SYSTEM SHALL ask for a reason of at least ten characters.', 'WHEN an invoice was rejected THE SYSTEM SHALL tell the person who entered it by email.']],
      ['Find a double invoice', ['WHEN a supplier sends the same invoice number twice THE SYSTEM SHALL mark the second one as a duplicate.', 'THE SYSTEM SHALL compare the invoice number, the supplier and the total.']],
      ['Vouchers', ['WHEN a voucher is one year old THE SYSTEM SHALL end it.', 'WHEN a customer pays with a voucher THE SYSTEM SHALL keep what is left of it.', 'IF a voucher ended less than thirty days ago THEN THE SYSTEM SHALL let a member of the service desk renew it.']],
      ['Export for the tax adviser', ['WHEN a month is closed THE SYSTEM SHALL offer its bookings as a CSV file.', 'THE SYSTEM SHALL write amounts with a comma for customers in Germany.']],
      ['Sign in', ['WHEN somebody enters a wrong password five times THE SYSTEM SHALL lock the account for fifteen minutes.', 'THE SYSTEM SHALL end a session after eight hours without activity.']],
    ],
  },
}
const DESIGN = `# Design: Invoices

## Overview

The rules service decides who may approve. It looks up the deputy in the company directory once a day and keeps the answer.

## Architecture

Invoices arrive by email and are read by a text recognition service. A queue holds them until the rules service has an answer.

## Data Models

The table \`invoice_approvals\` holds one row for each approval: the person, for whom they stood in, and the moment.

## Error Handling

When the directory does not answer within three seconds, the rules service uses the deputies of yesterday and writes a warning.
`
const FILES: Record<string, Array<{ path: string[]; text: string }>> = {
  'Handbook of accounts payable.pdf': [
    { path: ['Approvals', 'Limits'], text: 'Team leads approve up to 5,000 euros, heads of department up to 50,000 euros. Above that, the board signs.' },
    { path: ['Approvals', 'Deputies'], text: 'Everybody who approves names a deputy in the directory. A deputy may approve up to the limit of the person they stand in for.' },
    { path: ['Payment terms'], text: 'Suppliers are paid thirty days after the invoice arrives. With a discount of two percent we pay within ten days.' },
    { path: ['Archive'], text: 'Paper invoices are kept for ten years in the cellar of the main office, then they are shredded.' },
  ],
  'Shop handbook.docx': [
    { path: ['Vouchers'], text: 'A voucher ends one year after the day it was sold. The day stands on its back.' },
    { path: ['Returns'], text: 'Customers bring goods back within thirty days with the receipt. Underwear and food are not taken back.' },
    { path: ['Opening hours'], text: 'The shop in Graz opens at nine, the one in Linz at ten. On Christmas Eve both close at one.' },
  ],
  'Meeting 10 December.mp3': [{ path: [], text: 'Jonas: and when she is on holiday? Petra: then her deputy approves, but both names have to stand there. Jonas: and the auditors? Petra: they want to see the moment too.' }],
  'Price list 2026.xlsx': [{ path: ['Services'], text: 'Express delivery | 9.90 | next working day before noon. Gift wrapping | 3.50 | paper or cloth.' }],
  'Audit report.pdf': [
    { path: ['Findings', 'Segregation of duties'], text: 'In four cases the person who entered an invoice also approved it. The product must prevent this.' },
    { path: ['Findings', 'Master data'], text: 'Bank details of suppliers were changed without a second pair of eyes.' },
  ],
  'Datenschutz.md': [{ path: ['Aufbewahrung'], text: 'Rechnungen werden zehn Jahre aufbewahrt, Bewerbungen nur sechs Monate. Danach löscht das System sie.' }],
}
const MESSAGES: Record<string, [title: string, body: string]> = {
  'nobody could approve': ['Nobody could approve in August', 'My boss was away for three weeks and no deputy was set, so the invoice waited and the supplier called every day.'],
  'voucher gone': ['Voucher gone', 'I got this for my birthday last year and at the till they said that it had expired. Nobody told me about that.'],
  'dark mode': ['Too bright at night', 'Please give us a dark mode, I check invoices on the train and everybody looks at me.'],
  'csv comma': ['Export is broken in Excel', 'All amounts of the export stand in one column, because Excel here wants a semicolon and not a comma.'],
  'phone': ['Buttons too small', 'On my phone I always press reject instead of approve. The buttons are next to each other.'],
  'graz': ['Parcel to Graz', 'My parcel stood in front of the closed shop in Graz for two days.'],
  'wish': ['Several at once', 'I approve forty invoices each Monday, one after the other. Let me tick them all and press once.'],
}
const ITEMS: Record<string, [type: string, title: string, body: string]> = {
  'item second approval': ['feature', 'Ask for a second approval above the limit', 'The amount comes from the settings of the organisation.'],
  'item flaky': ['bug', 'Queue stops after an empty email', 'An email without an attachment makes the worker fail, and the queue stands still until it is restarted.'],
  'item keyboard': ['feature', 'Keyboard shortcuts in the list of invoices', 'J and K move, A approves.'],
  'item certificate': ['chore', 'Renew the certificate of the mail server', 'It ends in March.'],
}

/** What is typed, and what counts as right. */
const QUESTIONS: ReadonlyArray<readonly [question: string, ...right: string[]]> = [
  ['deputy approves invoice', 'requirements', 'Handbook of accounts payable.pdf', 'Meeting 10 December.mp3', 'nobody could approve'],
  ['where did we say that a voucher ends after a year', 'requirements', 'Shop handbook.docx'],
  ['voucher expired', 'voucher gone'],
  ['both names', 'requirements', 'Meeting 10 December.mp3'],
  ['second approval', 'requirements', 'item second approval'],
  ['5,000 euros', 'requirements', 'Handbook of accounts payable.pdf'],
  ['5000 euros', 'requirements', 'Handbook of accounts payable.pdf'],
  ['who signs above 50,000', 'Handbook of accounts payable.pdf'],
  ['the board signs', 'Handbook of accounts payable.pdf'],
  ['when are suppliers paid', 'Handbook of accounts payable.pdf'],
  ['payment terms', 'Handbook of accounts payable.pdf'],
  ['discount two percent', 'Handbook of accounts payable.pdf'],
  ['paper invoices cellar', 'Handbook of accounts payable.pdf'],
  ['how long are invoices kept', 'Handbook of accounts payable.pdf'],
  ['return goods without receipt', 'Shop handbook.docx'],
  ['opening hours Linz', 'Shop handbook.docx'],
  ['christmas eve', 'Shop handbook.docx'],
  ['express delivery price', 'Price list 2026.xlsx'],
  ['gift wrapping', 'Price list 2026.xlsx'],
  ['price list', 'Price list 2026.xlsx'],
  ['auditors want to see the moment', 'Meeting 10 December.mp3'],
  ['on holiday', 'Meeting 10 December.mp3'],
  ['meeting december', 'Meeting 10 December.mp3'],
  ['entered an invoice also approved it', 'Audit report.pdf'],
  ['segregation of duties', 'Audit report.pdf'],
  ['bank details changed', 'Audit report.pdf'],
  ['audit report', 'Audit report.pdf'],
  ['Rechnungen aufbewahren', 'Datenschutz.md'],
  ['Bewerbung', 'Datenschutz.md'],
  ['loescht', 'Datenschutz.md'],
  ['dark mode', 'dark mode'],
  ['excel semicolon', 'csv comma'],
  ['amounts in one column', 'csv comma'],
  ['press reject instead of approve', 'phone'],
  ['buttons too small', 'phone'],
  ['parcel graz', 'graz'],
  ['approve several invoices at once', 'wish'],
  ['forty invoices monday', 'wish'],
  ['FB-1', 'nobody could approve'],
  ['fb 3', 'dark mode'],
  ['wrong password', 'requirements'],
  ['account locked', 'requirements'],
  ['session eight hours', 'requirements'],
  ['duplicate invoice number', 'requirements'],
  ['same invoice twice', 'requirements'],
  ['reason for rejecting', 'requirements'],
  ['csv file month closed', 'requirements'],
  ['renew a voucher', 'requirements'],
  ['company directory', 'design'],
  ['invoice_approvals', 'design'],
  ['text recognition', 'design'],
  ['directory does not answer', 'design'],
  ['rules service', 'design'],
  ['queue stands still', 'item flaky'],
  ['empty email', 'item flaky'],
  ['keyboard shortcuts', 'item keyboard'],
  ['renew certificate', 'item certificate'],
  ['"stand in for"', 'Handbook of accounts payable.pdf'],
  ['legal wants ten years', 'comment'],
  ['Release Easter', 'release'],
]

beforeAll(async () => {
  s = await searchWorld('evq')
  p = await s.project('Alpine Outfitters')
  const { title, rules } = PAGES.requirements!
  await s.write(p.docs.requirements!, `# Requirements: ${title}\n\n## Introduction\n\nThe product reads the invoices of a shop, and people approve them.\n\n## Requirements\n\n${rules.map(([name, criteria], i) => `### Requirement ${i + 1}: ${name}\n\n#### Acceptance Criteria\n\n${criteria.map((c, k) => `${k + 1}. ${c}`).join('\n')}\n`).join('\n')}`)
  await s.write(p.docs.design!, DESIGN)
  ids.set('requirements', p.docs.requirements!).set('design', p.docs.design!)
  for (const [name, chunks] of Object.entries(FILES)) ids.set(name, await s.file(p.projectId, name, chunks))
  for (const [name, [subject, body]] of Object.entries(MESSAGES)) ids.set(name, (await s.message(p.projectId, subject, body)).id)
  for (const [name, [type, subject, body]] of Object.entries(ITEMS)) {
    const res = await s.app.call(s.owner, 'POST', `/api/v1/orgs/${s.A}/spec-projects/${p.projectId}/work-items`, { type, title: subject, description: { purpose: body, acceptance: [], outOfScope: '' } })
    expect([res.status, res.body.error]).toEqual([201, undefined])
    await s.w.t.db.withOrg(s.A, (tx) => indexWorkItem(tx, res.body.id), { userId: s.owner.userId })
    ids.set(name, res.body.id)
  }
  const [threadId, commentId, releaseId] = [newId(), newId(), newId()]
  await s.w.t.admin`insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by) values (${threadId}, ${s.A}, ${p.projectId}, ${p.docs.requirements!}, '{"type":"document"}'::jsonb, ${s.owner.userId})`
  await s.w.t.admin`insert into spec_comments (id, org_id, thread_id, author_user_id, source, body) values (${commentId}, ${s.A}, ${threadId}, ${s.owner.userId}, 'person', 'Legal wants us to keep the reasons for ten years as well.')`
  await s.w.t.db.withOrg(s.A, (tx) => indexThread(tx, threadId), { userId: s.owner.userId })
  await s.w.t.admin`insert into spec_releases (id, org_id, project_id, name, kind) values (${releaseId}, ${s.A}, ${p.projectId}, 'Easter release', 'release')`
  ids.set('comment', commentId).set('release', releaseId)
}, 120_000)
afterAll(() => s?.close())

test('the right hit is among the first three for at least 55 of 60 questions', async () => {
  expect([QUESTIONS.length, new Set(QUESTIONS.map(([q]) => q)).size]).toEqual([60, 60])
  const names = new Map([...ids].map(([name, id]) => [id, name]))
  const missed: string[] = []
  for (const [question, ...right] of QUESTIONS) {
    for (const name of right) if (!ids.has(name)) throw new Error(`"${name}" is not there`)
    const page = await s.search(s.owner, question, { projectId: p.projectId, partly: 'true' })
    const first = page.items.slice(0, 3).map((i) => names.get(idOf(i)) ?? idOf(i))
    if (!first.some((name) => right.includes(name))) missed.push(`${question}: ${first.join(', ') || 'nothing'}`)
  }
  console.log(`${QUESTIONS.length - missed.length} of ${QUESTIONS.length} questions${missed.length > 0 ? `; missed:\n${missed.join('\n')}` : ''}`)
  expect(QUESTIONS.length - missed.length).toBeGreaterThanOrEqual(55)
})

test('what the search without the switch finds, this one finds too', async () => {
  const off = await s.withFlags({})
  let compared = 0
  for (const [question] of QUESTIONS) {
    const res = await off.call(s.owner, 'GET', `/api/v1/orgs/${s.A}/specs-search?${new URLSearchParams({ q: question, projectId: p.projectId, limit: '50' })}`)
    expect(res.status).toBe(200)
    const before: string[] = [...res.body.items, ...(res.body.named ?? [])].map((r: { objectId: string }) => r.objectId)
    if (before.length === 0) continue
    const now = new Set<string>()
    for (const tab of ['requirements', 'designs', 'knowledge', 'feedback', 'work', 'tests', 'comments', 'skills']) for (const item of (await s.search(s.owner, question, { projectId: p.projectId, tab, limit: '50' })).items) now.add(idOf(item))
    expect([question, before.filter((id) => !now.has(id))]).toEqual([question, []])
    compared += 1
  }
  expect(compared).toBeGreaterThan(30)
})
