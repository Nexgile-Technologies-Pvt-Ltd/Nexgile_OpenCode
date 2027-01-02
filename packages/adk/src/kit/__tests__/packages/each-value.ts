/**
 * Each fixed value and each form of a value that the two packages next to it do not write: every kind of text, every state of an entry,
 * every way to find a source, every comparison of a table read, every kind of cell in a table of decisions, every fault of a test.
 * The types of the kit are written by hand. That this file compiles shows that they take each value that the format takes.
 * It is no sensible process: the format can read it, and its checks find a lot in it (an action on a draft, no policy).
 */
import { CONTENT_HARMS, CONTENT_SHAPES, ORDER_MARKS, QUESTION_IDS, questionOf, SETS_WITH_QUESTIONS } from '@nexgile/agent-spec/content-rules'
import { action, agent, agentPackage, askTables, date, dateTime, decimal, document, email, example, fields, file, fromPerson, judge, judgeProgram, kept, link, list, match, money, number, object, optional, otherAgent, read, role, rule, sql, template, testCase, text, thing, time, wish, word, workflow } from '@nexgile/adk'
import type { ColumnSpec, Language, RuleSpec, Shape } from '@nexgile/adk'
import { INFORMATION_CLASSES } from '@nexgile/agent-spec/classes'
import { LANGUAGE_NAMES } from '@nexgile/agent-spec/expr'
import { COLUMN_TYPES, JUDGE_LANGUAGES, JUDGE_PERSONAL, KEPT_IN, READY_JUDGES } from '@nexgile/agent-spec/schema'

const LEAD = role('store-lead')
const OWNED = { owner: LEAD, valid: { from: '2027-01-01', until: null } } as const
const FOUND = { kind: 'tool', ref: 'stock' } as const
const PART_ID = { partId: 'text' } as const

export const part = object('part', {
  key: ['partId'],
  fields: { partId: 'text', boughtOn: date(), seenAt: dateTime(), opensAt: time(), mail: email(), sheet: file(), counted: sql({ database: 'mysql' }), moved: sql({ database: 'mariadb' }), sold: sql({ database: 'oracle' }), count: 'integer', spare: 'boolean' },
  state: 'draft',
  ...OWNED,
  source: { ...FOUND, foundBy: { method: 'key' } },
})

// a column of each kind that no question ever touches
const NEVER = { agentsMay: 'never' } as const
export const box = object('box', {
  table: 'store.boxes', key: ['id'],
  fields: { id: 'text', count: 'integer', open: 'boolean', labels: list('text'), size: fields({ width: 'integer' }) },
  questions: { connection: 'warehouse', columns: { id: NEVER, count: NEVER, open: NEVER, labels: NEVER, size: NEVER }, rows: [] },
  state: 'approved', ...OWNED, source: FOUND,
})
export const boxes = number('boxes', { object: box, formula: ({ count }) => count(), state: 'approved', ...OWNED, source: [FOUND, { ...FOUND, place: 'boxes' }] })
export const howManyBoxes = example('how-many-boxes', { question: 'How many boxes do we have?', query: 'SELECT boxes FROM box', state: 'outdated', ...OWNED, source: [{ kind: 'person', ref: 'the store' }, FOUND] })

/** An amount for each way in which a source does not keep it in full. */
export const ledger = object('ledger', {
  key: ['hundredths'], fields: Object.fromEntries(KEPT_IN.map((way) => [way, decimal({ currency: 'EUR' })])), keptIn: Object.fromEntries(KEPT_IN.map((way) => [way, way])), state: 'draft', ...OWNED, source: FOUND,
})

export const shelf = object('shelf', { key: ['shelfId'], fields: { shelfId: 'text', partId: 'text', cold: 'boolean' }, state: 'outdated', ...OWNED, source: { ...FOUND, foundBy: { method: 'description' } } })

// one link for each word about how many there are on each side, and for each kind of value that says when a link holds
export const partShelf = link('part-shelf', { from: { object: part, fields: ['partId'] }, to: { object: shelf, fields: ['partId'] }, many: 'to', when: { field: 'spare', equals: true }, state: 'approved', ...OWNED, source: [{ ...FOUND, foundBy: { method: 'person' } }, { kind: 'person', ref: 'The lead of the store' }] })
export const shelfPart = link('shelf-part', { from: { object: shelf, fields: ['partId'] }, to: { object: part, fields: ['partId'] }, many: 'both', when: { field: 'shelfId', equals: 'a-1' }, state: 'approved', ...OWNED, source: FOUND })
export const partPart = link('part-part', { from: { object: part, fields: ['partId'] }, to: { object: part, fields: ['partId'] }, many: 'none', state: 'approved', ...OWNED, source: FOUND })

/** Each way to read a key that the package of one customer does not write, and a source that is a list. */
const PAPERS = [FOUND, { kind: 'person', ref: 'The lead of the store' }] as const
/** Each field by which two records are compared. */
const COMPARED = ['name', 'street', 'postalCode', 'town', 'country', 'phone', 'mail', 'born', 'number'] as const
const partsByName = match('parts-by-name', {
  title: 'Parts by their names', from: { object: part }, to: { object: shelf }, compare: COMPARED.map((as) => ({ as, from: ['partId', 'mail'] as const, to: ['partId'] as const })), state: 'tested', ...OWNED, source: PAPERS,
})
const keptThing = thing('kept-thing', {
  in: {
    stock: { object: shelf, key: ['shelfId', 'partId'], strip: 'S', stripEnd: '.0', after: '-', before: '/', join: '-', byField: { partId: { zeros: 8 } } },
    parts: { object: part, key: 'partId', match: partsByName },
  }, leading: 'stock', state: 'approved', ...OWNED, source: PAPERS,
})
const keptPart = link('kept-part', { from: { thing: keptThing, fields: ['partId'] }, to: { object: part, fields: ['partId'], keyRule: { strip: 'P-', stripEnd: '.0', after: '-', before: '/', zeros: 'none' } }, many: 'from', state: 'approved', ...OWNED, source: FOUND })
const keptWord = word('kept', { title: 'Kept', description: 'What lies on a shelf.', standsFor: { thing: keptThing }, state: 'approved', ...OWNED, source: PAPERS })
/** The year by which the shop counts, called after the year in which it begins and, in the words of the office, after the one in which it ends. */
const keptYears = (['start', 'end'] as const).map((calledAfter) => word(`year-by-its-${calledAfter}`, { title: `Year by its ${calledAfter}`, description: 'The twelve months by which the shop counts.', businessYear: { beginsIn: 4, calledAfter }, state: 'draft', ...OWNED, source: PAPERS }))
/** The days on which the shop is open: on each day of the week, and as the office has it. */
const openDays = [
  word('open-days', { title: 'Open day', description: 'A day on which the shop is open.', workingDays: { week: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, state: 'draft', ...OWNED, source: PAPERS }),
]

export const hasPart = read('has-part', { connection: 'stock', call: { method: 'HEAD', path: '/parts/{partId}' }, input: PART_ID, output: {}, state: 'approved', ...OWNED, source: [FOUND, { kind: 'code', ref: 'stock' }] })

/** Each form of an answer over HTTP, and each fixed value of a table in a text, that the package of the freight company does not write. */
export const partInJson = read('part-in-json', { connection: 'stock', call: { method: 'GET', path: '/parts/{partId}', answer: { kind: 'json' } }, input: PART_ID, output: { partId: 'text' }, state: 'approved', ...OWNED, source: FOUND })
export const [partsWithCommas, partsWithLines] = ([',', '|'] as const).map((separator, index) =>
  read(`parts-${index}`, { connection: 'stock', call: { method: 'GET', path: '/parts.csv', answer: { kind: 'csv', separator, decimalSign: '.', limit: 10 } }, input: {}, output: list({ partId: 'text' }), state: 'approved', ...OWNED, source: FOUND }),
)

export const findParts = read('find-parts', {
  connection: 'warehouse',
  // every comparison that a read of a table knows
  call: ({ input }) => ({
    table: 'store.parts',
    columns: { partId: 'PART_NO' },
    where: [
      { column: 'PART_NO', is: 'not_equals', value: input.partId },
      { column: 'COUNT', is: 'less', value: 100 },
      { column: 'COUNT', is: 'at_most', value: 99 },
      { column: 'COUNT', is: 'more', value: 0 },
      { column: 'COUNT', is: 'at_least', value: 1 },
      { column: 'KIND', is: 'one_of', value: ['screw', 'nut'] },
      { column: 'NAME', is: 'begins_with', value: 'M' },
      { column: 'SHELF', is: 'is_not_empty' },
    ],
    person: 'row_rules',
    order: [{ column: 'PART_NO', direction: 'up' }],
    limit: 10,
  }),
  input: PART_ID,
  output: { partId: 'text' },
  state: 'approved',
  ...OWNED,
  source: FOUND,
})

/** "pages" is what a search of the web looks for when nobody says it, and the other three stand in ./customs-news.ts. */
export const readManual = read('read-manual', { connection: 'manuals', call: ({ input }) => ({ search: input.partId, limit: 3, finds: 'pages' }), use: 'explain', input: PART_ID, output: list('text'), state: 'approved', ...OWNED, source: FOUND })

/** Each way to compare a question with the documents of the package. The third one stands in the package with every field. */
export const [byItsWords, byItsMeaning] = (['words', 'meaning'] as const).map((by) =>
  read(`by-its-${by}`, { connection: 'papers', call: ({ input }) => ({ search: input.partId, by, limit: 3 }), use: 'explain', input: PART_ID, output: list('text'), state: 'approved', ...OWNED, source: FOUND }),
)

/** How much the age of a document counts, and by which day. "a_little" and the day of the last change stand in ./knowledge.ts, and a field for the day in the package with every field. */
export const [byAnyAge, byTheNewest] = ([{ counts: 'not_at_all' }, { counts: 'much', day: 'made' }] as const).map((age, index) =>
  read(`by-age-${index}`, { connection: 'rules', call: ({ input }) => ({ search: input.partId, age, limit: 3 }), use: 'explain', input: PART_ID, output: list('text'), state: 'approved', ...OWNED, source: FOUND }),
)

/** Each kind of value with which a field of a document is compared, and that it can have. Yes and no stands in the package with every field. */
export const byFields = read('by-fields', {
  connection: 'rules',
  call: ({ input }) => ({ search: input.partId, where: [{ field: 'country', is: 'begins_with', value: 'D' }, { field: 'version', is: 'more', value: 1.5 }, { field: 'kind', is: 'one_of', value: ['rule', 7, false] }] }),
  input: PART_ID, output: list('text'), state: 'approved', ...OWNED, source: FOUND,
})
export const fieldsOfText = document('fields-of-text', { title: 'Every field', fields: { country: 'DE', version: 2, binding: true, kind: ['rule', 7, false] }, body: 'It has every field.' })

export const findByQuery = read('find-by-query', { connection: 'warehouse', call: { query: 'select PART_NO as "partId" from store.parts where PART_NO = :partId', person: 'row_rules', limit: 1 }, input: PART_ID, output: { partId: 'text' }, state: 'approved', ...OWNED, source: FOUND })

/** A question about tables with every field that it can have. */
export const askParts = askTables('ask-parts', { connection: 'warehouse', about: [part], person: 'row_rules', limit: 5, behind: '1d', state: 'approved', ...OWNED, source: FOUND })

/** Who else answers when an agent of another platform asks something back. The package with parcels has the agent that asked. */
const CARRIER = { digest: `sha256:${'0'.repeat(64)}` } as const
export const askCarrier = read('ask-carrier', { connection: 'carrier', call: ({ input }) => ({ skill: 'find', ...CARRIER, message: input.partId, asksBack: 'person' }), input: PART_ID, output: { text: 'text' }, state: 'approved', ...OWNED, source: FOUND })

export const mayOrder = rule('may-order', {
  input: { spare: 'boolean', count: 'integer', boughtOn: date() },
  output: { yes: 'boolean' },
  table: {
    fits: 'first',
    rows: [
      // a cell that is yes or no, a list of numbers, a range of whole numbers, and a range of days
      { id: 'spare', when: { spare: true, count: [1, 2, 3] }, then: { yes: true } },
      { id: 'few', when: { spare: [true, false], count: { more: 3, atMost: 9 } }, then: { yes: true } },
      { id: 'some', when: { count: { atLeast: 10, less: 100 } }, then: { yes: false } },
      { id: 'new', when: { boughtOn: { more: '2026-12-31', atMost: '2027-12-31' } }, then: { yes: false } },
      { id: 'old', when: { boughtOn: { atLeast: '2026-01-01', less: '2026-12-31' } }, then: { yes: false } },
    ],
    otherwise: { yes: false },
  },
  state: 'approved',
  ...OWNED,
  source: [FOUND, { kind: 'person', ref: 'The lead of the store' }],
})

/** The ways of a table in which several rows may fit that the package `delays` does not write, and what is more important as a number, as yes and no, and as a text. */
const COUNT = { count: 'integer' } as const
const some = <const O extends Shape>(id: string, output: O, table: NonNullable<RuleSpec<typeof COUNT, O>['table']>) => rule(id, { input: COUNT, output, table, state: 'approved', ...OWNED, source: FOUND })
export const manyRows = [
  some('open-any', { yes: 'boolean' }, { fits: 'any', rows: [{ id: 'few', when: { count: { atMost: 9 } }, then: { yes: true } }, { id: 'one', when: { count: 1 }, then: { yes: true } }] }),
  some('least', { most: 'integer' }, { fits: 'smallest', rows: [{ id: 'few', when: { count: { atMost: 9 } }, then: { most: 2 } }, { id: 'all', when: {}, then: { most: 5 } }] }),
  some('labels', { labels: list('text') }, { fits: 'list', rows: [{ id: 'few', when: { count: { atMost: 9 } }, then: { labels: 'few' } }, { id: 'all', when: {}, then: { labels: 'part' } }] }),
  some('shelf', { shelf: 'integer', cold: 'boolean', side: text({ oneOf: ['left', 'right'] }) }, {
    fits: 'priority', order: { shelf: [2, 1], cold: [true, false], side: ['right', 'left'] },
    rows: [{ id: 'few', when: { count: { atMost: 9 } }, then: { shelf: 1, cold: true, side: 'left' } }, { id: 'all', when: {}, then: { shelf: 2, cold: false, side: 'right' } }],
  }),
]
/** Variants that are chosen by a number, and by yes and no, one without "otherwise", and one whose row asks for less than that of the basis. The package `countries` has the others. */
export const variants = [
  some('by-count', { yes: 'boolean' }, {
    rows: [{ id: 'some', when: { count: { atMost: 9 } }, then: { yes: true } }], otherwise: { yes: false },
    variants: {
      by: 'count', whenNone: 'basis',
      of: [{ id: 'three', values: [3], cells: { some: { when: { count: null }, note: 'Three always fit.', basis: { when: { count: { atMost: 9 } } } } }, otherwise: null, state: 'approved' }],
    },
  }),
  rule('by-spare', {
    input: { spare: 'boolean', count: 'integer' }, output: { yes: 'boolean' },
    table: {
      rows: [{ id: 'all', when: {}, then: { yes: true } }],
      variants: { by: 'spare', of: [{ id: 'new', values: [false], cells: { all: { when: { count: { atMost: 9 } }, basis: { when: { count: null } } } }, otherwise: { then: { yes: false } }, state: 'approved' }] },
    },
    state: 'approved', ...OWNED, source: FOUND,
  }),
]

const COMMON = {
  object: part,
  connection: 'stock',
  input: PART_ID,
  effect: 'final',
  key: ['${run.caseId}'],
  keySentAs: 'none',
  check: { read: hasPart, expect: 'true' },
  limit: { max: 'none', reason: 'One part more or less does not matter.' },
  state: 'approved',
  ...OWNED,
} as const

export const putPart = action('put-part', { ...COMMON, call: ({ input }) => ({ method: 'PUT', path: '/parts/{partId}', answer: { kind: 'file', name: `Label ${input.partId}.pdf` } }), output: { file: file({ title: 'The label for the box' }) }, approval: { when: 'always', by: LEAD, people: 1, deadline: '1d', mail: { texts: { en: { subject: 'May we store it?', text: 'Please look.' } } }, outside: { people: [{ email: 'store@partner.test' }], enough: 1 }, standIn: role('store-head'), asBefore: { to: ({ input }) => [input.partId], for: ({ run }) => [run.caseId], within: '366d', first: 'ask' } }, source: [FOUND, { kind: 'person', ref: 'The lead of the store' }] })
export const boxPart = action('box-part', { ...COMMON, call: ({ input }) => ({ method: 'PATCH', path: '/boxes', xml: `<Box>${input.partId}</Box>`, answer: { kind: 'xml', namespaces: { stock: 'urn:stock' } } }), approval: { when: 'never', reason: 'It can be put back.' }, source: FOUND })
export const dropPart = action('drop-part', { ...COMMON, input: { ...PART_ID, by: fromPerson('name'), number: optional(fromPerson('id')) }, call: { method: 'DELETE', path: '/parts/{partId}' }, approval: { when: 'never', reason: 'It can be put back.' }, source: FOUND })
export const notePart = action('note-part', { ...COMMON, connection: 'desk', call: ({ input }) => ({ table: 'incident', change: 'create', values: { part: input.partId } }), approval: { when: 'never', reason: 'It is only a note.' }, source: FOUND })
// the one word for a name that is there already that the package of the contracts does not write
export const filePart = action('file-part', { ...COMMON, connection: 'manuals', input: { ...PART_ID, sheet: file() }, call: ({ input }) => ({ put: input.sheet, into: `Parts/${input.partId}`, whenThere: 'refuse' }), approval: { when: 'never', reason: 'Nothing that is there is changed.' }, source: FOUND })
export const tellCarrier = action('tell-carrier', { ...COMMON, connection: 'carrier', call: ({ input }) => ({ skill: 'fetch', ...CARRIER, message: input.partId, asksBack: 'nobody' }), approval: { when: 'never', reason: 'They only fetch what is ready.' }, source: FOUND })
// a branch of its own for a server without pull requests, and what a server says of a commit
const REPOSITORY = { repository: 'text', branch: 'text', commit: 'text' } as const
export const readChecks = read('read-checks', { connection: 'code', call: { git: 'checks', limit: 20 }, input: REPOSITORY, output: list({ name: 'text', state: 'text' }, { maxItems: 20 }), state: 'approved', ...OWNED, source: FOUND })
export const pushBranch = action('push-branch', { ...COMMON, connection: 'code', input: { ...PART_ID, ...REPOSITORY }, call: { git: 'push', newBranch: true }, approval: { when: 'never', reason: 'It is a branch of its own.' }, source: FOUND })
/** An agent with repositories wherever it works. */
export const mender = agent('mender', {
  role: 'You repair.', instructions: 'Look first.', model: 'main', mode: 'act', tools: [pushBranch], lists: { as: 'json', input: 'table', tools: 'itself', knowledge: 'json', answer: 'itself' }, input: PART_ID, output: { done: 'boolean' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 2,
  workbench: { image: 'general', repositories: [{ connection: 'code', repository: 'acme/shop', from: 'main', branch: 'agent/${input.partId}' }], checks: { within: '1h', tries: 1 }, keep: '1d' },
})

/** An agent of another package that may change something, as a helper of an agent that may too. */
const elsewhere = otherAgent('store-room', 'packer', { release: '~2', input: { part: 'text' }, output: { done: 'boolean' }, changes: true })
export const asker = agent('asker', {
  role: 'You ask.', instructions: 'Ask the packer.', model: 'main', mode: 'act', tools: [], lists: { as: 'table', input: 'itself', tools: 'json', knowledge: 'table' }, team: { helpers: [elsewhere] }, input: { part: 'text' }, output: { done: 'boolean' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 2,
})
const partFeed = template('part.xml', '<Part id="{{partId}}"/>')
export const keeper = agent('keeper', {
  role: 'You keep the store of spare parts.',
  instructions: 'Say with the tool read:has-part whether the part is there.',
  model: 'main',
  mode: 'read',
  tools: [hasPart],
  writeFiles: { kinds: ['docx', 'xlsx', 'pptx', 'pdf', 'md', 'txt', 'csv', 'html'], data: [{ id: 'part', name: 'Part', shape: { there: 'boolean' }, as: 'json', amounts: 'text', layout: 'readable' }] },
  input: PART_ID,
  output: { there: 'boolean' },
  chat: { openTo: [role('employee')], timeZone: 'UTC', keep: '1d', maxTurns: 5, budget: { money: money('0.50', 'EUR') }, history: { older: 'left_out' }, examples: ['Is the part there?'] },
  lists: { as: 'itself', input: 'json', tools: 'table', knowledge: 'itself', answer: 'json' },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 5,
})

/** Each class of information, of a document and of every case of a workflow. */
const papersOf = INFORMATION_CLASSES.map((one) => document(`paper-${one}`, { title: `A paper that is ${one}`, class: one, body: 'Parts are on the shelf.' }))
const casesOf = INFORMATION_CLASSES.map((one) =>
  workflow(`look-${one}`, { timeZone: 'UTC', case: { key: ({ input }) => input.partId, class: one, again: { open: 'nothing', over: 'nothing' } }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: PART_ID, deadline: '1d' }, (w) => {
    w.read('find', findParts, { partId: w.input.partId })
  }))

const counted = kept('counted', { entries: 'integer', keep: '30d' })

export const store = workflow(
  'store',
  {
    timeZone: 'UTC',
    case: { key: ({ input }) => input.partId, again: { open: 'tell', over: 'tell' } },
    triggers: [
      { id: 'by-event', kind: 'event', proof: 'signature' },
      { id: 'at-night', kind: 'schedule', cron: '0 3 * * *', whenMissed: 'never', input: { partId: 'all' }, tryAgain: { times: 1, errors: ['any'], longer: false } },
    ],
    input: PART_ID,
    kept: [counted],
    deadline: '1d',
    safeAgain: 'from_start',
  },
  (w) => {
    const with_ = { partId: w.input.partId }
    w.read('find', findParts, with_)
    w.read('find-again', findByQuery, with_)
    w.rule('judge', mayOrder, { spare: true, count: 1, boughtOn: '2026-06-01' })
    w.agent('keep', keeper, with_)
    w.action('put', putPart, with_, { onFailure: 'stop' })
    w.action('drop', dropPart, with_, { onFailure: 'continue' })
    w.action('note', notePart, with_)
    w.workbench('mended', mender, with_, { goal: 'It runs.', workbench: { image: 'general', repositories: [{ connection: 'code', repository: 'acme/shop', from: 'main' }], keep: '1d' }, budget: { money: money('0.10', 'EUR') }, timeout: '5m' })
    w.data('rows', (data) => {
      const columns: Record<string, ColumnSpec> = Object.fromEntries(COLUMN_TYPES.map((type, at) => [type, { type, ...(at % 2 ? { column: 'A' } : { heading: 'Part', optional: true }) }]))
      for (const [at, language] of LANGUAGE_NAMES.entries()) data.rows(`in_${at}`, '${input.photo}', columns, { language: language as Language, header: 1, sheet: at || 'Parts' })
    })
    w.ask('ask', {
      to: LEAD, question: 'Is the part there?', form: [{ id: 'there', label: 'There', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }] }], deadline: '1d',
      mail: { texts: { en: { subject: 'Is the part there?', text: 'Please look.', fields: { there: { label: 'Is it there?', help: 'In your store.', options: { yes: 'Yes, it is' } } } } }, allow: ['amount', 'person', 'text'] },
      outside: { people: [{ email: 'store@partner.test' }], files: ['${input.photo}'] },
    })
    for (const enough of ['one', 'all', 'each_group'] as const) {
      w.ask(`ask-${enough.replace('_', '-')}`, {
        to: LEAD, question: 'Is the part there?', form: [{ id: 'there', label: 'There', kind: 'date' }], deadline: '1d', mail: { texts: { en: { subject: 'Is the part there?', text: 'Please look.' } } },
        outside: { people: [{ email: 'store@partner.test', group: 'Store' }], enough },
      })
    }
    w.remember('count', counted, { put: 7 })
    for (const as of ['docx', 'pdf', 'pptx', 'md', 'txt', 'html'] as const) w.writeFile(`text-${as}`, { name: 'Part', content: 'The part {{partId}}.', with: with_, as })
    for (const as of ['xlsx', 'csv', 'html'] as const) w.writeFile(`table-${as}`, { name: 'Parts', rows: '${steps.find.output}', as })
    w.writeFile('part-html', { name: 'Part', blocks: [{ heading: 'The part {{partId}}' }, { heading: 'Where', level: 3 }, { heading: 'In the store', level: 4 }], with: with_ })
    for (const as of ['base64', 'base64url', 'hex', 'jws'] as const) for (const way of ['rsa-sha256', 'rsa-pss-sha256'] as const) w.sign(`signed-${as}-${way}`, { value: with_.partId, way, key: 'parts', layout: { as } })
    w.decrypt('opened', { value: with_.partId, way: 'openpgp', key: 'parts', agentsMayRead: true, onFailure: 'continue' })
    w.writeFile('part-xml', { name: 'Part', template: partFeed, with: with_, as: 'xml' })
    w.writeFile('part-json', { name: 'Part', value: with_, shape: PART_ID, as: 'json', amounts: 'text', layout: 'readable' })
    w.end('stored')
  },
)

const FAULTS = ['lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'] as const

export const waits = testCase('waits', {
  workflow: store,
  input: { partId: 'p-1' },
  answers: [{ step: 'put', by: LEAD, answer: 'yes' }],
  faults: FAULTS.map((fault) => ({ connection: 'stock', fault })),
  kept: [{ name: counted, has: [7] }],
  expect: { state: 'waiting', kept: [{ name: counted, has: [7], hasNot: [8] }] },
})

// --- Judges ----------------------------------------------------------------------------------------------------------------------------------

export const ready = READY_JUDGES.map((id) => judge(id, { ready: id, version: 1 }))
/** Every kind of value that a program of one's own can have. */
export const byProgram = judge('by-program', {
  code: {
    program: judgeProgram('by-program', { language: 'javascript', text: "export const judge = (seen, { most, isStrict, words, unit }) => ({ mark: isStrict && words.length > most ? 'wrong' : 'right', reason: unit })\n" }),
    values: { most: 3, isStrict: true, words: ['part', 'box'], unit: 'words' },
  },
})
/** The ready groups that `lending` does not compare, and every test of the agent as a case. */
export const sameForAll = testCase('same-for-all', { agent: keeper, input: { partId: 'Anna Berger' }, expect: { alike: { person: { name: 'Anna Berger', address: 'Berger' }, compare: ['address', 'name'], cases: 'all' } } })
/** A flag, and a cell with nothing in it. */
export const rowsBack = testCase('rows-back', { agent: keeper, talk: [{ says: 'Which parts are there?', answer: { rows: [['p-1', 7, true], ['p-2', null, false]] } }], expect: { state: 'done' } })
export const judged = testCase('judged', {
  agent: keeper,
  input: { partId: 'p-1' },
  expect: {
    output: ['${output.there}'],
    judges: [
      ...ready.map((one) => ({ judge: one, ...(one.id === 'same-meaning' && { known: 'The part is there.' }) })),
      ...(['all', 'any', 'none'] as const).map((how) => ({ check: { kind: 'contains', words: ['true'], how } as const })),
      ...(['characters', 'words'] as const).map((of) => ({ check: { kind: 'length', of, max: 9 } as const })),
      ...JUDGE_LANGUAGES.map((language) => ({ check: { kind: 'language', language } as const })),
      { check: { kind: 'personal_data', only: JUDGE_PERSONAL } },
    ],
  },
})

/** What people say who are asked for an approval. */
const wishes = (['yes', 'no', 'none'] as const).map((approvals) => wish(`part-${approvals}`, { with: { workflow: store, letter: 'partId' }, wants: 'To know where the part is.', approvals }))

export default agentPackage({
  name: 'each-value',
  version: '1.0.0',
  title: 'Each value',
  description: 'Each fixed value and each form of a value that the format takes.',
  owner: LEAD,
  contentRules: {
    data: [
      { kinds: CONTENT_SHAPES.filter((kind) => kind !== 'secret'), places: ['to_model'], then: 'note' },
      { kinds: ['secret'], places: ['to_system'], then: 'refuse' },
      { kinds: ['card'], places: ['input'], then: 'ask' },
    ],
    hiddenAs: { date: 'year', link: 'whole' },
    own: (['note', 'hide', 'ask', 'refuse', 'by_severity'] as const).map((then) => ({ name: `Words to ${then}`, words: [`word to ${then}`], then, severity: 'medium' as const })),
    topics: (['note', 'approval', 'refuse'] as const).map((then) => ({ name: `What to ${then}`, about: `Something that this package wants to ${then}.`, then })),
    harm: (['low', 'medium', 'high'] as const).map((level, index) => ({ kinds: CONTENT_HARMS, level, then: (['note', 'ask', 'refuse'] as const)[index]! })),
    onlyTopics: { topics: [{ name: 'Parts', about: 'Parts, boxes and shelves' }], sure: 'loose', several: 'allowed_part', then: 'note', says: 'I can help you with parts.', away: 'go_on' },
    sense: { then: 'refuse', says: { en: 'Pardon?', any: '?' } },
    severity: { then: { low: 'note', medium: 'warn', high: 'ask' }, of: Object.fromEntries([...CONTENT_SHAPES, ...ORDER_MARKS, ...QUESTION_IDS].map((kind) => [kind, 'critical'])) },
    judged: { sets: Object.fromEntries(SETS_WITH_QUESTIONS.map((law) => [law, QUESTION_IDS.filter((id) => questionOf(id).sets[law] !== undefined)])), own: (['low', 'medium', 'high', 'critical'] as const).map((severity) => ({ name: `Rule that is ${severity}`, rule: `Something that is ${severity} is not written here.`, severity })), away: 'ask', most: { seconds: 60 } },
  },
  connections: { stock: { kind: 'http', access: 'itself' }, carrier: { kind: 'a2a', access: 'itself' }, warehouse: { kind: 'sql', access: 'person' }, desk: { kind: 'servicenow', access: 'itself' }, code: { kind: 'git', access: 'itself' }, manuals: { kind: 'sharepoint', access: 'person' }, papers: { kind: 'documents', access: 'itself' }, rules: { kind: 'knowledge', base: 'parts', access: 'itself' } },
  models: { main: { testedWith: 'maker/model-large-1' } },
  contents: [byProgram, store, ...papersOf, ...casesOf, ledger, boxes, howManyBoxes, partShelf, shelfPart, partPart, keptPart, keptWord, ...keptYears, ...openDays, readManual, byItsWords!, byItsMeaning!, byAnyAge!, byTheNewest!, byFields, fieldsOfText, askParts, partInJson, partsWithCommas!, partsWithLines!, askCarrier, boxPart, filePart, readChecks, tellCarrier, waits, judged, rowsBack, sameForAll, asker, ...manyRows, ...variants, ...wishes],
})
