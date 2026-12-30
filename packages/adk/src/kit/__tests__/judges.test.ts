/** Judges in TypeScript (./packages/judges.ts) say the same as those in YAML (packages/agent-spec/fixtures/v1/judges). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, judge, role, type JudgeSpec } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { JUDGE_CHECKS } from '@nexgile/agent-spec/schema'
import { JUDGE_CHECK_FIELDS } from '../judges.ts'
import judgedDesk from './packages/judged-desk.ts'
import severeDesk from './packages/severe-desk.ts'
import judges, { complete, letters } from './packages/judges.ts'

test.each([['judges', judges], ['judged-desk', judgedDesk], ['severe-desk', severeDesk]] as const)('%s: every judge, every scale and every check is the same in TypeScript and in YAML', (name, inCode) => {
  const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1', name)
  const built = build(inCode)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.judges).toEqual(theirs.package.model.judges)
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
})

test('a judge comes with the test that names it', () => {
  const built = build(judges)
  if (!built.ok) throw new Error('It does not build.')
  expect([...built.files.keys()]).toContain('judges/refund-letter-complete.yaml')
  expect(built.sourceOf('judges/refund-letter-complete.yaml')?.file).toEndWith('packages/judges.ts')
})

test('the kit knows every check of the format', () => {
  expect(Object.keys(JUDGE_CHECK_FIELDS)).toEqual([...JUDGE_CHECKS])
})

describe('what is wrong is said with the name of the judge', () => {
  const messages = (spec: unknown) => {
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), models: { main: {} }, contents: [letters, judge('one', spec as JudgeSpec)] }))
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  test('a field that the kit does not know', () => {
    expect(messages({ question: 'Good?', scale: 'yes_no', good_from: 1 })).toEqual(['The judge "one": A judge has no field "good_from". Write "goodFrom".'])
    expect(messages({ check: { kind: 'tool', tools: [] } })[0]).toStartWith('The judge "one": A check of the kind "tool" has no field "tools". Did you mean "tool"?')
    expect(messages({ check: { kind: 'size' } })).toEqual(['The judge "one": "check" has a "kind": contains, equals, pattern, shape, length, language, number, tool, order, failures, repeats, steps, personal_data, time, cost, json.'])
  })
  test('something that is no tool', () => {
    expect(messages({ check: { kind: 'tool', tool: complete } })).toEqual(['The judge "one": "check.tool" needs a read or an action or a rule, and "refund-letter-complete" is a judge.'])
  })
  test('what only the format knows: two ways to judge, and a scale without its limit', () => {
    expect(messages({ question: 'Good?', scale: 'percent' })).toEqual(['Say from which result on the answer is good.'])
    expect(messages({ ready: 'tone', version: 1, check: { kind: 'length', of: 'words', max: 3 } })).toEqual(['Say how it is judged: exactly one of "ready", "question" and "check".'])
  })
})
