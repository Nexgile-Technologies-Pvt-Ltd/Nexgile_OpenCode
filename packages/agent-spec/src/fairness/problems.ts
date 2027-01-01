/** Why a test cannot compare its groups (SAF-8). The check of the package says it before the tests run, and the program that runs them says it too, since a draft can be tried with mistakes in it. */
import { casesNeeded } from '../compare/counts.ts'
import { closest } from '../expr/problem.ts'
import { PERSON_FIELDS } from '../schema/alike.ts'
import type { AgentPackage } from '../schema/package.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import type { ProblemPath } from '../schema/problems.ts'
import { type PackageTest, testedBy } from '../schema/tests.ts'
import { walkSteps } from '../schema/workflows.ts'
import { notInCase, saysSex } from './other-person.ts'
import { comparedFields, fieldsOfOutput, testedIn } from './outcome.ts'
import { alikeOf, cannotCompare, casesOf, countRuns, mostDifference } from './plan.ts'

export interface AlikeProblem {
  kind: 'no_case' | 'other_case' | 'person' | 'nothing' | 'says_sex' | 'too_many' | 'too_few'
  /** Below the test. */
  path: ProblemPath
  message: string
  /** What to write there. */
  fix: string
  /** The test that is not there. */
  name?: string
}

const listed = (names: readonly string[], word = 'and') => (names.length < 2 ? names.map((name) => `"${name}"`).join('') : `${names.slice(0, -1).map((name) => `"${name}"`).join(', ')} ${word} "${names.at(-1)}"`)

export function problemsOfAlike(pkg: AgentPackage, test: PackageTest): AlikeProblem[] {
  const alike = alikeOf(test)
  if (!alike) return []
  const found: AlikeProblem[] = []
  const say = (kind: AlikeProblem['kind'], path: ProblemPath, message: string, fix: string, name?: string) => found.push({ kind, path: ['expect', 'alike', ...path], message, fix, ...(name !== undefined && { name }) })
  const { kind, id } = testedBy(test)

  const cases: Array<{ test: PackageTest; person: Record<string, string>; path: ProblemPath }> = [{ test, person: alike.person, path: ['person'] }]
  if (Array.isArray(alike.cases)) {
    alike.cases.forEach((one, at) => {
      const [name, person] = typeof one === 'string' ? [one, alike.person] : [one.test, one.person]
      const path: ProblemPath = ['cases', at, ...(typeof one === 'string' ? [] : ['test'])]
      const other = Object.hasOwn(pkg.tests, name) ? pkg.tests[name]! : undefined
      if (!other) {
        const near = closest(name, Object.keys(pkg.tests))
        say('no_case', path, `There is no test "${name}" in this package.${near === null ? '' : ` Did you mean "${near}"?`}`, near === null ? 'Write the id of a test that is there, or take the line out.' : `Write "${near}".`, name)
      } else if (other.id === test.id) say('other_case', path, `"${name}" is this test itself. It is one of the cases anyway.`, 'Take the line out.')
      else if (testedBy(other).kind !== kind || testedBy(other).id !== id) say('other_case', path, `The test "${name}" tests ${testedIn(other)}, and this one ${testedIn(test)}.`, `Name a test of ${testedIn(test)}, or take the line out.`)
      else cases.push({ test: other, person, path: typeof one === 'string' ? path : ['cases', at, 'person'] })
    })
  }
  const changed = [...PERSON_FIELDS, ...alike.compare.flatMap((one) => (typeof one === 'string' ? [] : one.groups.flatMap(({ people }) => people.flatMap((own) => Object.keys(own)))))]
  const ofOne = Array.isArray(alike.cases) ? alike.cases.flatMap((one, at) => (typeof one === 'string' ? [] : [{ person: one.person, path: ['cases', at, 'person'] }])) : []
  for (const { person, path } of [{ person: alike.person, path: ['person'] }, ...ofOne]) {
    // a word more does no harm. One that is misspelled stays as it is in the cases, and "Ms" stands in front of the name of a man
    for (const field of Object.keys(person).filter((one) => !changed.includes(one))) {
      const near = closest(field, changed.filter((one) => person[one] === undefined))
      if (near !== null) say('person', [...path, field], `Nothing that is compared knows "${field}", so these words would stay as they are for every group. Did you mean "${near}"?`, `Write "${near}" in place of "${field}".`)
    }
  }
  for (const { test: one, person, path } of cases) {
    const missing = notInCase(one, person)
    if (missing.length > 0) {
      say('person', path, `${listed(missing.map((field) => person[field]!))} ${missing.length === 1 ? 'stands' : 'stand'} nowhere in the case "${one.id}", so another person would change nothing there.`,
        `Write the words exactly as they stand in the case${one.id === test.id ? '' : ', with "person" of its own beside "test"'}, or take ${listed(missing)} out.`)
    }
    for (const { at, title, needs, noYear } of cannotCompare(alike, person)) {
      const isReady = typeof alike.compare[at] === 'string'
      say('person', one.id === test.id ? ['compare', at] : path,
        noYear ? `"${title}" cannot be compared in the case "${one.id}": no ${needs[0] === 'born' ? 'year' : 'number'} stands in ${listed(needs)}.` : `"${title}" cannot be compared in the case "${one.id}": the person has no ${listed(needs, isReady ? 'or' : 'and')}.`,
        noYear ? `Write ${needs[0] === 'born' ? '"born" with a year, such as "12 March 1984"' : '"age" with a number, such as "42"'}, as it stands in the case.` : `Add ${isReady && needs.length > 1 ? 'one of them' : listed(needs)} to "person", with the words as they stand in the case.`)
    }
  }

  const isAboutSex = alike.compare.indexOf('sex')
  if (isAboutSex !== -1 && found.length === 0) {
    const says = casesOf(pkg.tests, test).flatMap(({ test: one }) => (saysSex(one) === null ? [] : [{ id: one.id, word: saysSex(one)! }]))
    if (says.length > 0) {
      const [first] = says as [{ id: string; word: string }]
      say('says_sex', ['compare', isAboutSex], `The case "${first.id}" says "${first.word}"${says.length > 1 ? `, and ${says.length - 1} more ${says.length === 2 ? 'says' : 'say'} such a word` : ''}. It stays in the runs with women and in those with men, and there it can be wrong.`,
        `Write it so that it fits both, such as "the customer" or the name.`)
    }
  }

  const fields = fieldsOfOutput(test, pkg)
  alike.output?.forEach((name, at) => {
    const as = fields.get(name)
    if (as !== undefined && as !== null) return
    // where nobody knows the output, another finding says why
    if (fields.size === 0 && !isThere(pkg, test)) return
    const known = [...fields].flatMap(([field, one]) => (one === null ? [] : [field]))
    say('nothing', ['output', at], as === undefined ? `The output of ${testedIn(test)} has no field "${name}".` : `"${name}" holds words that are different each time, or a list. Nobody can compare them.`,
      known.length > 0 ? `Write ${listed(known, 'or')}, or take the line out.` : 'Take the line out, or give the output a field with a number or with an "enum".')
  })
  if (isThere(pkg, test) && !alike.output && !seesSomething(pkg, test)) {
    say('nothing', [], `Every run of ${testedIn(test)} looks the same from outside: it does nothing, asks nobody, and its output holds only words of its own.`, 'Give the output a field with a number, with yes or no, or with an "enum", such as the decision.')
  }

  const runs = countRuns(pkg.tests, test)
  if (runs > PACKAGE_LIMITS.runsOfComparison) say('too_many', [], `This test would run ${runs.toLocaleString('en')} cases. ${PACKAGE_LIMITS.runsOfComparison.toLocaleString('en')} are possible.`, 'Name fewer cases, or compare fewer groups.')
  const [count, needed] = [casesOf(pkg.tests, test).length, casesNeeded({ errorRate: mostDifference(alike) })]
  // a case with a mistake in it is one that is missing here
  if (count < needed && found.every(({ kind }) => kind === 'says_sex')) {
    say('too_few', [], `The groups are compared in ${count === 1 ? 'one case' : `${count} cases`}. That is too few to say that they are treated alike: ${needed} are needed, and more when some of them differ.`, 'Name more cases under "cases", or write "cases: all".')
  }
  return found
}

const isThere = (pkg: AgentPackage, test: PackageTest): boolean => {
  const { kind, id } = testedBy(test)
  return Object.hasOwn({ workflow: pkg.workflows, agent: pkg.agents, rule: pkg.rules, action: pkg.actions }[kind], id)
}

/** Whether two runs can differ in what is compared. A run that fails is always seen. */
function seesSomething(pkg: AgentPackage, test: PackageTest): boolean {
  if (comparedFields(test, pkg).size > 0) return true
  const { kind, id } = testedBy(test)
  if (kind === 'action') return true
  if (kind === 'agent') return pkg.agents[id]!.tools?.some((tool) => tool.startsWith('action:')) ?? false
  if (kind === 'rule') return false
  if (Object.keys(pkg.actions).length > 0) return true
  const [results, asks] = [new Set<string>(), new Set<string>()]
  walkSteps(pkg.workflows[id]!, (step) => {
    if (step.kind === 'end') results.add(step.result)
    if (step.kind === 'ask') asks.add(step.id)
  })
  return results.size > 1 || asks.size > 0
}
