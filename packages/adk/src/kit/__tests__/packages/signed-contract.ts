/**
 * packages/agent-spec/fixtures/v1/signed-contract in TypeScript: files that go to a system and come from one, in a form with parts and as their
 * bytes alone.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { aboutFile, action, agentPackage, boolean, file, list, not, object, optional, policy, read, role, testCase, text, workflow, type ActionEntry } from '@nexgile/adk'

const FOLDER = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/signed-contract')
const LEGAL_LEAD = role('legal-lead')
const LEGAL_DESK = role('legal-desk')
const PDF = ['application/pdf'] as const

// --- What the archive can do -------------------------------------------------------------------------------------------------------------------

const entry = (place: string) => ({ state: 'approved', source: { kind: 'service', ref: 'archive', place }, owner: LEGAL_LEAD, valid: { from: '2026-12-01', until: null } }) as const
const ID = text({ minLength: 1, maxLength: 40 })
const IN_FOLDER = text({ minLength: 1, maxLength: 200 })

const document = object('document', {
  description: 'A file in the archive, with everything that was filed about it.',
  key: ['id'],
  fields: { id: text({ title: 'Its number in the archive' }), folder: text({ title: 'Folder' }), name: text({ title: 'Name' }), sha256: text({ title: 'The digest of its bytes' }) },
  ...entry('GET /files/{id}'),
})

const getDocument = read('get-document', {
  title: 'Fetch a document',
  description: 'The file itself, as the archive has it.',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({ method: 'GET', path: '/files/{id}/content', answer: { kind: 'file', name: `Contract ${input.id}.pdf` } }),
  input: { id: ID },
  output: { file: file({ title: 'The document', types: PDF, maxBytes: 25_000_000 }), name: text({ title: 'Its name' }), sha256: text({ title: 'The digest of its bytes' }) },
  ...entry('GET /files/{id}/content'),
})

const checkSignature = read('check-signature', {
  title: 'Check the signature of a document',
  description: 'The archive looks into the file and says who has signed it. It keeps nothing.',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({ method: 'POST', path: '/signatures/check', as: 'file', body: input.document }),
  input: { document: file({ title: 'The document', types: PDF }) },
  output: { signed: boolean({ title: 'Whether it is signed' }), signedBy: optional(text({ title: 'Who has signed it' })) },
  ...entry('POST /signatures/check'),
})

const findDocument = read('find-document', {
  title: 'Look whether a file is in the archive',
  description: 'By its folder and the digest of its bytes, so nobody mistakes another file with the same name for it.',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({ method: 'GET', path: '/files', query: { folder: input.folder, sha256: aboutFile(input.file).sha256 } }),
  input: { folder: IN_FOLDER, file: 'file' },
  output: { files: list({ id: 'text', name: 'text' }) },
  ...entry('GET /files'),
})

const fileContract = action('file-contract', {
  title: 'File a signed contract',
  description: 'The archive takes a form with parts, as from a page.',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({
    method: 'POST',
    path: '/files',
    as: 'multipart',
    body: {
      folder: input.folder,
      file: { file: input.contract, name: `Contract ${input.id} signed.pdf`, type: 'application/pdf' },
      about: { json: { contract: input.id, signed_by: input.signedBy } },
    },
  }),
  input: { id: ID, folder: IN_FOLDER, contract: file({ title: 'The signed contract', types: PDF }), signedBy: optional(text({ title: 'Who has signed it', maxLength: 200 })) },
  output: { id: text({ title: 'Its number in the archive' }), name: text({ title: 'Its name there' }) },
  // the archive keeps what is filed for ten years
  effect: 'final',
  undo: null,
  key: ({ input }) => [input.id],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: findDocument, with: ({ input }) => ({ folder: input.folder, file: input.contract }), expect: ({ output }) => output.files.length().above(0) },
  limit: { countOf: 'actions', max: 200, per: 'day', for: 'area' },
  approval: { when: 'always', by: LEGAL_DESK, deadline: '5d', standIn: LEGAL_LEAD },
  ...entry(''),
  source: { kind: 'person', ref: 'role:legal-lead', quote: 'A contract is filed when somebody of the legal desk has seen it.' },
})

const NOTE = { folder: IN_FOLDER, note: file({ title: 'The note' }) }

const addNote = action('add-note', {
  title: 'Put a note beside a contract',
  description: 'The bytes of the note are all that is sent, and its name stands in the address. A note with the same name gets a new version.',
  object: document,
  connection: 'archive',
  call: ({ input }) => ({ method: 'PUT', path: '/folders/{folder}/{note.name}', query: { when_there: 'version' }, as: 'file', body: input.note }),
  input: NOTE,
  output: { id: text({ title: 'Its number in the archive' }) },
  effect: 'reversible',
  undo: () => removeNote,
  key: ({ input }) => [input.folder, input.note],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: findDocument, with: ({ input }) => ({ folder: input.folder, file: input.note }), expect: ({ output }) => output.files.length().above(0) },
  limit: { countOf: 'actions', max: 500, per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'A note can be taken away, and changes no contract.' },
  ...entry('PUT /folders/{folder}/{name}'),
})

const removeNote: ActionEntry = action('remove-note', {
  title: 'Take a note away',
  object: document,
  connection: 'archive',
  call: { method: 'DELETE', path: '/files/{id}' },
  input: { id: ID, ...NOTE },
  effect: 'reversible',
  undo: addNote,
  key: ({ input, run }) => [run.caseId, input.id],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: findDocument, with: ({ input }) => ({ folder: input.folder, file: input.note }), expect: ({ output }) => output.files.length().is(0) },
  limit: { countOf: 'actions', max: 500, per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'The archive is as it was before.' },
  ...entry('DELETE /files/{id}'),
})

// --- The process -------------------------------------------------------------------------------------------------------------------------------

const fileSignedContract = workflow('file-signed-contract', {
  title: 'File a signed contract',
  description: 'The contract came back into the archive. It is filed when it is signed, and the note says what happened.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.id, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-archive', kind: 'api' }],
  input: { id: text({ title: 'Number of the document', minLength: 1, maxLength: 40 }), folder: text({ title: 'Folder for signed contracts', minLength: 1, maxLength: 200 }) },
  deadline: '10d',
  // a contract that is not filed has no note
  onFailure: (f) => {
    f.action('remove-note', removeNote, { id: '${steps.add-note.output.id}', folder: '${input.folder}', note: '${steps.write-note.output.file}' }, {
      title: 'Take the note away again', when: 'not is_missing(${steps.add-note.output.id}) and not is_missing(${steps.write-note.output.file})', onFailure: 'continue',
    })
  },
}, (w) => {
  const fetched = w.read('fetch', getDocument, { id: w.input.id }, { title: 'Fetch the contract' })
  const signature = w.read('signature', checkSignature, { document: fetched.output.file }, { title: 'Check who has signed it' })
  w.end('not-signed', { title: 'Nobody has signed it', when: not(signature.output.signed), message: `${fetched.output.name} is not signed.` })
  const note = w.writeFile('write-note', {
    title: 'Write the note',
    name: `Note ${w.input.id}`,
    content: `# Contract {{id}}

{{#signed_by}}Signed by {{signed_by}}. {{/signed_by}}The digest of the file is {{sha256}}.
`,
    as: 'md',
    with: { id: w.input.id, signed_by: signature.output.signedBy, sha256: fetched.output.sha256 },
  })
  w.action('add-note', addNote, { folder: w.input.folder, note: note.output.file }, { title: 'Put the note into the folder', onFailure: 'stop' })
  const filed = w.action('file', fileContract, { id: w.input.id, folder: w.input.folder, contract: fetched.output.file, signedBy: signature.output.signedBy }, { title: 'File the contract beside it', onFailure: 'stop' })
  w.end('filed', { title: 'The contract is filed', message: `${filed.output.name} is in the archive.` })
  return { contract: fetched.output.file, filed: filed.output.id, note: note.output.file }
})

// --- The tests ---------------------------------------------------------------------------------------------------------------------------------

const start = (words: string) => ({ archive: { files: [{ folder: 'Tray', name: 'Contract Nordwind.pdf', type: 'application/pdf', text: `%PDF-1.7\nWe deliver for two years.\n${words}%%EOF\n` }] } })
const input = { id: 'doc-1001', folder: 'Contracts 2027' }

const signed = testCase('signed', {
  title: 'A signed contract is filed, and a note stands beside it',
  workflow: fileSignedContract,
  start: start('Signed by: Jo Miller\n'),
  input,
  answers: [{ step: 'file', by: LEGAL_DESK, answer: 'yes' }],
  expect: {
    result: 'filed',
    output: ['not is_missing(${output.contract}) and not is_missing(${output.note}) and not is_missing(${output.filed})'],
    actions: [{ action: fileContract, times: 1, with: { id: 'doc-1001', signedBy: 'Jo Miller' } }, { action: addNote, times: 1 }],
  },
})

const notSigned = testCase('not-signed', {
  title: 'A contract that nobody has signed stays where it is',
  workflow: fileSignedContract,
  start: start(''),
  input,
  expect: { result: 'not-signed', actions: [{ action: fileContract, times: 0 }] },
})

const refused = testCase('refused', {
  title: 'After a no of the legal desk nothing is filed, and the note is taken away',
  workflow: fileSignedContract,
  start: start('Signed by: Jo Miller\n'),
  input,
  answers: [{ step: 'file', by: LEGAL_DESK, answer: 'no', reason: 'The second page is missing.' }],
  expect: { state: 'failed', actions: [{ action: addNote, times: 1 }, { action: removeNote, times: 1 }, { action: fileContract, times: 0 }] },
})

export default agentPackage({
  name: 'signed-contract',
  version: '1.0.0',
  title: 'File a signed contract',
  description: 'A contract that came back is fetched from the archive. Its signature is checked, and after a yes of the legal desk it is filed with a note about it.',
  owner: LEGAL_LEAD,
  connections: { archive: { kind: 'http', title: 'The archive of all documents', access: 'itself' } },
  contents: [fileSignedContract, signed, notSigned, refused, policy('archive', readFileSync(resolve(FOLDER, 'policies/archive.cedar'), 'utf8'))],
})
