/**
 * docs/security/company-map-tries.md: every try to get around the walls of the company map, with what happened and the test that tries it again (PRV-3, #2478).
 * Each line names a rule of docs/security/company-map.md. The list grows with each part that is built, and never gets shorter.
 */
import { describe, expect, test } from 'bun:test'
import { problemsOfTries, readPage, type TriesPage } from '../security-tries.ts'

const TRIED: TriesPage = {
  page: 'docs/security/company-map-tries.md',
  model: 'docs/security/company-map.md',
  doors: ['Files that are brought in', 'Keys of two systems', 'Matching of customers', 'The closed process', 'Questions without a workspace', 'The list of sources', 'The map and its entries', 'Systems that are no database'],
  ofADoor: 10,
  tries: 243,
}
const problemsOf = (page: string) => problemsOfTries(TRIED, page, model)
const [page, model] = [readPage(TRIED.page)!, readPage(TRIED.model)!]

describe('the list of tries against the company map', () => {
  test('each line has a rule, what was tried, what happened, and a test that is there', () => { expect(problemsOf(page)).toEqual([]) })

  test('a line that somebody breaks or takes out is found', () => {
    const line = page.match(/^\| 7 \|.*$/m)![0]
    expect(problemsOf(page.replace(line, () => line.replace(/\| [A-Z]\d+ \|/, '| X9 |'))).join()).toContain('names the threat X9')
    expect(problemsOf(page.replace(line, () => line.replace(/"[^"]+" \|$/, '"nobody wrote this" |'))).join()).toContain('does not have')
    expect(problemsOf(page.replace(`${line}\n`, '')).join()).toContain('the title does not say')
  })
})
