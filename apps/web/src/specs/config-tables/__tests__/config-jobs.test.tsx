/**
 * DBR-6 (#1017): a plan of batch jobs in the pages of configuration tables, with the English strings: what an import says of
 * the file, the jobs in their order, the plan beside the code, and the map. The dialogs and the list need a page:
 * `e2e/specs/specs-batch-jobs.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { BATCH_FILE_FINDINGS, BATCH_JOB_VIEWS, CODE_USES_NO_GRAPH, CONFIG_JOBS_FORMATS, CONFIG_TABLE_REFUSALS, CreateConfigTableBody, ImportConfigTableBody, PlatformApiError, type BatchJobsCode, type CheckedJobs } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { About, ImportedNotice, Imports } from '../ConfigTablePage'
import { JobFacts } from '../JobFacts'
import { JobTable } from '../JobList'
import { JobCodeStore } from '../job-code-store'
import { byChain, chainWords, circleWords, FINDING_KEYS, FORMAT_KEYS, JOB_VIEW_KEYS, mapRefusal, mapRepository, measuredWords, minutesWords, misfits, writtenWords } from '../jobs-model'
import { JobsCodeResult } from '../JobsCode'
import { againBodyOf, createBodyOf, formOf, heldWords, importFaults, tablesProblem } from '../model'
import { checked, checkedJobs, detail, job, jobChain, jobsCode, jobTable, oneImport, TABLE } from './fixtures'

const noop = () => undefined
const wordsOf = (html: string) => textOf(html).replace(/ ([:,)])/g, '$1').replace(/\( /g, '(')
const say = ({ key, values }: { key: string; values?: Record<string, unknown> }) => en(key, values)
const FILE = { name: 'night.xml', content: 'PERFRkFVTFQvPg==' }
const written = { name: 'Night batch', system: '', takenOn: '2027-03-03', reason: '', environment: '' }
const refused = (status: number, code: string, details: Record<string, unknown> = {}) => new PlatformApiError({ status, code, message: 'for the log', details, requestId: 'r' } as never)

describe('an import of a plan', () => {
  test('sends that it is a plan of batch jobs, the first time and again', () => {
    const file = checkedJobs()
    const form = formOf(file, written)
    expect(createBodyOf(FILE, form, file)).toMatchObject({ name: 'Night batch', jobs: {} })
    expect(CreateConfigTableBody.safeParse(createBodyOf(FILE, form, file)).success).toBe(true)
    expect(againBodyOf(FILE, form, file, 1)).toHaveProperty('jobs', {})
    expect(ImportConfigTableBody.safeParse(againBodyOf(FILE, form, file, 1)).success).toBe(true)
    expect(createBodyOf(FILE, formOf(checked(), written), checked())).not.toHaveProperty('jobs')
  })

  test('says what the file holds, and asks for the name of a plan', () => {
    expect(say(heldWords(checkedJobs(), 'night.xml'))).toBe('night.xml has 60 jobs.')
    expect(say(heldWords(checkedJobs({ jobs: 1, chains: 0 }), 'one.csv'))).toBe('one.csv has 1 job.')
    expect(say(heldWords(checkedJobs({ fills: true }), 'times.csv'))).toBe('times.csv adds to the jobs of this plan.')
    const file = checkedJobs()
    expect(say(importFaults(formOf(file, { ...written, name: ' ' }), file, null, '2027-03-10').name!)).toBe('Enter a name for the plan.')
  })

  const facts = (over: Partial<CheckedJobs> = {}) => render(createElement(JobFacts, { facts: checkedJobs(over).jobs! }))
  const notices = (html: string) => [...html.matchAll(/data-config-jobs-notice="([^"]+)"/g)].map((m) => m[1])

  test('a plan without anything to look at says only what it is', () => {
    expect(notices(facts())).toEqual([])
    expect(textOf(facts())).toBe('A plan of Control-M (XML). There are 3 chains of jobs that wait for each other. Usual durations: 58 of 60. Latest ends: 4.')
    expect(textOf(facts({ chains: 1 }))).toContain('There is 1 chain of jobs that wait for each other.')
    expect(textOf(facts({ chains: 0 }))).toContain('No job waits for another one.')
    expect(textOf(facts({ fills: true, chains: 0 }))).not.toMatch(/chain|No job waits/)
    expect(new Set(CONFIG_JOBS_FORMATS.map((format) => en(FORMAT_KEYS[format]))).size).toBe(CONFIG_JOBS_FORMATS.length)
  })

  test('criterion 3: a circle is shown as the way round, and does not stop the import', () => {
    const html = facts({ circles: [['A', 'B<b>', 'C'], ['SELF']], circlesTotal: 7 })
    expect(notices(html)).toEqual(['circles'])
    expect(html).not.toContain('<b>')
    for (const part of ['7 circles: these jobs wait for each other', 'A → B<b> → C → A', 'SELF → SELF', '5 more circles']) expect(textOf(html).replaceAll('&lt;', '<').replaceAll('&gt;', '>')).toContain(part)
    expect(Object.keys(importFaults(formOf(checkedJobs({ circlesTotal: 1, circles: [['A']] }), written), checkedJobs(), null, '2027-03-10'))).toEqual([])
  })

  test('says what was not read, what stays as it was and what is left out', () => {
    const html = facts({ fills: true, kept: ['after', 'latest_end'], unknownJobs: 1, unknownNames: ['NO<b>BODY'], unknownWaits: 2, unread: [4, 9], unreadTotal: 12, passedOver: ['wichtig bis', '<b>due</b>'], passedOverTotal: 2 })
    expect(notices(html)).toEqual(['fills', 'unknownJobs', 'kept', 'unknownWaits', 'unread', 'passedOver'])
    for (const part of [
      'so the order stays', '1 job of the file is not in this plan and is left out: NO<b>BODY.', 'so they stay as they were: after and latest_end.', 'Jobs wait for 2 names that this plan does not have.', 'Nothing is read from 2 columns of the file, such as wichtig bis and <b>due</b>.',
      '12 rows or lines have times or durations that cannot be read, which are left out. The first: 4, 9.',
    ]) expect(textOf(html)).toContain(part)
  })

  test('every reason to refuse a file has words of jobs, never of flags or keys', () => {
    const words = (reason: string) => say(tablesProblem(refused(422, 'config_table_refused', { reason, rows: [3, 9], row: 7, column: 'job', columns: ['job'], count: 5001, max: 5000, takenOn: '2027-04-01' }), 'jobs'))
    for (const reason of CONFIG_TABLE_REFUSALS.filter((one) => one.startsWith('jobs_') || ['unreadable', 'one_column', 'no_rows', 'key_not_unique', 'too_many_rows', 'cell_too_long'].includes(one)))
      expect([reason, words(reason)]).toEqual([reason, expect.stringMatching(/^(?!.*(flag|setting|tell the rows apart))[A-Z][^{}]*\.$/)])
    expect(words('key_not_unique')).toBe('These rows of the file say different things of the same job: 3, 9. Correct them first.')
    expect(words('too_many_rows')).toBe('The file has 5,001 jobs, and 5,000 is the most.')
    const gone = tablesProblem(refused(409, 'conflict', { reason: 'not_jobs' }), 'jobs')
    expect([gone.gone, say(gone)]).toEqual([true, 'This was not found. It may have been deleted, or you no longer have access.'])
    expect(say(tablesProblem(refused(403, 'feature_disabled', { flag: 'specs.job_plans' }), 'jobs'))).toBe('Plans of batch jobs are turned off for now. The rows of this table stay.')
  })
})

describe('the jobs in their order', () => {
  test('a duration in minutes, or in hours and minutes', () => {
    expect([0, 0.5, 59, 60, 100, 119.6, 1500].map((m) => say(minutesWords(m)))).toEqual(['0 min', '0.5 min', '59 min', '1 h 0 min', '1 h 40 min', '2 h 0 min', '25 h 0 min'])
  })

  test('a chain says how many jobs it has, and one that is not among the first only its number', () => {
    const chains = [jobChain(), jobChain({ number: 2, jobs: 1, first: 'SELF', last: 'SELF' })]
    expect([1, 2, 51, null].map((n) => say(chainWords(n, chains)))).toEqual(['Chain 1: 25 jobs, from BILLOAD to BILDONE', 'Chain 2: 1 job, SELF', 'Chain 51', 'On their own: they wait for no job of this plan, and no job waits for them.'])
    expect(byChain([job('A'), job('B'), job('C', { chain: 2 }), job('D', { chain: null })]).map((g) => [g.chain, g.jobs.map((j) => j.name)])).toEqual([[1, ['A', 'B']], [2, ['C']], [null, ['D']]])
    expect(circleWords(['A', 'B'])).toBe('A → B → A')
    expect(BATCH_JOB_VIEWS.map((view) => en(JOB_VIEW_KEYS[view]))).toEqual(['All', 'To look at'])
  })

  const table = (jobs: Parameters<typeof JobTable>[0]['jobs'], over: Partial<Parameters<typeof JobTable>[0]> = {}) => render(createElement(JobTable, { jobs, chains: [jobChain()], onAskAgent: null, ...over }))
  const rows = (html: string) => [...html.matchAll(/<tr data-config-job="([^"]+)" data-config-job-place="(\d+)"( data-config-job-look="true")?/g)].map((m) => `${m[2]} ${m[1]}${m[3] ? '!' : ''}`)

  test('criterion 1: the jobs stand in the order they came in, with their waits', () => {
    const html = table([
      job('BILLOAD', { starts: ['22:00'], runs: '-' }),
      job('BILRATE', { place: 2, minutes: 100, waitsForJobs: [{ name: 'BILLOAD', known: true }, { name: 'ODDJOB', known: false }], waitsForFiles: ['PROD.RATES'], latestEnd: '02:00', lateBy: 65, ends: '03:05', owner: 'Billing', remarks: 'Call the desk', group: 'BIL', runs: 'BILRATE1' }),
      job('SELF', { place: 3, inCircle: true, ends: null, minutes: null }),
      job('ALONE', { place: 4, chain: null }),
    ])
    expect(rows(html)).toEqual(['1 BILLOAD', '2 BILRATE!', '3 SELF!', '4 ALONE'])
    for (const part of ['Chain 1: 25 jobs, from BILLOAD to BILDONE Longest way: BILLOAD, BILRATE, BILDONE, 2 h 25 min.', 'BILLOAD, ODDJOB (not in the plan)', 'Files: PROD.RATES', '1 h 40 min', '1 h 5 min too late', 'Waits for itself', 'Call the desk', 'Nothing', 'On their own'])
      expect(wordsOf(html)).toContain(part)
  })

  test('names of a file are text, and a job that waits for many names the first of them', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ name: `J${i}`, known: true }))
    const html = table([job('<img src=x>', { waitsForJobs: many })])
    expect(html).not.toContain('<img')
    expect(wordsOf(html)).toContain('J10, J11 and 18 more')
    expect(html).not.toContain('J12')
  })

  test('a chain whose durations are not all known says so, and the agent is offered only where it can be asked', () => {
    const chains = [jobChain({ longest: { jobs: ['A', 'B'], jobsTotal: 120, minutes: 30, unknown: 1 } }), jobChain({ number: 2, longest: { jobs: ['C', 'D'], jobsTotal: 2, minutes: null, unknown: 2 } })]
    const jobs = [job('A'), job('C', { chain: 2 }), job('Z', { chain: null })]
    const html = table(jobs, { chains })
    for (const part of ['Longest way: A, B, …, 30 min. 1 of them has no duration.', 'Longest way: C, D.']) expect(wordsOf(html)).toContain(part)
    expect(wordsOf(html)).not.toContain('Ask the agent')
    expect([...table(jobs, { chains, onAskAgent: noop }).matchAll(/aria-label="(Ask the agent[^"]*)"/g)].map((m) => m[1])).toEqual(['Ask the agent for its rules: chain 1', 'Ask the agent for its rules: chain 2'])
  })
})

describe('the page of a plan', () => {
  const about = (over: Partial<Parameters<typeof About>[0]> = {}) => render(createElement(About, { detail: detail({ table: jobTable(), rows: [], total: 0 }), checkPath: '/check', onImport: noop, onRemove: noop, ...over }))

  test('counts jobs, and offers another import only while plans can be imported', () => {
    expect(wordsOf(about())).toContain('Jobs 60')
    expect(textOf(about())).not.toMatch(/tells rows apart|What tells|Rows/)
    expect([textOf(about()).includes('Import again'), textOf(about({ plansOn: false })).includes('Import again')]).toEqual([true, false])
    expect(textOf(about({ plansOn: false, detail: detail() }))).toContain('Import again')
  })

  test('its imports speak of jobs', () => {
    const item = oneImport({ version: 2, takenOn: '2027-04-04', rows: 60, added: 1, changed: 1, gone: 1, changes: [{ what: 'changed', key: ['BILRATE'], cells: [{ column: 'after', was: 'BILLOAD', now: 'BILLOAD, BILSORT' }] }, { what: 'gone', key: ['OLDJOB'], cells: [] }] })
    const text = wordsOf(render(createElement(Imports, { imports: [item], kind: 'jobs' })))
    for (const part of ['Jobs added: 1. Changed: 1. Gone: 1.', 'after: was “BILLOAD”, is now “BILLOAD, BILSORT”', 'Gone: OLDJOB']) expect(text).toContain(part)
    expect(textOf(render(createElement(ImportedNotice, { result: { table: jobTable({ version: 2, takenOn: '2027-04-04' }), import: item, sourcesChanged: 0 } })))).toContain('Jobs added: 1.')
  })
})

describe('the plan beside the code', () => {
  const result = (answer: BatchJobsCode) => render(createElement(JobsCodeResult, { snapshot: { answer, problem: null, asking: false, starting: false }, onStart: noop, onAsk: noop }))
  const parts = (html: string) => [...html.matchAll(/data-config-jobs-part="([^"]+)"/g)].map((m) => m[1])
  const place = { file: 'jcl/night.jcl', line: 12, url: 'https://github.com/octo-org/shop/blob/c0ffee1/jcl/night.jcl#L12' }

  test('criterion 2: a wait that is missing names both jobs and the file they share', () => {
    const findings = BATCH_FILE_FINDINGS.map((what) => ({ what, job: 'BILPRT', other: 'BILRATE', files: ['PROD.BILLS', 'PROD.RATES'], filesTotal: 2 }))
    const html = result(jobsCode({ findings: [...findings, { ...findings[0]!, filesTotal: 24 }], findingsTotal: 5 }))
    expect(parts(html)).toEqual(['findings'])
    for (const part of [
      'Waits that do not fit the files (5)', 'BILPRT reads PROD.BILLS and PROD.RATES, which BILRATE writes, and nothing makes it wait.', 'BILPRT and BILRATE both change PROD.BILLS and PROD.RATES, and nothing says which one goes first.',
      'BILPRT reads PROD.BILLS and PROD.RATES and runs before BILRATE, which writes it.', 'BILPRT reads PROD.BILLS, PROD.RATES, …, which BILRATE writes', '1 more is not listed.',
    ]) expect(wordsOf(html)).toContain(part)
    expect(new Set(BATCH_FILE_FINDINGS.map((what) => FINDING_KEYS[what])).size).toBe(3)
  })

  test('criterion 4: jobs without a program, and programs and jobs without a plan, are listed with their places', () => {
    const html = result(
      jobsCode({
        notInCode: [{ job: 'GHOST', runs: 'GHOST' }, { job: 'LOST', runs: 'LOSTPGM' }], notInCodeTotal: 2, noProgram: [{ job: 'STKLOAD', program: 'STKPGM', ...place }], noProgramTotal: 1,
        notInPlan: [{ job: 'ODDJOB', programs: ['ODD1', 'ODD2'], ...place, url: null }, { job: 'EMPTY', programs: [], ...place }], notInPlanTotal: 2, unknownFiles: [{ job: 'BILLOAD', files: ['FROM.BANK'] }], unknownFilesTotal: 1,
      }),
    )
    expect(parts(html)).toEqual(['notInCode', 'noProgram', 'notInPlan', 'unknownFiles'])
    for (const part of ['Jobs that are not in the code (2)', 'LOST runs LOSTPGM', 'STKLOAD runs STKPGM', 'jcl/night.jcl:12', 'ODDJOB runs ODD1 and ODD2', 'BILLOAD waits for FROM.BANK']) expect(wordsOf(html)).toContain(part)
    expect(wordsOf(html)).not.toMatch(/GHOST runs|EMPTY runs|The plan and the code fit/)
  })

  test('a plan that fits says so, and one that was cut says that too', () => {
    expect(misfits(jobsCode())).toBe(0)
    expect(textOf(result(jobsCode()))).toContain('60 jobs of the plan were found in the code, 58 with their data files. The plan and the code fit.')
    expect(result(jobsCode())).not.toContain('data-config-jobs-cut')
    expect(textOf(result(jobsCode({ cut: true })))).toContain('Not everything was looked at')
  })

  test('without a graph it speaks of jobs, not of uses or tables', () => {
    const states: BatchJobsCode[] = [
      { state: 'asleep' }, { state: 'not_fetched' }, { state: 'starting' }, { state: 'building', current: 3, total: 9 }, { state: 'building', current: 0, total: 0 },
      ...CODE_USES_NO_GRAPH.map((reason) => ({ state: 'no_graph', reason }) as BatchJobsCode),
      ...(['start_failed', 'no_answer', 'timeout', 'old_version', 'too_many_repositories'] as const).map((reason) => ({ state: 'unavailable', reason }) as BatchJobsCode),
    ]
    for (const answer of states) {
      const text = textOf(result(answer))
      expect([answer, /\buses?\b|\btables?\b|\bflags?\b|specs\.|\{\{/.test(text)]).toEqual([answer, false])
      expect([answer, text]).toEqual([answer, expect.stringMatching(/[A-Z].*\./)])
    }
    expect(result({ state: 'asleep' })).toContain('data-uses-start')
  })

  test('the store asks for the jobs of one plan in one repository', async () => {
    const calls: unknown[] = []
    const client = { call: (id: string, args: unknown) => (calls.push([id, args]), Promise.resolve(jobsCode())) }
    const store = new JobCodeStore(client as never, { orgId: 'o', projectId: 'p', tableId: TABLE }, 'r')
    await store.ask()
    expect(calls).toEqual([['specs.configTables.jobsCode', { params: { orgId: 'o', projectId: 'p', tableId: TABLE }, query: { repository: 'r' } }]])
    expect(store.getSnapshot().answer).toMatchObject({ state: 'answered' })
    store.stop()
  })
})

describe('the map and the measurements', () => {
  const document = { id: TABLE, name: 'batch-jobs-night-batch', title: 'Batch jobs: Night batch' }

  test('says what became of the map', () => {
    expect(say(writtenWords({ document, created: true, suggestions: 0 }))).toBe('The map is written.')
    expect(say(writtenWords({ document, created: false, suggestions: 1 }))).toBe('1 suggestion waits in the map.')
    expect(say(writtenWords({ document, created: false, suggestions: 3 }))).toBe('3 suggestions wait in the map.')
  })

  test('is written with the code that it names already, not with the first repository', () => {
    const [first, second] = [{ id: 'a' }, { id: 'b' }]
    const of = (plan: Parameters<typeof mapRepository>[0], chosen: string | null = null) => mapRepository(plan, [first, second], chosen)
    expect(of({ document: null, documentCode: null })).toBe(first)
    expect(of({ document, documentCode: 'b' })).toBe(second)
    // a map of the plan alone stays one
    expect(of({ document, documentCode: null })).toBeNull()
    expect([of({ document, documentCode: 'b' }, 'a'), of({ document, documentCode: 'b' }, '')]).toEqual([first, null])
    // the page does not know that repository (yet)
    expect(mapRepository({ document, documentCode: 'gone' }, [], null)).toBeNull()
  })

  test('nothing new is no problem; an approved map and a silent repository are', () => {
    const answer = (reason: string) => mapRefusal(refused(409, 'conflict', { reason }))
    for (const reason of ['nothing_new', 'suggestions_open']) expect([reason, 'stands' in answer(reason)]).toEqual([reason, true])
    const problems = ['document_locked', 'document_changed', 'code_not_answered', 'changed_meanwhile'].map((reason) => {
      const one = answer(reason)
      return 'problem' in one ? say(one.problem) : reason
    })
    expect(problems.slice(0, 3)).toEqual(['The map is approved. Open it for editing again first.', 'Somebody is changing the map just now. Try again in a moment.', 'The code of this repository does not answer now. Try again later, or choose the plan alone.'])
    expect(problems[3]).toMatch(/^[A-Z].*\.$/)
    const long = mapRefusal(refused(422, 'limit_reached', { limit: 'document_bytes', max: 262_144 }))
    expect('problem' in long && say(long.problem)).toBe('The map of this plan is longer than a document can be. Import the chains as several plans.')
  })

  test('says how many times went to the measurements', () => {
    const base = { names: 64, left: 0, already: false, marked: 0 }
    expect([base, { ...base, names: 1 }, { ...base, left: 12 }, { ...base, already: true }].map((one) => say(measuredWords(one)))).toEqual([
      '64 times are in the measurements.', '1 time is in the measurements.', '64 times are in the measurements. 12 more did not fit in one import.', 'The measurements have these times already.',
    ])
  })
})
