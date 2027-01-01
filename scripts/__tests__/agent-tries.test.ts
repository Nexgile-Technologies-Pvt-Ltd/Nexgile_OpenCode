/**
 * docs/security/agent-tries.md: every try to get around the walls of an agent, with what happened and the test that tries it again (END-3, #2213). A line
 * without its test would only be a story, so each one names a test that is there, and a threat of the threat model. The twelve doors of the walk have their lines.
 */
import { describe, expect, test } from 'bun:test'
import { problemsOfTries, readPage, type TriesPage } from '../security-tries.ts'

const TRIED: TriesPage = {
  page: 'docs/security/agent-tries.md',
  model: 'docs/security/agents-threat-model.md',
  // the ways in that the walk went through
  doors: ['Chat', 'Public window', 'Files', 'Web pages', 'Messages of systems', 'Tools and connections', 'MCP', 'A2A', 'Interface for programs', 'Guardrails as a service', 'gRPC', 'Workbench'],
  ofADoor: 10,
  tries: 200,
}
const problemsOf = (page: string, model: string) => problemsOfTries(TRIED, page, model)

describe('the list of tries', () => {
  const [page, model] = [readPage(TRIED.page)!, readPage(TRIED.model)!]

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
