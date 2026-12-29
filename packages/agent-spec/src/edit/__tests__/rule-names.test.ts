/** A field or a row of a rule gets another name: who names it outside of the rule, and that all of them follow. */
import { describe, expect, test } from 'bun:test'
import { good } from '../../check/__tests__/helpers.ts'
import { readPackage, writeFile, type PackageFiles } from '../../files/index.ts'
import { isChangedByHand, makeTests, ruleRunner } from '../../make-tests/index.ts'
import type { PackageTest } from '../../schema/tests.ts'
import { changeColumn, changeWhole, columnsIn, columnsOf, draftOf, newNames, readDraft, renameRow, sidesOf, wholeOf, type TableDraft } from '../../tables/index.ts'
import { renameInRule, usesOfRule, type PartOfRule } from '../index.ts'
import { difference, findings, textIn } from './helpers.ts'

const WORKFLOW = 'workflows/credit.yaml'
const credit = good('credit')
const modelOf = (files: PackageFiles) => readPackage(files).package.model
const rule = modelOf(credit).rules['who-decides']!
const encoder = new TextEncoder()

const written = (test: PackageTest): [string, Uint8Array] => {
  const file = writeFile('tests', test.id, test)
  if (!file.ok) throw new Error(JSON.stringify(file.problems))
  return [`tests/${test.id}.yaml`, encoder.encode(file.text)]
}
const byHand: PackageTest = {
  id: 'by-hand', title: 'The row small, and a "small" sum', description: 'It is the row "small" that decides, and not "small" itself.', rule: 'who-decides',
  input: { limit: '10.00', reliable: 'good' }, expect: { output: ["${output.by} == 'rule' and decimal(${input.limit}) < 1000"] },
}
const made = (await makeTests(readPackage(credit).package.model as never))
  .find(({ entry }) => entry === 'rule:who-decides')!.tests
/** The package with the made tests of the rule, and one that a person wrote. */
const files: PackageFiles = new Map([...credit, ...made.map(written), written(byHand)])

const renamed = (from: TableDraft, name: string, to: string): TableDraft => {
  const columns = columnsIn(rule, from)
  const place = columns.findIndex((column) => column.name === name)
  return changeColumn(columns, from, place, { ...columns[place]!, name: to })
}
/** The files after the table and everything that names it were saved. */
async function saved(draft: TableDraft): Promise<PackageFiles> {
  const next = { ...rule, ...sidesOf(rule, draft), table: readDraft(rule, draft).table! }
  const file = writeFile('rules', rule.id, next, textIn(files, 'ontology/rules/who-decides.yaml'))
  if (!file.ok) throw new Error(JSON.stringify(file.problems))
  const change = await renameInRule(files, rule.id, newNames(rule, draft))
  return new Map([...files, ['ontology/rules/who-decides.yaml', encoder.encode(file.text)], ...[...change].map(([path, { after }]) => [path, encoder.encode(after!)] as const)])
}
const usesOf = (kind: PartOfRule['kind'], name: string, of = files) => usesOfRule(of, 'who-decides', { kind, name })

describe('who names a field or a row of a rule', () => {
  test('the step that gives it, what reads the result, and the tests', () => {
    const inWorkflow = (kind: PartOfRule['kind'], name: string) => usesOf(kind, name, credit)
    expect(inWorkflow('input', 'reliable')).toEqual([{ file: WORKFLOW, path: ['steps', 1, 'with', 'reliable'], uses: 'reliable', step: { id: 'who', title: 'Who decides?' } }])
    expect(inWorkflow('output', 'by')).toEqual([{ file: WORKFLOW, path: ['steps', 2, 'branches', 0, 'when'], uses: 'by', step: { id: 'decide', title: 'Decide' } }])
    expect([inWorkflow('input', 'by'), inWorkflow('output', 'limit'), inWorkflow('row', 'small')]).toEqual([[], [], []])
    expect(usesOfRule(credit, 'another', { kind: 'output', name: 'by' })).toEqual([])

    const places = (kind: PartOfRule['kind'], name: string) => usesOf(kind, name).filter(({ file }) => file === 'tests/by-hand.yaml').map(({ path }) => path.join('.'))
    expect(places('input', 'limit')).toEqual(['input.limit', 'expect.output.0'])
    expect(places('output', 'by')).toEqual(['expect.output.0'])
    expect(places('row', 'small')).toEqual(['title', 'description'])
    // the made tests name the row that decides, and the ones for all other cases name none
    const deciding = made.filter(({ description }) => description!.includes('The row "small" decides.'))
    expect(deciding.length).toBeGreaterThan(1)
    expect(deciding.length).toBeLessThan(made.length)
    expect(usesOf('row', 'small').filter(({ file }) => !file.includes('by-hand')).map(({ file }) => file).sort()).toEqual(deciding.map(({ id }) => `tests/${id}.yaml`).sort())
  })

  test('a file that nobody can read is left out', () => {
    const broken = new Map([...files, [WORKFLOW, encoder.encode('steps: [')], ['tests/half.yaml', encoder.encode('rule: who-decides\ninput: soon\nexpect: 3\n')]] as [string, Uint8Array][])
    expect(usesOf('output', 'by', broken).every(({ file }) => file.startsWith('tests/'))).toBe(true)
  })
})

describe('another name', () => {
  test('for a field goes to every place, and nothing else in these files is different', async () => {
    const after = await saved(renamed(renamed(draftOf(rule), 'reliable', 'trust'), 'by', 'decider'))
    expect(difference(textIn(files, WORKFLOW), textIn(after, WORKFLOW)).filter((line) => /who:|reliable|decider|\.by\b/.test(line))).toEqual([
      '-    with: { limit: "${input.limit}", reliable: "${steps.assess.output.reliable}" }',
      "-        when: ${steps.who.output.by} == 'person'",
      '+    with: { limit: "${input.limit}", trust: "${steps.assess.output.reliable}" }',
      "+        when: ${steps.who.output.decider} == 'person'",
    ])
    // the package is as right as before
    expect(findings(after)).toEqual(findings(files))
    expect([...usesOf('input', 'reliable', after), ...usesOf('output', 'by', after)]).toEqual([])
    // and its tests of the rule pass as before
    const run = ruleRunner(modelOf(after) as never)
    const tests = Object.values(modelOf(after).tests).filter((test) => test.rule === 'who-decides')
    expect(tests).toHaveLength(made.length + 1)
    expect(tests.filter((test) => run(test).result !== 'passed').map(({ id }) => id)).toEqual([])
  })

  test('for a row goes into the sentences of the tests that name it, and not into another word', async () => {
    const after = await saved(renameRow(draftOf(rule), 0, 'up-to-1000'))
    const { tests } = modelOf(after)
    expect(tests['by-hand']).toEqual({ ...byHand, title: 'The row up-to-1000, and a "small" sum', description: 'It is the row "up-to-1000" that decides, and not "small" itself.' })
    expect(usesOf('row', 'small', after)).toEqual([])
    expect(Object.values(tests).filter(({ description = '' }) => description.includes('The row "up-to-1000" decides.')).length).toBeGreaterThan(1)
    expect(textIn(after, WORKFLOW)).toBe(textIn(files, WORKFLOW))
  })

  test('a made test stays one, and one that a person has changed stays theirs', async () => {
    const [first] = made as [PackageTest]
    const theirs = written({ ...first, title: 'Mine now' })
    const change = await renameInRule(new Map([...files, theirs]), 'who-decides', newNames(rule, renamed(renameRow(draftOf(rule), 0, 'tiny'), 'reliable', 'trust')))
    // the workflow, the test of the person, and every made test that names one of the two
    const naming = made.filter(({ input, description = '' }) => 'reliable' in input || description.includes('The row "small"'))
    expect(naming.length).toBeGreaterThan(5)
    expect(change.size).toBe(naming.length + 2)
    for (const [path, { after }] of change) {
      if (!path.startsWith('tests/') || path === 'tests/by-hand.yaml') continue
      const test = modelOf(new Map([[path, encoder.encode(after!)]])).tests[path.slice('tests/'.length, -'.yaml'.length)]!
      expect(await isChangedByHand(test)).toBe(path === theirs[0])
    }
  })

  test('without a new name nothing is written, and two that change their names with each other do so everywhere', async () => {
    expect((await renameInRule(files, 'who-decides', newNames(rule, draftOf(rule)))).size).toBe(0)
    const swapped = renamed(renamed(renamed(draftOf(rule), 'limit', 'x'), 'reliable', 'limit'), 'x', 'reliable')
    const change = await renameInRule(files, 'who-decides', newNames(rule, swapped))
    expect(change.get(WORKFLOW)!.after).toContain('with: { limit: "${steps.assess.output.reliable}", reliable: "${input.limit}" }')
    expect(change.get('tests/by-hand.yaml')!.after).toContain('decimal(${input.reliable}) < 1000')
  })
})

describe('a rule whose rows give a list', () => {
  const PATH = 'ontology/rules/delay-reasons.yaml'
  const FLOW = 'workflows/late-delivery.yaml'
  const delays = good('delays')
  const reasons = modelOf(delays).rules['delay-reasons']!
  const flow = textIn(delays, FLOW).replace(/^output:\n/m, `
  - id: tell
    title: Tell each reason
    kind: each
    items: \${steps.reasons.output.reasons}
    max: 10
    at_once: 1
    steps:
      - id: one
        title: Put it into words
        kind: data
        results: { text: "\${item.weight}" }
    output: { why: "\${item.reason}" }

  - id: highest
    title: The most important ones
    kind: data
    results:
      count: 'len(where(\${steps.reasons.output.reasons}, "weight", "==", "high"))'
      all: 'join(pick(sort(\${steps.reasons.output.reasons}, "weight"), "reason"), ", ")'
      high: { each: 'where(\${steps.reasons.output.reasons}, "weight", "==", "high")', fields: { weight: '\${item.weight} == "high"' } }
      others: { each: "\${steps.highest.output.high}", fields: { same: "\${item.weight}" } }
output:
`)
  test('its fields are found in the list, in a loop over it and in the functions for lists, and get their new names there', async () => {
    const own = (await makeTests(readPackage(delays).package.model as never)).find(({ entry }) => entry === 'rule:delay-reasons')!.tests
    const all: PackageFiles = new Map([...delays, [FLOW, encoder.encode(flow)], ...own.map(written)])
    const uses = (of: PackageFiles, kind: PartOfRule['kind'], name: string) => usesOfRule(of, 'delay-reasons', { kind, name }).filter(({ file }) => file === FLOW).map(({ path }) => path.join('.'))
    expect(findings(all)).toEqual(findings(delays))
    expect(uses(all, 'output', 'weight')).toEqual(['steps.6.steps.0.results.text', 'steps.7.results.count', 'steps.7.results.all', 'steps.7.results.high.each', 'steps.7.results.high.fields.weight'])
    // a test of the workflow that gives the list on names it too
    expect(usesOfRule(all, 'delay-reasons', { kind: 'output', name: 'weight' }).filter(({ file }) => file === 'tests/late-key-account.yaml').map(({ path }) => path.join('.'))).toEqual(['expect.output.4'])
    expect(uses(all, 'output', 'reason')).toEqual(['steps.6.output.why', 'steps.7.results.all'])
    expect(uses(all, 'whole', 'reasons')).toEqual(['steps.6.items', 'steps.7.results.count', 'steps.7.results.all', 'steps.7.results.high.each', 'output.reasons'])

    const { schema } = wholeOf(reasons)!
    const columns = columnsOf(reasons)
    const place = columns.findIndex(({ name }) => name === 'weight')
    const draft = changeWhole(reasons, changeColumn(columns, draftOf(reasons), place, { ...columns[place]!, name: 'importance' }), { name: 'why', schema })
    const next = { ...reasons, ...sidesOf(reasons, draft), table: readDraft(reasons, draft).table! }
    expect(next.table.order).toEqual({ importance: ['high', 'middle', 'low'] })
    const file = writeFile('rules', reasons.id, next, textIn(all, PATH))
    if (!file.ok) throw new Error(JSON.stringify(file.problems))
    const change = await renameInRule(all, 'delay-reasons', newNames(reasons, draft))
    const after: PackageFiles = new Map([...all, [PATH, encoder.encode(file.text)], ...[...change].map(([path, { after: text }]) => [path, encoder.encode(text!)] as const)])
    const [was, now] = [all, after].map((of) => textIn(of, FLOW).split('\n')) as [string[], string[]]
    expect(now).toHaveLength(was.length)
    expect(now.filter((line, at) => line !== was[at]).map((line) => line.trim())).toEqual([
      'items: ${steps.reasons.output.why}',
      'results: { text: "${item.importance}" }',
      `count: 'len(where(\${steps.reasons.output.why}, "importance", "==", "high"))'`,
      `all: 'join(pick(sort(\${steps.reasons.output.why}, "importance"), "reason"), ", ")'`,
      // the new field keeps its name, and so does what reads it
      `high: { each: 'where(\${steps.reasons.output.why}, "importance", "==", "high")', fields: { weight: '\${item.importance} == "high"' } }`,
      'reasons: ${steps.reasons.output.why}',
    ])
    expect(findings(after)).toEqual(findings(all))
    const run = ruleRunner(modelOf(after) as never)
    const tests = Object.values(modelOf(after).tests).filter((one) => one.rule === 'delay-reasons')
    expect(tests).toHaveLength(own.length)
    expect(tests.filter((one) => run(one).result !== 'passed').map(({ id }) => id)).toEqual([])
  })

  test('the number of rows that fit has a name of its own, and what uses it follows', async () => {
    const signs = readPackage(delays).package.model.rules['delay-signs']!
    const whole: PartOfRule = { kind: 'whole', name: 'signs' }
    expect(usesOfRule(delays, 'delay-signs', whole).map(({ file, path }) => `${file} ${path.join('.')}`)).toEqual(['workflows/late-delivery.yaml output.signs'])
    const { schema } = wholeOf(signs)!
    const change = await renameInRule(delays, 'delay-signs', newNames(signs, changeWhole(signs, draftOf(signs), { name: 'found', schema })))
    expect([...change.keys()]).toEqual(['workflows/late-delivery.yaml'])
    expect(change.get('workflows/late-delivery.yaml')!.after).toContain('signs: ${steps.signs.output.found}')
  })
})

test('the columns of the fixture are the ones that these tests name', () => {
  expect(columnsOf(rule).map(({ kind, name }) => `${kind} ${name}`)).toEqual(['input limit', 'input reliable', 'output by'])
})
