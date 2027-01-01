/** Decision tables from and to DMN files: the same table comes back, and nothing that is not understood is taken over in silence. */
import { describe, expect, test } from 'bun:test'
import { isDeepStrictEqual } from 'node:util'
import type { Rule } from '../../schema/rules.ts'
import type { ObjectData } from '../../schema/data.ts'
import type { Table, Variant } from '../../schema/rules.ts'
import { allInOne } from '../../tables/__tests__/countries.ts'
import { checkRule, columnsOf, evaluateRule, readDraft, sidesOf, tableOf as tableOfVariant } from '../../tables/index.ts'
import { cellOf, readLiteral, readTests, resultOf } from '../feel.ts'
import { type DmnTable, readDmn, writeDmn } from '../index.ts'
import { attributeOf, readXml } from '../../xml/read.ts'
import { madeUp, madeUpTogether, ruleOf } from './made-up.ts'

const EMPTY = { id: 'x', input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } as const
const read = (text: string | Uint8Array) => {
  const found = readDmn(text)
  if (!found.ok) throw new Error(`${found.why} ${found.line ?? ''}`)
  return found
}
const only = (text: string): DmnTable => {
  const { tables, left } = read(text)
  if (tables.length !== 1) throw new Error(JSON.stringify(left))
  return tables[0]!
}
const tableOf = ({ draft }: DmnTable) => readDraft(EMPTY, draft)

const DMN = 'https://www.omg.org/spec/DMN/20191111/MODEL/'
const file = (inside: string, more = '') => `<?xml version="1.0"?><definitions xmlns="${DMN}" name="x" namespace="y" ${more}>${inside}</definitions>`
const decision = (table: string, more = '') => file(`<decision id="d" name="Discount">${more}${table}</decision>`)
interface Clause { says: string; type?: string; label?: string; values?: string; language?: string }
const input = ({ says, type, label, values }: Clause) => `<input ${label ? `label="${label}"` : ''}><inputExpression ${type ? `typeRef="${type}"` : ''}><text>${says}</text></inputExpression>${values ? `<inputValues><text>${values}</text></inputValues>` : ''}</input>`
const rows = (all: string[][], inputs = 1) => all.map((cells) => `<rule>${cells.map((cell, index) => (index < inputs ? `<inputEntry><text>${cell}</text></inputEntry>` : `<outputEntry><text>${cell}</text></outputEntry>`)).join('')}</rule>`).join('')
const simple = (clause: Clause, cells: string[], more = '') => decision(`<decisionTable ${more}>${input(clause)}<output name="result" typeRef="string"/>${rows(cells.map((cell, index) => [cell, `"r${index}"`]))}</decisionTable>`)

describe('a table that is written and read again', () => {
  test('is the same table: 1,500 made-up ones', () => {
    for (let seed = 1; seed <= 1_500; seed++) {
      const rule = madeUp(seed)
      const { text } = writeDmn(rule)
      const back = only(text)
      const got = tableOf(back)
      const wanted = { title: rule.title, description: rule.description ?? '', columns: columnsOf(rule), table: { fits: 'one', ...rule.table }, mistakes: [], notes: [], id: rule.id }
      const found = { title: back.title, description: back.description, columns: back.draft.columns, table: got.table && { fits: 'one', ...got.table }, mistakes: got.mistakes.filter(({ severity }) => severity === 'error'), notes: back.notes, id: back.id }
      const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown
      if (!isDeepStrictEqual(plain(found), plain(wanted))) expect({ seed, text, ...(plain(found) as object) }).toEqual({ seed, text, ...(plain(wanted) as object) })
    }
  }, 60_000)

  test('and with each way in which several rows may fit: 1,800 of them, with their list, their order and their currency', () => {
    const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown
    for (let seed = 1; seed <= 1_800; seed++) {
      const rule = madeUpTogether(seed)
      const { text } = writeDmn(rule)
      const back = only(text)
      const { table, mistakes, problem } = tableOf(back)
      const wanted = plain({ title: rule.title, id: rule.id, input: rule.input, output: rule.output, table: rule.table, problem: null, mistakes: [], notes: [] })
      const found = plain({ title: back.title, id: back.id, ...sidesOf(EMPTY, back.draft), table, problem, mistakes: mistakes.filter(({ severity }) => severity === 'error'), notes: back.notes })
      if (!isDeepStrictEqual(found, wanted)) expect({ seed, text, ...(found as object) }).toEqual({ seed, text, ...(wanted as object) })
    }
  }, 60_000)

  test('a formula is named, because another program refuses the file', () => {
    const rule = ruleOf({ input: { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer', title: 'Limit' } }, required: ['a', 'b'] } as ObjectData, output: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } as ObjectData, table: { rows: [{ id: 'over', when: { b: { expr: '${input.a} > ${input.b}' } }, then: { ok: false } }] } })
    const { text, formulas } = writeDmn(rule)
    expect(formulas).toEqual([{ row: 'over', column: 'Limit' }])
    expect(text).toContain('<inputEntry expressionLanguage="urn:nexgile:agents:cells:v1"><text>${input.a} &gt; ${input.b}</text></inputEntry>')
  })

  test('a column that got another type in another program follows the file, and not what Studio wrote', () => {
    const { text } = writeDmn(madeUp(3))
    const changed = text.replaceAll('typeRef="number"', 'typeRef="string"')
    for (const { schema } of only(changed).draft.columns) if (schema.type === 'string') expect(schema.format).not.toBe('decimal')
  })
})

/** Found by running 7,700 cases of made-up tables with the engines of Drools (KIE 8.44) and Camunda (7.24), which are not here. */
describe('a table that another program calculates', () => {
  const sides = (input: Record<string, object>, output: Record<string, object>) => ({ input: { type: 'object', properties: input, required: Object.keys(input) } as ObjectData, output: { type: 'object', properties: output, required: Object.keys(output) } as ObjectData })
  const yes = { type: 'boolean' }
  const small = (title: string, input: Record<string, object> = { country: { type: 'string', title: 'Land <des> "Kunden" & Co' } }): Rule => ruleOf({ title, ...sides(input, { ok: yes }), table: { rows: [{ id: 'a', when: {}, then: { ok: true } }] } })

  test.each([
    ['Refund for a night', 'Refund for a night'], ['Discount (2027)', 'Discount 2027'], ['Größe "XL" & <mehr>', 'Größe XL mehr'], ['2027 limits', '_2027 limits'], ['Limit: country, city', 'Limit country city'],
    ['for all guests', '_for all guests'], ['Forms', 'Forms'], ['in time', '_in time'], ['not', '_not'], ['nothing', 'nothing'], ['Who approves – by amount?', 'Who approves - by amount?'], ['It’s late', "It's late"],
    ['مرحبا بكم', 'مرحبا بكم'], ['日本 100 %', '日本 100'], ['🙂', '🙂'], ['(§)', 'Rule'], ['-1', '_-1'], ['country', 'country rule'],
  ])('its name has only the signs that a name may have, and the title stands beside it: %s', (title, name) => {
    const text = writeDmn(small(title)).text
    const decision = (readXml(text) as Extract<ReturnType<typeof readXml>, { ok: true }>).root.children.find((one) => one.name === 'decision')!
    expect([attributeOf(decision, 'name'), attributeOf(decision, 'label'), attributeOf(decision.children.find((one) => one.name === 'variable')!, 'name')]).toEqual([name, title, name])
    expect(only(text).title).toBe(title)
  })

  test('somebody gives the decision another name there: that is its title, and not the one that Studio wrote', () => {
    const { text } = writeDmn(small('Discount (2027)'))
    expect(only(text.replaceAll('"Discount 2027"', '"Discount of next year"')).title).toBe('Discount of next year')
  })

  test('what a field is called in an expression is the name of its input, also where that is a word of FEEL', () => {
    const rule = small('Limit', { country: { type: 'string', title: 'Land <des> "Kunden" & Co' }, for: { type: 'string', title: 'For whom' } })
    const { text } = writeDmn(rule)
    expect(text).toContain('<inputData id="data_country" name="country" label="Land &lt;des&gt; &quot;Kunden&quot; &amp; Co">\n    <variable name="country"')
    expect(text).toContain('name="_for" label="For whom">\n    <variable name="_for"')
    expect(text).toContain('<text>_for</text></inputExpression>')
    expect(only(text).draft.columns).toEqual(columnsOf(rule) as never)
  })

  test('"not yes" is "no": Camunda finds no row for not(true)', () => {
    const rule = (isNew: object, required: string[]) => ruleOf({ input: { type: 'object', properties: { isNew }, required } as ObjectData, output: sides({}, { ok: yes }).output, table: { rows: [{ id: 'a', when: { isNew: { expr: '${input.isNew} != true' } }, then: { ok: true } }] } })
    const cell = (made: Rule) => /<inputEntry><text>(.*?)<\/text>/.exec(writeDmn(made).text)![1]
    expect(cell(rule(yes, ['isNew']))).toBe('false')
    // here it is not the same: there may be no answer at all
    expect(cell(rule(yes, []))).toBe('not(true)')
    expect(cell(rule({ ...yes, nullable: true }, ['isNew']))).toBe('not(true)')
    expect(only(writeDmn(rule(yes, [])).text).draft.rows[0]!.cells[0]).toBe('!= yes')
  })

  test('the sum of no rows is 0 there too, and Studio does not take it for an answer that somebody gave', () => {
    const rule = (more: object) => ruleOf({ ...sides({ country: { type: 'string' } }, { points: { type: 'integer' } }), table: { fits: 'sum', rows: [{ id: 'a', when: { country: 'DE' }, then: { points: 5 } }], ...more } })
    const { text } = writeDmn(rule({}))
    expect(text).toMatch(/<defaultOutputEntry><extensionElements><nexgile:nothing [^>]*\/><\/extensionElements><text>0<\/text><\/defaultOutputEntry>/)
    expect(tableOf(only(text)).table).toEqual(rule({}).table!)
    // somebody wrote another number there, or the 0 is ours
    expect(tableOf(only(text.replace('<text>0</text></defaultOutputEntry>', '<text>3</text></defaultOutputEntry>'))).table).toMatchObject({ otherwise: { points: 3 } })
    expect(tableOf(only(writeDmn(rule({ otherwise: { points: 0 } })).text)).table).toMatchObject({ otherwise: { points: 0 } })
    // others give nothing where no row counts, as we do
    for (const fits of ['count', 'list', 'one']) expect(writeDmn(ruleOf({ ...sides({ country: { type: 'string' } }, fits === 'list' ? { all: { type: 'array', items: { type: 'integer' } } } : { n: { type: 'integer' } }), table: { fits: fits as 'one', rows: [{ id: 'a', when: {}, then: fits === 'count' ? {} : fits === 'list' ? { all: 1 } : { n: 1 } }] } })).text).not.toContain('defaultOutputEntry')
  })
})

describe('a table of another program', () => {
  test('as Camunda writes it: DMN 1.1 with labels, numbers as double, and results in another language', () => {
    const { title, draft, notes, id } = only(`<?xml version="1.0" encoding="UTF-8"?>
<dmn:definitions xmlns:dmn="http://www.omg.org/spec/DMN/20151101/dmn.xsd" xmlns:camunda="http://camunda.org/schema/1.0/dmn" id="defs" name="d" namespace="http://camunda.org/schema/1.0/dmn">
  <dmn:decision id="dish" name="Dish">
    <dmn:decisionTable id="decisionTable" hitPolicy="FIRST">
      <dmn:input id="input1" label="Season"><dmn:inputExpression id="e1" typeRef="string"><dmn:text>season</dmn:text></dmn:inputExpression><dmn:inputValues><dmn:text>"Fall","Winter","Spring"</dmn:text></dmn:inputValues></dmn:input>
      <dmn:input id="input2" label="How many guests"><dmn:inputExpression id="e2" typeRef="integer"><dmn:text>guestCount</dmn:text></dmn:inputExpression></dmn:input>
      <dmn:output id="output1" label="Dish" name="desiredDish" typeRef="string" />
      <dmn:rule id="DecisionRule_1x"><dmn:description>Many guests</dmn:description><dmn:inputEntry id="a"><dmn:text>"Fall", "Winter"</dmn:text></dmn:inputEntry><dmn:inputEntry id="b"><dmn:text>[5..8[</dmn:text></dmn:inputEntry><dmn:outputEntry id="c" expressionLanguage="juel"><dmn:text>"Roastbeef"</dmn:text></dmn:outputEntry></dmn:rule>
      <dmn:rule id="DecisionRule_2x"><dmn:inputEntry id="f"><dmn:text>not("Fall")</dmn:text></dmn:inputEntry><dmn:inputEntry id="g"><dmn:text>&lt;= 4, 100</dmn:text></dmn:inputEntry><dmn:outputEntry id="h"><dmn:text><![CDATA["Steak & <Fries>"]]></dmn:text></dmn:outputEntry></dmn:rule>
      <dmn:rule id="DecisionRule_3x"><dmn:inputEntry id="i"><dmn:text></dmn:text></dmn:inputEntry><dmn:inputEntry id="j"><dmn:text>-</dmn:text></dmn:inputEntry><dmn:outputEntry id="k"><dmn:text>"Stew"</dmn:text></dmn:outputEntry></dmn:rule>
    </dmn:decisionTable>
  </dmn:decision>
</dmn:definitions>`)
    expect([title, id, notes]).toEqual(['Dish', 'dish', []])
    expect(draft).toEqual({
      fits: 'first', otherwise: null,
      columns: [
        { kind: 'input', name: 'season', title: 'Season', schema: { type: 'string', enum: ['Fall', 'Winter', 'Spring'], title: 'Season' }, isRequired: true },
        { kind: 'input', name: 'guestcount', title: 'How many guests', schema: { type: 'integer', title: 'How many guests' }, isRequired: true },
        { kind: 'output', name: 'desiredDish', title: 'Dish', schema: { type: 'string', title: 'Dish' }, isRequired: true },
      ].map((one) => ({ ...one, name: one.name === 'guestcount' ? 'guestCount' : one.name })),
      rows: [
        { id: 'row-1', cells: ['Fall, Winter', '>= 5 and < 8', 'Roastbeef'], note: 'Many guests' },
        { id: 'row-2', cells: ['!= Fall', '(${input.guestCount} <= 4) or ${input.guestCount} == 100', 'Steak & <Fries>'], note: '' },
        { id: 'row-3', cells: ['any', 'any', 'Stew'], note: '' },
      ],
    } as never)
  })

  test('with types of its own, names of several words, a default and a decision before it', () => {
    const { tables, left } = read(file(`
      <itemDefinition name="tRisk"><typeRef>string</typeRef><allowedValues><text>"LOW", "HIGH"</text></allowedValues></itemDefinition>
      <itemDefinition name="tAge"><typeRef>number</typeRef><allowedValues><text>[0..120]</text></allowedValues></itemDefinition>
      <decision id="first" name="Risk Category"><literalExpression><text>if x then "LOW" else "HIGH"</text></literalExpression></decision>
      <decision id="second" name="Loan Offer"><variable name="Loan Offer" typeRef="boolean"/>
        <informationRequirement><requiredDecision href="#first"/></informationRequirement>
        <decisionTable hitPolicy="ANY">${input({ says: 'Risk Category', type: 'tRisk' })}${input({ says: 'Applicant.Age', type: 'tAge' })}
          <output><defaultOutputEntry><text>false</text></defaultOutputEntry></output>${rows([['"LOW"', '&gt;= 18', 'true']], 2)}</decisionTable></decision>
      <businessKnowledgeModel id="b" name="Instalment"><encapsulatedLogic/></businessKnowledgeModel>`))
    expect(left).toEqual([{ title: 'Risk Category', why: 'no_table', text: 'literalExpression' }, { title: 'Instalment', why: 'no_table', text: 'businessKnowledgeModel' }])
    const [offer] = tables as [DmnTable]
    expect(offer.notes).toEqual([{ about: 'asks', decisions: ['Risk Category'] }])
    expect(offer.draft.columns.map(({ name, schema }) => [name, schema])).toEqual([
      ['riskCategory', { type: 'string', enum: ['LOW', 'HIGH'], title: 'Risk Category' }], ['applicantAge', { type: 'string', format: 'decimal', minimum: '0', maximum: '120', title: 'Applicant.Age' }], ['loanOffer', { type: 'boolean', title: 'Loan Offer' }],
    ] as never)
    expect([offer.draft.fits, offer.draft.otherwise, offer.draft.rows[0]!.cells]).toEqual(['any', ['', '', 'no'], ['LOW', '>= 18', 'yes']])
    expect(tableOf(offer).table).not.toBeNull()
  })

  test('without types: the cells say them', () => {
    const typeOf = (cells: string[]) => only(simple({ says: 'x' }, cells)).draft.columns[0]!.schema
    expect(typeOf(['"a"', '-'])).toEqual({ type: 'string' })
    expect(typeOf(['&gt; 5', '3'])).toEqual({ type: 'string', format: 'decimal' })
    expect(typeOf(['true', 'not(true)'])).toEqual({ type: 'boolean' })
    expect(typeOf(['&lt; date("2027-01-01")'])).toEqual({ type: 'string', format: 'date' })
    expect(only(simple({ says: 'x' }, ['5', '"5"'])).notes[0]).toEqual({ about: 'type', column: 'x', text: '' })
  })

  test('the same words asked twice, and a calculated column, are named', () => {
    const twice = only(decision(`<decisionTable>${input({ says: 'age', type: 'number', label: 'From' })}${input({ says: 'age', type: 'number', label: 'To' })}${input({ says: 'income - costs', type: 'number', label: 'Left over' })}<output name="r" typeRef="string"/>${rows([['&gt; 1', '&lt; 5', '-', '"a"']], 3)}</decisionTable>`))
    expect(twice.notes).toEqual([{ about: 'twice', column: 'To', text: 'age' }, { about: 'calculated', column: 'Left over', text: 'income - costs' }])
    expect(twice.draft.columns.map(({ name }) => name)).toEqual(['age', 'age2', 'leftOver', 'r'])
  })
})

describe('the ways of DMN in which several rows fit, from a table of another program', () => {
  const RUN = { id: 'run-1', caseId: 'case-1', startedAt: '2028-05-04T09:30:00Z', timeZone: 'Europe/Berlin' }
  /** The points for a delay: 12 days fit the rows 1 and 2, and 40 days all three. */
  const points = (policy: string, { output = '<output name="points" typeRef="number"/>', gives = ['10', '30', '20'] } = {}) =>
    decision(`<decisionTable ${policy}>${input({ says: 'days', type: 'integer' })}${output}${rows([['&gt;= 3', gives[0]!], ['&gt;= 7', gives[1]!], ['&gt;= 30', gives[2]!]])}</decisionTable>`)
  const decide = (text: string, days: number) => {
    const { checked, problem, mistakes } = tableOf(only(text))
    if (!checked) return problem ?? mistakes[0]!.message
    const result = evaluateRule(checked, { days }, RUN)
    return result.ok ? result.output : result.code
  }
  const ORDER = '<output name="points" typeRef="number"><outputValues><text>30, 20, 10</text></outputValues></output>'
  const [collect, sum, count, least, most] = ['hitPolicy="COLLECT"', ...['SUM', 'COUNT', 'MIN', 'MAX'].map((one) => `hitPolicy="COLLECT" aggregation="${one}"`)] as [string, string, string, string, string]

  test('each gives what the standard says', () => {
    expect([decide(points('hitPolicy="UNIQUE"'), 5), decide(points('hitPolicy="UNIQUE"'), 12)]).toEqual([{ points: '10' }, 'several_rows'])
    expect([decide(points('hitPolicy="ANY"', { gives: ['10', '10', '20'] }), 12), decide(points('hitPolicy="ANY"', { gives: ['10', '10', '20'] }), 40)]).toEqual([{ points: '10' }, 'several_rows'])
    expect(decide(points('hitPolicy="FIRST"'), 40)).toEqual({ points: '10' })
    expect(decide(points('hitPolicy="PRIORITY"', { output: ORDER }), 40)).toEqual({ points: '30' })
    expect(decide(points('hitPolicy="OUTPUT ORDER"', { output: ORDER }), 40)).toEqual({ points: ['30', '20', '10'] })
    expect(decide(points('hitPolicy="RULE ORDER"'), 40)).toEqual({ points: ['10', '30', '20'] })
    expect(decide(points(collect), 40)).toEqual({ points: ['10', '30', '20'] })
    expect([decide(points(sum), 40), decide(points(sum), 1)]).toEqual([{ points: '60' }, { points: '0' }])
    expect([decide(points(count), 40), decide(points(count), 1)]).toEqual([{ points: 3 }, { points: 0 }])
    expect([decide(points(least), 40), decide(points(most), 40)]).toEqual([{ points: '10' }, { points: '30' }])
  })

  test('the policy is read in the way that programs write it', () => {
    for (const policy of ['RULE_ORDER', 'rule order', ' RULE ORDER ']) expect(only(points(`hitPolicy="${policy}"`)).draft.fits).toBe('list_by_row')
    expect(only(points('')).draft.fits).toBe('one')
    // an operator counts with COLLECT alone
    expect(only(points('hitPolicy="FIRST" aggregation="SUM"')).draft.fits).toBe('first')
  })

  test('for a place that knows only tables in which one row decides, the others are left out, and ANY is the first row that fits', () => {
    const read = (attributes: string) => {
      const got = readDmn(points(attributes), { oneRow: true })
      return got.ok ? [...got.tables.map(({ draft, notes }) => [draft.fits, notes]), ...got.left.map(({ why, text }) => [why, text])] : got
    }
    expect(read('hitPolicy="UNIQUE"')).toEqual([['one', []]])
    expect(read('hitPolicy="FIRST"')).toEqual([['first', []]])
    expect(read('hitPolicy="ANY"')).toEqual([['first', [{ about: 'any' }]]])
    for (const [attributes, text] of [['hitPolicy="PRIORITY"', 'PRIORITY'], ['hitPolicy="RULE ORDER"', 'RULE ORDER'], ['hitPolicy="OUTPUT ORDER"', 'OUTPUT ORDER'], [collect, 'COLLECT'], [sum, 'COLLECT SUM'], [count, 'COLLECT COUNT']] as const) expect(read(attributes)).toEqual([['policy', text]])
  })

  test('what is more important stands in the values of the result, from left to right', () => {
    expect(only(points('hitPolicy="PRIORITY"', { output: ORDER })).draft.columns.at(-1)!.order).toEqual(['30', '20', '10'])
    // without them nobody has said it, and the table waits for a person
    expect(decide(points('hitPolicy="PRIORITY"'), 40)).toBe('no_order')
    expect(tableOf(only(points('hitPolicy="OUTPUT ORDER"'))).table).toBeNull()
    // a row gives a value that has no place in the order
    const { table, mistakes } = tableOf(only(points('hitPolicy="PRIORITY"', { output: ORDER.replace(', 10', '') })))
    expect([table, mistakes[0]]).toEqual([null, expect.objectContaining({ row: 0, column: 1, severity: 'error' })] as never)
    // a range of values is no order
    expect(only(points('hitPolicy="PRIORITY"', { output: ORDER.replace('30, 20, 10', '[1..50]') })).draft.columns.at(-1)!.order).toBeUndefined()
  })

  test('rows that are counted: what each gives stands in its note, and the file says so', () => {
    const found = only(points(count, { output: '<output label="Signs of fraud" name="sign" typeRef="string"/>', gives: ['"late"', '"later"', '"lost"'] }))
    expect(found.notes).toEqual([{ about: 'counted', column: 'Signs of fraud' }])
    expect([found.draft.columns.map(({ name }) => name), found.draft.whole, found.draft.rows.map(({ cells, note }) => [...cells, note])]).toEqual([['days'], { name: 'signsOfFraud', schema: { type: 'integer', minimum: 0, title: 'Signs of fraud' }, isRequired: true }, [['>= 3', 'Signs of fraud: "late"'], ['>= 7', 'Signs of fraud: "later"'], ['>= 30', 'Signs of fraud: "lost"']]])
  })

  test('several results of a list are one item, under the name of the decision', () => {
    const { draft } = only(decision(`<decisionTable hitPolicy="COLLECT">${input({ says: 'x', type: 'string' })}<output name="who" typeRef="string"/><output name="days" typeRef="integer"/>${rows([['-', '"Ada"', '2'], ['"a"', '"Bo"', '3']])}</decisionTable>`, '<variable name="People to ask"/>'))
    expect(sidesOf(EMPTY, draft).output).toEqual({ type: 'object', properties: { peopleToAsk: { type: 'array', items: { type: 'object', properties: { who: { type: 'string' }, days: { type: 'integer' } }, required: ['who', 'days'] } } }, required: ['peopleToAsk'] } as never)
  })

  test('texts cannot be added up, and nobody makes numbers of them', () => {
    expect(decide(points(sum, { output: '<output name="points" typeRef="string"/>', gives: ['"a"', '"b"', '"c"'] }), 40)).toBe('not_one_number')
    expect(decide(points(most, { output: '<output name="until" typeRef="date"/>', gives: ['date("2027-01-01")', 'date("2028-01-01")', 'date("2026-01-01")'] }), 40)).toEqual({ until: '2028-01-01' })
  })

  test('what this Studio writes says the policy, the operator and the order in the words of the standard', () => {
    const head = (fits: string, more: object, then: Record<string, unknown>, output: object) => writeDmn(ruleOf({ input: { type: 'object', properties: {} }, output, table: { fits, ...more, rows: [{ id: 'a', when: {}, then }] } } as never)).text
    const number = { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }
    expect(head('sum', {}, { n: 1 }, number)).toContain('hitPolicy="COLLECT" aggregation="SUM"')
    expect(head('smallest', {}, { n: 1 }, number)).toContain('aggregation="MIN"')
    expect(head('largest', {}, { n: 1 }, number)).toContain('aggregation="MAX"')
    expect(head('count', {}, {}, number)).toContain('aggregation="COUNT"')
    expect(head('any', {}, { n: 1 }, number)).toContain('hitPolicy="ANY"')
    const level = { type: 'object', properties: { level: { type: 'string', enum: ['low', 'high', 'other'] } }, required: ['level'] }
    const text = head('priority', { order: { level: ['high', 'low'] } }, { level: 'low' }, level)
    expect(text).toContain('hitPolicy="PRIORITY"')
    // DMN wants every value there. The ones that Studio does not order stand behind the others
    expect(text).toContain('<outputValues><text>&quot;high&quot;, &quot;low&quot;, &quot;other&quot;</text></outputValues>')
    const list = { type: 'object', properties: { all: { type: 'array', items: { type: 'integer' } } }, required: ['all'] }
    expect(['list', 'list_by_row', 'list_by_priority'].map((fits) => /hitPolicy="([^"]*)"/.exec(head(fits, fits === 'list_by_priority' ? { order: { all: [1] } } : {}, { all: 1 }, list))?.[1])).toEqual(['COLLECT', 'RULE ORDER', 'OUTPUT ORDER'])
  })
})

/** What stands in a cell, and what is not a cell of ours. */
const NOT_OURS: [type: string, text: string][] = [
  ['number', '&gt; limit'], ['number', 'count(items) &gt; 3'], ['number', '? * 2 &gt; 5'], ['number', '1e3'], ['number', '"5"'], ['number', '1.0000001'], ['number', '[5..]'], ['number', '5,'], ['number', '&lt; 5 and &gt; 2'],
  ['number', 'null'], ['number', '1,5 "x'], ['string', 'gold'], ['string', '&gt; "a"'], ['string', '["a".."b"]'], ['string', 'contains(?, "x")'], ['string', '"a" + "b"'], ['string', "'a'"], ['string', 'not(customer)'],
  ['integer', '5.5'], ['integer', '&lt; 5.5'], ['date', '"2027-01-01"'], ['date', 'date("01.02.2027")'], ['date', 'date("2027-02-30")'], ['date', '&gt; today()'], ['date', 'date(2027, 1, 1)'], ['boolean', '"true"'], ['boolean', 'yes'], ['date and time', 'date and time("2027-01-01T10:00:00")'],
  ['time', 'time("10:00:00")'], ['days and time duration', 'duration("P5D")'],
]
describe('what is not understood', () => {
  test.each(NOT_OURS)('%s: %s stays empty, keeps the table from being saved, and is named with its row', (type, text) => {
    const found = only(simple({ says: 'x', type }, ['-', text]))
    const said = text.replaceAll('&gt;', '>').replaceAll('&lt;', '<')
    expect(found.draft.rows[1]).toEqual({ id: 'row-2', cells: ['', 'r1'], note: `DMN, x: ${said}` })
    expect(found.notes).toContainEqual({ about: 'cell', row: 'row-2', column: 'x', text: said })
    const { table, mistakes } = tableOf(found)
    expect([table, mistakes[0]]).toEqual([null, expect.objectContaining({ row: 1, column: 0, code: 'empty' })] as never)
  })

  test('a result that is calculated, and one that a row does not give', () => {
    const found = only(decision(`<decisionTable>${input({ says: 'x', type: 'string' })}<output name="a" typeRef="number"/><output name="b" typeRef="string"/>${rows([['-', 'x * 2', '"b"'], ['-', '5', '']])}</decisionTable>`))
    expect(found.notes).toEqual([{ about: 'cell', row: 'row-1', column: 'a', text: 'x * 2' }, { about: 'no_result', column: 'b', rows: 1 }])
    expect(found.draft.columns.map(({ isRequired }) => isRequired)).toEqual([true, true, false])
    expect(tableOf(found).table).toBeNull()
  })

  test('a result that no cell can show: an empty text, and one with blanks at its ends', () => {
    const found = only(decision(`<decisionTable>${input({ says: 'x', type: 'string' })}<output name="a" typeRef="string"/>${rows([['-', '""'], ['-', '" a "']])}</decisionTable>`))
    expect(found.notes.map((note) => 'text' in note && note.text)).toEqual(['""', '" a "'])
  })

  test('a default that is calculated keeps "In all other cases" empty', () => {
    const found = only(decision(`<decisionTable>${input({ says: 'x', type: 'string' })}<output name="a" typeRef="number"><defaultOutputEntry><text>1 + 1</text></defaultOutputEntry></output>${rows([['-', '5']])}</decisionTable>`))
    expect(found.notes).toEqual([{ about: 'otherwise', column: 'a', text: '1 + 1' }])
    expect(tableOf(found).table).toBeNull()
  })

  test.each([['LAST', 'LAST'], ['COLLECT" aggregation="AVG', 'COLLECT AVG'], ['COLLECT" aggregation="LIST', 'COLLECT LIST']])('a table that joins its rows with %s, which DMN does not know, is left out as a whole', (policy, text) => {
    expect(read(simple({ says: 'x' }, ['"a"'], `hitPolicy="${policy}"`))).toEqual({ ok: true, tables: [], left: [{ title: 'Discount', why: 'policy', text }] })
  })

  test.each(['SUM', 'MIN', 'MAX', 'COUNT'])('%s of rows with two results: DMN takes one number, so nobody guesses which', (operator) => {
    const text = decision(`<decisionTable hitPolicy="COLLECT" aggregation="${operator}">${input({ says: 'x', type: 'string' })}<output name="a" typeRef="number"/><output name="b" typeRef="number"/>${rows([['-', '1', '2']])}</decisionTable>`)
    expect(read(text)).toEqual({ ok: true, tables: [], left: [{ title: 'Discount', why: 'policy', text: `COLLECT ${operator}` }] })
  })

  test('a row with too few cells, no rows, no results and 1,001 rows', () => {
    const table = (inside: string) => read(decision(`<decisionTable>${inside}</decisionTable>`)).left[0]?.why
    const head = `${input({ says: 'x', type: 'string' })}<output name="a" typeRef="string"/>`
    expect([table(`${head}<rule><outputEntry><text>"a"</text></outputEntry></rule>`), table(head), table(`${input({ says: 'x' })}<rule/>`), table(head + rows(Array.from({ length: 1_001 }, () => ['-', '"a"'])))]).toEqual(['uneven', 'no_rows', 'no_results', 'too_many_rows'])
  })

  test('in another language only plain values count', () => {
    const cell = (text: string) => only(simple({ says: 'x', type: 'number' }, [text]).replace('<inputEntry>', '<inputEntry expressionLanguage="groovy">')).draft.rows[0]!.cells[0]
    expect([cell('5'), cell('-'), cell('[1..5]'), cell('cell &gt; 5')]).toEqual(['5', 'any', '', ''])
  })
})

describe('files that are refused', () => {
  const refused = (text: string | Uint8Array) => { const found = readDmn(text); return found.ok ? 'read' : found.why }
  const good = simple({ says: 'x' }, ['"a"'])
  test.each([
    ['nothing', '', 'not_xml'], ['a text', 'hello', 'not_xml'], ['cut off', good.slice(0, 200), 'not_xml'], ['two roots', `${good}<a/>`, 'not_xml'], ['tags that cross', '<a><b></a></b>', 'not_xml'], ['an attribute twice', '<a x="1" x="2"/>', 'not_xml'],
    ['an unknown entity', good.replace('"r0"', '&secret;'), 'not_xml'], ['a sign that XML does not have', good.replace('"r0"', '"\u0000"'), 'not_xml'], ['a number of a sign that XML does not have', good.replace('"r0"', '&#0;'), 'not_xml'], ['a prefix without a namespace', '<x:a/>', 'not_xml'],
    ['a document type', good.replace('?>', '?><!DOCTYPE definitions>'), 'doctype'],
    ['a file that asks for another file', good.replace('?>', '?><!DOCTYPE d [<!ENTITY e SYSTEM "file:///etc/passwd">]>').replace('"r0"', '&e;'), 'doctype'],
    ['one that grows while it is read', '<!DOCTYPE a [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><a>&b;</a>', 'doctype'],
    ['levels without end', '<a>'.repeat(200) + '</a>'.repeat(200), 'too_large'],
    ['a process and no decision', '<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"/>', 'no_dmn'], ['a page', '<html/>', 'no_dmn'], ['no decision', file(''), 'no_decision'],
    ['more than 40 MB', good.padEnd(42_000_000, ' '), 'too_large'],
  ])('%s', (_, text, why) => expect(refused(text)).toBe(why))

  test('a file is read in the letters that it names', () => {
    const text = simple({ says: 'x', label: 'Größe' }, ['"a"']).replace('version="1.0"', 'version="1.0" encoding="ISO-8859-1"')
    expect(read(Uint8Array.from(text, (sign) => sign.charCodeAt(0))).tables[0]!.draft.columns[0]!.title).toBe('Größe')
    const wide = `\ufeff${simple({ says: 'x', label: '金额' }, ['"a"'])}`
    expect(read(new Uint8Array(Uint16Array.from(wide, (sign) => sign.charCodeAt(0)).buffer)).tables[0]!.draft.columns[0]!.title).toBe('金额')
    expect(refused(Uint8Array.from(simple({ says: 'x', label: 'Größe' }, ['"a"']), (sign) => sign.charCodeAt(0)))).toBe('letters')
    expect(refused(new TextEncoder().encode(good.replace('version="1.0"', 'version="1.0" encoding="klingon"')))).toBe('letters')
  })

  test('elements of other programs beside those of DMN count for nothing', () => {
    const text = simple({ says: 'x' }, ['"a"']).replace('<rule>', '<v:rule xmlns:v="urn:v"><v:inputEntry/></v:rule><rule>')
    expect(only(text).draft.rows).toHaveLength(1)
  })

  test('1,000 rows with 8 conditions are read in less than a second', () => {
    const wide = decision(`<decisionTable hitPolicy="FIRST">${Array.from({ length: 8 }, (_, index) => input({ says: `c${index}`, type: 'number' })).join('')}<output name="a" typeRef="string"/>${rows(Array.from({ length: 1_000 }, (_, row) => [...Array.from({ length: 8 }, (_one, index) => `[${row}..${row + index + 1})`), '"a"']), 8)}</decisionTable>`)
    const start = performance.now()
    expect(only(wide).draft.rows).toHaveLength(1_000)
    expect(performance.now() - start).toBeLessThan(1_000)
  })
})

describe('FEEL', () => {
  test('values', () => {
    expect(['"a\\"b\\\\\\n\\u00e4"', '-5', '- 5', '.5', '007', '1.50', 'true', '@"2027-01-01"', 'date and time("2027-01-01T10:00:00Z")', 'null'].map((text) => readLiteral(text)?.value)).toEqual(['a"b\\\nä', '-5', '-5', '0.5', '7', '1.50', 'true', '2027-01-01', '2027-01-01T10:00:00Z', 'null'])
    expect(['"a', 'a"', '5 6', '+5', '1.', 'TRUE', 'date("x")', '"\\x"', ''].map(readLiteral)).toEqual(Array(9).fill(null))
  })
  test('ranges with every bracket, and lists of them', () => {
    const cell = (text: string) => cellOf(text, 'n', { type: 'integer' })
    expect(['[1..5]', '(1..5)', ']1..5[', '[1..5)', '(-5 .. -1]', '1, 2,3', 'not(1,2)', '= 4'].map(cell)).toEqual(['>= 1 and <= 5', '> 1 and < 5', '> 1 and < 5', '>= 1 and < 5', '> -5 and <= -1', '1, 2, 3', 'not (1, 2)', '4'])
    expect(cell('(1..5], 9')).toBe('(${input.n} > 1 and ${input.n} <= 5) or ${input.n} == 9')
    expect(cell('not([1..5], > 9)')).toBe('not ((${input.n} >= 1 and ${input.n} <= 5) or (${input.n} > 9))')
    expect(readTests('"a, b", "c"')).toMatchObject({ tests: [{ is: { value: 'a, b' } }, { is: { value: 'c' } }] })
  })
  test('a formula out of several ranges can be checked and decided here', () => {
    const rule = (text: string) => ({ id: 'x', input: { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }, output: { type: 'object', properties: { r: { type: 'string' } }, required: ['r'] }, table: { rows: [{ id: 'a', when: { n: { expr: text } }, then: { r: 'x' } }] } }) as unknown as Rule
    for (const tests of ['(1..5], 9', 'not([1..5], > 9)']) expect(checkRule(rule(cellOf(tests, 'n', { type: 'integer' })!)).errors).toEqual([])
  })
  test('a result with ${…} in it would take values of the case, so a person looks at it', () => expect(resultOf('"${input.x}"', { type: 'string' })).toBeNull())
  test('a text that looks like XML inside of a text is a text', () => {
    const found = readXml('<a b="1 &lt; 2 &#x1F642;">x &amp;lt; y<!-- <c> --><![CDATA[<d>]]></a>')
    expect(found.ok && [attributeOf(found.root, 'b'), found.root.text]).toEqual(['1 < 2 🙂', 'x &lt; y<d>'])
  })
})

describe('a table with variants', () => {
  const rule = { ...allInOne(), title: 'Which refund needs a person?' }
  const { text, formulas } = writeDmn(rule)
  const variantsOf = (table: Table) => table.variants!.of.map(({ state: _state, cells, ...said }) => ({ ...said, cells: cells && Object.fromEntries(Object.entries(cells).map(([row, { basis: _basis, ...one }]) => [row, one])) }))

  test('is one table for each variant in the file, and each decides as the variant does', () => {
    const plain = read(text.replaceAll(/<nexgile:variants?\b.*?(?:\/>|<\/nexgile:variant>)/g, ''))
    expect(formulas).toEqual([])
    expect(plain.left).toEqual([])
    expect(plain.tables.map(({ title }) => title)).toEqual(['Which refund needs a person?', ...rule.table.variants.of.map(({ title }) => `Which refund needs a person?: ${title}`)])
    rule.table.variants.of.forEach((variant, index) => {
      const { table } = tableOf(plain.tables[index + 1]!)
      expect(table?.rows.map(({ when, then }) => ({ when, then }))).toEqual(tableOfVariant(rule, variant).rows.map(({ when, then }) => ({ when, then })))
    })
    // every element has a name of its own, as XML wants it, and so has every decision
    const ids = [...text.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)
    // the marks of Studio name what is in the file
    const marks = [...text.matchAll(/<nexgile:variant [^>]* id="([^"]+)"/g)].length
    expect(ids.length - new Set(ids).size).toBeLessThanOrEqual(marks)
    const names = [...text.matchAll(/<decision [^>]*name="([^"]+)"/g)].map(([, name]) => name)
    expect(new Set(names).size).toBe(names.length)
  })

  test('and comes back as one table with the same variants', () => {
    const back = only(text)
    expect([back.title, back.id, back.notes]).toEqual([rule.title, rule.id, []])
    const { table, mistakes, variants } = tableOf(back)
    expect([mistakes, variants]).toEqual([[], []])
    expect(table!.rows).toEqual(rule.table.rows)
    expect([table!.variants!.by, table!.variants!.when_none ?? 'basis']).toEqual(['customer.region', 'basis'])
    expect(JSON.parse(JSON.stringify(variantsOf(table!)))).toEqual(JSON.parse(JSON.stringify(variantsOf(rule.table))))
    // nobody has approved what came out of a file
    expect(table!.variants!.of.every(({ state, approved }) => state === 'draft' && approved === undefined)).toBe(true)
    expect(tableOf(only(writeDmn({ ...rule, table: { ...rule.table, variants: { ...rule.table.variants, when_none: 'refuse' } } }).text)).table!.variants!.when_none).toBe('refuse')
  })

  test('what another program changed in one of them is what this variant says now', () => {
    const austria = text.indexOf('id="rule_refund-needs-person.austria"')
    const changed = text.slice(0, austria) + text.slice(austria).replace('&lt;= 300', '&lt;= 250')
    const { table } = tableOf(only(changed))
    expect(table!.variants!.of.find(({ id }) => id === 'austria')!.cells!.small!.when).toEqual({ amount: { at_most: '250.00' } })
    expect(variantsOf(table!).filter(({ id }) => id !== 'austria')).toEqual(variantsOf(tableOf(only(text)).table!).filter(({ id }) => id !== 'austria'))
  })

  test('one that cannot be a variant any more is a table of its own, and a person reads why', () => {
    // the basis is gone
    const start = text.indexOf('  <decision id="rule_refund-needs-person"')
    const without = text.slice(0, start) + text.slice(text.indexOf('</decision>', start) + '</decision>'.length)
    const alone = read(without)
    expect(alone.tables).toHaveLength(rule.table.variants.of.length)
    expect(alone.tables.every(({ notes }) => notes.some((note) => note.about === 'alone' && note.of === ''))).toBe(true)
    // another way to read several rows in one of them
    const austria = text.indexOf('id="rule_refund-needs-person.austria"')
    const other = read(text.slice(0, austria) + text.slice(austria).replace('hitPolicy="UNIQUE"', 'hitPolicy="FIRST"'))
    expect(other.tables.map(({ title, notes }) => [title, notes])).toEqual([[rule.title, []], [`${rule.title}: Austria`, [{ about: 'alone', of: rule.title }]]])
    expect(other.tables[0]!.draft.variants!.of).toHaveLength(rule.table.variants.of.length - 1)
    // a cell that nobody can read is named with its variant
    const unread = only(text.slice(0, austria) + text.slice(austria).replace('&lt;= 300.00', 'most(300.00)'))
    expect(unread.notes).toEqual([{ about: 'cell', row: 'small', column: 'Amount', text: 'most(300.00)', variant: 'Austria' }])
  })

  test('two variants with one title have two names, and a formula says in which variant it stands', () => {
    const [, austria, switzerland] = rule.table.variants.of as [Variant, Variant, Variant]
    const twice = writeDmn({ ...rule, table: { ...rule.table, variants: { by: 'customer.region', of: [austria, { ...switzerland, title: 'Austria', cells: undefined, rows: undefined, without: undefined, otherwise: { then: { result: 'ask', role: '${input.reason}' } } }] } } })
    expect([...twice.text.matchAll(/<decision [^>]*name="([^"]+)"/g)].map(([, name]) => name)).toEqual(['Which refund needs a person?', 'Which refund needs a person? Austria', 'Which refund needs a person? Austria switzerland'])
    expect(twice.formulas).toEqual([{ row: 'otherwise', column: 'role', variant: 'Austria' }])
    expect(tableOf(only(twice.text)).table!.variants!.of.map(({ id, title }) => [id, title])).toEqual([['austria', 'Austria'], ['switzerland', 'Austria']])
  })
})
