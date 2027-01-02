/**
 * docs/security/company-map-tries.md: every try to get around the walls of the company map, with what happened and the test that tries it again (PRV-3, #2478).
 * Each line names a rule of docs/security/company-map.md. The list grows with each part that is built, and never gets shorter.
 */
import { describe, expect, test } from 'bun:test'
import { TRIES } from '../../apps/web/src/company-map/sources/tries'
import { problemsOfTries, readPage, type TriesPage } from '../security-tries.ts'

const TRIED: TriesPage = {
  page: 'docs/security/company-map-tries.md',
  model: 'docs/security/company-map.md',
  doors: ['Files that are brought in', 'Keys of two systems', 'Matching of customers', 'The closed process', 'Questions without a workspace', 'The list of sources', 'The map and its entries', 'Systems that are no database', 'One question over several sources', 'Other AI tools', 'Watched numbers and goals', 'Kept answers, and answers that are sent', '"This is wrong"', 'Documents that name customers'],
  ofADoor: 10,
  tries: 391,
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

  test('the card "Tried to get around it" at a source has the numbers of this page, and each rule of the threat model is in one of its lines', () => {
    const rules = [...page.matchAll(/^\| \d+ \| ([A-Z]\d+) \|/gm)].map(([, rule]) => rule!)
    expect(TRIES.map(({ key, tried }) => [key, tried])).toEqual(TRIES.map(({ key, rules: own }) => [key, rules.filter((rule) => (own as readonly string[]).includes(rule)).length]) as never)
    expect(TRIES.flatMap(({ rules: own }) => [...own]).sort()).toEqual([...model.matchAll(/^#### ([A-Z]\d+)\. /gm)].map(([, rule]) => rule!).sort() as never)
  })
})
