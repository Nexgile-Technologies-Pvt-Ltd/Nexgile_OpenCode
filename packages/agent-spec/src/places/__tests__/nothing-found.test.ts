/** Steps that are done and still have no value: a row that is not in the database, an answer that may be null, an empty place in a list. */
import { describe, expect, test } from 'bun:test'
import { parse } from 'yaml'
import { fixOf } from '../../check/expressions.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type AgentPackage, mayFindNothing, type Read, ReadSchema, WorkflowSchema } from '../../schema/index.ts'
import { checkExpressions } from '../index.ts'

const refund = fixture('refund')
const read = (call: string, output: string): Read =>
  ReadSchema.parse({ ...refund.reads['get-invoice']!, id: 'customer', object: undefined, connection: 'crm', call: parse(call), input: parse('{ type: object, properties: { no: { type: string } }, required: [no] }'), output: parse(output) })

const ROW = '{ type: object, properties: { blocked: { type: boolean }, city: { type: string } }, required: [blocked, city] }'
const TABLE = '{ table: customers, columns: { blocked: BLOCKED, city: CITY }, where: [{ column: NO, is: equals, value: "${input.no}" }], limit: 1 }'
const QUERY = '{ query: "select blocked, city from customers where no = :no", limit: 1 }'
const HTTP = '{ method: GET, path: "/customers/{no}" }'

const workflow = (steps: string) => WorkflowSchema.parse(parse(`
id: w
title: W
time_zone: Europe/Berlin
deadline: 5d
case: { key: "\${input.no}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { no: { type: string }, tags: { type: array, items: { type: string, nullable: true } }, sizes: { type: array, items: { type: integer } } }, required: [no, tags, sizes] }
steps:
${steps}`))

const LOOK = '  - { id: look, title: Look, kind: read, read: customer, with: { no: "${input.no}" } }\n'
const say = (text: string, more = '') => `  - { id: say, title: Say, kind: ask, to: role:lead, question: '${text}'${more}, form: [{ id: ok, label: Ok, kind: text, required: true }], deadline: 1h }\n`

/** The warnings in the workflow, with what to do. */
function said(customer: Read, steps: string): string[] {
  const pkg: AgentPackage = { ...refund, reads: { ...refund.reads, customer }, workflows: { w: workflow(steps) } }
  return checkExpressions(pkg).filter(({ file }) => file.startsWith('workflows/')).map((problem) => `${problem.severity} ${problem.code} ${fixOf(problem)}`)
}
const OPEN = 'warning may_be_missing At "steps[1].question" in workflows/w.yaml: add "when: not is_missing(${steps.look.output})" to this step or to the branch around it, or make sure that the step "look" always has a result.'

describe('a read that finds nothing', () => {
  test.each([['by its table', TABLE], ['with a query', QUERY]])('one row %s may not be there, and "is_missing" asks for it', (_, call) => {
    expect(mayFindNothing(read(call, ROW))).toBe(true)
    expect(said(read(call, ROW), LOOK + say('Lives in ${steps.look.output.city}?'))).toEqual([OPEN])
    for (const asked of ['${steps.look.output}', '${steps.look.output.city}']) {
      expect(said(read(call, ROW), LOOK + say('Lives in ${steps.look.output.city}?', `, when: "not is_missing(${asked})"`))).toEqual([])
    }
  })
  test('a list is empty then, and another system says it in its own way', () => {
    const lines = LOOK + say('How many? ${steps.look.output}').replace("'How many? ${steps.look.output}'", '"Look?", when: "len(${steps.look.output}) > 0"')
    for (const call of [TABLE, QUERY]) {
      expect(mayFindNothing(read(call, `{ type: array, items: ${ROW} }`))).toBe(false)
      expect(said(read(call, `{ type: array, items: ${ROW} }`), lines)).toEqual([])
    }
    expect(mayFindNothing(read(HTTP, ROW))).toBe(false)
    expect(said(read(HTTP, ROW), LOOK + say('Lives in ${steps.look.output.city}?'))).toEqual([])
  })
  test('an output that says it may be null', () => {
    expect(said(read(HTTP, ROW.replace('{ type: object', '{ nullable: true, type: object')), LOOK + say('Lives in ${steps.look.output.city}?'))).toEqual([OPEN])
  })
  test('in the check of an action: without the question nobody can say that nothing was booked', () => {
    const book = refund.actions['book-refund']!
    const expectOf = (expected: string) => checkExpressions({ ...refund, reads: { ...refund.reads, customer: read(TABLE, ROW) }, actions: { 'book-refund': { ...book, check: { read: 'customer', with: { no: '${input.invoiceId}' }, expect: expected } } } })
      .filter(({ file, path }) => file.startsWith('actions/') || path[1] === 'expect').map((problem) => fixOf(problem))
    expect(expectOf('${output.blocked}')).toEqual(['At "check.expect" in ontology/actions/book-refund.yaml: begin the expression with "not is_missing(${output}) and", or let the read always give a value.'])
    expect(expectOf('not is_missing(${output}) and ${output.blocked}')).toEqual([])
  })
})

describe('the items of a list', () => {
  const each = (question: string, more = '') => `  - { id: all, title: All, kind: each, items: "\${input.tags}", at_once: 1, max: 9${more}, steps: [${say(question).trim().slice(2)}] }\n`
  test('one that may be null is asked about in the loop', () => {
    expect(said(read(HTTP, ROW), each('Is it ${item}?'))).toEqual(['warning may_be_missing At "steps[0].steps[0].question" in workflows/w.yaml: add "when: not is_missing(${item})" to this step or to the branch around it, or take "nullable" out of the items in the schema that the list comes from.'])
    expect(said(read(HTTP, ROW), each('Is it ${item}?').replace("kind: ask,", 'kind: ask, when: "not is_missing(${item})",'))).toEqual([])
  })
  test('what a condition says about a list counts for the steps behind it, and not for the items of another loop', () => {
    const largest = 'max(${input.sizes}) > 5'
    const inside = (when: string) => `  - { id: one, title: One, kind: choose, branches: [{ id: some, title: Some, when: "${when}", steps: [{ id: two, title: Two, kind: choose, branches: [{ id: big, title: Big, when: "${largest}", steps: [{ id: stop, title: Stop, kind: end, result: big }] }], otherwise: { steps: [] } }] }], otherwise: { steps: [] } }\n`
    expect(said(read(HTTP, ROW), inside('len(${input.sizes}) > 0'))).toEqual([])
    expect(said(read(HTTP, ROW), inside('contains(${input.sizes}, 3)'))).toEqual([])
    expect(said(read(HTTP, ROW), inside('len(${input.tags}) > 0'))).toEqual([expect.stringContaining('begin the expression with "len(${input.sizes}) > 0 and", or write "minItems: 1" in the schema that the list comes from.')])
  })
})

describe('the run ends where nothing was found', () => {
  const MISSING = 'is_missing(${steps.look.output})'
  const END = '{ id: none, title: None, kind: end, result: none }'
  const USE = say('Lives in ${steps.look.output.city}?')
  const OF = (index: number) => OPEN.replace('steps[1]', `steps[${index}]`)
  const known = (steps: string) => said(read(TABLE, ROW), LOOK + steps)
  const choose = (yes: string, more = '', otherwise = 'otherwise: { steps: [] }') => `  - { id: is-there, title: Is it there?, kind: choose, branches: [{ id: gone, title: Gone, when: "${MISSING}", steps: [${yes}] }], ${otherwise}${more} }\n`

  test('in a branch: the steps behind it need no question of their own', () => {
    expect(known(choose(END) + USE)).toEqual([])
    // a field that is always there says it of the whole, and the whole says it of such a field
    expect(known(choose(END).replace(MISSING, 'is_missing(${steps.look.output.blocked})') + USE)).toEqual([])
    // the steps in "otherwise" come before the ones behind too
    expect(known(choose(END, '', `otherwise: { steps: [${USE.trim().slice(2)}] }`) + USE.replace('id: say', 'id: again'))).toEqual([])
  })
  test('with "when" at the end itself', () => {
    const end = `  - ${END.replace(' }', `, when: "${MISSING}" }`)}\n`
    expect(known(end + USE)).toEqual([])
    expect(known(USE + end.replace('id: none', 'id: after-it'))).toEqual([OPEN])
    expect(known(end.replace(MISSING, `not ${MISSING}`) + USE)).toEqual([OF(2)])
  })
  test.each([
    ['the branch does not end the run', choose('{ id: note, title: Note, kind: wait, for: 1h }')],
    ['the branch ends it only sometimes', choose(END.replace(' }', ', when: "contains(${input.no}, 1)" }').replace('1)', "'1')"))],
    ['the step with the branches may be left out', choose(END, ", when: \"contains(${input.no}, '1')\"")],
    ['the run goes on when this step fails', choose(END, ', on_failure: continue')],
    ['another value was asked about', choose(END).replace(MISSING, 'is_missing(${input.no})')],
    ['the run ends where it was found', choose(END).replace(MISSING, `not ${MISSING}`)],
  ])('not when %s', (_, steps) => {
    expect(known(steps + USE)).toContainEqual(OF(2))
  })
  test('not for a step that does not wait for the question', () => {
    expect(known(choose(END) + USE.replace('kind: ask', 'kind: ask, after: [look]'))).toEqual([OF(2)])
    expect(known(choose(END) + USE.replace('kind: ask', 'kind: ask, after: [is-there]'))).toEqual([])
  })
  test('one of several ways is taken: what is known in all of them that go on', () => {
    const two = (second: string) => `  - { id: is-there, title: Is it there?, kind: choose, branches: [{ id: one, title: One, when: "contains(\${input.no}, '1')", steps: [${second}] }, { id: gone, title: Gone, when: "${MISSING}", steps: [${END}] }], otherwise: { steps: [] } }\n`
    expect(known(two('') .replace('steps: [] }, {', 'steps: [{ id: short, title: Short, kind: wait, for: 1h }] }, {') + USE)).toEqual([OF(2)])
    expect(known(two(END.replace('none', 'other')) + USE)).toEqual([])
    expect(known(two(`{ id: other, title: Other, kind: end, result: other, when: "${MISSING}" }`) + USE)).toEqual([])
    // no way is left: the run fails when no branch fits
    expect(known(choose('{ id: note, title: Note, kind: wait, for: 1h }').replace(MISSING, `not ${MISSING}`).replace(', otherwise: { steps: [] }', '') + USE)).toEqual([])
  })
  test('in one of the branches that go on side by side', () => {
    const both = (more = '') => `  - { id: both, title: Both, kind: parallel, branches: [{ id: a, title: A, steps: [${choose(END).trim().slice(2)}] }, { id: b, title: B, steps: [{ id: pause, title: Pause, kind: wait, for: 1h }] }]${more} }\n`
    expect(known(both() + USE)).toEqual([])
    expect(known(both(', on_failure: continue') + USE)).toEqual([OF(2)])
  })
  test('inside a loop it says nothing about the steps behind the loop', () => {
    const loop = (steps: string) => `  - { id: all, title: All, kind: each, items: "\${input.sizes}", at_once: 1, max: 9, steps: [${steps}] }\n`
    expect(known(loop(`${choose(END).trim().slice(2)}, ${USE.trim().slice(2)}`))).toEqual([])
    expect(known(loop(choose(END).trim().slice(2)) + USE)).toEqual([OF(2)])
  })
  test('the output of a workflow that can end in the middle may lack it, and one that cannot has it', () => {
    const output = 'output: { city: "${steps.look.output.city}!" }\nsteps:\n'
    const withOutput = (steps: string) => {
      const text = { ...workflow(LOOK + steps), ...(parse(output) as object), steps: workflow(LOOK + steps).steps }
      return checkExpressions({ ...refund, reads: { ...refund.reads, customer: read(TABLE, ROW) }, workflows: { w: text } }).filter(({ file, path }) => file.startsWith('workflows/') && path[0] === 'output').map(({ code }) => code)
    }
    expect(withOutput(choose(END))).toEqual(['may_be_missing'])
    expect(withOutput(choose('{ id: note, title: Note, kind: wait, for: 1h }').replace(MISSING, `not ${MISSING}`).replace(', otherwise: { steps: [] }', ''))).toEqual([])
  })
})
