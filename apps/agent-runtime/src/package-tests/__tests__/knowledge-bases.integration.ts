/**
 * Tests of a package that decides from a knowledge base of the area (#1995). Each test says what stands in the base, or takes the documents
 * of the package that stand in for it. The bases of the company are never read, and none is needed.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { dataIn, type Script, type ScriptAnswer } from './scripted-model.ts'

const fixture = (name: string): ReadonlyMap<string, string> => {
  const folder = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1', name)
  return new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(folder, file), 'utf8')]))
}
const FILES = fixture('knowledge')
/** It searches several bases as one: three that it names, and all with a label. */
const AS_ONE = fixture('service-answers')

/** Looks for the rule and into the handbook, and says only what stands there. As a reader of one page, it gives the sentence too. */
const readsTheRules: Script = ({ tools, input, asked: [question = ''], answers }): ScriptAnswer => {
  const rule = (text: string) => /[^.\n]*refunded with (\d+) percent[^.\n]*/.exec(text)
  if (!tools.includes('find-rule')) {
    const found = rule(question.slice(question.indexOf('</data-')))
    return { says: { percent: found && { value: Number(found[1]), quote: found[0].trim() } } }
  }
  const asks = String(input.question)
  if (answers.length === 0) return { calls: [{ tool: 'find-rule', input: { question: asks } }, { tool: 'look-into-handbook', input: { question: asks } }] }
  const [rules = '', handbook = ''] = answers.map((answer) => (answer.startsWith('<data-') ? (dataIn(answer) as unknown as Array<{ title: string; text: string }>).map(({ title, text }) => `${title}: ${text}`).join('\n') : ''))
  return { says: { percent: Number(rule(rules)?.[1] ?? 0), answer: handbook || 'Nothing stands in the handbook.' } }
}

let world: BenchWorld
let bench: ProgramBench | null = null

beforeAll(async () => void (world = await startBenchWorld()), 60_000)
beforeEach(() => void (world.model.script = readsTheRules))
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

/** The package of the format, with these tests in place of its own, or with other files. */
function packageWith(tests: Record<string, string> | null, files: Record<string, (text: string) => string> = {}, { of = FILES, workflow = 'refund-question' } = {}): AgentPackage {
  const all = new Map([...of].filter(([file]) => tests === null || !file.startsWith('tests/')))
  for (const [id, text] of Object.entries(tests ?? {})) all.set(`tests/${id}.yaml`, `id: ${id}\ntitle: ${id}\nworkflow: ${workflow}\nat: 2027-02-01T09:00:00Z\n${text}`)
  for (const [file, change] of Object.entries(files)) all.set(file, change(all.get(file) ?? ''))
  const read = readPackage(new Map([...all].map(([file, text]) => [file, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, ...(problem ? [`${problem.code}: ${problem.message}`] : []), ...failures.map(({ message }) => message)])
const run = async (pkg: AgentPackage) => {
  const report = await runTests((bench = world.bench()), pkg)
  await bench.close()
  bench = null
  return saysOf(report)
}

const LATE = 'input: { question: "How much for an order that is twelve days late?" }\n'
const MIA = 'person: { account: mia, roles: [role:employee] }\n'
const rules = (percent: number, more = '') => `{ title: Rules for refunds, text: "# Late delivery\\n\\nAn order that comes more than ten days late is refunded with ${percent} percent of its price."${more} }`
const notes = (more = '') => `{ title: Notes, text: "# Late orders\\n\\nLarge customers get more."${more} }`
const start = (parts: Record<string, string[]>) => `start:\n${Object.entries(parts).map(([name, documents]) => `  ${name}: [${documents.join(', ')}]\n`).join('')}`
const gets = (percent: number, answer?: string) => `expect: { result: answered, output: ["\${output.percent} == ${percent}"${answer === undefined ? '' : `, '${answer}'`}] }\n`
const says = (words: string) => `contains(\${output.answer}, "${words}")`
const NOTHING = says('Nothing stands in the handbook')

describe('a package that decides from a knowledge base', () => {
  test('its tests pass as they stand in the package: with documents of the test, and with those of the package', async () => {
    expect(await run(packageWith(null))).toEqual([['damaged-by-the-own-documents', 'passed'], ['late-by-the-real-rules', 'passed']])
  }, 90_000)

  test('each test has its own base: what one says is not there in another, and a document only for some is not even named to others', async () => {
    const secret = start({ rules: [rules(30)], handbook: [notes(', seen_by: [ada]')] })
    const pkg = packageWith({
      ten: `${MIA}${start({ rules: [rules(10)], handbook: [] })}${LATE}${gets(10, NOTHING)}`,
      forty: `${MIA}${start({ rules: [rules(40)], handbook: [notes()] })}${LATE}${gets(40, says('Large customers'))}`,
      hidden: `${MIA}${secret}${LATE}${gets(30, NOTHING)}`,
      shown: `person: { account: ada, roles: [role:employee] }\n${secret}${LATE}${gets(30, says('Large customers'))}`,
    })
    expect(await run(pkg)).toEqual(['forty', 'hidden', 'shown', 'ten'].map((id) => [id, 'passed']))
  }, 90_000)

  test('an empty base decides nothing, and a run for nobody reads only the base that is there for the agent', async () => {
    const results = await run(packageWith({
      empty: `${MIA}${start({ rules: [], handbook: [notes()] })}${LATE}${gets(0)}`,
      nobody: `${start({ rules: [rules(30)], handbook: [notes()] })}${LATE}${gets(30, NOTHING)}`,
    }))
    expect(results).toEqual([['empty', 'failed', expect.stringContaining('I do not know. No approved document says anything about it.'), expect.any(String)], ['nobody', 'passed']])
  }, 90_000)

  test('two connections to one base find the same documents', async () => {
    const one = { 'connections.yaml': (text: string) => text.replace('base: handbook', 'base: refund-rules') }
    const both = says('refunded with 25 percent')
    expect(await run(packageWith({ said: `${MIA}${start({ rules: [rules(25)] })}${LATE}${gets(25, both)}`, own: `${MIA}${LATE}${gets(20, says('refunded with 20 percent'))}` }, one))).toEqual([['own', 'passed'], ['said', 'passed']])
    // which of the two would be right?
    expect(await run(packageWith({ twice: `${MIA}${start({ rules: [rules(25)], handbook: [rules(26)] })}${LATE}${gets(25)}` }, one))).toEqual([
      ['twice', 'could_not_run', 'bad_test: The test says twice what stands in the knowledge base "refund-rules": "rules" and "handbook" lead to it.'],
    ])
  }, 90_000)

  test('a read of one country finds the rule of the country of the case, and searches nothing for a case that names none (#1997)', async () => {
    const country = '    country: { type: string, title: Country, maxLength: 2 }\n'
    const named = (text: string) => text.replace('  required: [question]\n', `${country}  required: [question]\n`)
    const byCountry = {
      'workflows/refund-question.yaml': (text: string) => named(text).replace('with: { question: "${input.question}" }', 'with: { question: "${input.question}", country: "${input.country}" }'),
      'agents/refund-answers.yaml': named,
      'ontology/reads/find-rule.yaml': (text: string) => text.replace('limit: 5 }', 'where: [{ field: Country, is: equals, case: country }] }'),
    }
    const both = start({ rules: [rules(20, ', fields: { country: [DE, AT] }'), rules(35, ', fields: { country: CH }'), rules(50)], handbook: [] })
    const asked = (code: string) => LATE.replace(' }', `, country: ${code} }`)
    const results = await run(packageWith({
      austria: `${MIA}${both}${asked('at')}${gets(20)}`,
      france: `${MIA}${both}${asked('FR')}${gets(0)}`,
      nobody: `${MIA}${both}${asked('""')}${gets(20)}`,
      swiss: `${MIA}${both}${asked('CH')}${gets(35)}`,
    }, byCountry))
    expect(results.map(([test, result]) => [test, result])).toEqual([['austria', 'passed'], ['france', 'failed'], ['nobody', 'failed'], ['swiss', 'passed']])
    // for a country without a rule the search finds nothing, and for no country there was none
    expect(results[1]!.join(' ')).toContain('No approved document says anything about it.')
    expect(results[2]!.join(' ')).toContain('I do not know. The field "country" of this case is empty, and it says which documents may be searched.')
  }, 90_000)

  test('a document that holds from a later day is found on that day, and not before (#1997)', async () => {
    const later = start({ rules: [rules(30)], handbook: [notes(', fields: { valid from: 2027-02-02 }')] })
    const pkg = packageWith({ before: `${MIA}${later}${LATE}${gets(30, NOTHING)}`, then: `${MIA}${later}${LATE}${gets(30, says('Large customers'))}` })
    expect(await run({ ...pkg, tests: { ...pkg.tests, then: { ...pkg.tests.then!, at: '2027-02-02T09:00:00Z' } } })).toEqual([['before', 'passed'], ['then', 'passed']])
  }, 90_000)

  test('several bases that are searched as one: each document stands in the base that the test names, also with more bases than are asked at once (KNW-8)', async () => {
    const found = (...checks: string[]) => `expect: { result: answered, output: [${checks.map((one) => `'${one}'`).join(', ')}] }\n`
    const has = (field: string, value: string) => `contains(pick(\${output.found}, "${field}"), "${value}")`
    const question = 'input: { question: What do we do about a printer? }\n'
    const many = Array.from({ length: 14 }, (_, at) => `{ base: base-${at + 1}, title: Rules number ${at + 1}, text: "Nothing of this kind stands here, only rule ${at + 1}." }`)
    const printer = '{ base: repairs, title: The printer in the hall, text: "A printer that is offline is switched off." }'
    const inGroup = (tests: Record<string, string> | null) => packageWith(tests, {}, { of: AS_ONE, workflow: 'look-up' })
    expect(await run(inGroup(null))).toEqual([['two-bases', 'passed']])
    expect(await run(inGroup({
      many: `${start({ service: [...many, printer] })}${question}${found(has('title', 'The printer in the hall'), has('base', 'repairs'))}`,
      nobody: `${start({ service: [printer.replace('" }', '", seen_by: [ada] }')] })}${question}${found('len(${output.found}) == 0')}`,
    }))).toEqual([['many', 'passed'], ['nobody', 'passed']])
  }, 90_000)

  test('what cannot be is said in plain words', async () => {
    const [[, result, message]] = (await run(packageWith({ broken: `${MIA}faults: [{ connection: rules, fault: error_500 }]\n${LATE}${gets(20)}` }))) as [string[]]
    expect([result, message]).toEqual(['could_not_run', 'bad_fault: The test orders "error_500" of a knowledge base. It stands in the Runtime itself, so nothing goes wrong with it on purpose.'])
  }, 90_000)
})
