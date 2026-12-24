/**
 * DBR-4 in the web app: the question an address holds, the plain words for each kind of use, the uses by kind and folder,
 * what is said without a graph, and what may be asked beside a rule. Names of code are text, never HTML.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { CODE_USE_KINDS, CODE_USES_NO_GRAPH, PlatformApiError, type CodeUse, type CodeUsesAnswer, type CodeUsesAnswered } from '@nexgile/platform-client'
import enWords from '@nexgile/shared/i18n/locales/en.json'
import { en, render, textOf } from '../../__tests__/fixtures'
import { codeUsesPath, matchSpecsRoute } from '../../paths'
import { CODE } from '../../sources/__tests__/fixtures'
import { UsesFilters, UsesForm, usesRepositories } from '../CodeUsesPage'
import { folderOf, groupUses, KIND_KEYS, NO_GRAPH_KEYS, oneLine, UNAVAILABLE_KEYS, howKey, usesProblem, usesQuery, usesSearchOf, WHAT_KEYS, whatWord } from '../model'
import type { UsesSnapshot } from '../store'
import { pathHere, UseGroups, NearestUses, UsesResult, type UsesPick } from '../UsesResult'
import { usesOfCode } from '../UsesPanel'
import { answered, REPOSITORY, thing, oneUse, USES } from './fixtures'

const words = enWords as Record<string, string>
const noop = () => undefined
const pick: UsesPick = (one, name, label) => createElement('a', { href: `?match=${one.match}`, 'aria-label': label }, name)
function result(answer: CodeUsesAnswer | null, over: Partial<UsesSnapshot> = {}, uses: readonly CodeUse[] = answer?.state === 'answered' ? answer.uses : []): string {
  const snapshot: UsesSnapshot = { answer, uses, asking: false, starting: false, problem: null, ...over }
  return render(createElement(UsesResult, { snapshot, pick, onStart: noop, onAsk: noop, children: (a: CodeUsesAnswered, list: readonly CodeUse[]) => createElement(UseGroups, { uses: list, what: a.target?.what }) }))
}

describe('the address', () => {
  test('holds the whole question, and an address without one is the empty form', () => {
    const path = codeUsesPath('acme', 'PAY', { repository: REPOSITORY, name: 'hr.employees', match: 'db/tables.sql:1', column: 'salary', kind: 'reads', tests: false })
    expect(path).toBe(`/o/acme/specs/PAY/uses?repository=${REPOSITORY}&name=hr.employees&match=db%2Ftables.sql%3A1&column=salary&kind=reads&tests=false`)
    expect(usesSearchOf(path.slice(path.indexOf('?')))).toEqual({ repository: REPOSITORY, name: 'hr.employees', match: 'db/tables.sql:1', column: 'salary', kind: 'reads', tests: false })
    expect(codeUsesPath('acme', 'PAY')).toBe('/o/acme/specs/PAY/uses')
    expect(codeUsesPath('acme', 'PAY', { name: '', match: null, tests: true })).toBe('/o/acme/specs/PAY/uses')
    expect(usesSearchOf('')).toEqual({ repository: null, name: '', match: null, column: '', kind: null, tests: true })
    expect(matchSpecsRoute('PAY/uses')).toEqual({ page: 'codeUses', key: 'PAY' })
    expect(matchSpecsRoute('PAY/uses/employees')).toEqual({ page: 'notFound' })
  })
  test('what someone wrote into it by hand is made fit, or left out', () => {
    expect(usesSearchOf('?repository=nope&kind=eats&tests=0&name=%20%20PAY%0AROLL%20')).toEqual({ repository: null, name: 'PAY ROLL', match: null, column: '', kind: null, tests: true })
    expect(usesSearchOf(`?name=${'x'.repeat(400)}&column=${'c'.repeat(200)}`)).toMatchObject({ name: 'x'.repeat(300), column: 'c'.repeat(128) })
    const strange = 'Größe 数据 🧾 <b>&"'
    expect(usesSearchOf(codeUsesPath('a', 'PAY', { name: strange }).split('uses')[1]!).name).toBe(strange)
    expect(oneLine('\temployees\r\n', 300)).toBe('employees')
  })
  test('is a question once there is a repository and a name, with only what differs from the rule', () => {
    const search = usesSearchOf('?name=employees')
    expect(usesQuery(search)).toBeNull()
    expect(usesQuery({ ...search, name: '' }, REPOSITORY)).toBeNull()
    expect(usesQuery(search, REPOSITORY)).toEqual({ repository: REPOSITORY, symbol: 'employees', steps: 5 })
    expect(usesQuery({ ...search, match: 'a.sql:1', column: 'salary', kind: 'writes', tests: false }, REPOSITORY)).toEqual({ repository: REPOSITORY, symbol: 'employees', steps: 5, match: 'a.sql:1', column: 'salary', kind: 'writes', tests: 'false' })
  })
})

describe('the words', () => {
  test('each kind of use is said of the thing it uses', () => {
    const say = (how: CodeUse['how'], what: string | undefined, direct = true) => en(howKey(how, direct, what))
    expect(say('writes', 'table')).toBe('Changes this table')
    expect(say('reads', 'table')).toBe('Reads this table')
    expect(say('writes', 'data_set')).toBe('Writes this file')
    expect(say('writes', 'topic')).toBe('Sends messages to it')
    expect(say('reads', 'topic')).toBe('Receives its messages')
    for (const what of ['procedure', 'function', 'method', 'paragraph']) expect(say('calls', what)).toBe('Calls this routine')
    expect(say('calls', 'program')).toBe('Calls this program')
    expect(say('runs', 'program')).toBe('Runs this program')
    expect(say('calls', 'class')).toBe('Creates it or calls it')
    // nothing is "called" of a table, and a kind the engine learns later still has words
    expect(say('calls', 'table')).toBe('Calls it')
    expect(say('writes', 'constructor')).toBe('Changes it')
    expect(say('uses', undefined)).toBe('Names it in another way')
    // two steps away it does not touch the table itself
    expect(say('runs', 'table', false)).toBe('Runs code that uses it')
  })
  test('there is a sentence for every kind, reason and state', () => {
    const keys = [
      ...CODE_USE_KINDS.flatMap((how) => ['table', 'view', 'data_set', 'function', 'job', 'class', 'undeclared'].flatMap((what) => [howKey(how, true, what), howKey(how, false, what)])),
      ...Object.values(KIND_KEYS),
      ...Object.values(WHAT_KEYS),
      ...CODE_USES_NO_GRAPH.map((reason) => NO_GRAPH_KEYS[reason]),
      ...Object.values(UNAVAILABLE_KEYS),
    ]
    for (const key of keys) expect(words[key], key).toBeTruthy()
    // the machine of a project's agent is small until an admin changes it: the page says so where that helps
    for (const reason of ['memory', 'no_memory', 'too_large'] as const) expect(words[NO_GRAPH_KEYS[reason]]).toContain('An admin can give it a larger size in Settings > Workspaces, under Specs agent.')
    expect(whatWord('data_set', en)).toBe('data set')
    expect(whatWord('enum_member', en)).toBe('enum member')
    expect(whatWord('toString', en)).toBe('toString')
  })
  test('of what the platform refused', () => {
    const refused = (status: number, code: string, details: Record<string, unknown> = {}) => usesProblem(new PlatformApiError({ status, code, message: 'English for the log', details, requestId: 'r1' } as never)).key
    expect(refused(403, 'forbidden', { reason: 'repository_not_read', why: 'not_connected' })).toBe('specs.codeUses.errors.notRead')
    expect(refused(409, 'conflict', { reason: 'repository_removed' })).toBe('specs.codeUses.errors.removed')
    expect(refused(409, 'conflict', { reason: 'no_repository' })).toBe('specs.codeUses.errors.noRepository')
    expect(refused(409, 'conflict', { reason: 'no_project_owner' })).toBe('specs.codeUses.errors.noOwner')
    expect(refused(402, 'quota_exceeded')).toBe('specs.codeUses.errors.plan')
    expect(refused(503, 'capacity_full')).toBe('cloud.capacity.full')
    expect(refused(503, 'runner_provider_not_configured')).toBe('specs.codeUses.errors.noMachines')
    expect(refused(403, 'feature_disabled', { flag: 'cloud.code_graph' })).toBe('specs.codeUses.off')
    expect(refused(404, 'not_found')).toBe('specs.codeUses.errors.disconnected')
    expect(refused(429, 'rate_limited')).toBe('specs.project.errors.rateLimited')
    expect(refused(503, 'unavailable')).toBe('specs.project.errors.unavailable')
  })
})

describe('the uses', () => {
  test('are grouped by kind and folder: what names the table first, then what uses that code', () => {
    const groups = groupUses(USES)
    expect(groups.map((g) => `${g.direct ? 'direct' : 'indirect'} ${g.how} ${g.uses}: ${g.folders.map((f) => f.folder).join(', ')}`)).toEqual([
      'direct writes 1: db',
      'direct reads 3: cobol, db, db/tests',
      'direct uses 1: db',
      'indirect calls 1: reports',
      'indirect runs 1: jobs',
    ])
    expect(groupUses([])).toEqual([])
    expect(folderOf('main.sql')).toBe('')
    expect(folderOf('a/b/c.sql')).toBe('a/b')
    // the order in the answer is by distance: in a folder it is by file and line
    const mixed = groupUses([oneUse({ file: 'b/z.sql', line: 9 }), oneUse({ file: 'b/a.sql', line: 20 }), oneUse({ file: 'b/a.sql', line: 3 })])
    expect(mixed[0]!.folders[0]!.uses.map((u) => `${u.file}:${u.line}`)).toEqual(['b/a.sql:3', 'b/a.sql:20', 'b/z.sql:9'])
  })
  test('of a table: its readers, its writers and the job step, each with its file on the host, and the commit', () => {
    const markup = result(answered())
    const said = textOf(markup)
    for (const part of ['Uses of employees', 'As of commit c0ffee1', '7 of 7 uses shown', 'Changes this table (1)', 'Reads this table (3)', 'Names it in another way (1)', 'Calls code that uses it (1)', 'Runs code that uses it (1)', 'RAISE_SALARY procedure in PAYROLL_API payroll_api.pkb:5', 'STEP020 job step in PAYJOB through TAXCALC PAYJOB.jcl:3', 'db/tests/']) expect(said).toContain(part)
    expect(markup).toContain('href="https://github.com/octo-org/payroll/blob/c0ffee1234567890c0ffee1234567890c0ffee12/db/payroll_api.pkb#L5" target="_blank" rel="noopener noreferrer nofollow" aria-label="db/payroll_api.pkb:5 (opens in a new tab)"')
    expect(markup.match(/<h3/g)).toHaveLength(5)
    expect(markup.match(/data-uses-test=""/g)).toHaveLength(1)
    expect(said).not.toContain('Found by name')
    expect(said).not.toContain('newer than this')
  })
  test('say when the code is newer than the graph, and when the graph names no commit', () => {
    expect(textOf(result(answered({ graph: { ...answered().graph, newer: true } })))).toContain('The code is newer than this: the last push is not in it yet.')
    const none = textOf(result(answered({ graph: { ...answered().graph, commit: null } })))
    expect(none).toContain('Read on ')
    expect(none).not.toContain('commit')
  })
  test('of a column are marked as found by name, with how many use the table without the word', () => {
    const said = textOf(result(answered({ column: { name: 'salary', without: 2, cut: true }, uses: [USES[0]!], total: 1 })))
    for (const part of ['Uses of salary in employees', 'Found by name: this code uses employees and has the word salary in its own lines.', '2 more pieces of code use the table without the word salary.', 'Not every file could be searched', '1 of 1 use shown']) expect(said).toContain(part)
    expect(textOf(result(answered({ column: { name: 'salary', without: 0, cut: false } })))).not.toContain('without the word')
  })
  test('none at all, and none with these filters, are two sentences', () => {
    const nothing = { uses: [], total: 0, counts: { writes: 0, reads: 0, calls: 0, runs: 0, uses: 0 } }
    const routine = thing({ match: 'web/pay.ts:1', name: 'payOf', what: 'function', file: 'web/pay.ts', line: 1 })
    expect(textOf(result(answered({ ...nothing, target: routine, inTests: 0 })))).toContain('Nothing in this repository uses it.')
    // SQL that a program puts together is not found, so of a table it is not said that nothing uses it
    expect(textOf(result(answered({ ...nothing, inTests: 0 })))).toContain('No code in this repository was found that uses it.')
    expect(textOf(result(answered({ ...nothing, inTests: 3 })))).toContain('No use is left with these filters.')
    expect(textOf(result(answered({ uses: [], total: 0, counts: { writes: 0, reads: 0, calls: 2, runs: 0, uses: 0 } })))).toContain('No use is left with these filters.')
  })
  test('calls that only may be of it are apart, and then it is not said that nothing uses it', () => {
    const routine = thing({ match: 'billing/tariffs.py:5', name: 'tariff_of', what: 'method', file: 'billing/tariffs.py', line: 5 })
    const call = (name: string, line: number) => oneUse({ name, what: 'method', file: 'billing/invoice.py', line, how: 'calls', in: 'Invoice' })
    const none = { uses: [], total: 0, inTests: 0, counts: { writes: 0, reads: 0, calls: 0, runs: 0, uses: 0 }, target: routine, name: 'tariff_of' }
    const markup = result(answered({ ...none, maybe: { uses: [call('total', 9), call('print_it', 12)], total: 14 } }))
    const said = textOf(markup)
    for (const part of ['No code in this repository is known for sure to use it.', 'Calls that may be of it (14)', 'This code calls something named tariff_of, but does not say what kind of thing it calls it on.', 'total method in Invoice billing/invoice.py:9', 'The nearest 2 of 14 are listed.']) expect(said).toContain(part)
    expect(said).not.toContain('Nothing in this repository uses it.')
    // For who does not see the list: the same in the sentence that is read out
    expect(said).toContain('14 more calls may be of it.')
    const sure = textOf(result(answered()))
    expect(sure).not.toContain('may be of it')
  })
  test('of a field are not known, which is not the same as none', () => {
    const field = thing({ match: 'pkg/compactor.go:271', name: 'CompactionInterval', what: 'field', file: 'pkg/compactor.go', line: 271, in: 'Config' })
    const none = { uses: [], total: 0, inTests: 0, counts: { writes: 0, reads: 0, calls: 0, runs: 0, uses: 0 } }
    for (const what of ['field', 'enum_member']) {
      const said = textOf(result(answered({ ...none, name: 'CompactionInterval', target: { ...field, what } })))
      expect(said).toContain('The code graph does not know which code reads or sets a field')
      expect(said).not.toContain('Nothing in this repository uses it.')
    }
    // Among things of one name it has no number, and what a graph does link keeps its own
    const choice = (uses: number) => textOf(result(answered({ ...none, target: null, matches: [{ ...field, uses }, thing({ match: 'pkg/limits.go:836', what: 'method', uses: 0 })], matchesTotal: 2 })))
    expect(choice(0).match(/0 direct uses/g)).toHaveLength(1)
    expect(choice(3)).toContain('3 direct uses')
  })
  test('2,000 of them: 200 at first with the full number, and all of them in one list', () => {
    const many = Array.from({ length: 2_000 }, (_, i) => oneUse({ name: `routine_${i}`, file: `src/area${i % 40}/file${i % 400}.sql`, line: i + 1, how: i % 3 === 0 ? 'writes' : 'reads', steps: 1 + (i % 3 === 2 ? 1 : 0) }))
    const first = result(answered({ uses: many.slice(0, 200), total: 2_000 }))
    expect(textOf(first)).toContain('200 of 2,000 uses shown')
    expect(first.match(/data-uses-row/g)).toHaveLength(200)
    const all = result(answered({ uses: many.slice(0, 200), total: 2_000 }), {}, many)
    expect(all.match(/data-uses-row/g)).toHaveLength(2_000)
    expect(textOf(result(answered({ more: true, total: 5_000 })))).toContain('There are more than 5,000. Only the nearest ones are counted.')
  })
  test('a kind whose uses are not all here says how many are shown, and one that is complete has its number', () => {
    const uses = [oneUse({ how: 'writes', steps: 1 }), oneUse({ name: 'a', how: 'calls', steps: 1 }), oneUse({ name: 'b', how: 'calls', steps: 1, line: 9 })]
    const said = (list: CodeUse[], total: number) => textOf(render(createElement(UseGroups, { uses: list, total, what: 'function' })))
    expect(said(uses, 3)).toContain('Calls this routine (2)')
    expect(said(uses, 90)).toContain('Calls this routine (2 shown)')
    expect(said(uses, 90)).toContain('Changes it (1)')
    const further = said([...uses, oneUse({ name: 'c', how: 'calls', steps: 2, through: 'a', line: 12 })], 90)
    expect(further).toContain('Calls this routine (2)')
    expect(further).toContain('Calls code that uses it (1 shown)')
  })
  test('names and files are text, also in the words for a screen reader', () => {
    const markup = result(answered({ name: '<img src=x>', target: thing({ name: '<img src=x>', file: '<b>/a.sql' }), uses: [oneUse({ name: '<script>', file: 'a"b/<i>.sql', through: '<u>', steps: 2 })], total: 1 }))
    for (const tag of ['<img', '<script', '<i>', '<u>', '<b>']) expect(markup).not.toContain(tag)
    expect(textOf(markup)).toContain('Uses of <img src=x>')
  })
  test('a file of an imported database opens here, and one without an address is only named', () => {
    expect(pathHere('https://app.test/o/acme/specs/PAY/database/1?file=a.sql#L5', 'https://app.test')).toBe('/o/acme/specs/PAY/database/1?file=a.sql#L5')
    expect(pathHere('https://app.test.evil.example/o/acme', 'https://app.test')).toBeNull()
    expect(pathHere('https://github.com/a/b', 'https://app.test')).toBeNull()
    const markup = result(answered({ uses: [oneUse({ url: null })], total: 1 }))
    expect(markup).toContain('data-uses-file="db/payroll_api.pkb"')
    expect(markup).not.toContain('payroll_api.pkb:5 (opens')
  })
  test('in a panel the nearest ones say how they use it, with the whole path', () => {
    const said = textOf(render(createElement(NearestUses, { uses: USES.slice(0, 2), what: 'table' })))
    expect(said).toContain('Changes this table RAISE_SALARY procedure in PAYROLL_API db/payroll_api.pkb:5')
    expect(render(createElement(NearestUses, { uses: [], what: 'table' }))).toBe('')
  })
})

describe('a name', () => {
  const two = [thing({ match: 'db/payroll_api.pkb:13', name: 'yearly', what: 'procedure', file: 'db/payroll_api.pkb', line: 13, in: 'PAYROLL_API', uses: 1, places: 2 }), thing({ match: 'reports/report_api.pkb:2', name: 'yearly', what: 'procedure', file: 'reports/report_api.pkb', line: 2, in: 'REPORT_API', uses: 0 })]
  test('that two things have asks which one, with where each is and how often it is used', () => {
    const markup = result(answered({ name: 'yearly', target: null, matches: two, matchesTotal: 2, uses: [], total: 0 }))
    const said = textOf(markup)
    for (const part of ['Which yearly do you mean?', '2 things in this repository go by this name.', 'in PAYROLL_API', 'declared in 2 places', 'reports/report_api.pkb:2', '1 direct use', '0 direct uses']) expect(said).toContain(part)
    expect(markup).toContain('href="?match=reports/report_api.pkb:2" aria-label="yearly, procedure, reports/report_api.pkb"')
    expect(markup).not.toContain('data-uses-row')
    expect(textOf(result(answered({ name: 'get', target: null, matches: two, matchesTotal: 80, uses: [], total: 0 })))).toContain('Only the first 2 are listed.')
  })
  test('a topic that messages go through is in no file', () => {
    const topic = thing({ match: 'kafka://orders:1', name: 'orders', what: 'topic', file: null, line: null, url: null, uses: 3 })
    const said = textOf(result(answered({ name: 'orders', target: null, matches: [topic, two[0]!], matchesTotal: 2, uses: [], total: 0 })))
    expect(said).toContain('orders message topic 3 direct uses')
  })
  test('a data file is named by the jobs, and declared by none', () => {
    const file = thing({ match: 'jobs/POST.jcl:3', name: 'PROD.LEDGER', what: 'data_set', file: 'jobs/POST.jcl', line: 3, uses: 4, places: 3 })
    const said = textOf(result(answered({ name: 'LEDGER', target: null, matches: [file, thing({ match: 'jobs/LEDGER.jcl:1', name: 'LEDGER', what: 'job' })], matchesTotal: 2, uses: [], total: 0 })))
    expect(said).toContain('PROD.LEDGER data set named in 3 places')
    expect(said).not.toContain('declared in')
  })
  test('once one is chosen, the others stay at hand', () => {
    const markup = result(answered({ name: 'yearly', target: { ...two[0]!, uses: null }, matches: two, matchesTotal: 2 }))
    expect(textOf(markup)).toContain('1 other thing is called yearly')
    expect(markup.match(/data-uses-match/g)).toHaveLength(1)
  })
  test('that nothing has is said, with the names close to it', () => {
    const none = { target: null, matches: [], matchesTotal: 0, uses: [], total: 0 }
    expect(textOf(result(answered({ ...none, name: 'employes', similar: [thing()] })))).toContain('Nothing here is called employes These names are close to it. Did you mean one of them?')
    expect(textOf(result(answered({ ...none, name: 'zzz' })))).toContain('The code graph has no table, file of code, program or routine of this name. A word inside a text of the code and a file of settings are not in it')
  })
})

describe('without an answer from a graph', () => {
  const state = (answer: CodeUsesAnswer, over: Partial<UsesSnapshot> = {}) => result(answer, over)
  test('an agent that sleeps is started only by a person, and only where a start helps', () => {
    expect(textOf(state({ state: 'asleep' }))).toContain("The project's agent is asleep, and only it can look up uses.")
    expect(state({ state: 'asleep' })).toContain('data-uses-start=""')
    expect(textOf(state({ state: 'not_fetched' }))).toContain('Fetch the code')
    expect(state({ state: 'asleep' }, { starting: true })).toMatch(/<button[^>]*disabled=""[^>]*>Starting…/)
    expect(state({ state: 'unavailable', reason: 'start_failed' })).toContain('data-uses-start=""')
    for (const answer of [{ state: 'starting' }, { state: 'building', current: 1, total: 2 }, { state: 'no_graph', reason: 'memory' }, { state: 'unavailable', reason: 'too_many_repositories' }] as const) expect(state(answer)).not.toContain('data-uses-start')
    expect(state({ state: 'unavailable', reason: 'timeout' })).toContain('data-uses-again=""')
  })
  test('a graph that is being made says how far it is', () => {
    expect(textOf(state({ state: 'building', current: 1_200, total: 5_000 }))).toContain('1,200 of 5,000 files are read')
    expect(textOf(state({ state: 'building', current: 7, total: 5 }))).toContain('5 of 5 files')
    expect(textOf(state({ state: 'building', current: 0, total: 0 }))).not.toContain('of 0')
  })
  test('a repository without a graph says why', () => {
    expect(textOf(state({ state: 'no_graph', reason: 'no_memory' }))).toContain('too little memory')
    expect(textOf(state({ state: 'no_graph', reason: 'off' }))).toContain('turned off')
  })
  test('a refused question can be asked again, and a refused start says why beside its button', () => {
    expect(result(null, { problem: { key: 'specs.project.errors.unavailable', retryable: true } })).toContain('data-specs-problem="specs.project.errors.unavailable"')
    const markup = state({ state: 'asleep' }, { problem: { key: 'specs.codeUses.errors.plan' } })
    expect(markup).toContain('data-uses-start=""')
    expect(textOf(markup)).toContain('plan does not allow')
  })
})

describe('the form and the filters', () => {
  const search = usesSearchOf('?name=employees&column=salary')
  test('one repository is not a choice, several are', () => {
    const form = (repositories: Array<{ id: string; fullName: string }>) => render(createElement(UsesForm, { repositories, repository: REPOSITORY, search, onAsk: noop }))
    expect(form([{ id: REPOSITORY, fullName: 'octo-org/payroll' }])).not.toContain('<select')
    const several = form([{ id: REPOSITORY, fullName: 'octo-org/payroll' }, { id: 'b', fullName: 'database/hr' }])
    expect(several).toContain('database/hr')
    expect(several).toContain('value="employees"')
    expect(several).toContain('value="salary"')
  })
  test('the filters name the kinds there are, each with its number, and the one that is on', () => {
    const filters = (answer: CodeUsesAnswered, on = search) => render(createElement(UsesFilters, { answer, search: on, onChange: noop }))
    const said = textOf(filters(answered()))
    expect(said).toBe('All 7 Changes 1 Reads 3 Calls 1 Runs 1 Other 1 Leave out tests (1 use)')
    expect(filters(answered(), { ...search, kind: 'reads' })).toMatch(/aria-pressed="true"[^>]*data-uses-kind="reads"/)
    const calls = { writes: 0, reads: 0, calls: 2, runs: 0, uses: 0 }
    expect(textOf(filters(answered({ counts: calls, inTests: 0 })))).toBe('All 2 Calls 2')
    // the filter that is on stays there to be taken off
    expect(textOf(filters(answered({ counts: calls, inTests: 0 }), { ...search, kind: 'reads' }))).toBe('All 2 Reads 0 Calls 2')
    expect(filters(answered({ counts: { ...calls, calls: 0 }, inTests: 0 }))).toBe('')
  })
})

describe('the repositories to choose from', () => {
  const pages = (answers: Array<{ items: Array<{ id: string; fullName: string; removed: boolean }>; nextCursor: string | null }>) => {
    const asked: unknown[] = []
    const client = { call: async (_route: string, input: { query: unknown }) => (asked.push(input.query), answers[asked.length - 1]!) } as unknown as Parameters<typeof usesRepositories>[0]
    return { asked, client }
  }
  const repo = (n: number, removed = false) => ({ id: `r${n}`, fullName: `acme/r${n}`, removed })

  test('are all of a large project, without the ones that were removed from their Git connection', async () => {
    const { asked, client } = pages([{ items: [repo(1), repo(2, true)], nextCursor: 'c1' }, { items: [repo(3)], nextCursor: null }])
    expect(await usesRepositories(client, 'o', 'p')).toEqual([{ id: 'r1', fullName: 'acme/r1' }, { id: 'r3', fullName: 'acme/r3' }])
    expect(asked).toEqual([{ limit: 100 }, { limit: 100, cursor: 'c1' }])
  })

  test('a cursor that never moves does not go round for ever', async () => {
    const { asked, client } = pages([1, 2, 3, 4].map((n) => ({ items: [repo(n)], nextCursor: 'same' })))
    expect(await usesRepositories(client, 'o', 'p')).toHaveLength(2)
    expect(asked).toHaveLength(2)
  })
})

describe('beside a rule', () => {
  test('the routine is asked about by its name, in the file of the evidence; without one the file is', () => {
    expect(usesOfCode(CODE)).toEqual({ repository: CODE.repositoryId!, name: 'mayRefund', file: 'src/billing/refund.ts' })
    expect(usesOfCode({ ...CODE, routine: 'Refunds.mayRefund(order: Order,\n days: number)' })!.name).toBe('Refunds.mayRefund')
    expect(usesOfCode({ ...CODE, routine: null })!.name).toBe('src/billing/refund.ts')
    expect(usesOfCode({ ...CODE, routine: '(anonymous)' })!.name).toBe('src/billing/refund.ts')
    // the repository was taken away from the project
    expect(usesOfCode({ ...CODE, repositoryId: null })).toBeNull()
    // an object of a platform's export is no routine that code uses (DBR-9); one in other XML is asked about as before
    expect(usesOfCode({ ...CODE, path: 'crm/Purchasing_1_2_0_5.zip', routine: null })).toBeNull()
    expect(usesOfCode({ ...CODE, path: 'now/set.xml', routine: 'Business rule "Large requests" (sys_script 8a1b, export of 2026-11-03)' })).toBeNull()
    expect(usesOfCode({ ...CODE, path: 'now/set.xml', routine: null })!.name).toBe('now/set.xml')
  })
})
