import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { joinOrAsk, joinPackages, joinTexts, type Conflict } from '../index.ts'

const WORKFLOW = `# The refund of a customer
format: nexgile.agents/v1
id: refund
title: Refund   # shown in the list

steps:
  # Reads the invoice first
  - id: read-invoice
    title: Read the invoice
    after: []
    with:
      id: "\${input.invoiceId}"

  - id: decide
    title: Decide
    after: [read-invoice]
    # Nobody may skip this
    when: "decimal(\${input.amount}) > 0"

  - id: book
    title: Book the refund
    after: [decide]
    on_failure:
      ask: role:finance-lead

deadline: 48h
# The end
`

const ACTION = `id: book-refund
title: Book a refund
limit: { sum_of: "\${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }
approval:
  when: "decimal(\${input.amount}) > 500"   # agreed with finance
  by: role:finance-lead
  deadline: 48h
valid: { from: 2027-01-01, until: null }
`

const join = (base: string, theirs: string, mine: string, file = 'workflows/refund.yaml') => {
  const joined = joinPackages(new Map([[file, base]]), new Map([[file, theirs]]), new Map([[file, mine]]))
  return joined.kind === 'joined' ? { text: joined.files.get(file)!, both: joined.both } : { conflicts: joined.conflicts }
}
const text = (base: string, theirs: string, mine: string, file?: string): string => {
  const joined = join(base, theirs, mine, file)
  if (!('text' in joined)) throw new Error(`conflict: ${JSON.stringify(joined.conflicts)}`)
  return joined.text!
}
const conflicts = (base: string, theirs: string, mine: string, file?: string): Conflict[] => {
  const joined = join(base, theirs, mine, file)
  if (!('conflicts' in joined)) throw new Error(`joined: ${joined.text}`)
  return joined.conflicts!
}
const change = (source: string, from: string, to: string): string => {
  expect(source.split(from).length - 1).toBe(1)
  return source.replace(from, () => to)
}

describe('files', () => {
  const files = (entries: Record<string, string>) => new Map(Object.entries(entries))
  const base = files({ 'agents/a.yaml': 'id: a\n', 'agents/b.yaml': 'id: b\n', 'agents/c.yaml': 'id: c\n' })

  test('changes of different files are joined: changed, new and deleted', () => {
    const joined = joinPackages(
      base,
      files({ 'agents/a.yaml': 'id: a\ntitle: A\n', 'agents/b.yaml': 'id: b\n', 'agents/c.yaml': 'id: c\n', 'agents/d.yaml': 'id: d\n' }),
      files({ 'agents/a.yaml': 'id: a\n', 'agents/b.yaml': 'id: b\ntitle: B\n', 'agents/e.yaml': 'id: e\n' }),
    )
    expect(joined).toEqual({ kind: 'joined', both: [], files: files({ 'agents/a.yaml': 'id: a\ntitle: A\n', 'agents/b.yaml': 'id: b\ntitle: B\n', 'agents/d.yaml': 'id: d\n', 'agents/e.yaml': 'id: e\n' }) })
  })

  test('one deletes a file that the other changed: a conflict that says who, in both directions', () => {
    const changed = files({ 'agents/a.yaml': 'id: a\ntitle: A\n', 'agents/b.yaml': 'id: b\n', 'agents/c.yaml': 'id: c\n' })
    const gone = files({ 'agents/b.yaml': 'id: b\n', 'agents/c.yaml': 'id: c\n' })
    expect(joinPackages(base, changed, gone)).toEqual({ kind: 'conflict', conflicts: [{ file: 'agents/a.yaml', path: [], what: 'deleted_by_me' }] })
    expect(joinPackages(base, gone, changed)).toEqual({ kind: 'conflict', conflicts: [{ file: 'agents/a.yaml', path: [], what: 'deleted_by_them' }] })
  })

  test('both add the same path: the same text is one file, two texts are a conflict', () => {
    const one = new Map([...base, ['agents/n.yaml', 'id: n\n']])
    const two = new Map([...base, ['agents/n.yaml', 'id: n\ntitle: N\n']])
    expect(joinPackages(base, one, new Map(one))).toEqual({ kind: 'joined', files: one, both: [] })
    expect(joinPackages(base, one, two)).toEqual({ kind: 'conflict', conflicts: [{ file: 'agents/n.yaml', path: [], what: 'file' }] })
  })

  test('with a side that counts there is no conflict: its words stand where both changed the same, and both changes everywhere else', () => {
    const start = files({ 'agents/a.yaml': 'id: a\ntitle: A\nmodel: main\n', 'agents/b.yaml': 'id: b\n', 'agents/c.yaml': 'id: c\n', 'notes.txt': 'a\n', 'x.yaml': 'id: x\n' })
    const theirs = files({ 'agents/a.yaml': 'id: a\ntitle: Theirs\nmodel: other\n', 'agents/b.yaml': 'id: b\ntitle: B\n', 'agents/n.yaml': 'id: n\n', 'notes.txt': 'theirs\n', 'x.yaml': '{ theirs' })
    const mine = files({ 'agents/a.yaml': 'id: a\ntitle: Mine\nmodel: main\n', 'agents/c.yaml': 'id: c\ntitle: C\n', 'agents/n.yaml': 'id: n\ntitle: N\n', 'notes.txt': 'mine\n', 'x.yaml': '{ mine' })
    expect(joinPackages(start, theirs, mine).kind).toBe('conflict')
    expect(joinPackages(start, theirs, mine, 'mine')).toMatchObject({ kind: 'joined', files: files({ 'agents/a.yaml': 'id: a\ntitle: Mine\nmodel: other\n', 'agents/c.yaml': 'id: c\ntitle: C\n', 'agents/n.yaml': 'id: n\ntitle: N\n', 'notes.txt': 'mine\n', 'x.yaml': '{ mine' }) })
    expect(joinPackages(start, theirs, mine, 'theirs')).toMatchObject({ kind: 'joined', files: files({ 'agents/a.yaml': 'id: a\ntitle: Theirs\nmodel: other\n', 'agents/b.yaml': 'id: b\ntitle: B\n', 'agents/n.yaml': 'id: n\n', 'notes.txt': 'theirs\n', 'x.yaml': '{ theirs' }) })
  })

  test('a file of an unknown kind is one piece', () => {
    expect(joinTexts('notes.txt', 'a\n\nb\n', 'a1\n\nb\n', 'a\n\nb1\n')).toEqual({ places: [{ path: [], what: 'file' }] })
  })
})

describe('a YAML file', () => {
  test('two steps, side by side in the file: both changes and every comment stay', () => {
    const theirs = change(WORKFLOW, 'title: Decide', 'title: Decide by the rule   # new words')
    const mine = change(WORKFLOW, '- id: book\n    title: Book the refund', '# Changed by me\n  - id: book\n    title: Book it')
    const joined = text(WORKFLOW, theirs, mine)
    expect(joined).toBe(change(change(WORKFLOW, 'title: Decide', 'title: Decide by the rule   # new words'), '- id: book\n    title: Book the refund', '# Changed by me\n  - id: book\n    title: Book it'))
  })

  test('two fields of one step, on lines that touch', () => {
    const joined = text(WORKFLOW, change(WORKFLOW, 'title: Book the refund', 'title: Book it'), change(WORKFLOW, 'after: [decide]', 'after: [decide, read-invoice]'))
    expect(joined).toBe(change(change(WORKFLOW, 'title: Book the refund', 'title: Book it'), 'after: [decide]', 'after: [decide, read-invoice]'))
  })

  test('the same field: one conflict with the place and both values', () => {
    expect(conflicts(WORKFLOW, change(WORKFLOW, 'title: Decide', 'title: Theirs'), change(WORKFLOW, 'title: Decide', 'title: Mine'))).toEqual([
      { file: 'workflows/refund.yaml', path: ['steps', 'decide', 'title'], what: 'value', base: 'Decide', theirs: 'Theirs', mine: 'Mine' },
    ])
  })

  test('the same change on both sides is no conflict', () => {
    const same = change(WORKFLOW, 'title: Decide', 'title: Same')
    expect(join(WORKFLOW, same, same)).toEqual({ text: same, both: [] })
    // The same value in other quotes.
    expect(text(WORKFLOW, same, change(WORKFLOW, 'title: Decide', 'title: "Same"'))).toBe(same)
  })

  test('every conflict is named, not only the first', () => {
    const theirs = change(change(WORKFLOW, 'title: Decide', 'title: T'), 'deadline: 48h', 'deadline: 24h')
    const mine = change(change(WORKFLOW, 'title: Decide', 'title: M'), 'deadline: 48h', 'deadline: 72h')
    expect(conflicts(WORKFLOW, theirs, mine).map(c => c.path.join('.'))).toEqual(['steps.decide.title', 'deadline'])
  })

  const BOOK = '  - id: book\n    title: Book the refund\n    after: [decide]\n    on_failure:\n      ask: role:finance-lead\n'

  test('one deletes a step, the other changes it: a conflict, in both directions', () => {
    const gone = change(WORKFLOW, BOOK, '')
    const changed = change(WORKFLOW, 'title: Book the refund', 'title: Book it')
    const book = { id: 'book', title: 'Book the refund', after: ['decide'], on_failure: { ask: 'role:finance-lead' } }
    expect(conflicts(WORKFLOW, gone, changed)).toEqual([{ file: 'workflows/refund.yaml', path: ['steps', 'book'], what: 'deleted_by_them', base: book, mine: { ...book, title: 'Book it' } }])
    expect(conflicts(WORKFLOW, changed, gone)).toEqual([{ file: 'workflows/refund.yaml', path: ['steps', 'book'], what: 'deleted_by_me', base: book, theirs: { ...book, title: 'Book it' } }])
  })

  test('one deletes a step, the other changes another one', () => {
    const joined = text(WORKFLOW, change(WORKFLOW, BOOK, ''), change(WORKFLOW, 'title: Decide', 'title: Mine'))
    expect(joined).toBe(change(change(WORKFLOW, BOOK, ''), 'title: Decide', 'title: Mine'))
  })

  test('both add a step at the end: both are there, theirs first', () => {
    const add = (id: string) => change(WORKFLOW, BOOK, `${BOOK}\n  - id: ${id}\n    title: ${id}\n`)
    const joined = text(WORKFLOW, add('theirs'), add('mine'))
    expect(parse(joined).steps.map((step: { id: string }) => step.id)).toEqual(['read-invoice', 'decide', 'book', 'theirs', 'mine'])
    expect(joined).toContain('# Nobody may skip this')
  })

  test('both add a step with one id: a conflict with both steps', () => {
    const add = (title: string) => change(WORKFLOW, BOOK, `${BOOK}\n  - id: extra\n    title: ${title}\n`)
    expect(conflicts(WORKFLOW, add('Theirs'), add('Mine'))).toEqual([
      { file: 'workflows/refund.yaml', path: ['steps', 'extra'], what: 'value', theirs: { id: 'extra', title: 'Theirs' }, mine: { id: 'extra', title: 'Mine' } },
    ])
  })

  test('one moves a step, the other changes it; both move differently: a conflict about the order', () => {
    const moved = change(change(WORKFLOW, `${BOOK}`, ''), '  # Reads the invoice first\n', `${BOOK}  # Reads the invoice first\n`)
    const joined = text(WORKFLOW, moved, change(WORKFLOW, 'title: Book the refund', 'title: Book it'))
    expect(parse(joined).steps.map((step: { id: string; title: string }) => `${step.id}:${step.title}`)).toEqual(['book:Book it', 'read-invoice:Read the invoice', 'decide:Decide'])

    const list = (...ids: string[]) => `steps:\n${ids.map(id => `  - id: ${id}\n`).join('')}`
    expect(conflicts(list('a', 'b', 'c'), list('b', 'a', 'c'), list('a', 'c', 'b'))).toEqual([
      { file: 'workflows/refund.yaml', path: ['steps'], what: 'order', base: ['a', 'b', 'c'], theirs: ['b', 'a', 'c'], mine: ['a', 'c', 'b'] },
    ])
  })

  test('between them they delete every step: an empty list', () => {
    const list = (...ids: string[]) => `id: x\nsteps:   # all of them\n${ids.map(id => `  - id: ${id}\n`).join('')}`
    expect(text(list('a', 'b'), list('a'), list('b'))).toBe('id: x\nsteps: []   # all of them\n')
  })

  test('a limit is one value: two people who change its number and its currency have a conflict', () => {
    const found = conflicts(ACTION, change(ACTION, 'max: "5000.00"', 'max: "8000.00"'), change(ACTION, 'currency: EUR', 'currency: JPY'), 'ontology/actions/book-refund.yaml')
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ path: ['limit'], what: 'value', theirs: { max: '8000.00', currency: 'EUR' }, mine: { max: '5000.00', currency: 'JPY' } })
    // The same for a value that is written over several lines.
    expect(conflicts(ACTION, change(ACTION, 'deadline: 48h', 'deadline: 24h'), change(ACTION, 'by: role:finance-lead', 'by: role:clerk')).map(c => c.path)).toEqual([['approval']])
    // Limit and approval are two fields.
    expect(text(ACTION, change(ACTION, 'max: "5000.00"', 'max: "8000.00"'), change(ACTION, 'deadline: 48h', 'deadline: 24h'))).toContain('# agreed with finance')
  })

  test('a row of a decision table is one value, two rows are two', () => {
    const table = 'id: t\nrows:\n  - id: r1\n    when: { amount: "> 500" }\n    then: { by: lead }\n  - id: r2\n    when: { amount: "> 100" }\n    then: { by: clerk }\n'
    expect(conflicts(table, change(table, '"> 500"', '"> 900"'), change(table, 'by: lead', 'by: nobody'))[0]!.path).toEqual(['rows', 'r1'])
    expect(text(table, change(table, '"> 500"', '"> 900"'), change(table, 'by: clerk', 'by: nobody'))).toBe(change(change(table, '"> 500"', '"> 900"'), 'by: clerk', 'by: nobody'))
  })

  describe('the table of a rule', () => {
    const RULE = [
      'id: points', 'title: Points', 'table:', '  # All that fit count together.', '  fits: sum', '  rows:', '    - id: late', '      when: { days: { at_least: 3 } }', '      then: { points: 10 }',
      '    # agreed with the dispatch', '    - id: key', '      when: { key: true }', '      then: { points: 25 }', '      note: They pay for it.', '    - { id: rest, when: {}, then: { points: 1 } }', '  otherwise: { points: 0 }', 'state: draft', '',
    ].join('\n')
    const both = (...edits: Array<[string, string]>) => edits.reduce((now, [from, to]) => change(now, from, to), RULE)
    const LATE: [string, string] = ['points: 10', 'points: 15']

    test('changes of two rows, of what holds for the table, and of a comment go together', () => {
      for (const other of [['points: 25', 'points: 50'], ['points: 1 }', 'points: 2 }'], ['fits: sum', 'fits: largest'], ['otherwise: { points: 0 }', 'otherwise: { points: 5 }'], ['agreed with', 'said by'], ['state: draft', 'state: approved']] as Array<[string, string]>) {
        expect(text(RULE, both(LATE), both(other))).toBe(both(LATE, other))
        expect(text(RULE, both(other), both(LATE))).toBe(both(LATE, other))
      }
    })

    test('a new row, one that is gone, and another order go together with the change of a row', () => {
      const added: [string, string] = ['    # agreed with', '    - id: many\n      when: { orders: { more: 5 } }\n      then: { points: 20 }\n    # agreed with']
      expect(text(RULE, both(LATE), both(added))).toBe(both(LATE, added))
      const gone: [string, string] = ['    - { id: rest, when: {}, then: { points: 1 } }\n', '']
      expect(text(RULE, both(gone), both(LATE))).toBe(both(LATE, gone))
      const first = (rule: string) => rule.replace(/( {4}- id: late\n(?: {6}.*\n)+)( {4}# agreed[\s\S]*?)( {4}- \{)/, '$2$1$3')
      expect(text(RULE, first(RULE), both(LATE))).toBe(first(both(LATE)))
      // both put a new one there, with one name and something else in it
      const other: [string, string] = [added[0], added[1].replace('20', '30')]
      expect(conflicts(RULE, both(added), both(other)).map(({ path, what }) => [path, what])).toEqual([[['table', 'rows', 'many'], 'value']])
    })

    test('one row, one field of the table and one order have one answer', () => {
      expect(conflicts(RULE, both(LATE), both(['at_least: 3', 'at_least: 5']))).toEqual([
        { file: 'workflows/refund.yaml', path: ['table', 'rows', 'late'], what: 'value', base: { id: 'late', when: { days: { at_least: 3 } }, then: { points: 10 } }, theirs: { id: 'late', when: { days: { at_least: 3 } }, then: { points: 15 } }, mine: { id: 'late', when: { days: { at_least: 5 } }, then: { points: 10 } } },
      ])
      expect(conflicts(RULE, both(['fits: sum', 'fits: list']), both(['fits: sum', 'fits: largest'])).map(({ path }) => path)).toEqual([['table', 'fits']])
      expect(conflicts(RULE, both(LATE), both([/ {4}- id: late\n(?: {6}.*\n)+/.exec(RULE)![0], ''])).map(({ path, what }) => [path, what])).toEqual([[['table', 'rows', 'late'], 'deleted_by_me']])
    })

    test('a table in another form is one value, as before', () => {
      const flow = 'id: points\ntable: { fits: sum, rows: [{ id: a, when: {}, then: { points: 1 } }, { id: b, when: {}, then: { points: 2 } }] }\n'
      expect(conflicts(flow, change(flow, 'points: 1', 'points: 3'), change(flow, 'points: 2', 'points: 4')).map(({ path }) => path)).toEqual([['table']])
      const expressions = 'id: points\nexpressions: { points: "1" }\n'
      expect(conflicts(RULE, both(LATE), expressions).length).toBeGreaterThan(0)
    })
  })

  test('named things are joined by their name', () => {
    const connections = 'connections:\n  ledgerly:\n    kind: http\n  servicely:\n    kind: servicenow\n'
    const joined = text(connections, change(connections, 'kind: http', 'kind: mcp'), `${connections}  stockly:\n    kind: sql\n`, 'connections.yaml')
    expect(parse(joined)).toEqual({ connections: { ledgerly: { kind: 'mcp' }, servicely: { kind: 'servicenow' }, stockly: { kind: 'sql' } } })
    expect(conflicts(connections, change(connections, 'kind: http', 'kind: mcp'), change(connections, 'kind: http', 'kind: sql'))[0]!.path).toEqual(['connections', 'ledgerly'])
  })

  test('a long text: other paragraphs are joined, one paragraph is a conflict', () => {
    const agent = 'id: a\ninstructions: |\n  Be polite.\n\n  Read the invoice.\n\n  Never guess.\nmode: read\n'
    const joined = text(agent, change(agent, 'Be polite.', 'Be short.'), change(agent, 'Never guess.', 'Never guess an amount.'))
    expect(parse(joined).instructions).toBe('Be short.\n\nRead the invoice.\n\nNever guess an amount.\n')
    const [found] = conflicts(agent, change(agent, 'Be polite.', 'Be short.'), change(agent, 'Be polite.', 'Be kind.'))
    expect(found).toMatchObject({ path: ['instructions'], what: 'value', theirs: 'Be short.\n\nRead the invoice.\n\nNever guess.\n' })
  })

  test('only the form changed on one side: the other side wins, but a comment is never lost', () => {
    const quoted = change(WORKFLOW, 'title: Decide', "title: 'Decide'")
    const changed = change(WORKFLOW, 'title: Decide', 'title: Mine')
    expect(text(WORKFLOW, quoted, changed)).toBe(changed)
    expect(text(WORKFLOW, changed, quoted)).toBe(changed)
    const commented = change(WORKFLOW, 'title: Decide', 'title: Decide   # ask Ana first')
    expect(conflicts(WORKFLOW, commented, changed)).toEqual([{ file: 'workflows/refund.yaml', path: ['steps', 'decide', 'title'], what: 'comment' }])
    // A comment on a line of its own is joined with the changed value.
    const above = change(WORKFLOW, '    title: Decide', '    # ask Ana first\n    title: Decide')
    expect(text(WORKFLOW, above, changed)).toBe(change(above, 'title: Decide', 'title: Mine'))
  })

  test('the first field of a step, which stands behind the dash', () => {
    const list = 'steps:\n  - title: One\n    id: one\n    after: []\n  - title: Two\n    id: two\n'
    const joined = text(list, change(list, 'title: One', 'title: Eins'), change(list, '  - title: One\n    id: one\n', '  - id: one\n    title: One\n'))
    expect(parse(joined)).toEqual({ steps: [{ id: 'one', title: 'Eins', after: [] }, { title: 'Two', id: 'two' }] })
  })

  test('line ends: CRLF stays, and one side that changed them all wins', () => {
    const crlf = (value: string) => value.replaceAll('\n', '\r\n')
    const [theirs, mine] = [change(WORKFLOW, 'title: Decide', 'title: T'), change(WORKFLOW, 'title: Book the refund', 'title: M')]
    const both = change(theirs, 'title: Book the refund', 'title: M')
    expect(text(crlf(WORKFLOW), crlf(theirs), crlf(mine))).toBe(crlf(both))
    expect(text(crlf(WORKFLOW), crlf(theirs), mine)).toBe(both)
    expect(text(WORKFLOW, crlf(theirs), mine)).toBe(crlf(both))
  })

  test('a file without a line end at its end, and a comment behind the last field', () => {
    expect(text('id: a\ntitle: A', 'id: a\ntitle: A\nmode: read', 'id: a\ntitle: B')).toBe('id: a\ntitle: B\nmode: read\n')
    expect(text(WORKFLOW, `${WORKFLOW}output: none\n`, change(WORKFLOW, 'deadline: 48h', 'deadline: 24h'))).toBe(change(`${WORKFLOW}output: none\n`, 'deadline: 48h', 'deadline: 24h'))
  })

  test('what cannot be read as a plain YAML file is a conflict of the file and never a guess', () => {
    const cases = {
      'broken in one side': ['a: 1\nb: 1\n', 'a: 2\nb: 1\n', 'a: 1\nb: [\n'],
      'an anchor': ['a: 1\nb: 1\n', 'a: &x 2\nb: 1\n', 'a: 1\nb: 2\n'],
      'a double key': ['a: 1\nb: 1\n', 'a: 1\na: 2\nb: 1\n', 'a: 1\nb: 2\n'],
      'braces around everything': ['{a: 1, b: 1}\n', '{a: 2, b: 1}\n', '{a: 1, b: 2}\n'],
      'a list': ['- a\n- b\n', '- a1\n- b\n', '- a\n- b1\n'],
      'two documents': ['a: 1\nb: 1\n', 'a: 2\nb: 1\n', 'a: 1\nb: 1\n---\nc: 1\n'],
      'no text': ['a: 1\n', '', 'a: 2\n'],
    }
    for (const [name, [base, theirs, mine]] of Object.entries(cases)) {
      expect({ name, found: conflicts(base!, theirs!, mine!).map(c => c.what) }).toEqual({ name, found: ['file'] })
    }
  })

  test('ids such as constructor and __proto__ are names like any other', () => {
    const list = 'steps:\n  - id: constructor\n    title: One\n  - id: __proto__\n    title: Two\n'
    expect(text(list, change(list, 'title: One', 'title: 1st'), change(list, 'title: Two', 'title: 2nd'))).toBe('steps:\n  - id: constructor\n    title: 1st\n  - id: __proto__\n    title: 2nd\n')
  })

  test('titles in Arabic, Chinese and with an emoji', () => {
    expect(text(WORKFLOW, change(WORKFLOW, 'title: Decide', 'title: قرار 决定'), change(WORKFLOW, 'title: Book the refund', 'title: 💶 退款'))).toContain('title: 💶 退款')
  })
})

describe('policies and know-how', () => {
  const POLICY = `// Refunds
@id("refund-small")
permit (principal, action == Action::"book-refund", resource)
when { context.amount < 500 }; // a small one

@id("refund-large")
permit (principal, action == Action::"book-refund", resource)
when { principal.role == "lead; or head" };
`

  test('two statements are joined, one statement is a conflict with its id, also when other lines of it were changed', () => {
    const theirs = change(POLICY, '< 500', '< 300')
    const mine = change(POLICY, 'lead; or head', 'head')
    expect(text(POLICY, theirs, mine, 'policies/refund.cedar')).toBe(change(theirs, 'lead; or head', 'head'))
    const found = conflicts(POLICY, theirs, change(POLICY, 'Action::"book-refund", resource)\nwhen { context', 'Action::"any", resource)\nwhen { context'), 'policies/refund.cedar')
    expect(found.map(c => [c.path, c.what])).toEqual([[['refund-small'], 'value']])
  })

  test('both add a statement at the end', () => {
    const joined = text(POLICY, `${POLICY}forbid (principal, action, resource) when { context.a };\n`, `${POLICY}forbid (principal, action, resource) when { context.b };`, 'policies/refund.cedar')
    expect(joined.slice(POLICY.length)).toBe('forbid (principal, action, resource) when { context.a };\nforbid (principal, action, resource) when { context.b };\n')
  })

  test('scripts by line: changes with a line between them are joined, those side by side are a conflict, and nothing is put together from both', () => {
    const script = 'from datetime import date\n\n\ndef run(input):\n    days = 1\n    rate = 2\n\n    return {"days": days * rate}\n'
    for (const file of ['scripts/days.py', 'scripts/days.js']) {
      const theirs = change(script, 'days = 1', 'days = 3')
      expect(text(script, theirs, change(script, 'days * rate', 'days'), file)).toBe(change(theirs, 'days * rate', 'days'))
      expect(text(script, theirs, theirs, file)).toBe(theirs)
      // The next line, and two new lines in one place
      expect(conflicts(script, theirs, change(script, 'rate = 2', 'rate = 4'), file).map(({ path, what }) => [path, what])).toEqual([[['days = 1'], 'value']])
      expect(conflicts(script, change(script, '\n    return', '    days += 1\n    return'), change(script, '\n    return', '    days += 2\n    return'), file)).toHaveLength(1)
    }
  })

  const SKILL = '---\nname: refunds\ndescription: How we refund\n---\n# Refunds\n\nFirst read.\n\n```yaml\na: 1\n\nb: 2\n```\n\nThen book.\n'

  test('the head by field, the text by paragraph, and a fenced block is one piece', () => {
    const theirs = change(change(SKILL, 'How we refund', 'Refunds, step by step'), 'First read.', 'Read first.')
    const mine = change(SKILL, 'Then book.', 'Then ask.')
    expect(text(SKILL, theirs, mine, 'skills/refunds/SKILL.md')).toBe(change(theirs, 'Then book.', 'Then ask.'))
    expect(conflicts(SKILL, change(SKILL, 'a: 1', 'a: 2'), change(SKILL, 'b: 2', 'b: 3'), 'skills/refunds/SKILL.md').map(c => c.path)).toEqual([['```yaml']])
    expect(conflicts(SKILL, change(SKILL, 'name: refunds', 'name: x'), change(SKILL, 'name: refunds', 'name: y'), 'skills/refunds/SKILL.md').map(c => c.path)).toEqual([['name']])
  })

  test('both add a paragraph in one place: theirs, then mine; the same paragraph is there once', () => {
    const add = (words: string) => change(SKILL, 'Then book.\n', `Then book.\n\n${words}\n`)
    expect(text(SKILL, add('Theirs.'), add('Mine.'), 'skills/refunds/SKILL.md')).toContain('Then book.\n\nTheirs.\n\nMine.\n')
    expect(text(SKILL, change(add('Same.'), 'First', '1st'), add('Same.'), 'skills/refunds/SKILL.md').split('Same.').length).toBe(2)
  })
})

describe('what a person decides', () => {
  const ask = (base: string | undefined, theirs: string, mine: string, file = 'workflows/refund.yaml') => {
    const { text, places } = joinOrAsk(file, base, theirs, mine)
    let withTheirs = text
    for (const { from, to, theirs } of [...places].reverse()) withTheirs = withTheirs.slice(0, from) + theirs + withTheirs.slice(to)
    return { text, withTheirs, places: places.map(({ from, to, theirs }) => ({ mine: text.slice(from, to), theirs })) }
  }

  test('only the place that both changed, with everything else of both in the text', () => {
    const theirs = change(change(WORKFLOW, 'title: Decide', 'title: Decide by the rule'), 'deadline: 48h', 'deadline: 24h')
    const mine = change(change(WORKFLOW, 'title: Decide', 'title: Decide alone'), 'title: Book the refund', 'title: Pay it back')
    const { text, withTheirs, places } = ask(WORKFLOW, theirs, mine)
    expect(places).toEqual([{ mine: '    title: Decide alone\n', theirs: '    title: Decide by the rule\n' }])
    expect(text).toBe(change(mine, 'deadline: 48h', 'deadline: 24h'))
    expect(withTheirs).toBe(change(theirs, 'title: Book the refund', 'title: Pay it back'))
  })
  test('nothing, when both go together', () => {
    const theirs = change(WORKFLOW, 'title: Decide', 'title: Decide by the rule')
    const mine = change(WORKFLOW, 'deadline: 48h', 'deadline: 24h')
    expect(joinOrAsk('workflows/refund.yaml', WORKFLOW, theirs, mine)).toEqual({ text: change(theirs, 'deadline: 48h', 'deadline: 24h'), places: [] })
  })
  test('a step that one deleted and the other changed: one side is empty, in both directions', () => {
    const start = WORKFLOW.indexOf('  - id: decide')
    const step = WORKFLOW.slice(start, WORKFLOW.indexOf('  - id: book'))
    const without = change(WORKFLOW, step, '')
    const changed = change(WORKFLOW, 'title: Decide', 'title: Decide alone')
    const isWhole = (piece: string) => expect(piece).toContain('title: Decide alone')
    const deletedByThem = ask(WORKFLOW, without, changed)
    expect(deletedByThem.places.map(({ theirs }) => theirs)).toEqual([''])
    isWhole(deletedByThem.places[0]!.mine)
    expect([deletedByThem.text, deletedByThem.withTheirs]).toEqual([changed, without])
    const deletedByMe = ask(WORKFLOW, changed, without)
    expect(deletedByMe.places.map(({ mine }) => mine)).toEqual([''])
    isWhole(deletedByMe.places[0]!.theirs)
    expect([deletedByMe.text, deletedByMe.withTheirs]).toEqual([without, changed])
  })
  test('both put the steps into another order, and both changed the comment above a field', () => {
    const items = WORKFLOW.split(/(?=  - id: )/)
    const [first, second, third] = [items[1]!, items[2]!, items[3]!]
    const [book, end] = [third.slice(0, third.indexOf('\ndeadline')), third.slice(third.indexOf('\ndeadline'))]
    const theirs = items[0]! + second + first + book + end
    const mine = items[0]! + first + book + '\n' + second.trimEnd() + '\n' + end
    const { text, withTheirs, places } = ask(WORKFLOW, theirs, mine)
    expect(places.length).toBeGreaterThan(0)
    expect([parse(text), parse(withTheirs)]).toEqual([parse(mine), parse(theirs)])
    const comments = ask(WORKFLOW, change(WORKFLOW, '# Reads the invoice first', '# First of all'), change(WORKFLOW, '# Reads the invoice first', '# At the beginning'))
    expect(comments.places).toEqual([{ mine: '  # At the beginning\n', theirs: '  # First of all\n' }])
  })
  test('a limit whose number the one changed and whose currency the other: a mixture is never made', () => {
    const limit = 'limit:\n  sum_of: "${input.amount}"\n  max: "5000.00"\n  per: day\n  currency: EUR\n'
    const base = change(ACTION, ACTION.split('\n')[2]! + '\n', limit)
    const { text, withTheirs, places } = ask(base, change(base, 'currency: EUR', 'currency: CHF'), change(base, '"5000.00"', '"6000.00"'), 'ontology/actions/book-refund.yaml')
    expect(places).toEqual([{ mine: '  max: "6000.00"\n', theirs: '  max: "5000.00"\n' }, { mine: '  currency: EUR\n', theirs: '  currency: CHF\n' }])
    expect([parse(text).limit, parse(withTheirs).limit]).toEqual([{ sum_of: '${input.amount}', max: '6000.00', per: 'day', currency: 'EUR' }, { sum_of: '${input.amount}', max: '5000.00', per: 'day', currency: 'CHF' }])
  })
  test('two new files with one name, and a file that nobody can read: every difference', () => {
    expect(ask(undefined, 'id: a\ntitle: One\n', 'id: a\ntitle: Two').places).toEqual([{ mine: 'title: Two\n', theirs: 'title: One\n' }])
    const broken = change(WORKFLOW, 'title: Decide', 'title: "Decide')
    const { text, withTheirs, places } = ask(WORKFLOW, change(WORKFLOW, 'deadline: 48h', 'deadline: 24h'), broken)
    expect(places).toHaveLength(2)
    expect([text, withTheirs]).toEqual([broken, change(WORKFLOW, 'deadline: 48h', 'deadline: 24h')])
  })
  test('policies by statement and know-how by paragraph, with what the other person wrote elsewhere', () => {
    const base = 'permit (principal, action, resource);\n\npermit (principal == Agent::"x", action, resource);\n\nforbid (principal, action == Action::"a", resource);\n'
    const policy = ask(base, change(base, 'Action::"a"', 'Action::"b"'), change(change(base, 'Action::"a"', 'Action::"c"'), 'permit (principal, action', 'forbid (principal, action'), 'policies/a.cedar')
    expect(policy.places).toEqual([{ mine: 'forbid (principal, action == Action::"c", resource);\n', theirs: 'forbid (principal, action == Action::"b", resource);\n' }])
    expect(policy.withTheirs).toStartWith('forbid (principal, action, resource);\n')
    const skill = '---\nname: letters\ndescription: Old\n---\n\nOne.\n\nBetween.\n\nTwo.\n'
    const both = ask(skill, change(change(skill, 'Two.', 'Two of them.'), 'One.', 'One of them.'), change(change(skill, 'Two.', 'Two of mine.'), 'description: Old', 'description: مرحبا 你好 🙂'), 'skills/letters/SKILL.md')
    expect(both.places).toEqual([{ mine: 'Two of mine.\n', theirs: 'Two of them.\n' }])
    expect(both.text).toContain('description: مرحبا 你好 🙂')
    expect(both.text).toContain('One of them.')
  })
  test('a script: only the lines that both changed, with what the other person wrote elsewhere', () => {
    const base = 'from datetime import date\n\n\ndef run(input):\n    days = 1\n    return {"days": days}\n'
    const { text, places } = ask(base, change(change(base, 'days = 1', 'days = 3'), 'date\n', 'date, time\n'), change(base, 'days = 1', 'days = 5'), 'scripts/days.py')
    expect(text).toBe(change(change(base, 'days = 1', 'days = 5'), 'date\n', 'date, time\n'))
    expect(places).toEqual([{ mine: '    days = 5\n', theirs: '    days = 3\n' }])
  })
  test('CRLF, and texts that have nothing in common', () => {
    const crlf = (text: string) => text.replaceAll('\n', '\r\n')
    const { places } = ask(crlf(WORKFLOW), crlf(change(WORKFLOW, 'title: Decide', 'title: A')), crlf(change(WORKFLOW, 'title: Decide', 'title: B')))
    expect(places).toEqual([{ mine: '    title: B\r\n', theirs: '    title: A\r\n' }])
    const many = (word: string) => Array.from({ length: 3_000 }, (_, i) => `field${i}: ${word}\n`).join('')
    expect(ask(many('old'), many('theirs'), many('mine')).places).toEqual([{ mine: many('mine'), theirs: many('theirs') }])
  })
})
