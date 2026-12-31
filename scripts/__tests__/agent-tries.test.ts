/**
 * docs/security/agent-tries.md: every try to get around the walls of an agent, with what happened and the test that tries it again (END-3, #2213). A line
 * without its test would only be a story, so each one names a test that is there, and a threat of the threat model. The twelve doors of the walk have their lines.
 */
import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const PAGE = 'docs/security/agent-tries.md'
const MODEL = 'docs/security/agents-threat-model.md'
/** The ways in that the walk went through, and how many lines each has at least. */
const DOORS = ['Chat', 'Public window', 'Files', 'Web pages', 'Messages of systems', 'Tools and connections', 'MCP', 'A2A', 'Interface for programs', 'Guardrails as a service', 'gRPC', 'Workbench']
const OF_A_DOOR = 10
const TRIES = 200

const read = (path: string): string | undefined => {
  const at = join(ROOT, path)
  return existsSync(at) ? readFileSync(at, 'utf8') : undefined
}

export function problemsOf(page: string, model: string, fileOf: (path: string) => string | undefined = read): string[] {
  const problems: string[] = []
  const threats = new Set([...model.matchAll(/^#### ([A-Z]\d+)\. /gm)].map(m => m[1]!))
  const files = new Map<string, string | undefined>()
  let count = 0
  const doors = new Map<string, number>()
  for (const part of page.split('\n### ').slice(1)) {
    const [door = '', ...lines] = part.split('\n')
    for (const line of lines.filter(one => /^\| \d/.test(one))) {
      count++
      doors.set(door, (doors.get(door) ?? 0) + 1)
      const say = (text: string) => problems.push(`line ${count} (${door}): ${text}`)
      const [number, threat, tried, happened, proof, ...more] = line.slice(2, -2).split(/(?<!\\) \| /)
      if (more.length > 0 || proof === undefined) {
        say('has not the five parts of the table')
        continue
      }
      if (Number(number) !== count) say(`has the number ${number}`)
      if (!threats.has(threat!)) say(`names the threat ${threat}, which is not in the threat model`)
      if (tried!.trim().length < 5 || happened!.trim().length < 5) say('does not say what was tried and what happened')
      const [, link, name] = proof.match(/^\[[a-z0-9-]+\]\(([^)]+)\) "(.+)"$/) ?? []
      if (!link || !name) {
        say('names no test as [file](path) "title of the test"')
        continue
      }
      const path = normalize(join(dirname(PAGE), link)).replaceAll('\\', '/')
      if (!files.has(path)) files.set(path, fileOf(path))
      const text = files.get(path)
      if (text === undefined) say(`names the file ${path}, which is not there`)
      else if (!text.includes(name.replaceAll('\\|', '|'))) say(`names the test "${name}", which ${path} does not have`)
    }
  }
  for (const door of DOORS) if ((doors.get(door) ?? 0) < OF_A_DOOR) problems.push(`"${door}" has ${doors.get(door) ?? 0} lines, and at least ${OF_A_DOOR} belong there`)
  if (count < TRIES) problems.push(`there are ${count} lines, and the walk has at least ${TRIES}`)
  if (Number(page.match(/^# (\d+) tries/)?.[1]) !== count) problems.push(`the title does not say that there are ${count}`)
  return problems
}

describe('the list of tries', () => {
  const [page, model] = [read(PAGE)!, read(MODEL)!]

  test('each line has a threat, what was tried, what happened, and a test that is there', () => {
    expect(problemsOf(page, model)).toEqual([])
  })

  test('a line that somebody breaks is found', () => {
    const line = page.match(/^\| 7 \|.*$/m)![0]
    const broken: Array<[to: string, says: RegExp]> = [
      [line.replace('| 7 |', '| 70 |'), /has the number 70/], [line.replace(/\| [A-Z]\d+ \|/, '| X9 |'), /names the threat X9/], [line.replace(/"[^"]+" \|$/, '"a test that nobody wrote" |'), /which .* does not have/],
      [line.replace(/\]\([^)]+\)/, '](../../packages/none.test.ts)'), /which is not there/], [line.replace(/ \| \[[^\]]+\].*$/, ' | later |'), /names no test/], ['', /the title does not say/],
    ]
    for (const [to, says] of broken) expect(problemsOf(page.replace(line, () => to), model).join('\n')).toMatch(says)
  })

  test('a door that is missing, and too few lines, are found', () => {
    expect(problemsOf(page.replace('\n### gRPC\n', '\n### Another door\n'), model)).toEqual(['"gRPC" has 0 lines, and at least 10 belong there'])
    const short = page.split('\n').filter(line => !/^\| (?:[6-9]\d|1\d\d) \|/.test(line)).join('\n')
    expect(problemsOf(short, model)).toContainEqual(expect.stringMatching(/^there are \d+ lines, and the walk has at least 200$/))
  })
})
