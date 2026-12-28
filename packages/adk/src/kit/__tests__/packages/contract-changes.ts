/**
 * packages/agent-spec/fixtures/v1/contract-changes in TypeScript: files in SharePoint, beside a record of ServiceNow and on a server, with every
 * answer to a name that is there already.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { action, agent, agentPackage, file, integer, isMissing, list, money, not, object, optional, policy, read, role, testCase, text, dateTime, workflow, type ActionEntry } from '@nexgile/adk'

const FOLDER = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/contract-changes')
const LEGAL_LEAD = role('legal-lead')
const LEGAL_DESK = role('legal-desk')
const PDF = ['application/pdf'] as const

const entry = (source: { kind: 'service' | 'person'; ref: string; quote?: string }) => ({ state: 'approved', source, owner: LEGAL_LEAD, valid: { from: '2026-12-01', until: null } }) as const
const OF_THE_LEAD = entry({ kind: 'person', ref: 'role:legal-lead' })
const TICKET = text({ title: 'Ticket', minLength: 1, maxLength: 40 })
const SUPPLIER = text({ title: 'Supplier', minLength: 1, maxLength: 80 })
const IN_FOLDER = text({ title: 'Folder', minLength: 1, maxLength: 200 })
const ID = text({ title: 'Its number there', minLength: 1, maxLength: 400 })
const BEGINS_WITH = text({ title: 'What its name begins with', minLength: 1, maxLength: 200 })
const FILE_NAME = text({ title: 'Name of the file', minLength: 1, maxLength: 200 })
const COMPARISON = file({ title: 'The comparison' })
const NEW_CONTRACT = file({ title: 'The new contract', types: PDF })

const FOUND = list({ id: text({ title: 'Its number there' }), name: text({ title: 'Name' }), size: integer({ title: 'Size in bytes' }), changed_at: optional(dateTime({ title: 'Last changed' })) }, { maxItems: 20 })
const PUT = { id: text({ title: 'Its number there' }), name: text({ title: 'Its name there' }), folder: optional(text({ title: 'Where it is' })), address: optional(text({ title: 'Its address there' })) }
const GONE = { ...PUT, id: optional(PUT.id), name: optional(PUT.name) }
const A_DAY = { countOf: 'actions', max: 200, per: 'day', for: 'area' } as const

// --- What there is ----------------------------------------------------------------------------------------------------------------------------

const document = object('document', {
  description: 'A file in a folder of the contracts, beside a ticket or on the server of the archive.',
  key: ['id'],
  fields: { id: text({ title: 'Its number there' }), name: text({ title: 'Name' }), folder: text({ title: 'Folder' }) },
  ...OF_THE_LEAD,
})
const ticket = object('ticket', {
  description: 'What the legal desk works on.',
  key: ['id'],
  fields: { id: text({ title: 'Its number in the database' }), number: text({ title: 'The number that people use' }) },
  ...OF_THE_LEAD,
})

const findTicket = read('find-ticket', {
  title: 'Find the ticket',
  description: 'People know a ticket by its number, and a file is put beside the record with this id.',
  object: ticket,
  connection: 'tickets',
  call: ({ input }) => ({ table: 'incident', columns: { id: 'sys_id', number: 'number' }, where: [{ column: 'number', is: 'equals', value: input.number }], limit: 1 }),
  input: { number: text({ title: 'Number of the ticket', minLength: 1, maxLength: 40 }) },
  output: { id: text({ title: 'Its number in the database' }), number: text({ title: 'The number that people use' }) },
  ...entry({ kind: 'service', ref: 'tickets' }),
})
const lastContract = read('last-contract', {
  title: 'Fetch the last contract',
  description: 'The contract of a supplier as it stands in its folder.',
  object: document,
  connection: 'contracts',
  call: ({ input }) => ({ fetch: `Contracts/${input.supplier}/Contract.pdf` }),
  input: { supplier: SUPPLIER },
  output: { file: file({ title: 'The contract', types: PDF, maxBytes: 25_000_000 }), name: text({ title: 'Its name' }), changed_at: optional(dateTime({ title: 'Last changed' })), version: optional(text({ title: 'Its version there' })) },
  ...entry({ kind: 'person', ref: 'role:legal-lead', quote: 'The contract in force is always called Contract.pdf.' }),
})
const lookInFolder = read('look-in-folder', {
  title: 'Look which files stand in a folder',
  object: document,
  connection: 'contracts',
  call: ({ input }) => ({ filesIn: input.folder, named: `${input.name}*`, limit: 20 }),
  input: { folder: IN_FOLDER, name: BEGINS_WITH },
  output: FOUND,
  ...entry({ kind: 'service', ref: 'contracts' }),
})
const lookAtTicket = read('look-at-ticket', {
  title: 'Look which files a ticket has',
  object: document,
  connection: 'tickets',
  call: ({ input }) => ({ filesIn: { table: 'incident', record: input.ticket }, named: `${input.name}*`, limit: 20 }),
  input: { ticket: TICKET, name: BEGINS_WITH },
  output: FOUND,
  ...entry({ kind: 'service', ref: 'tickets' }),
})
const contractOfTicket = read('contract-of-ticket', {
  title: 'Fetch a contract that came with a ticket',
  description: 'People know the file by its name. Of two with one name it is the newer one.',
  object: document,
  connection: 'tickets',
  call: ({ input }) => ({ fetch: input.name, from: { table: 'incident', record: input.ticket } }),
  input: { ticket: TICKET, name: FILE_NAME },
  output: { file: file({ title: 'The contract', types: PDF, maxBytes: 25_000_000 }), name: text({ title: 'Its name' }) },
  ...entry({ kind: 'service', ref: 'tickets' }),
})
const lookInArchive = read('look-in-archive', {
  title: 'Look which files the archive got',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({ filesIn: '/', named: `${input.name}*`, limit: 20 }),
  input: { name: BEGINS_WITH },
  output: FOUND,
  ...entry({ kind: 'service', ref: 'archive' }),
})

// --- What it changes --------------------------------------------------------------------------------------------------------------------------

const openFolder = action('open-folder', {
  title: 'Make the folder of a year',
  object: document,
  connection: 'contracts',
  call: ({ input }) => ({ makeFolder: input.folder }),
  input: { folder: IN_FOLDER },
  output: GONE,
  // a folder that somebody has used is not taken away
  effect: 'final',
  undo: null,
  key: ({ input, run }) => [run.caseId, input.folder],
  keySentAs: 'none',
  check: { read: lookInFolder, with: ({ input }) => ({ folder: input.folder, name: '*' }), expect: ({ output }) => output.length().atLeast(0) },
  limit: A_DAY,
  approval: { when: 'never', reason: 'An empty folder changes nothing that is there.' },
  ...OF_THE_LEAD,
})
const putComparison = action('put-comparison', {
  title: 'Put the comparison into the folder',
  object: document,
  connection: 'contracts',
  call: ({ input }) => ({ put: input.comparison, into: input.folder, whenThere: 'rename' }),
  input: { folder: IN_FOLDER, comparison: COMPARISON },
  output: PUT,
  effect: 'reversible',
  undo: () => removeComparison,
  key: ({ run }) => [run.caseId],
  keySentAs: 'none',
  check: { read: lookInFolder, with: ({ input }) => ({ folder: input.folder, name: 'Comparison' }), expect: ({ output }) => output.length().above(0) },
  limit: A_DAY,
  approval: { when: 'never', reason: 'A new file in the folder of the legal desk changes nothing that is there.' },
  ...OF_THE_LEAD,
})
const removeComparison: ActionEntry = action('remove-comparison', {
  title: 'Take the comparison away',
  object: document,
  connection: 'contracts',
  call: ({ input }) => ({ removeFile: input.id }),
  input: { folder: IN_FOLDER, id: ID },
  output: GONE,
  effect: 'reversible',
  undo: putComparison,
  key: ({ input, run }) => [run.caseId, input.id],
  keySentAs: 'none',
  check: { read: lookInFolder, with: ({ input }) => ({ folder: input.folder, name: 'Comparison' }), expect: ({ input, output }) => output.where('id', '==', input.id).length().is(0) },
  limit: A_DAY,
  approval: { when: 'never', reason: 'The folder is as it was before.' },
  ...OF_THE_LEAD,
})
const addToTicket = action('add-to-ticket', {
  title: 'Add the comparison to the ticket',
  object: document,
  connection: 'tickets',
  call: ({ input }) => ({ put: input.comparison, into: { table: 'incident', record: input.ticket }, name: `Comparison ${input.supplier}.docx`, whenThere: 'both' }),
  input: { ticket: TICKET, supplier: SUPPLIER, comparison: COMPARISON },
  output: PUT,
  effect: 'reversible',
  undo: () => removeFromTicket,
  key: ({ input, run }) => [run.caseId, input.ticket],
  keySentAs: 'none',
  check: { read: lookAtTicket, with: ({ input }) => ({ ticket: input.ticket, name: `Comparison ${input.supplier}` }), expect: ({ output }) => output.length().above(0) },
  limit: A_DAY,
  approval: { when: 'always', by: LEGAL_DESK, deadline: '2d', standIn: LEGAL_LEAD },
  ...OF_THE_LEAD,
})
const removeFromTicket: ActionEntry = action('remove-from-ticket', {
  title: 'Take the comparison off the ticket',
  object: document,
  connection: 'tickets',
  call: ({ input }) => ({ removeFile: input.id, from: { table: 'incident', record: input.ticket } }),
  input: { ticket: TICKET, id: ID },
  output: GONE,
  effect: 'reversible',
  undo: addToTicket,
  key: ({ input, run }) => [run.caseId, input.id],
  keySentAs: 'none',
  check: { read: lookAtTicket, with: ({ input }) => ({ ticket: input.ticket, name: 'Comparison' }), expect: ({ input, output }) => output.where('id', '==', input.id).length().is(0) },
  limit: A_DAY,
  approval: { when: 'never', reason: 'The ticket is as it was before.' },
  ...OF_THE_LEAD,
})
const handToArchive = action('hand-to-archive', {
  title: 'Hand the new contract to the archive',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({ put: input.contract, into: '/', name: `${input.supplier}.pdf`, whenThere: 'replace' }),
  input: { supplier: SUPPLIER, contract: NEW_CONTRACT },
  output: PUT,
  effect: 'final',
  undo: null,
  key: ({ input, run }) => [run.caseId, input.supplier],
  keySentAs: 'none',
  check: { read: lookInArchive, with: ({ input }) => ({ name: input.supplier }), expect: ({ output }) => output.length().above(0) },
  limit: A_DAY,
  approval: { when: 'never', reason: 'The archive takes every version, and keeps the one before.' },
  ...OF_THE_LEAD,
})

// --- The processes ----------------------------------------------------------------------------------------------------------------------------

const comparer = agent('comparer', {
  title: 'Compares two contracts',
  role: 'You compare two versions of a contract for the legal desk.',
  instructions: `Say what the new contract changes: amounts, periods, duties and rights. One change stands in one sentence, with what was there before.
Judge nothing. When both say the same, the list is empty.
`,
  model: 'main',
  mode: 'read',
  tools: [],
  input: { before: file({ title: 'The last contract' }), after: file({ title: 'The new contract' }) },
  output: { changes: list(text({ maxLength: 500 }), { maxItems: 40 }) },
  budget: { money: money('0.50', 'EUR') },
  maxModelCalls: 4,
})

const compareContract = workflow('compare-contract', {
  title: 'Compare a changed contract',
  description: 'The last contract of the supplier is fetched, an agent compares it with the new one, and the comparison goes into the folder and to the ticket.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.ticket, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { ticket: TICKET, supplier: SUPPLIER, contract: NEW_CONTRACT, folder: text({ title: 'Folder for the comparison', minLength: 1, maxLength: 200 }) },
  deadline: '10d',
  // what does not reach the archive does not stay at the ticket or in the folder either
  onFailure: (f) => {
    f.action('take-off', removeFromTicket, { ticket: '${steps.ticket.output.id}', id: '${steps.tell.output.id}' }, {
      title: 'Take it off the ticket again', when: 'not is_missing(${steps.ticket.output}) and not is_missing(${steps.tell.output.id})', onFailure: 'continue',
    })
    f.action('take-away', removeComparison, { folder: '${input.folder}', id: '${steps.put.output.id}' }, { title: 'Take the comparison away again', when: 'not is_missing(${steps.put.output.id})', onFailure: 'continue' })
  },
}, (w) => {
  const found = w.read('ticket', findTicket, { number: w.input.ticket }, { title: 'Find the ticket' })
  w.end('no-ticket', { title: 'There is no such ticket', when: isMissing(found.output), message: `Nobody has a ticket ${w.input.ticket}.` })
  const last = w.read('last', lastContract, { supplier: w.input.supplier }, { title: 'Fetch the last contract' })
  const compared = w.agent('compare', comparer, { before: last.output.file, after: w.input.contract }, { title: 'Compare the two' })
  const written = w.writeFile('write', {
    title: 'Write the comparison',
    name: `Comparison ${w.input.supplier}`,
    content: `# What has changed for {{supplier}}

{{#changes}}
- {{.}}
{{/changes}}
{{^changes}}
Nothing has changed.
{{/changes}}
`,
    with: { supplier: w.input.supplier, changes: compared.output.changes },
  })
  const put = w.action('put', putComparison, { folder: w.input.folder, comparison: written.output.file }, { title: 'Put the comparison into the folder', onFailure: 'stop' })
  w.action('tell', addToTicket, { ticket: found.output.id, supplier: w.input.supplier, comparison: written.output.file }, { title: 'Add the comparison to the ticket', onFailure: 'stop' })
  w.action('archive', handToArchive, { supplier: w.input.supplier, contract: w.input.contract }, { title: 'Hand the new contract to the archive', onFailure: 'stop' })
  w.end('compared', { title: 'Both are where they belong', message: `${put.output.name} is in the folder and beside the ticket.` })
  return { comparison: written.output.file, put: put.output.id }
})

const archiveContract = workflow('archive-contract', {
  title: 'Hand a contract that came with a ticket to the archive',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.ticket, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { ticket: TICKET, supplier: SUPPLIER, name: FILE_NAME },
  deadline: '1d',
}, (w) => {
  const found = w.read('ticket', findTicket, { number: w.input.ticket }, { title: 'Find the ticket' })
  w.end('no-ticket', { title: 'There is no such ticket', when: isMissing(found.output), message: `Nobody has a ticket ${w.input.ticket}.` })
  const contract = w.read('contract', contractOfTicket, { ticket: found.output.id, name: w.input.name }, { title: 'Fetch the contract' })
  const archived = w.action('archive', handToArchive, { supplier: w.input.supplier, contract: contract.output.file }, { title: 'Hand it to the archive', onFailure: 'stop' })
  w.end('archived', { title: 'The archive has it', message: `${contract.output.name} is in the archive as ${archived.output.name}.` })
})

const openYear = workflow('open-year', {
  title: 'Open the folder of a year',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.year, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { year: integer({ title: 'Year', minimum: 2000, maximum: 2100 }) },
  deadline: '1d',
}, (w) => {
  w.action('open', openFolder, { folder: `Claims/${w.input.year}` }, { title: 'Make the folder', onFailure: 'stop' })
  w.end('opened', { title: 'The folder is there', message: `The folder for ${w.input.year} is there.` })
})

// --- The tests --------------------------------------------------------------------------------------------------------------------------------

const person = { account: 'lea.legal', roles: [LEGAL_DESK] }
const IN_FORCE = { folder: 'Contracts/Nordwind', name: 'Contract.pdf', text: '%PDF-1.7\nWe deliver for two years.\n%%EOF\n' }
const tickets = { incident: [{ number: 'INC0010012', short_description: 'New contract with Nordwind', caller_id: 'mia.member' }] }
const input = { ticket: 'INC0010012', supplier: 'Nordwind', contract: { name: 'Contract 2027.pdf', text: 'We deliver for three years.' }, folder: 'Claims/2027' }
const inFolder = (expect: string) => ({ read: lookInFolder, with: { folder: 'Claims/2027', name: 'Comparison' }, expect })

const compared = testCase('compared', {
  title: 'The comparison stands in the folder and beside the ticket, and the archive has the new contract',
  workflow: compareContract,
  person,
  // somebody has compared this contract before
  start: { contracts: { files: [IN_FORCE, { folder: 'Claims/2027', name: 'Comparison Nordwind.docx', text: 'An older comparison.' }] }, tickets, archive: { files: [{ name: 'Nordwind.pdf', text: 'The one before.' }] } },
  input,
  answers: [{ step: 'tell', by: LEGAL_DESK, answer: 'yes' }],
  expect: {
    result: 'compared',
    output: ['not is_missing(${output.comparison}) and not is_missing(${output.put})'],
    actions: [{ action: putComparison, times: 1, with: { folder: 'Claims/2027' } }, { action: addToTicket, times: 1, with: { supplier: 'Nordwind' } }, { action: handToArchive, times: 1, with: { supplier: 'Nordwind' } }],
    systems: [
      inFolder('len(${output}) == 2 and len(where(${output}, "name", "==", "Comparison Nordwind (2).docx")) == 1'),
      { read: lookInArchive, with: { name: 'Nordwind' }, expect: 'len(${output}) == 1 and len(where(${output}, "size", ">", 20)) == 1' },
    ],
  },
})
const lostAnswer = testCase('lost-answer', {
  title: 'The folder does not answer after the comparison was put there, and it stands there once',
  workflow: compareContract,
  person,
  start: { contracts: { files: [IN_FORCE] }, tickets },
  faults: [{ connection: 'contracts', tool: putComparison, fault: 'lost_answer' }],
  input,
  answers: [{ step: 'tell', by: LEGAL_DESK, answer: 'yes' }],
  expect: { result: 'compared', actions: [{ action: putComparison, times: 1 }, { action: addToTicket, times: 1 }, { action: handToArchive, times: 1 }], systems: [inFolder('len(${output}) == 1')] },
})
const notIntoTheTicket = testCase('not-into-the-ticket', {
  title: 'After a no of the legal desk the comparison is taken out of the folder again',
  workflow: compareContract,
  person,
  start: { contracts: { files: [IN_FORCE] }, tickets },
  input,
  answers: [{ step: 'tell', by: LEGAL_DESK, answer: 'no', reason: 'The comparison is for the desk alone.' }],
  expect: {
    state: 'failed',
    actions: [{ action: putComparison, times: 1 }, { action: removeComparison, times: 1 }, { action: addToTicket, times: 0 }, { action: handToArchive, times: 0 }],
    systems: [inFolder('len(${output}) == 0')],
  },
})
const noTicket = testCase('no-ticket', {
  title: 'Without the ticket nothing is fetched and nothing is written',
  workflow: compareContract,
  person,
  start: { tickets: { incident: [] } },
  input: { ...input, ticket: 'INC0010099' },
  expect: { result: 'no-ticket', actions: [{ action: putComparison, times: 0 }] },
})
const fromTheTicket = testCase('from-the-ticket', {
  title: 'The contract beside a ticket goes to the archive, in place of the one before',
  workflow: archiveContract,
  person,
  start: {
    tickets: {
      ...tickets,
      sys_attachment: [
        { record: 'INC0010012', file_name: 'Contract 2027.pdf', content_type: 'application/pdf', text: '%PDF-1.7\nWe deliver for three years.\n%%EOF\n' },
        { record: 'INC0010012', file_name: 'Letter.txt', text: 'Please sign it.' },
      ],
    },
    archive: { files: [{ name: 'Nordwind.pdf', text: 'The one before.' }] },
  },
  input: { ticket: 'INC0010012', supplier: 'Nordwind', name: 'Contract 2027.pdf' },
  expect: {
    result: 'archived',
    actions: [{ action: handToArchive, times: 1, with: { supplier: 'Nordwind' } }],
    systems: [{ read: lookInArchive, with: { name: 'Nordwind' }, expect: 'len(${output}) == 1 and len(where(${output}, "size", "==", 43)) == 1' }],
  },
})
const newYear = testCase('new-year', {
  title: 'The folder of a year is made',
  workflow: openYear,
  person,
  input: { year: 2028 },
  expect: { result: 'opened', actions: [{ action: openFolder, times: 1, with: { folder: 'Claims/2028' } }] },
})

export default agentPackage({
  name: 'contract-changes',
  version: '1.0.0',
  title: 'What has changed in a contract',
  description: 'A supplier sends a changed contract. The last one is fetched, an agent compares the two, and the comparison goes beside the contracts and to the ticket. The new contract goes to the archive.',
  owner: LEGAL_LEAD,
  connections: {
    contracts: { kind: 'sharepoint', title: 'The contracts of all suppliers', access: 'person' },
    tickets: { kind: 'servicenow', title: 'The tickets of the legal desk', access: 'itself' },
    archive: { kind: 'sftp', title: 'The server of the archive', access: 'itself' },
  },
  models: { main: { description: 'Compares two contracts. It has to read German and English.' } },
  contents: [compareContract, archiveContract, openYear, compared, fromTheTicket, lostAnswer, notIntoTheTicket, noTicket, newYear, policy('files', readFileSync(resolve(FOLDER, 'policies/files.cedar'), 'utf8'))],
})
