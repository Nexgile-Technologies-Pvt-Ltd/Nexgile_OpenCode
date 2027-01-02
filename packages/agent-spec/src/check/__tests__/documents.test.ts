/** Where the codes about documents begin and end, and what is wrong with the documents of a test. The mistakes themselves are in `codes.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { type Change, EXAMPLES, swap, write } from '../examples/index.ts'
import { codes, found } from './helpers.ts'

const LETTERS = 'agents/letters.yaml'
const CLERK = 'agents/clerk.yaml'
const READ = 'ontology/reads/find-letters.yaml'
const ACTION = 'ontology/actions/write-note.yaml'

/** The letters lie in a document system. */
const documents = (use: 'explain' | 'decide' | null): [Change, ...Change[]] => [
  swap(READ, 'object: customer\nconnection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n', `connection: handbook\ncall: { search: "\${input.customerId}", limit: 5 }\n${use === null ? '' : `use: ${use}\n`}`),
  swap('connections.yaml', 'connections:\n', 'connections:\n  handbook: { kind: sharepoint, title: The letters, access: person }\n'),
]
const answers = (fields: string, required = 'summary'): [Change, ...Change[]] => [
  swap(LETTERS, '    complaints: { type: integer, minimum: 0, description: "How many letters are complaints." }\n    summary: { type: string, maxLength: 1000 }\n  required: [complaints, summary]', `    ${fields}\n  required: [${required}]`),
]

/** A person looks at each note anyway. */
const always = swap(ACTION, 'approval: { when: never, reason: "A note costs nothing, and can be taken away." }', 'approval: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }')

describe('an answer that is compared with documents', () => {
  const TEXT = 'summary: { type: string, maxLength: 1000 }'
  test('one number is enough, and only a read for a decision needs it', () => {
    expect(codes('credit', ...documents('decide'), always)).toEqual([])
    expect(codes('credit', ...documents('explain'), ...answers(TEXT))).toEqual([])
    expect(codes('credit', ...documents(null), ...answers(TEXT))).toEqual([])
    // the letters come from a system that is no document system
    expect(codes('credit', ...answers(TEXT))).toEqual([])
  })
  test.each([
    ['a day', 'summary: { type: string, format: date }', true],
    ['an amount', 'summary: { type: string, format: decimal, currency: EUR }', true],
    ['a choice', 'summary: { type: string, enum: [good, bad] }', true],
    ['yes or no', 'summary: { type: boolean }', true],
    ['a list of choices', 'summary: { type: array, items: { type: string, enum: [good, bad] } }', true],
    ['a field in a field', 'summary: { type: object, properties: { days: { type: integer } } }', true],
    ['a list of texts', 'summary: { type: array, items: { type: string, maxLength: 100 } }', false],
    ['a text in a field', 'summary: { type: object, properties: { why: { type: string, maxLength: 100 } } }', false],
    ['an address', 'summary: { type: string, format: email }', false],
  ])('%s', (_, field, isCompared) => {
    expect(codes('credit', ...documents('decide'), ...answers(field), always)).toEqual(isCompared ? [] : [`DECISION_NOT_COMPARED ${LETTERS} output`])
  })
})

describe('how a question is compared (#1994)', () => {
  /** The letters lie in the package itself. */
  const own = (by: string): [Change, ...Change[]] => [
    swap(READ, 'object: customer\nconnection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n', `connection: handbook\ncall: { search: "\${input.customerId}"${by}, limit: 5 }\n`),
    swap('connections.yaml', 'connections:\n', 'connections:\n  handbook: { kind: documents, title: The letters, access: itself }\n'),
    write('documents/handbook.md', '---\nid: handbook\ntitle: Handbook\n---\n\n# Letters\n\nEach letter gets an answer within two days.\n'),
  ]
  test.each(['', ', by: words', ', by: meaning', ', by: both'])('the documents of the package know every way: %j', (by) => {
    expect(codes('credit', ...own(by))).toEqual([])
  })
  test('another system searches in its own way, and the answer says what to do', () => {
    for (const by of ['words', 'meaning', 'both']) {
      const changes = documents(null).with(0, swap(READ, 'object: customer\nconnection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n', `connection: handbook\ncall: { search: "\${input.customerId}", by: ${by}, limit: 5 }\n`)) as [Change, ...Change[]]
      expect(codes('credit', ...changes)).toEqual([`WRONG_CONNECTION ${READ} call.by`])
    }
  })
  test('a way that does not exist is no way', () => expect(codes('credit', ...own(', by: magic')).join()).toContain(READ))
})

describe('an agent that searches and acts', () => {
  const searching: [Change, ...Change[]] = [swap(CLERK, 'tools: [read:get-customer, action:write-note]', 'tools: [read:get-customer, read:find-letters, action:write-note]'), swap('policies/finance.cedar', 'permit (principal == Agent::"clerk", action in [', 'permit (principal == Agent::"clerk", action in [Action::"find-letters", ')]
  test('with each kind of search, and not with another read', () => {
    for (const use of ['explain', 'decide', null] as const) expect(codes('credit', ...documents(use), ...searching)).toEqual([`ACTS_ON_DOCUMENTS ${CLERK} tools[2]`])
    expect(codes('credit', ...searching)).toEqual([])
  })
  test('when a person looks at each of its actions anyway, there is nothing to say', () => {
    expect(codes('credit', ...documents('decide'), ...searching, always)).toEqual([])
  })
  test('an agent that may only read does nothing', () => {
    expect(codes('credit', ...documents('decide'), ...searching, swap(CLERK, 'mode: act', 'mode: read'))).not.toContain(`ACTS_ON_DOCUMENTS ${CLERK} tools[2]`)
  })
})

describe('another agent between the decision and the action', () => {
  const WORKFLOW = 'workflows/refund.yaml'
  const example = EXAMPLES.find(({ code }) => code === 'DECISION_PASSED_ON')!
  const FOUND = [`DECISION_PASSED_ON ${WORKFLOW} steps[1]`]
  const passedOn = (...more: Change[]) => codes('refund', ...example.changes, ...more)
  const direct = swap(WORKFLOW, 'amount: ${steps.summary.output.amount}\n            on_failure:', 'amount: ${steps.read-letter.output.amount}\n            on_failure:')

  test('an action by its answer waits, and one by the decision itself does not', () => {
    expect(passedOn()).toEqual(FOUND)
    expect(passedOn(direct)).toEqual([])
  })
  test('also when a rule or the way of the workflow goes by its answer', () => {
    expect(passedOn(direct, swap(WORKFLOW, '      amount: ${steps.read-letter.output.amount}\n      status:', '      amount: ${steps.summary.output.amount}\n      status:'))).toEqual(FOUND)
    expect(passedOn(direct, swap(WORKFLOW, 'when: ${steps.decide.output.allowed}', "when: ${steps.decide.output.allowed} and ${steps.summary.output.reason} == 'broken'"))).toEqual(FOUND)
  })
  test('not when it has not heard of the decision, and not when nothing was decided by documents', () => {
    expect(passedOn(swap(WORKFLOW, 'letter: "${steps.read-letter.output.reason}"', 'letter: "${input.letter}"'))).toEqual([])
    expect(passedOn(swap('ontology/reads/find-rules.yaml', 'use: decide', 'use: explain'))).toEqual([])
  })

  const lead = 'DECISION_PASSED_ON agents/lead.yaml team'
  test('a team in which one decides and another one acts', () => {
    expect(codes('credit', ...documents('decide'))).toEqual([lead])
    expect(codes('credit', ...documents('explain'))).toEqual([])
  })
  test.each([
    ['says something else', 'reliable', 'enum: [good, unsure, bad]', 'enum: [good, bad]', true],
    ['only repeats what its helper has decided', 'complaints', '{ type: string, enum: [good, unsure, bad] }', '{ type: integer }', false],
  ])('an agent with a helper that decides: %s', (_, field, from, to, isFound) => {
    const found = codes(
      'credit', ...documents('decide'),
      swap('agents/lead.yaml', '    reliable: { type: string, enum: [good, unsure, bad] }', `    ${field}: { type: string, enum: [good, unsure, bad] }`.replace(from, to)), swap('agents/lead.yaml', 'required: [reliable, why]', 'required: [why]'),
      swap('workflows/credit.yaml', '        - { id: small, title: Allowed, kind: end, result: allowed }', '        - { id: note, title: Note it, kind: action, action: write-note, with: { customerId: "${input.customerId}", note: "${steps.assess.output.why}" }, on_failure: continue }'),
    )
    expect(found.includes('DECISION_PASSED_ON workflows/credit.yaml steps[0]')).toBe(isFound)
  })
})

describe('the documents with which a test begins', () => {
  const TEST = 'tests/small.yaml'
  /** A test with this below `start.handbook`, and the findings about it. */
  const findings = (written: string, connection = 'handbook') =>
    found('credit', ...documents('decide'), swap(TEST, 'start:\n', `start:\n  ${connection}:\n${written.replace(/^/gm, '    ')}\n`)).filter(({ file }) => file === TEST)
  const says = (written: string) => findings(written).map(({ code, path, message }) => `${path.slice(2).join('.')} ${code}: ${message}`)
  const DOCUMENT = '- title: Letters\n  text: The letters.\n'

  test('can say who sees them, who has approved them and what changes', () => {
    expect(findings('[]')).toEqual([])
    expect(findings(DOCUMENT)).toEqual([])
    expect(findings(`${DOCUMENT}  version: "3.0"
  changed_at: 2027-01-31T14:30:00Z
  seen_by: []
  approved: { owner: role:finance-lead, version: "2.0", from: 2027-01-01, until: 2027-12-31, for: { country: [DE, AT] } }
  changes:
    - { after: 1h, seen_by: [mia.member] }
    - { after: 2h, version: "4.0", title: New letters, text: New ones. }`)).toEqual([])
  })
  test('a document of 100,000 characters, and one more', () => {
    const long = (length: number) => says(`- title: Letters\n  text: ${'a'.repeat(length)}`)
    expect([long(100_000), long(100_001)]).toEqual([[], ['0.text wrong_value: This text has at most 100000 characters. It has 100001.']])
  })
  test('a mistake is named with its line and with what to write', () => {
    expect(findings(`${DOCUMENT}  aproved: { owner: role:finance-lead }`)).toEqual([
      { code: 'unknown_field', severity: 'error', file: TEST, path: ['start', 'handbook', 0, 'aproved'], line: 8, column: 7, message: expect.stringContaining('Did you mean "approved"?'), fix: `Write "approved" in place of "aproved" in "start.handbook[0]" in ${TEST}.` },
    ])
  })
  test.each([
    ['one document alone', '{ title: Letters, text: The letters. }', [' wrong_type: ']],
    ['the form of another system', 'letters: [{ title: Letters }]', [' wrong_type: ']],
    ['no text, beside the files of the sites', 'documents: [{ title: Letters }]\nfiles: []', ['documents.0.text missing: ']],
    ['no text', '- title: Letters', ['0.text missing: ']],
    ['no owner', `${DOCUMENT}  approved: { until: 2027-12-31 }`, ['0.approved.owner missing: ']],
    ['an owner who is no role', `${DOCUMENT}  approved: { owner: finance }`, ['0.approved.owner wrong_value: ']],
    ['a day that there is not', `${DOCUMENT}  approved: { owner: role:finance-lead, until: 2027-02-30 }`, ['0.approved.until wrong_value: There is no day 2027-02-30']],
    ['no case at all', `${DOCUMENT}  approved: { owner: role:finance-lead, for: { country: [] } }`, ['0.approved.for.country wrong_value: ']],
    ['a new text under the old version', `${DOCUMENT}  changes: [{ after: 1h, text: New ones. }]`, ['0.changes.0 wrong_value: Say the "version" too']],
    ['a change of nothing', `${DOCUMENT}  changes: [{ after: 1h }]`, ['0.changes.0 wrong_value: Say what is different']],
    ['no time', `${DOCUMENT}  changes: [{ seen_by: [] }]`, ['0.changes.0.after missing: ']],
  ])('%s', (_, written, wrong) => {
    const all = says(written)
    expect(all.length).toBe(wrong.length)
    for (const [i, start] of wrong.entries()) expect(all[i]!.replace(/^\./, '')).toStartWith(start)
  })
  test('what another system holds is its own matter', () => {
    expect(findings('- anything: [1, 2]', 'archive')).toEqual([expect.objectContaining({ code: 'UNKNOWN_NAME' })])
    expect(codes('credit', ...documents('decide'), swap(TEST, '    customers:\n', '    letters: { any: thing }\n    customers:\n')).filter((one) => one.includes(TEST))).toEqual([])
  })
})

describe('the documents of the package itself', () => {
  const own = (access: string, use: 'explain' | 'decide'): [Change, ...Change[]] => [
    ...documents(use), swap('connections.yaml', 'kind: sharepoint, title: The letters, access: person', `kind: documents, access: ${access}`),
    write('documents/letters.md', '---\nid: letters\ntitle: Letters\n---\n\n# Letters\n\nHow customers write.\n'),
  ]
  const about = (...changes: [Change, ...Change[]]) => codes('credit', ...changes).filter((one) => /^(NO_DOCUMENTS|DOCUMENTS_CANNOT_DECIDE|WRONG_CONNECTION) /.test(one))

  test('explain, with an account of the agent', () => expect(about(...own('itself', 'explain'))).toEqual([]))
  test('never decide, and never with the account of a person', () => {
    expect(about(...own('person', 'decide')).map((one) => one.split(' ')[0])).toEqual(['WRONG_CONNECTION', 'DOCUMENTS_CANNOT_DECIDE'])
  })
  test('a test begins with the same ones, and nothing goes wrong there', () => {
    const TEST = 'tests/small.yaml'
    expect(about(...own('itself', 'explain'), swap(TEST, 'start:\n', 'faults: [{ connection: handbook, fault: slow }]\nstart:\n  handbook: []\n')))
      .toEqual([`WRONG_CONNECTION ${TEST} faults[0].connection`, `WRONG_CONNECTION ${TEST} start.handbook`])
  })
})

describe('a knowledge base of the area (#1995)', () => {
  const HTTP = 'object: customer\nconnection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n'
  const base = (connection: string, call = 'search: "${input.customerId}", limit: 5', more = ''): [Change, ...Change[]] => [
    swap(READ, HTTP, `connection: letters\ncall: { ${call} }\n${more}`), swap('connections.yaml', 'connections:\n', `connections:\n  letters: { ${connection} }\n`),
  ]
  const KNOWN = 'kind: knowledge, base: letters'
  const LETTER = write('documents/letters.md', '---\nid: letters\ntitle: Letters\n---\n\n# Letters\n\nHow customers write.\n')

  test.each(['', ', by: words', ', by: meaning', ', by: both'])('is searched in every way, for its agents and for a person: %j', (by) => {
    for (const access of ['itself', 'person']) expect(codes('credit', ...base(`${KNOWN}, access: ${access}`, `search: "\${input.customerId}"${by}, limit: 5`))).toEqual([])
  })
  test('decides, because its owner approves its versions, and then the answer needs something to compare', () => {
    expect(codes('credit', ...base(`${KNOWN}, access: itself`, undefined, 'use: decide\n'), always)).toEqual([])
    expect(codes('credit', ...base(`${KNOWN}, access: itself`, undefined, 'use: decide\n'), ...answers('summary: { type: string, maxLength: 1000 }'))).toEqual([`DECISION_NOT_COMPARED ${LETTERS} output`])
  })
  test('needs its name, and nothing else has one', () => {
    expect(found('credit', ...base('kind: knowledge, access: itself')).map(({ path, message }) => `${path.join('.')}: ${message}`)).toEqual(['connections.letters.base: Say which knowledge base of the area it is: "base: refund-rules". Several are searched as one with "bases: [travel, it-help]", or with "label: service".'])
    for (const field of ['base: letters', 'test_documents: []']) {
      expect(found('credit', ...base(`kind: sharepoint, access: itself, ${field}`)).map(({ path, message }) => `${path.join('.')}: ${message}`))
        .toEqual([`connections.letters.${field.split(':')[0]}: Only a connection of the kind "knowledge" has "${field.split(':')[0]}". Take it out, or write "kind: knowledge".`])
    }
    expect(found('credit', ...base('kind: knowledge, base: "Letters!", access: itself')).map(({ path }) => path.join('.'))).toEqual(['connections.letters.base'])
  })
  test('has no facts, and nothing is written there', () => {
    expect(codes('credit', ...base(`${KNOWN}, access: itself`, 'facts: "${input.customerId}", steps: 2, limit: 20'))).toEqual([`WRONG_CONNECTION ${READ} call`])
    expect(codes('credit', ...base(`${KNOWN}, access: itself`), swap(ACTION, 'connection: ledgerly', 'connection: letters'))).toContain(`WRONG_CONNECTION ${ACTION} call`)
  })
  test('documents of the package stand in for it, when they are there and named once', () => {
    expect(codes('credit', ...base(`${KNOWN}, access: itself, test_documents: [letters]`), LETTER)).toEqual([])
    const [missing, ...others] = found('credit', ...base(`${KNOWN}, access: itself, test_documents: [leters]`), LETTER)
    expect(others).toEqual([])
    expect(missing).toMatchObject({ code: 'UNKNOWN_NAME', file: 'connections.yaml', path: ['connections', 'letters', 'test_documents', 0], message: 'There is no document "leters" in this package. Did you mean "letters"?' })
    expect(found('credit', ...base(`${KNOWN}, access: itself, test_documents: [letters, letters]`), LETTER).map(({ message }) => message)).toEqual(['"letters" stands here twice.'])
  })
  test('a test can begin with documents of its own, and something can go wrong there', () => {
    const TEST = 'tests/small.yaml'
    const begins = (documents: string) => found('credit', ...base(`${KNOWN}, access: person`), swap(TEST, 'start:\n', `faults: [{ connection: letters, fault: slow }]\nstart:\n  letters: ${documents}\n`)).map(({ code, path }) => `${code} ${path.join('.')}`)
    expect(begins('[{ title: Letters, text: How customers write., seen_by: [mia], changed_at: "2027-01-04T08:00:00Z" }]')).toEqual([])
    // a base makes its versions itself, and its owner approves them as a whole
    for (const field of ['version: "2.0"', 'approved: { owner: role:head, until: 2027-12-31 }', 'changes: []']) expect(begins(`[{ title: Letters, text: How customers write., ${field} }]`)).toHaveLength(1)
    expect(begins('{ title: Letters }')).toHaveLength(1)
  })
})

describe('only the documents that fit (#1997)', () => {
  const HTTP = 'object: customer\nconnection: ledgerly\ncall: { method: GET, path: "/customers/{customerId}/letters" }\n'
  const asks = (call: string, kind = 'kind: knowledge, base: letters'): [Change, ...Change[]] => [
    swap(READ, HTTP, `connection: letters\ncall: { search: "\${input.customerId}", ${call} }\n`), swap('connections.yaml', 'connections:\n', `connections:\n  letters: { ${kind}, access: itself }\n`),
  ]
  const said = (call: string, ...more: Change[]) => found('credit', ...asks(call), ...more).map(({ path, message }) => `${path.join('.')}: ${message}`)

  test('by fixed values, by the case and by the day, and the settings of the base say how many', () => {
    for (const where of ['{ field: country, is: equals, value: DE }', '{ field: Gültig ab, is: at_most, today: true, or_empty: true }', '{ field: version, is: one_of, value: [1, 2.5, true, DE] }', '{ field: valid from, is: less, value: "2027-01-31" }', '{ field: country, is: is_empty }']) {
      expect(said(`where: [${where}]`)).toEqual([])
    }
  })
  test.each([
    ['nothing to compare with', '{ field: country, is: equals }', 'value: Say what the field is compared with: "value", "case" or "today".'],
    ['two things to compare with', '{ field: country, is: equals, value: DE, case: country }', 'case: The field is compared with one thing. Take "case" out.'],
    ['a value for a field that is empty', '{ field: country, is: is_empty, value: DE }', 'value: "is_empty" compares with nothing. Take "value" out.'],
    ['two answers for a document without the field', '{ field: country, is: is_not_empty, or_empty: true }', 'or_empty: "is_not_empty" says already what a document without the field is. Take "or_empty" out.'],
    ['a day that a word begins with', '{ field: from, is: begins_with, today: true }', 'is: A day is compared with "at_most", "at_least", "less", "more", "equals" or "not_equals".'],
    ['a word that is smaller', '{ field: country, is: less, value: DE }', 'value: What is smaller or larger is a number, or a day in quotes such as "2027-01-31".'],
  ])('%s is refused', (_, where, message) => {
    expect(said(`where: [${where}]`)).toEqual([`call.where.0.${message}`])
  })
  test('no condition at all is a mistake, and so is a place that is no path', () => {
    expect(said('where: []')).toHaveLength(1)
    expect(said('where: [{ field: country, is: equals, case: "${input.country}" }]')).toEqual(['call.where.0.case: Write the name of a field of the case, such as "country" or "customer.country".'])
  })
  test('how much newer documents count more, for one search', () => {
    for (const age of ['{ counts: a_little }', '{ counts: not_at_all }', '{ counts: much, day: made }', '{ half_after_days: 1 }', '{ half_after_days: 36500, never_below: 0.05, field: Gültig ab }', '{ counts: a_little, field: valid from }']) expect(said(`age: ${age}`)).toEqual([])
  })
  test.each([
    ['nothing said', '{ day: made }', 'counts: Say how much the age counts: "counts" or "half_after_days".'],
    ['two ways', '{ counts: much, half_after_days: 90 }', 'half_after_days: The age counts in one way. Take "counts" or "half_after_days" out.'],
    ['a least weight beside a word', '{ counts: much, never_below: 0.5 }', 'never_below: "never_below" stands beside "half_after_days". Take it out.'],
    ['two days', '{ counts: much, day: made, field: valid from }', 'field: One day counts. Take "day" or "field" out.'],
    ['a day that does not count', '{ counts: not_at_all, field: valid from }', 'field: When the age does not count, no day does. Take "field" out.'],
    ['a day that nobody knows', '{ counts: much, day: read }', 'day: Write "changed" or "made". A day that stands in a field of the documents is named with "field".'],
    ['a word that nobody knows', '{ counts: a lot }', 'counts: Write "not_at_all", "a_little" or "much".'],
  ])('the age, with %s, is refused', (_, age, message) => {
    expect(said(`age: ${age}`)).toEqual([`call.age.${message}`])
  })
  test('the age, with numbers outside of the limits, is refused', () => {
    for (const age of ['{ half_after_days: 0 }', '{ half_after_days: 36501 }', '{ half_after_days: 2.5 }', '{ half_after_days: 90, never_below: 0 }', '{ half_after_days: 90, never_below: 1 }']) expect(said(`age: ${age}`)).toHaveLength(1)
  })
  test('the day on which a document has to hold is a field of the input, or a day (#2215)', () => {
    for (const day of ['"${input.customerId}"', '"${ input.customerId }"', '"2026-12-28"', '2026-12-28']) expect(said(`holds_on: ${day}`)).toEqual([])
    for (const day of ['last December', '"28 December 2026"', '"2026-02-30"']) expect(said(`holds_on: ${day}`)).toEqual(['call.holds_on: Write a field of the input that holds the day, such as "${input.day}", or a day in quotes such as "2026-12-28".'])
    expect(said('holds_on: "${input.orderDay}"')[0]).toStartWith('call.holds_on: ')
  })
  test('each connection with documents of the company knows when they hold, and the web does not', () => {
    for (const kind of ['kind: documents', 'kind: sharepoint', 'kind: knowledge, base: terms']) {
      expect(codes('credit', ...asks('limit: 5, holds_on: "${input.customerId}"', kind), write('documents/letters.md', '---\nid: letters\ntitle: Letters\n---\n\n# Letters\n\nHow customers write.\n'))).toEqual([])
    }
    expect(codes('credit', ...asks('limit: 5, holds_on: "${input.customerId}"', 'kind: web'))).toContain(`WRONG_CONNECTION ${READ} call.holds_on`)
  })
  test('only a knowledge base has fields, and settings that say how many', () => {
    const LETTER = write('documents/letters.md', '---\nid: letters\ntitle: Letters\n---\n\n# Letters\n\nHow customers write.\n')
    for (const kind of ['kind: documents', 'kind: sharepoint']) {
      expect(codes('credit', ...asks('limit: 5, where: [{ field: country, is: equals, value: DE }]', kind), LETTER)).toEqual([`WRONG_CONNECTION ${READ} call.where`])
      expect(codes('credit', ...asks('limit: 5, age: { counts: much }', kind), LETTER)).toEqual([`WRONG_CONNECTION ${READ} call.age`])
      expect(found('credit', ...asks('by: words', kind).with(0, swap(READ, HTTP, 'connection: letters\ncall: { search: "${input.customerId}" }\n')) as [Change, ...Change[]], LETTER).map(({ path, fix }) => `${path.join('.')}: ${fix.split('"')[1]}`)).toEqual(['call: limit: 5'])
    }
  })
  describe('a field of the case', () => {
    const of = (path: string) => said(`where: [{ field: customer, is: equals, case: ${path} }]`)
    test('is in the input of every agent that asks, or of the one that asks the helper', () => {
      expect(of('customerId')).toEqual([])
      const [first, ...others] = of('country')
      expect(others.length).toBeLessThan(4)
      expect(first).toStartWith('call.where.0.case: The read "find-letters" searches only in the documents that fit "country" of the case, and the input of the agent "')
      expect([first, ...others].join('\n')).toContain('whose helper "letters" asks it, has no field "country". Nothing would ever be searched there.')
    })
    test('is a text, a number or a list of them', () => {
      expect(of('customerId.name').join()).toContain('has no fields in "customerId"')
    })
    test('is in the input of the read, when a step of the workflow asks it', () => {
      const step = (path: string) => found('knowledge', swap('ontology/reads/look-into-handbook.yaml', 'today: true', `case: ${path}`), swap('workflows/refund-question.yaml', 'steps:\n', 'steps:\n  - { id: look, kind: read, read: look-into-handbook, title: Look, with: { question: "${input.question}" } }\n')).flatMap(({ code, message }) => (code === 'CASE_WITHOUT_FIELD' ? [message] : []))
      expect(step('question')).toEqual([])
      expect(step('country')).toEqual([
        'The read "look-into-handbook" searches only in the documents that fit "country" of the case, and the input of the agent "refund-answers" has no field "country". Nothing would ever be searched there.',
        'The read "look-into-handbook" searches only in the documents that fit "country" of the case, and the input of the read itself, which a step asks, has no field "country". Nothing would ever be searched there.',
      ])
    })
  })
  test('a document of the package says what is known about it', () => {
    const LETTER = (fields: string) => write('documents/letters.md', `---\nid: letters\ntitle: Letters\nfields: ${fields}\n---\n\n# Letters\n\nHow customers write.\n`)
    const kind = 'kind: knowledge, base: letters, test_documents: [letters]'
    for (const fields of ['{ country: DE }', '{ country: [DE, AT], valid from: 2027-01-01, version: 2, binding: true }']) expect(codes('credit', ...asks('by: both', kind), LETTER(fields))).toEqual([])
    for (const fields of ['{ "1st": DE }', '{ country: [] }', '{ country: { code: DE } }', `{ country: ${'x'.repeat(201)} }`, `{ ${Array.from({ length: 31 }, (_, i) => `f${i}: 1`).join(', ')} }`]) expect(codes('credit', ...asks('by: both', kind), LETTER(fields)).length).toBeGreaterThan(0)
  })
})
