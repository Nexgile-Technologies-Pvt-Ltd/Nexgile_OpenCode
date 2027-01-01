/**
 * docs/security/company-map.md, the threat model of the company map (PRV-3, #2478): each rule says who wants to break it, what holds them back, who builds that, and
 * which test fails when it is taken out. A part that is not there yet has the issue that brings it in place of its test, and nobody else may wait.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const PAGE = 'docs/security/company-map.md'
const PARTS = ['Who and how', 'What holds it back', 'Built by', 'Test', 'Left'] as const
/** The tasks of the plan #2424. Somebody who reads "CMP-4 (#2436)" finds the right issue. */
const TASKS: Readonly<Record<string, readonly [first: number, last: number, issue: number]>> = {
  CMP: [1, 8, 2433], ONE: [1, 5, 2441], DRF: [1, 5, 2446], GRF: [1, 5, 2451], ACR: [1, 9, 2456], USE: [1, 11, 2465], PRV: [1, 6, 2476],
}
const WAYS_IN = 15
const RULES = 37

const read = (path: string): string | undefined => {
  const at = join(ROOT, path)
  return existsSync(at) ? readFileSync(at, 'utf8') : undefined
}

export interface Rule {
  id: string
  title: string
  parts: Record<string, string>
}

export const rulesOf = (page: string): Rule[] =>
  [...page.matchAll(/^#### ([A-Z]\d+)\. (.+)\n([\s\S]*?)(?=^#{2,4} |$(?![\s\S]))/gm)].map(([, id, title, body]) => ({
    id: id!, title: title!, parts: Object.fromEntries([...body!.matchAll(/^- \*\*([^:*]+):\*\* (.+)$/gm)].map(([, name, text]) => [name!, text!])),
  }))

const issueOf = (task: string): number | null => {
  const [, epic, number] = task.match(/^([A-Z]+)-(\d+)$/) ?? []
  const [first, last, issue] = TASKS[epic ?? ''] ?? [1, 0, 0]
  return Number(number) >= first && Number(number) <= last ? issue + Number(number) - first : null
}

/** What docs/cloud/company-map-privacy.md says to customers: each row and each line with a promise names a rule that has a test, or its test. */
export function promisesWithoutProof(page: string, rules: readonly Rule[], fileOf: (path: string) => string | undefined = read): string[] {
  const proven = new Set(rules.filter(({ parts }) => !/^waits for/.test(parts.Test ?? '')).map(({ id }) => id))
  const [promises = ''] = page.split('\n## What nobody can promise')
  const lines = promises.split('\n').flatMap((line, at, all) => (line.startsWith('- ') || (line.startsWith('| ') && !/^\| (---|.* \| Rules \|$)/.test(line)) ? [{ line, part: all.slice(0, at).findLast((one) => one.startsWith('## ')) }] : []))
  return lines.filter(({ line, part }) => part !== '## In short' && !/is \[your choice\]/.test(line)).flatMap(({ line }) => {
    const said = (line.match(/\((?:[^()]|\([^()]*\))*\)\.?$/) ?? line.match(/\| ([^|]+) \|$/))?.[0] ?? ''
    const named = [...said.matchAll(/\b([A-Z]\d+)\b/g)].map(([, id]) => id!)
    const files = [...said.matchAll(/\[test\]\(([^)]+)\)/g)].map(([, link]) => normalize(join('docs/cloud', link!)))
    const wrong = [...named.filter((id) => !proven.has(id)), ...files.filter((path) => fileOf(path) === undefined)]
    return named.length + files.length === 0 || wrong.length > 0 ? [`${line.slice(0, 90)}: ${wrong.join(', ') || 'no rule and no test'}`] : []
  })
}

export function problemsOf(page: string, fileOf: (path: string) => string | undefined = read): string[] {
  const problems: string[] = []
  const rules = rulesOf(page)
  const seen = new Set<string>()
  for (const { id, title, parts } of rules) {
    const say = (text: string) => problems.push(`${id} (${title}): ${text}`)
    if (seen.has(id)) say('stands there twice')
    seen.add(id)
    for (const part of PARTS) if ((parts[part] ?? '').length < 10) say(`does not say "${part}"`)
    for (const more of Object.keys(parts)) if (!PARTS.some((part) => part === more)) say(`has a part "${more}" that nobody knows`)
    const builders = [...(parts['Built by'] ?? '').matchAll(/([A-Z]+-\d+) \(#(\d+)\)/g)]
    if (builders.length === 0) say('names nobody who builds it')
    for (const [, task, issue] of builders) if (issueOf(task!) !== Number(issue)) say(`says that ${task} is #${issue}`)
    const proof = parts.Test ?? ''
    // a part that is there has its tests, and the others still wait
    const waits = proof.match(/(?:^|; the rest )waits for #(\d+)$/)?.[1]
    if (waits !== undefined && !builders.some(([, , issue]) => issue === waits)) say(`waits for #${waits}, which does not build it`)
    if (proof === `waits for #${waits}`) continue
    const tests = [...proof.matchAll(/\[[a-z0-9-]+\]\(([^)]+)\) "([^"]+)"/g)]
    if (tests.length === 0) say('has no test as [file](path) "title of the test", and waits for no issue')
    for (const [, link, name] of tests) {
      const path = normalize(join(dirname(PAGE), link!)).replaceAll('\\', '/')
      const text = fileOf(path)
      if (text === undefined) say(`names the file ${path}, which is not there`)
      else if (!text.includes(name!)) say(`names the test "${name}", which ${path} does not have`)
    }
  }
  if (rules.length < RULES) problems.push(`there are ${rules.length} rules, and at least ${RULES} belong there`)
  const ways = page.split('\n## The ways in\n')[1]?.split('\n## ')[0]!.split('\n').filter((line) => line.startsWith('| ') && !/^\| (?:Way|---) /.test(line)) ?? []
  if (ways.length < WAYS_IN) problems.push(`there are ${ways.length} ways in, and at least ${WAYS_IN} belong there`)
  // every task that brings a way in has a rule, and the other way round
  const tasksOf = (text: string) => new Set([...text.matchAll(/([A-Z]+-\d+) \(#\d+\)/g)].map(([, task]) => task!))
  const held = tasksOf(rules.map(({ parts }) => parts['Built by'] ?? '').join(' '))
  for (const task of tasksOf(ways.join(' '))) if (!held.has(task)) problems.push(`${task} brings a way in, and no rule is about it`)
  return problems
}

describe('the threat model of the company map', () => {
  const page = read(PAGE)!

  test('each rule says who, what holds them back, who builds it, and has a test or the issue that brings it', () => {
    expect(problemsOf(page)).toEqual([])
  })

  test('a rule that somebody breaks is found', () => {
    const rule = page.match(/^#### S1\. [\s\S]*?(?=^#### )/m)![0]
    const proof = (to: string) => rule.replace(/^- \*\*Test:\*\* .*$/m, () => `- **Test:** ${to}`)
    const broken: Array<[to: string, says: RegExp]> = [
      [rule.replace(/^- \*\*Left:\*\* .*$/m, ''), /S1 .*does not say "Left"/], [rule.replace('#### S1.', '#### S2.'), /S2 .*stands there twice/], [rule.replace('CMP-1 (#2433)', 'CMP-1 (#2434)'), /says that CMP-1 is #2434/],
      [proof('later'), /has no test as/], [proof('waits for #2425'), /waits for #2425, which does not build it/], [proof('[none](../../scripts/none.test.ts) "nothing"'), /which is not there/],
      [proof('[none](../../scripts/none.test.ts) "nothing"; the rest waits for #2433'), /which is not there/], [proof('[company-map-threats](../../scripts/__tests__/company-map-threats.test.ts) "a rule that somebody breaks is found"; the rest waits for #2425'), /waits for #2425, which does not build it/],
      [proof('[company-map-threats](../../scripts/__tests__/company-map-threats.test.ts) "a test that nobody' + ' wrote"'), /which .* does not have/],
    ]
    for (const [to, says] of broken) expect(problemsOf(page.replace(rule, () => to)).join('\n')).toMatch(says)
  })

  test('a way in that nobody holds, and a rule that is gone, are found', () => {
    const many = page.replaceAll(/^- \*\*Built by:\*\* .*$/gm, (line) => line.replaceAll('USE-7 (#2471)', 'USE-8 (#2472)'))
    expect(problemsOf(many)).toContainEqual('USE-7 brings a way in, and no rule is about it')
    expect(problemsOf(page.replace(/^#### Z1\.[\s\S]*?(?=^#### )/m, ''))).toEqual([`there are ${rulesOf(page).length - 1} rules, and at least ${RULES} belong there`])
  })
})

describe('the page for customers', () => {
  const [page, rules] = [read('docs/cloud/company-map-privacy.md')!, rulesOf(read(PAGE)!)]

  test('says nothing that was not tried: each line with a promise names a rule that has a test, or its test', () => {
    expect(promisesWithoutProof(page, rules)).toEqual([])
  })

  test('a promise without a proof, or with one that is not there, is found', () => {
    const line = page.split('\n').find((one) => one.startsWith('- **The source decides.**'))!
    const with_ = (to: string) => promisesWithoutProof(page.replace(line, () => to), rules)
    expect(with_('- **Nobody** sees anything.')).toEqual([expect.stringContaining('no rule and no test')])
    expect(with_('- **Nobody** sees anything (S99).')).toEqual([expect.stringContaining(': S99')])
    expect(with_('- **Nobody** sees anything ([test](../../apps/none.test.ts)).')).toEqual([expect.stringContaining('apps/none.test.ts')])
    expect(with_('| Rows | 1 day | nobody | the rest |')).toEqual([expect.stringContaining('no rule and no test')])
    const untested = rules.map((rule) => (rule.id === 'S1' ? { ...rule, parts: { ...rule.parts, Test: 'waits for #2433' } } : rule))
    expect(promisesWithoutProof(page, untested).length).toBeGreaterThan(3)
  })
})
