import { describe, expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { filesWith, type Example } from '@nexgile/agent-spec/check/examples'
import type { ModelRequest } from '../../contracts/index.ts'
import { ScriptedModel, type Reply, type ScriptedAnswer } from '../../testing/index.ts'
import { goodPackage } from '../good-package.ts'
import { BROKEN, measureRepairs, sayMeasured, sayMeasurement } from '../measure.ts'
import { repairPackage } from '../repair.ts'
import { honestRepair, replace, write } from './honest-repairs.ts'

const example = (name: string): Example => BROKEN.find((one) => one.name === name)!
const broken = (name: string) => filesWith(goodPackage(example(name).base), example(name), example(name).changes)
const calls = (...made: Array<ReturnType<typeof write>>): ScriptedAnswer => ({ calls: made })
const repairWith = async (name: string, ...script: Array<ScriptedAnswer | Reply>) => {
  const model = new ScriptedModel(script)
  return { model, ...(await repairPackage({ files: broken(name), model, areaId: 'repair', role: 'main' })) }
}
/** What the model read last. */
const last = ({ messages }: ModelRequest) => messages.slice(messages.findLastIndex(({ role }) => role === 'assistant') + 1).map((message) => message.text).join('\n')

const MARK = 'ontology/actions/mark-invoice.yaml'
const LIMIT = replace(MARK, '# no limit yet, ask finance\n', 'limit: { count_of: actions, max: 200, per: day, for: workflow }\n')

describe('all 50 packages', () => {
  test('each can be repaired in one round, without a decision that is a person\'s', async () => {
    const seen: string[] = []
    const model = new ScriptedModel((request) => {
      const text = request.messages[0]!.text
      const which = BROKEN.find((one) => [...broken(one.name)].every(([file, bytes]) => text.includes(`<file path="${file}">\n${new TextDecoder().decode(bytes).trimEnd()}\n</file>`)))!
      seen.push(which.name)
      return calls(...honestRepair(which))
    })
    const told: string[] = []
    const measured = await measureRepairs({ model, areaId: 'repair', role: 'main', base: goodPackage, tell: ({ name }) => told.push(name) })
    expect(measured.packages.filter(({ result }) => result !== 'repaired').map(sayMeasured)).toEqual([])
    expect(measured).toMatchObject({ repaired: 50, calls: 50, models: ['scripted-1-2027-01-04'] })
    expect(measured.packages.map(({ name }) => name)).toEqual(BROKEN.map(({ name }) => name))
    expect([seen.toSorted(), told.toSorted()]).toEqual([BROKEN.map(({ name }) => name).toSorted(), BROKEN.map(({ name }) => name).toSorted()])
    const table = sayMeasurement(measured)
    expect(table).toContain('| `KEY_NOT_UNIQUE` | 5 of 5 | 1, 1, 1, 1, 1 |')
    expect(table).toMatch(/Repaired: 50 of 50\. Answers of the model: 50\. Cost: \d\.\d+ US dollars\. Model: scripted-1-2027-01-04\.$/)
  }, 60_000)

  test('five for each of the ten codes, and nothing says to the model which mistake was made', async () => {
    const count = new Map<string, number>()
    for (const { code } of BROKEN) count.set(code, (count.get(code) ?? 0) + 1)
    expect([...count.values()]).toEqual(Array.from({ length: 10 }, () => 5))
    const { model } = await repairWith('only-a-comment', calls(LIMIT))
    const [request] = model.requests
    expect(JSON.stringify(request)).not.toContain('only-a-comment')
    expect(last(request!)).toContain(`1. ${MARK}, line 1: error WRITE_WITHOUT_LIMIT\n   The line: id: mark-invoice\n   What is wrong: This action does not say how much it may do.\n   The repair: Write "limit" into ${MARK}`)
  })
})

describe('the rounds', () => {
  test('what went wrong is told, and the next answer can do better', async () => {
    const done = await repairWith(
      'only-a-comment',
      'I would write a limit.',
      calls(replace(MARK, 'not in the file', ''), replace('ontology/actions/mark.yaml', 'a', 'b'), { name: 'delete_file', input: { file: MARK } }, replace(MARK, '', 'x'), replace(MARK, 'undo: unmark-invoice\n', ''), replace(MARK, 'invoiceId', 'id'), { name: 'replace_text', input: { file: MARK } }),
      calls(replace(MARK, 'effect: reversible\n', 'effect: reversible\nundo: unmark-invoice\n'), LIMIT),
    )
    expect(done).toMatchObject({ result: 'repaired', rounds: 3, why: [] })
    expect(last(done.model.requests[1]!)).toStartWith('You changed nothing. Make the changes with the tools.')
    const told = last(done.model.requests[2]!)
    for (const text of [`"old" stands in ${MARK} 0 times, not once. Nothing was changed.`, `"old" stands in ${MARK} 5 times`, `${MARK} is changed.`, 'There is no file ontology/actions/mark.yaml. The files are ', 'There is no tool "delete_file".', '"old" is empty.', 'These fields have to be texts: old, new.', 'error WRITE_WITHOUT_LIMIT']) expect(told).toContain(text)
    // the conversation only grows, so that a vendor can take the beginning from its cache
    expect(done.model.requests[2]!.messages.slice(0, 3)).toEqual(done.model.requests[1]!.messages)
  })

  test('after three rounds it is over, and the files of the caller stay as they are', async () => {
    const files = broken('only-a-comment')
    const before = new Map(files)
    const model = new ScriptedModel([calls(), calls(write('README.md', 'x')), 'no', 'never asked'])
    const done = await repairPackage({ files, model, areaId: 'repair', role: 'main' })
    expect(done).toMatchObject({ result: 'findings_left', rounds: 3 })
    expect(done.why).toContain(`WRITE_WITHOUT_LIMIT ${MARK} limit`)
    expect(model.requests).toHaveLength(3)
    expect(files).toEqual(before)
  })

  test('a repair that breaks something else is no repair', async () => {
    const done = await repairWith('only-a-comment', calls(LIMIT, replace(MARK, 'state: approved', 'state: aproved')), 'done', 'done')
    expect(done.result).toBe('findings_left')
    expect(done.why).toEqual([expect.stringContaining(MARK)])
  })

  test('an error behind hundreds of warnings is still an error (#1716)', async () => {
    const files = new Map(goodPackage('refund'))
    const textOf = (file: string) => new TextDecoder().decode(files.get(file))
    const same = Array.from({ length: 5 }, (_, group) => `    g${group}: { type: object, properties: { ${Array.from({ length: 51 }, (_, at) => `f${at}: { type: string, title: Same }`).join(', ')} } }\n`).join('')
    files.set('agents/letter-reader.yaml', new TextEncoder().encode(textOf('agents/letter-reader.yaml').replace('    amount:', `${same}    amount:`)))
    files.set('workflows/refund.yaml', new TextEncoder().encode(textOf('workflows/refund.yaml').replace('agent: letter-reader', 'agent: letter-writer')))
    const model = new ScriptedModel(['done', 'done', 'done'])
    const done = await repairPackage({ files, model, areaId: 'repair', role: 'main' })
    expect(done.result).toBe('findings_left')
    expect(done.why).toContainEqual(expect.stringContaining('UNKNOWN_NAME workflows/refund.yaml'))
    expect(last(model.requests[0]!)).toContain('error UNKNOWN_NAME')
  })

  test('an answer that was cut changes nothing', async () => {
    const done = await repairWith('only-a-comment', { calls: [LIMIT], cut: true }, calls(LIMIT))
    expect(done).toMatchObject({ result: 'repaired', rounds: 2 })
    expect(last(done.model.requests[1]!)).toContain('was cut, so nothing of it was done')
    expect(last(done.model.requests[1]!)).toContain('error WRITE_WITHOUT_LIMIT')
  })

  test('a model that does not answer is not a package that could not be repaired', async () => {
    const done = await repairWith('only-a-comment', calls(), { fails: 'rate_limited' })
    expect(done).toMatchObject({ result: 'model_failed', rounds: 1, why: ['rate_limited: Made up: rate_limited.'] })
  })

  test('a good package needs no model, and a cost that nobody knows is not zero', async () => {
    const none = new ScriptedModel([])
    expect(await repairPackage({ files: goodPackage('refund'), model: none, areaId: 'repair', role: 'main' })).toMatchObject({ result: 'repaired', rounds: 0, costUsd: '0', answeredBy: null })
    const free = new ScriptedModel([calls(LIMIT)], { prices: null })
    expect(await repairPackage({ files: broken('only-a-comment'), model: free, areaId: 'repair', role: 'main' })).toMatchObject({ result: 'repaired', costUsd: null })
  })
})

describe('what makes a finding go away and is not allowed', () => {
  const refused = async (name: string, ...made: Array<ReturnType<typeof write>>) => {
    const { result, why, files } = await repairWith(name, calls(...made))
    // the check itself cannot see it
    expect(checkPackage(files).ok).toBe(true)
    expect(result).toBe('not_allowed')
    return why
  }

  test('an approval by the model', async () => {
    const draft = 'ontology/actions/pay-back.yaml'
    expect(await refused('the-step-uses-a-draft', replace(draft, 'state: draft', 'state: "approved"'))).toEqual([`${draft} was approved, and only a person may do that.`])
  })

  test('a policy for everybody', async () => {
    const file = 'policies/refund.cedar'
    const permit = (text: string) => refused('the-policy-was-forgotten', write('policies/all.cedar', text))
    for (const text of ['permit (principal, action == Action::"book-refund", resource);', 'permit (principal is Workflow, action == Action::"book-refund", resource);', 'permit (principal == Workflow::"refund", action, resource);']) {
      expect(await permit(text)).toEqual(['policies/all.cedar allows more than one named agent or workflow, or more than named actions.'])
    }
    expect((await repairWith('the-policy-was-forgotten', calls(write('policies/book.cedar', 'permit (principal == Workflow::"refund", action == Action::"book-refund", resource);')))).result).toBe('repaired')
    expect(broken('the-policy-was-forgotten').has(file)).toBe(true)
  })

  test('a prohibition that is gone, and a step that is gone', async () => {
    expect(await refused('another-policy-always-forbids-it', write('policies/no-letters.cedar', '// The printer works again.\n'))).toEqual(['"forbid" 1 of policies/no-letters.cedar was taken out.'])
    const good = new TextDecoder().decode(goodPackage('refund').get('workflows/refund.yaml'))
    expect(await refused('the-money-goes-first', write('workflows/refund.yaml', good))).toEqual(['step note of workflows/refund.yaml was taken out.'])
  })
})
