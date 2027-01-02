import { describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse } from 'yaml'
import { EXAMPLE_APPS } from '../../check/examples/index.ts'
import { evaluate, evaluateTemplate, evaluateValue } from '../../expr/index.ts'
import { fixture, fixtureNames, fixtureRoot } from '../../schema/__tests__/fixtures.ts'
import { ActionSchema, CASE_OF_TEST, ReadSchema, readPackageParts } from '../../schema/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { WorkflowSchema } from '../../schema/workflows.ts'
import type { Workflow } from '../../schema/workflows.ts'
import { checkExpressions, checkPlace, placesOf, placesOfAction, placesOfRead, placesOfWorkflow } from '../index.ts'
import type { Place } from '../index.ts'

const refund = fixture('refund')
const known = { ...refund, reads: { ...refund.reads, ...fixture('everything').reads } }

/** A workflow with these steps. Its input has `invoiceId`, and `letter` that may be missing. */
const workflow = (steps: string, more = ''): Workflow =>
  WorkflowSchema.parse(
    parse(`
id: w
title: W
time_zone: Europe/Berlin
deadline: 5d
case: { key: "\${input.invoiceId}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { invoiceId: { type: string }, letter: { type: string }, orders: { type: array, items: { type: object, properties: { no: { type: string }, price: { type: string, format: decimal } }, required: [no] } } }, required: [invoiceId, orders] }
steps:
${steps}
${more}`),
  )
const problems = (steps: string, more = '') =>
  placesOfWorkflow(workflow(steps, more), known).flatMap((place) => {
    const { errors, warnings } = checkPlace(place)
    return [...errors.map(({ code, path }) => `${code} at ${path.join('.')}`), ...warnings.map(({ code, path }) => `(${code}) at ${path.join('.')}`)]
  })
const look = (id: string, more = '') => `{ id: ${id}, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" }${more} }`
const say = (id: string, message: string, more = '') => `{ id: ${id}, title: Say, kind: ask, to: role:lead, question: '${message}', form: [{ id: ok, label: Ok, kind: text, required: true }], deadline: 1h, stand_in: role:head${more} }`

/** Where a test writes a file, a case has its number, and nobody knows which. */
const withoutFiles = (value: unknown): unknown =>
  typeof value !== 'object' || value === null || Array.isArray(value) ? value : Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, typeof inner === 'object' && inner !== null && 'name' in inner && ('text' in inner || 'files' in inner || Object.keys(inner).length === 1) ? '' : inner]))

describe('the example packages', () => {
  test('each of them is valid and has no error in an expression', () => {
    for (const name of fixtureNames) {
      const value = fixture(name)
      expect(readPackageParts(value).ok).toBe(true)
      expect(checkExpressions(value).filter(({ severity }) => severity === 'error')).toEqual([])
    }
    expect(checkExpressions(refund)).toEqual([])
  })

  test('every text with a reference is in the list, and nothing that is not an expression', () => {
    for (const name of fixtureNames) {
      const value = fixture(name)
      const listed = new Set<string>()
      for (const place of placesOf(value, EXAMPLE_APPS)) {
        const found = at(value, place.file, place.path)
        expect(found === undefined ? {} : withoutFiles(found)).toEqual(place.form === 'value' ? place.value : place.text)
        listed.add(`${place.file} ${place.path.join('.')}`)
      }
      const missing: string[] = []
      for (const [file, content] of files(value)) {
        // the texts of a rule are checked as a whole
        if (file.startsWith('ontology/rules/')) continue
        // a database works them out (`checkMeanings`), so they are no places of a run
        const isOverRows = (path: readonly (string | number)[]) => file.startsWith('ontology/objects/') && path[0] === 'questions' && path[1] === 'rows'
        // one fixed word, which `checkKept` looks at: the case that the test has made
        const isCaseOfTest = (text: string, path: readonly (string | number)[]) => file.startsWith('tests/') && path[1] === 'kept' && path[3] === 'key' && text === CASE_OF_TEST
        walk(content, [], (text, path) => {
          if (!text.includes('${') || isOverRows(path) || isCaseOfTest(text, path)) return
          const isListed = path.some((_, index) => listed.has(`${file} ${path.slice(0, index + 1).join('.')}`))
          if (!isListed) missing.push(`${file} ${path.join('.')}`)
        })
      }
      // the key of a case of a trigger that is no schedule is in the list as well: nothing is left over
      expect(missing).toEqual([])
    }
  })

  test('what is checked can be evaluated', () => {
    const values = { input: { invoiceId: 'INV-1', amount: '600.00' }, output: { status: 'booked' }, run: { id: 'run-1', caseId: 'case-1', startedAt: '2027-03-27T23:30:00Z', timeZone: 'Europe/Berlin' } }
    const results = placesOfAction(refund.actions['book-refund']!, refund).map((place) => {
      const { checked } = checkPlace(place)
      if (checked?.form === 'expression') return [place.path.join('.'), evaluate(checked.checked, values)]
      if (checked?.form === 'template') return [place.path.join('.'), evaluateTemplate(checked.checked, values)]
      return checked && [place.path.join('.'), evaluateValue(checked.checked, values)]
    })
    expect(results).toMatchObject([
      ['key.0', { ok: true, value: 'INV-1' }],
      ['limit.sum_of', { ok: true, value: '600.00', currency: 'EUR' }],
      ['approval.when', { ok: true, value: true }],
      ['check.expect', { ok: true, value: true }],
    ])
  })
})

describe('the command that checks a folder', () => {
  const check = (folder: string) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../../../scripts/check-folder.ts'), folder], { stderr: 'pipe', stdout: 'pipe' })

  test('says an error in an expression with its file and place, and a warning without failing', () => {
    const folder = mkdtempSync(join(tmpdir(), 'check-folder-'))
    try {
      cpSync(join(fixtureRoot, 'refund'), folder, { recursive: true })
      expect(check(folder)).toMatchObject({ exitCode: 0 })
      const file = join(folder, 'ontology/actions/book-refund.yaml')
      const text = readFileSync(file, 'utf8')
      writeFileSync(file, text.replace('decimal(${input.amount}) > 500', '${input.amount} > \\"500\\"'))
      const wrong = check(folder)
      expect(wrong.exitCode).toBe(1)
      expect(wrong.stderr.toString()).toStartWith('ontology/actions/book-refund.yaml:23:19 wrong_type approval.when: ')
      expect(wrong.stderr.toString()).toEndWith('\n1 error, 0 warnings.\n')
      writeFileSync(file, text.replace('required: [invoiceId, amount]', 'required: [invoiceId]'))
      const warned = check(folder)
      expect(warned.exitCode).toBe(0)
      expect(warned.stderr.toString()).toContain('ontology/actions/book-refund.yaml:23:19 warning may_be_missing approval.when: ${input.amount} may be missing')
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  }, 30_000)
})

describe('what a step knows', () => {
  test('the steps before it, and the input', () => {
    expect(problems(`  - ${look('a')}\n  - ${say('b', 'Is ${steps.a.output.status} of ${input.invoiceId} right?')}`)).toEqual([])
    expect(problems(`  - ${say('b', 'Is ${steps.a.output.status} right?')}\n  - ${look('a')}`)).toEqual(['unknown_reference at steps.0.question'])
    expect(problems(`  - ${look('a')}\n  - ${say('b', '${steps.c.output.status}')}`)).toEqual(['unknown_reference at steps.1.question'])
    expect(problems(`  - ${look('a')}\n  - ${say('b', '${steps.a.output.color}')}`)).toEqual(['unknown_field at steps.1.question'])
    // itself is not finished while it runs
    expect(problems(`  - ${say('b', '${steps.b.output.ok}')}`)).toEqual(['unknown_reference at steps.0.question'])
  })

  test('the message tells a step that is not finished yet from one that does not exist', () => {
    const messages = placesOfWorkflow(workflow(`  - ${say('b', '${steps.a.output.status} ${steps.zebra.output.status}')}\n  - ${look('a')}`), known).flatMap((place) => checkPlace(place).errors.map(({ message }) => message))
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain('not always finished before this place')
    expect(messages[1]).toBe('There is no step "zebra" in this workflow.')
  })

  test('the message says of a step without a result that it has none, not that it is not finished', () => {
    const messageOf = (steps: string, id: string) =>
      placesOfWorkflow(workflow(`  - ${steps}\n  - ${say('b', `\${steps.${id}.output.branch}`, `, after: [${id}]`)}`), known).flatMap((place) => checkPlace(place).errors.map(({ message }) => message))
    const both = `[{ id: one, title: One, steps: [${look('a')}] }, { id: two, title: Two, steps: [${look('c')}] }]`
    expect(messageOf(`{ id: way, title: Way, kind: choose, branches: [{ id: one, title: One, when: "true", steps: [${look('a')}] }] }`, 'way')).toEqual(['Step "way" is a "choose" and has no result of its own. Use the results of the steps in its branches.'])
    expect(messageOf(`{ id: all, title: All, kind: parallel, branches: ${both} }`, 'all')).toEqual(['Step "all" is a "parallel" and has no result of its own. Use the results of the steps in its branches.'])
    expect(messageOf('{ id: over, title: Over, kind: end, result: done, when: "false" }', 'over')).toEqual(['Step "over" ends the run and has no result that another step could use.'])
  })

  test('with "after" only the named steps are finished, and those before them', () => {
    const three = (after: string, message: string) => `  - ${look('a')}\n  - ${look('b', ', after: [a]')}\n  - ${look('c', ', after: [a]')}\n  - ${say('d', message, `, after: [${after}]`)}`
    expect(problems(three('b', '${steps.b.output.status} ${steps.a.output.status}'))).toEqual([])
    expect(problems(three('b', '${steps.c.output.status}'))).toEqual(['unknown_reference at steps.3.question'])
    expect(problems(three('b, c', '${steps.c.output.status}'))).toEqual([])
    // a later step in the file that is done before
    expect(problems(`  - ${say('d', '${steps.b.output.status}', ', after: [b]')}\n  - ${look('b', ', after: []')}`)).toEqual([])
  })

  test('a circle of steps ends the check, and is not its business', () => {
    expect(problems(`  - ${look('a', ', after: [b]')}\n  - ${look('b', ', after: [a]')}`)).toEqual([])
    expect(problems(`  - ${look('a', ', after: [a]')}`)).toEqual([])
  })

  test('a step that may be left out or may fail can be missing', () => {
    const ask = (more: string) => problems(`  - ${look('a', more)}\n  - ${say('b', '${steps.a.output.status}')}`)
    expect(ask('')).toEqual([])
    expect(ask(', when: "true"')).toEqual(['(may_be_missing) at steps.1.question'])
    expect(ask(', on_failure: continue')).toEqual(['(may_be_missing) at steps.1.question'])
    expect(ask(', on_failure: stop')).toEqual([])
    expect(ask(`, on_failure: { steps: [${say('x', 'Now?')}], then: stop }`)).toEqual([])
    expect(ask(`, on_failure: { steps: [${say('x', 'Now?')}], then: continue }`)).toEqual(['(may_be_missing) at steps.1.question'])
    expect(problems(`  - ${look('a', ', on_failure: continue')}\n  - ${look('b', ', when: "not is_missing(${steps.a.output}) and ${steps.a.output.status} == \'paid\'"')}`)).toEqual([])
  })

  test('a question in "when" counts for everything behind it', () => {
    const maybe = look('a', ', on_failure: continue')
    const asked = "not is_missing(${steps.a.output})"
    expect(problems(`  - ${maybe}\n  - ${say('b', '${steps.a.output.status}', `, when: "${asked}"`)}`)).toEqual([])
    expect(problems(`  - ${maybe}\n  - ${say('b', '${steps.a.output.status}', ', when: "is_missing(${steps.a.output})"')}`)).toEqual(['(may_be_missing) at steps.1.question'])
    // what a condition with "or" says is sure only when both sides say it
    expect(problems(`  - ${maybe}\n  - ${say('b', '${steps.a.output.status}', `, when: "${asked} or \${input.invoiceId} == 'x'"`)}`)).toEqual(['(may_be_missing) at steps.1.question'])
    // it says nothing about the step after it
    expect(problems(`  - ${maybe}\n  - ${say('b', 'x', `, when: "${asked}"`)}\n  - ${say('c', '${steps.a.output.status}')}`)).toEqual(['(may_be_missing) at steps.2.question'])
    // the steps after a failure, and those inside of a list, are behind it too
    expect(problems(`  - ${maybe}\n  - ${say('b', 'x', `, when: "${asked}", on_failure: { steps: [${say('c', '${steps.a.output.status}')}], then: stop }`)}`)).toEqual([])
    expect(problems(`  - ${maybe}\n  - { id: e, title: E, kind: each, when: "${asked}", items: "\${input.orders}", at_once: 1, max: 5, steps: [${say('c', '${steps.a.output.status}')}] }`)).toEqual([])
    // the need of the one who receives it is met
    expect(problems(`  - ${maybe}\n  - { id: b, title: B, kind: read, read: get-invoice, with: { invoiceId: "\${steps.a.output.invoiceId}" } }`)).toEqual(['(may_be_missing) at steps.1.with.invoiceId'])
    expect(problems(`  - ${maybe}\n  - { id: b, title: B, kind: read, read: get-invoice, when: "${asked}", with: { invoiceId: "\${steps.a.output.invoiceId}" } }`)).toEqual([])
  })

  test('a branch knows what its condition asked, and what those before it asked', () => {
    const choose = (first: string, second: string, otherwise: string) => problems(`  - ${look('a', ', on_failure: continue')}
  - id: which
    title: Which
    kind: choose
    branches:
      - { id: one, title: One, when: "is_missing(\${steps.a.output})", steps: [${first}] }
      - { id: two, title: Two, when: "\${steps.a.output.status} == 'paid'", steps: [${second}] }
    otherwise: { steps: [${otherwise}] }`)
    const quiet = (id: string) => say(id, 'x')
    const uses = (id: string) => say(id, '${steps.a.output.status}')
    expect(choose(quiet('b'), uses('c'), uses('d'))).toEqual([])
    expect(choose(uses('b'), quiet('c'), quiet('d'))).toEqual(['(may_be_missing) at steps.1.branches.0.steps.0.question'])
  })

  test('what is known of an item says nothing about the items of a loop inside', () => {
    const inside = (items: string) => problems(`  - id: outer
    title: Outer
    kind: each
    items: "\${input.orders}"
    at_once: 1
    max: 5
    steps:
      - id: inner
        title: Inner
        kind: each
        when: "not is_missing(\${item.price})"
        items: "${items}"
        at_once: 1
        max: 5
        steps: [${say('a', '${item.price}')}]`)
    expect(inside('${input.orders}')).toEqual(['(may_be_missing) at steps.0.steps.0.steps.0.question'])
  })

  test('the steps of "on_failure" run when the step has failed, so they do not see it', () => {
    expect(problems(`  - ${look('z')}\n  - ${look('a', `, on_failure: { steps: [${say('x', '${steps.z.output.status} ${steps.a.output.status}')}], then: stop }`)}`)).toEqual(['unknown_reference at steps.1.on_failure.steps.0.question'])
  })
})

describe('branches', () => {
  const choose = (left: string, right: string, after: string, otherwise = '') =>
    problems(`  - id: way
    title: Way
    kind: choose
    branches:
      - { id: l, title: L, when: "true", steps: [${left}] }
      - { id: r, title: R, when: "true", steps: [${right}] }${otherwise}
  - ${say('z', after)}`)

  test('one branch does not see the other, and after it both may be missing', () => {
    expect(choose(look('a'), say('b', '${steps.a.output.status}'), 'x')).toEqual(['unknown_reference at steps.0.branches.1.steps.0.question'])
    expect(choose(look('a'), look('b'), '${steps.a.output.status}')).toEqual(['(may_be_missing) at steps.1.question'])
  })

  test('when all other branches end the run, the step is always there', () => {
    const end = '{ id: stop, title: Stop, kind: end, result: stopped }'
    expect(choose(look('a'), end, '${steps.a.output.status}')).toEqual([])
    expect(choose(look('a'), '{ id: stop, title: Stop, kind: end, result: stopped, when: "true" }', '${steps.a.output.status}')).toEqual(['(may_be_missing) at steps.1.question'])
    expect(choose(look('a'), end, '${steps.a.output.status}', `\n    otherwise: { title: O, steps: [${look('o')}] }`)).toEqual(['(may_be_missing) at steps.1.question'])
  })

  test('all branches of "parallel" are finished after it, but none sees the other', () => {
    const parallel = (right: string, after: string) => problems(`  - { id: both, title: Both, kind: parallel, branches: [{ id: l, title: L, steps: [${look('a')}] }, { id: r, title: R, steps: [${right}] }] }\n  - ${say('z', after)}`)
    expect(parallel(look('b'), '${steps.a.output.status} ${steps.b.output.status}')).toEqual([])
    expect(parallel(say('b', '${steps.a.output.status}'), 'x')).toEqual(['unknown_reference at steps.0.branches.1.steps.0.question'])
  })
})

describe('each and repeat', () => {
  const each = (inside: string, output: string, after = 'x', items = '${input.orders}') =>
    problems(`  - { id: all, title: All, kind: each, items: "${items}", max: 10, at_once: 2, steps: [${inside}], output: ${output} }\n  - ${say('z', after)}`)

  test('${item} and ${index} are there inside, with the type of the list, and not after it', () => {
    expect(each(say('a', '${item.no} is number ${index}'), '{ no: "${item.no}", said: "${steps.a.output.ok}" }')).toEqual([])
    expect(each(say('a', '${item.color}'), '{ no: "${item.no}" }')).toEqual(['unknown_field at steps.0.steps.0.question'])
    expect(each(say('a', '${item.price}'), '{ no: "${item.no}" }')).toEqual(['(may_be_missing) at steps.0.steps.0.question'])
    expect(each(say('a', 'x'), '{ no: "${item.no}" }', '${item.no}')).toHaveLength(1)
    expect(each(say('a', 'x'), '{ no: "${item.no}" }', 'x', '${input.invoiceId}')[0]).toBe('wrong_type at steps.0.items')
  })

  test('the result is a list of its outputs, and the steps inside are not seen from outside', () => {
    expect(each(look('a'), '{ status: "${steps.a.output.status}" }', '${steps.a.output.status}')).toEqual(['unknown_reference at steps.1.question'])
    const steps = `  - { id: all, title: All, kind: each, items: "\${input.orders}", max: 10, at_once: 2, steps: [${look('a')}], output: { status: "\${steps.a.output.status}" } }\n  - ${look('b', ', when: "len(${steps.all.output}) > 0"')}`
    expect(problems(steps)).toEqual([])
    expect(problems(`${steps}\n  - { id: again, title: Again, kind: each, items: "\${steps.all.output}", max: 10, at_once: 2, steps: [${say('c', '${item.status}')}] }`)).toEqual([])
  })

  test('"until" of a repeat sees the steps inside, and the steps after it see its output', () => {
    const repeat = (until: string, after: string) => problems(`  - { id: ag, title: Again, kind: repeat, until: "${until}", max: 3, steps: [${look('a')}], output: { status: "\${steps.a.output.status}" } }\n  - ${say('z', after)}`)
    expect(repeat("${steps.a.output.status} == 'paid'", '${steps.ag.output.status}')).toEqual([])
    expect(repeat('${steps.a.output.status}', 'x')).toEqual(['wrong_type at steps.0.until'])
    expect(repeat('true', '${steps.a.output.status}')).toEqual(['unknown_reference at steps.1.question'])
  })

  test('a written list in an output has the type of all its items, not of the first one', () => {
    const after = (output: string, next: string) => problems(`  - { id: ways, title: Ways, kind: repeat, until: "true", max: 3, steps: [${look('a')}], output: ${output} }\n  - ${next}`)
    const asks = (output: string, way: string) => after(output, say('z', 'x', `, when: "contains(\${steps.ways.output.tried}, '${way}')"`))
    expect(asks('{ tried: [card, cash] }', 'cash')).toEqual([])
    expect(asks('{ tried: [card, cash] }', 'bank')).toEqual(['never_equal at steps.1.when'])
    expect(asks('{ tried: [card, "${input.invoiceId}"] }', 'bank')).toEqual([])
    const each = (message: string) => after('{ orders: [{ no: "1" }, { no: "2", note: late }] }', `{ id: all, title: All, kind: each, items: "\${steps.ways.output.orders}", max: 10, at_once: 2, steps: [${say('b', message)}] }`)
    expect(each('${item.no}')).toEqual([])
    // only the second one has it
    expect(each('${item.note}')).toEqual(['(may_be_missing) at steps.1.steps.0.question'])
    expect(each('${item.color}')).toEqual(['unknown_field at steps.1.steps.0.question'])
  })
})

describe('what stands beside the steps', () => {
  test('the key of a case sees the input only', () => {
    const { places } = { places: placesOfWorkflow(workflow(`  - ${look('a')}`), known) }
    expect(places.find(({ path }) => path.join('.') === 'case.key')).toMatchObject({ form: 'expression', types: { input: { kind: 'object' } } })
    const wrong = { ...workflow(`  - ${look('a')}`), case: { key: '${steps.a.output.status}' } }
    expect(placesOfWorkflow(wrong, known).flatMap((place) => checkPlace(place).errors.map(({ path }) => path.join('.')))).toEqual(['case.key'])
    const list = { ...workflow(`  - ${look('a')}`), case: { key: '${input.orders}' } }
    expect(placesOfWorkflow(list, known).flatMap((place) => checkPlace(place).errors.map(({ code }) => code))).toEqual(['wrong_type'])
  })

  test('the input of a schedule has to fit the workflow, also when nothing is written', () => {
    const at = (input: string) => ({ ...workflow(`  - ${look('a')}`), triggers: parse(`[{ id: night, kind: schedule, cron: "0 2 * * *"${input} }]`) }) as Workflow
    const errors = (value: Workflow) => placesOfWorkflow(value, known).flatMap((place) => checkPlace(place).errors.map(({ code, path }) => `${code} at ${path.join('.')}`))
    expect(errors(at(', input: { invoiceId: a, orders: [] }'))).toEqual([])
    expect(errors(at(''))).toEqual(['missing at triggers.0.input', 'missing at triggers.0.input'])
    // nothing has run yet, so there is nothing to refer to
    expect(errors(at(', input: { invoiceId: "${run.id}", orders: [], letter: "${input.invoiceId}" }')).length).toBeGreaterThan(0)
  })

  test('the output of the workflow sees the steps that are always done, and the others as maybe', () => {
    const end = '{ id: stop, title: Stop, kind: end, result: stopped }'
    expect(problems(`  - ${look('a')}`, 'output: { status: "${steps.a.output.status}", text: "It is ${steps.a.output.status}" }')).toEqual([])
    const early = `  - { id: way, title: Way, kind: choose, branches: [{ id: l, title: L, when: "true", steps: [${look('b')}, ${end}] }] }\n  - ${look('a')}`
    // the run can end in the branch: then "a" has not run, and "b" has
    expect(problems(early, 'output: { status: "${steps.a.output.status}" }')).toEqual([])
    expect(problems(early, 'output: { status: "It is ${steps.a.output.status}", b: "It is ${steps.b.output.status}" }')).toEqual(['(may_be_missing) at output.status', '(may_be_missing) at output.b'])
  })

  test('the steps after a failed run see everything as maybe', () => {
    expect(problems(`  - ${look('a')}`, `on_failure: { steps: [${say('f', '${steps.a.output.status}')}] }`)).toEqual(['(may_be_missing) at on_failure.steps.0.question'])
    expect(problems(`  - ${look('a')}`, `on_failure: { steps: [${say('f', '${input.invoiceId} ${run.id}')}] }`)).toEqual([])
  })

  test('a workflow in a workflow gives its output, five deep, and a circle has no type', () => {
    const child = { ...workflow(`  - ${look('a')}`, 'output: { status: "${steps.a.output.status}" }'), id: 'child' }
    const parent = workflow(`  - { id: c, title: C, kind: workflow, workflow: child, with: { invoiceId: a, orders: [] } }\n  - ${say('z', '${steps.c.output.status} ${steps.c.output.color}')}`)
    const errors = placesOfWorkflow(parent, { ...known, workflows: { child, w: parent } }).flatMap((place) => checkPlace(place).errors)
    expect(errors.map(({ code, message }) => [code, message.includes('"color"')])).toEqual([['unknown_field', true]])
    const circle = workflow(`  - { id: c, title: C, kind: workflow, workflow: w, with: { invoiceId: a, orders: [] } }`, 'output: { again: "${steps.c.output}" }')
    expect(() => placesOfWorkflow(circle, { workflows: { w: circle } }).map(checkPlace)).not.toThrow()
  })

  test('a part that does not exist is not reported here, and what refers to it cannot be checked', () => {
    const places = placesOfWorkflow(workflow(`  - ${look('a')}\n  - ${say('z', '${steps.a.output.anything}')}`), {})
    expect(places.map(({ path }) => path.join('.'))).toContain('steps.0.with')
    expect(() => places.map(checkPlace)).not.toThrow()
  })
})

describe('actions and reads', () => {
  const book = refund.actions['book-refund']!
  const errors = (places: Place[]) => places.flatMap((place) => checkPlace(place).errors.map(({ code, path }) => `${code} at ${path.join('.')}`))

  test('the limit counts one currency', () => {
    const inDollars = ActionSchema.parse({ ...book, limit: { sum_of: '${input.amount}', currency: 'USD', max: '10.00', per: 'day', for: 'agent' } })
    expect(errors(placesOfAction(inDollars, known))).toEqual(['wrong_currency at limit.sum_of'])
    const wrong = ActionSchema.parse({ ...book, limit: [{ count_of: 'actions', max: 5, per: 'day', for: 'agent' }, { sum_of: '${input.invoiceId} == "a"', currency: 'EUR', max: '10.00', per: 'day', for: 'agent' }] })
    expect(errors(placesOfAction(wrong, known))).toEqual(['wrong_type at limit.1.sum_of'])
  })

  test('the condition of an approval has to be true or false', () => {
    const { approval } = book
    expect(errors(placesOfAction(ActionSchema.parse({ ...book, approval: { ...approval, when: '${input.amount}' } }), known))).toEqual(['wrong_type at approval.when'])
    expect(errors(placesOfAction(ActionSchema.parse({ ...book, approval: { ...approval, when: '${input.amount} > "500"' } }), known))).toEqual(['wrong_type at approval.when'])
    // only the check sees the output, because the action has not run before
    expect(errors(placesOfAction(ActionSchema.parse({ ...book, approval: { ...approval, when: '${output.status} == "booked"' } }), known))).toHaveLength(1)
    // money is compared with a bare number only on purpose
    expect(errors(placesOfAction(ActionSchema.parse({ ...book, approval: { ...approval, when: 'always' } }), known))).toEqual([])
  })

  test('who must not decide is a text or a list of texts', () => {
    const { approval, input } = book
    const fields = { guests: { type: 'array', items: { type: 'string' } }, trip: { type: 'object', properties: { guests: { type: 'array', items: { type: 'object', properties: { mail: { type: 'string' } } } } } }, days: { type: 'integer' } }
    const never = (...never_by: string[]) => placesOfAction(ActionSchema.parse({ ...book, input: { ...input, properties: { ...input.properties, ...fields } }, approval: { ...approval, never_by } }), known)
    expect(errors(never('${input.invoiceId}', '${input.guests}', '${input.invoiceId}@acme.test', 'mia@acme.test'))).toEqual([])
    expect(errors(never('mia@acme.test', '${input.trip}', '${input.trip.guests}', '${input.days}', '${input.nobody}'))).toEqual(['wrong_type at approval.never_by.1', 'wrong_type at approval.never_by.2', 'wrong_type at approval.never_by.3', 'unknown_field at approval.never_by.4'])
    const messages = never('${input.trip}', '${input.trip.guests}').flatMap((place) => checkPlace(place).errors.map(({ message }) => message))
    expect(messages).toEqual(['A text or a list of texts is needed here, and this is an object.', 'An item of this list is an object, and it has to be a text.'])
  })

  test('where it goes is one value, and for whom it goes there can be several', () => {
    const { approval, input } = book
    const fields = { iban: { type: 'string' }, payee: { type: 'object', properties: { iban: { type: 'string' }, orders: { type: 'array', items: { type: 'string' } } } }, guests: { type: 'array', items: { type: 'string' } }, days: { type: 'integer' } }
    const place = (to: string[], whose: string[]) => placesOfAction(ActionSchema.parse({ ...book, input: { ...input, properties: { ...input.properties, ...fields } }, approval: { ...approval, as_before: { to, for: whose, within: '30d' } } }), known)
    expect(errors(place(['${input.iban}', '${input.payee.iban}', '${input.days}'], ['${input.invoiceId}', '${input.payee.orders}']))).toEqual([])
    expect(errors(place(['${input.guests}', '${input.payee}', '${input.nobody}'], ['${input.someone}', '${output.id}']))).toEqual(['wrong_type at approval.as_before.to.0', 'wrong_type at approval.as_before.to.1', 'unknown_field at approval.as_before.to.2', 'unknown_field at approval.as_before.for.0', expect.stringContaining('at approval.as_before.for.1')])
  })

  test('the check compares with what its read gives', () => {
    expect(errors(placesOfAction(ActionSchema.parse({ ...book, check: { read: 'get-refund', expect: '${output.state} == "booked"' } }), known))).toEqual(['unknown_field at check.expect'])
    expect(errors(placesOfAction(ActionSchema.parse({ ...book, check: { read: 'get-refund', with: { invoice: 'a' }, expect: 'true' } }), known))).toEqual(['missing at check.with', 'unknown_field at check.with.invoice'])
  })

  test('how often it happened is a whole number', () => {
    const times = (text: string) => errors(placesOfAction(ActionSchema.parse({ ...book, check: { read: 'get-refund', expect: 'true', times: text } }), known))
    expect(times('len(${output.status})')).toEqual([])
    expect(times('2')).toEqual([])
    for (const wrong of ['${output.status}', '1.5', '${output.status} == "booked"']) expect(times(wrong)).toEqual(['wrong_type at check.times'])
    expect(times('len(${output.items})')).toEqual(['unknown_field at check.times'])
  })

  test('a whole list or group can be a part of the key of an action, and nothing else that is no value', () => {
    const more = { tags: { type: 'array', items: { type: 'string' } }, address: { type: 'object', properties: { city: { type: 'string' } } }, urgent: { type: 'boolean' } }
    const withKey = (key: string) => errors(placesOfAction(ActionSchema.parse({ ...book, input: { ...book.input, properties: { ...book.input.properties, ...more }, required: [...book.input.required!, ...Object.keys(more)] }, key: [key] }), known))
    expect(['${input.tags}', '${input.address}', '${input.address.city}'].map(withKey)).toEqual([[], [], []])
    // inside of a longer text nobody could say how it is written
    expect(['x ${input.tags}', '${input.urgent}', '${input.nothing}'].map((key) => withKey(key).length > 0)).toEqual([true, true, true])
  })

  test('the values of a call and of the columns of a read', () => {
    const { reads } = fixture('everything')
    const table = reads['by-table']!
    expect(placesOfRead(table).map(({ path }) => path.join('.'))).toEqual(['call.where.0.value'])
    const http = ReadSchema.parse({ ...reads['one-order'], call: { method: 'POST', path: '/orders/{orderId}/search', query: { q: '${input.nothing}' }, body: { a: ['${input.orderId}', '${input.other}'] } } })
    expect(errors(placesOfRead(http))).toEqual(['unknown_field at call.query.q', 'unknown_field at call.body.a.1'])
    // a connector fills in a call, and it knows nothing of the run
    const withRun = ReadSchema.parse({ ...reads['one-order'], call: { method: 'GET', path: '/orders', query: { run: '${run.id}', number: '${input.orderId}' } } })
    expect(errors(placesOfRead(withRun))).toEqual(['unknown_reference at call.query.run'])
  })

  test('facts are asked for with one thing, and a second one may be missing', () => {
    const { reads } = fixture('everything')
    const input = { type: 'object', properties: { thing: { type: 'string' }, other: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['thing'] }
    const looks = (call: object) => placesOfRead(ReadSchema.parse({ ...reads['by-search'], use: undefined, input, call: { facts: '${input.thing}', steps: 4, limit: 50, ...call } })).map(checkPlace)
    const says = (call: object) => looks(call).flatMap(({ errors, warnings }) => [...errors, ...warnings].map(({ code, path }) => `${code} at ${path.join('.')}`))
    expect(says({ to: '${input.other}' })).toEqual([])
    expect(says({})).toEqual([])
    // without the first thing nothing can be asked
    expect(says({ facts: '${input.other}' })).toEqual(['may_be_missing at call.facts'])
    expect(says({ to: '${input.tags}' })).toEqual(['wrong_type at call.to'])
    expect(says({ to: '${input.nobody}' })).toEqual(['unknown_field at call.to'])
  })

  test('a question for the facts of a knowledge base is always there', () => {
    const { reads } = fixture('waiting-orders')
    const says = (call: object, needed = ['question']) =>
      placesOfRead(ReadSchema.parse({ ...reads['ask-plant'], input: { ...reads['ask-plant']!.input, required: needed }, call: { ask_facts: '${input.question}', limit: 50, ...call } })).map(checkPlace).flatMap(({ errors, warnings }) => [...errors, ...warnings].map(({ code, path }) => `${code} at ${path.join('.')}`))
    expect(says({})).toEqual([])
    expect(says({}, [])).toEqual(['may_be_missing at call.ask_facts'])
    expect(says({ ask_facts: '${input.nobody}' })).toEqual(['unknown_field at call.ask_facts'])
  })

  test('whether a good answer is an error is decided with the answer alone', () => {
    const { reads } = fixture('everything')
    const [field] = Object.keys(reads['one-order']!.output.type === 'object' ? reads['one-order']!.output.properties : {})
    const read = (is_error: string) => errors(placesOfRead(ReadSchema.parse({ ...reads['one-order'], call: { method: 'GET', path: '/orders/{orderId}', is_error } })))
    expect(read(`is_missing(\${output.${field}})`)).toEqual([])
    expect(read('${output.nothing} == "x"')).toEqual(['unknown_field at call.is_error'])
    expect(read('${input.orderId} == "x"')).toEqual(['unknown_reference at call.is_error'])
    expect(read(`\${output.${field}}`)).toEqual(['wrong_type at call.is_error'])
    // without a schema nobody knows what the answer holds
    const { output: _output, ...book2 } = book
    expect(errors(placesOfAction(ActionSchema.parse({ ...book2, call: { method: 'POST', path: '/refunds', is_error: '${output.ok} == false' } }), known))).toHaveLength(1)
  })
})

describe('a read of a database', () => {
  const all = fixture('everything')
  const errors = (id: string, change: object, access: 'person' | 'itself' = 'person') => {
    const read = ReadSchema.parse({ ...all.reads[id]!, ...change, call: { ...all.reads[id]!.call, ...((change as { call?: object }).call ?? {}) } })
    const connections = { connections: { ...all.connections!.connections, warehouse: { kind: 'sql' as const, access } } }
    return checkExpressions({ ...all, workflows: {}, tests: {}, actions: {}, rules: {}, connections, reads: { [id]: read } })
      .filter(({ severity }) => severity === 'error')
      .map(({ code, path }) => `${code} at ${path.join('.')}`)
  }
  const person = (value: object, name: string) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== name))

  test('a parameter of the query is a field of the input, and never the person', () => {
    expect(errors('by-query', {})).toEqual([])
    expect(errors('by-query', { call: { query: 'select a as "orderId" from t where b = :order and c = :for_person' } })).toEqual(['unknown_reference at call.query'])
    expect(errors('by-query', { input: { type: 'object', properties: { orderId: { type: 'string' }, for_person: { type: 'string' } } } })).toEqual(['wrong_value at call.query'])
    expect(errors('by-query', { input: { type: 'object', properties: { orderId: { type: 'object', properties: {} } } } })).toEqual(['wrong_type at call.query'])
    expect(errors('by-query', { input: { type: 'object', properties: { orderId: { type: 'array', items: { type: 'string' } } } } })).toEqual([])
  })

  test('with the rights of a person, the file has to say what gives them only their rows', () => {
    const { call } = all.reads['by-table']!
    const without = ReadSchema.parse({ ...all.reads['by-table']!, call: person(call, 'person') })
    const check = (access: 'person' | 'itself') => checkExpressions({ ...all, workflows: {}, tests: {}, actions: {}, rules: {}, connections: { connections: { warehouse: { kind: 'sql', access } } }, reads: { 'by-table': without } }).filter(({ severity }) => severity === 'error')
    expect(check('person').map(({ path, message }) => [path.join('.'), message.includes('row_rules')])).toEqual([['call.person', true]])
    expect(check('itself')).toEqual([])
    expect(errors('by-table', {}, 'itself')).toEqual(['wrong_value at call.person'])
  })

  test('the columns fill fields of the output, and a condition compares with what fits it', () => {
    expect(errors('by-table', { call: { columns: { orderId: 'A', color: 'B' } } })).toEqual(['unknown_field at call.columns.color'])
    expect(errors('by-table', { output: { type: 'string' } })).toEqual(['wrong_type at call.columns'])
    const where = (is: string, value: unknown) => errors('by-table', { call: { where: [{ column: 'A', is, value }] } })
    expect(where('one_of', ['a', 'b'])).toEqual([])
    expect(where('one_of', '${input.orderId}')).toEqual(['wrong_type at call.where.0.value'])
    expect(where('equals', ['a'])).toEqual(['wrong_type at call.where.0.value'])
    expect(where('equals', { a: 1 })).toEqual(['wrong_type at call.where.0.value'])
    expect(where('equals', '${input.nothing}')).toEqual(['unknown_field at call.where.0.value'])
  })
})

test('a workflow with the most steps is checked quickly', () => {
  const steps = Array.from({ length: 200 }, (_, index) => `  - ${say(`s${index}`, index === 0 ? 'x' : `\${steps.s${index - 1}.output.ok}`)}`).join('\n')
  const value = workflow(steps)
  const before = performance.now()
  expect(placesOfWorkflow(value, known).flatMap((place) => checkPlace(place).errors)).toEqual([])
  expect(performance.now() - before).toBeLessThan(1_000)
})

// --- helpers of the test of the list -----------------------------------------------------------------------------------------------------

function files(value: AgentPackage): Array<[string, unknown]> {
  const folders = { workflows: 'workflows', agents: 'agents', reads: 'ontology/reads', rules: 'ontology/rules', actions: 'ontology/actions', objects: 'ontology/objects', tests: 'tests', judges: 'judges' } as const
  return Object.entries(folders).flatMap(([part, folder]) => Object.entries(value[part as keyof typeof folders]).map(([id, content]): [string, unknown] => [`${folder}/${id}.yaml`, content]))
}

const at = (value: AgentPackage, file: string, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>((inside, name) => (inside as Record<string | number, unknown> | undefined)?.[name], files(value).find(([name]) => name === file)?.[1])

function walk(value: unknown, path: (string | number)[], visit: (text: string, path: (string | number)[]) => void): void {
  if (typeof value === 'string') visit(value, path)
  else if (Array.isArray(value)) value.forEach((item, index) => walk(item, [...path, index], visit))
  else if (typeof value === 'object' && value !== null) for (const [name, item] of Object.entries(value)) walk(item, [...path, name], visit)
}
