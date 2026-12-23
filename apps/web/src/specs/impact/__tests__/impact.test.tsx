/**
 * IMP-1.2 in the web app: the Impact tab, what the Approve dialog and the approval history say of it, and the policy's
 * checkbox, rendered with `react-dom/server` and the real English strings. Marking, looking again and the keyboard run in
 * the browser (`e2e/specs/specs-impact.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { IMPACT_GROUPS, IMPACT_MISSING, IMPACT_WAYS, PlatformApiError, SpecImpact, type ImpactEntry, type ImpactGroupName, type ImpactMark, type ImpactReport, type ImpactStart, type ImpactTarget } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { approvalProblem } from '../../approvals/model'
import { ImpactApproveView } from '../ImpactApproveNotice'
import { ImpactView } from '../ImpactTab'
import { approvalOf, entryHref, entryWhat, GROUP_KEYS, howOf, impactProblem, isOpen, MISSING_KEYS, missingOf, openOf, sentenceOf, withChoice, withMarks, withName } from '../model'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = '2026-12-20T10:00:00.000Z'
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
/** Whether a string has words of its own, and is not just its key. */
const hasWords = (key: string) => en(key) !== key
const place = { orgSlug: 'acme', projectKey: 'PAY', spec: { id: id(1), slug: 'raise-salaries' } }
const noLook = () => Promise.resolve(true)

let keys = 0
const entry = (over: Partial<ImpactEntry> = {}): ImpactEntry => ({ key: (++keys).toString(16).padStart(32, '0'), name: 'RAISE', what: 'procedure', how: 'writes', steps: 1, through: null, in: 'PAYROLL', repository: 'acme/pay', file: 'db/payroll.pkb', line: 12, url: 'https://git.test/pay/payroll.pkb#L12', target: null, project: null, tested: null, from: [0], marks: [], ...over })
const mark = (over: Partial<ImpactMark> = {}): ImpactMark => ({ mark: 'looked_at', reason: null, byName: 'Dana Owner', at: AT, isMine: false, isChanged: false, ...over })
const target = (over: Partial<ImpactTarget> = {}): ImpactTarget => ({ kind: 'document', id: id(9), project: 'PAY', documentKind: 'feature', name: 'salaries', spec: null, number: null, ...over })
const START: ImpactStart = { origin: 'name', name: 'employees.salary', repository: 'acme/pay', rule: null, lines: null, state: 'found', things: [], column: null, direct: 2, total: 14, risk: 'high' }

type Groups = Partial<Record<ImpactGroupName, { entries: ImpactEntry[]; hidden?: number; total?: number }>>
function report(groups: Groups = {}, over: Partial<ImpactReport> = {}): ImpactReport {
  const all = Object.fromEntries(IMPACT_GROUPS.map((name) => {
    const { entries = [], hidden = 0, total = entries.length + hidden } = groups[name] ?? {}
    return [name, { entries, hidden, total }]
  })) as ImpactReport['groups']
  return {
    id: id(5), askedAt: AT, askedByName: 'Dana Owner', finishedAt: AT, names: [{ name: 'employees.salary' }], starts: [START],
    repositories: [{ fullName: 'acme/pay', commit: 'abcdef0123456789', builtAt: AT }],
    counts: { files: 14, modules: 3, routes: 2, jobs: 0, rules: 6, rulesWithoutTest: 2, specs: 0 }, groups: all, missing: [], open: openOf({ groups: all }), old: null, ...over,
  }
}
/** Checked by the wire's own schema. */
const impact = (over: Partial<SpecImpact> = {}): SpecImpact => SpecImpact.parse({ specId: id(1), report: null, looking: null, failedAt: null, approval: null, ...over })
const tab = (value: SpecImpact, mayEdit = true, asking = false) => render(<ImpactView impact={value} place={place} mayEdit={mayEdit} asking={asking} problem={null} onLook={noLook} onMark={() => async () => null} />)
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => textOf(m[1]!).trim())

describe('the sentence', () => {
  const counts = { files: 14, modules: 3, routes: 2, jobs: 0, rules: 6, rulesWithoutTest: 2, specs: 0 }
  test("is the story's, with its plurals", () => {
    const say = (over: Partial<typeof counts>) => sentenceOf({ ...counts, ...over }, t)
    expect(say({})).toBe('Touches 14 files in 3 modules, 2 routes and 6 rules. 2 of these rules have no test.')
    expect(say({ files: 1, modules: 1, routes: 0, rules: 1, rulesWithoutTest: 1 })).toBe('Touches 1 file in 1 module and 1 rule. This rule has no test.')
    expect(say({ rules: 3, rulesWithoutTest: 1, jobs: 1, specs: 2 })).toBe('Touches 14 files in 3 modules, 2 routes, 1 job, 3 rules and 2 other open specs. 1 of these rules has no test.')
    expect(say({ files: 0, routes: 0, rules: 0, rulesWithoutTest: 0 })).toBe('Touches nothing that Nexgile knows of.')
    // one who may not read tests is told nothing about them
    expect(sentenceOf({ ...counts, rulesWithoutTest: null }, t)).not.toContain('test')
  })

  test('is the same on the tab and in the Approve dialog, and says when code could not be looked at', () => {
    const value = impact({ report: report({ rules: { entries: [entry()] } }, { missing: [{ reason: 'asleep', repository: 'acme/pay' }] }) })
    const of = (html: string) => textOf(/<p[^>]*data-impact-sentence="[^"]*"[^>]*>.*?<\/p>/s.exec(html)![0])
    const dialog = render(<ImpactApproveView impact={value} phase="design" required={false} href="/x" />)
    expect(of(tab(value))).toContain('Touches 14 files in 3 modules, 2 routes and 6 rules. 2 of these rules have no test. Not all of the code could be looked at.')
    expect(of(dialog)).toBe(of(tab(value)))
  })
})

describe('the tab', () => {
  test('before the first report: people who edit can have it looked at, and everybody reads how to add starting points', () => {
    const html = tab(impact())
    expect(textOf(html)).toContain('Nobody has looked at what this spec touches yet')
    expect(buttons(html)).toEqual(['Look at what it touches', 'Add and look'])
    for (const how of ['Add the name of a table, a column or a routine below.', 'under Modules and Files', 'under Rule changes']) expect(textOf(html)).toContain(how)
    const reader = tab(impact(), false)
    expect(buttons(reader)).toEqual([])
    expect(textOf(reader)).toContain('Somebody who may edit the spec can have it looked at.')
  })

  test('a spec without links to code says how to add starting points', () => {
    const value = impact({ report: report({}, { starts: [], names: [], counts: { files: 0, modules: 0, routes: 0, jobs: 0, rules: 0, rulesWithoutTest: 0, specs: 0 } }) })
    expect(tab(value)).toContain('data-impact-how-to-start')
    expect(textOf(tab(value))).not.toContain('Touches nothing')
    expect(textOf(tab(value, false))).toContain('Somebody who may edit the spec adds the name of a table')
  })

  test('an entry says what it is, how it was found and where; names are never read as markup', () => {
    const name = '<img src=x> {{name}} שלום 👩🏽‍🚀'
    const html = tab(impact({ report: report({ code: { entries: [entry({ name, steps: 2, through: 'PAYROLL.POST' })] }, rules: { entries: [entry({ name: 'Paid within 5 days', what: 'REQ-PAY-001', how: 'evidence', in: 'Salaries', file: null, line: null, url: null, tested: false, target: target(), project: { key: 'HRD', name: 'HR desk' } })] } }) }))
    expect(html).not.toContain('<img')
    const text = textOf(html)
    for (const words of [name, 'procedure', 'in PAYROLL', 'Changes something that uses it: employees.salary', '2 steps away', 'through PAYROLL.POST', 'db/payroll.pkb:12', 'Paid within 5 days', 'REQ-PAY-001', 'The rule rests on code that is touched', 'HR desk', 'No test']) expect(text).toContain(words)
    expect(html).toContain('href="/o/acme/specs/PAY/features/salaries"')
  })

  test('marks say who and when, one\'s own is pressed, and one about what the entry was does not count', () => {
    const entries = [entry({ marks: [mark({ isMine: true, byName: 'Me' }), mark({ mark: 'not_affected', reason: 'Prints\nonly', byName: null })] }), entry({ marks: [mark({ isMine: true, isChanged: true })] })]
    const html = tab(impact({ report: report({ code: { entries } }) }))
    const text = textOf(html)
    expect(text).toMatch(/You looked at it, .*2026/)
    expect(text).toMatch(/Someone: not affected, .*2026.*\. Prints only/)
    expect(text).toContain('The entry changed since')
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(text).toContain('1 entry is open')
    expect(entries.map(isOpen)).toEqual([false, true])
  })

  test('people who only read see the marks and have nothing to press; neither has the report of an approval', () => {
    const groups = { code: { entries: [entry({ marks: [mark()] }), entry(), entry()] } }
    const reader = tab(impact({ report: report(groups, { old: { why: ['design'], files: 0, commits: 0 }, missing: [{ reason: 'asleep', repository: 'acme/pay' }] }) }), false)
    expect(textOf(reader)).toContain('Dana Owner looked at it')
    expect(buttons(reader)).toEqual([])
    const kept = tab(impact({ report: report(groups), approval: { id: id(7), phase: 'design', at: AT, byName: 'Olga Owner', open: 2 } }), false)
    expect(textOf(kept)).toMatch(/as it was when Olga Owner approved design\.md on .*2026.*2 entries were open then/)
    expect(kept).toContain('href="/o/acme/specs/PAY/s/raise-salaries/impact"')
  })

  test('a group lists 50 at first, says how many one cannot open, and how many are not listed', () => {
    const entries = Array.from({ length: 120 }, (_, i) => entry({ name: `Rule ${i}`, file: null, line: null, url: null, how: 'evidence' }))
    const html = tab(impact({ report: report({ rules: { entries, hidden: 2, total: 130 } }) }))
    expect(html.match(/data-impact-entry=/g)).toHaveLength(50)
    expect(buttons(html)).toEqual(expect.arrayContaining(['Show 50 more of 70', 'Mark 50 as looked at']))
    expect(textOf(html)).toContain('2 more you cannot open')
    expect(html).not.toContain('data-impact-cut')
    const short = tab(impact({ report: report({ rules: { entries: entries.slice(0, 3), hidden: 2, total: 13 } }) }))
    expect(short).toContain('data-impact-cut="8"')
    expect(textOf(tab(impact({ report: report({ specs: { entries: [], hidden: 2 } }) })))).toContain('2 more you cannot open')
  })

  test('says why a report is old, what is missing, and offers what can be done about it', () => {
    const value = (over: Partial<ImpactReport>) => impact({ report: report({ code: { entries: [entry()] } }, over) })
    const old = tab(value({ old: { why: ['files', 'commits'], files: 1, commits: 60 } }))
    expect(textOf(old)).toContain('This report is old. 1 file that it touches was changed since. 60 commits came since.')
    expect(buttons(old)).toContain('Look again')
    const asleep = tab(value({ missing: [{ reason: 'asleep', repository: 'acme/pay' }, { reason: 'asleep', repository: 'acme/hr' }, { reason: 'too_large', repository: 'acme/big' }] }))
    expect(textOf(asleep)).toContain("acme/pay, acme/hr : The agent's machine is asleep")
    expect(textOf(asleep)).toContain('acme/big : This repository has no code graph, because it is too large for one.')
    expect(buttons(asleep)).toContain('Start the agent and look again')
    expect(buttons(tab(value({ missing: [{ reason: 'too_large', repository: 'acme/big' }] })))).not.toContain('Start the agent and look again')
  })

  test('while it is worked out it says so and nothing can be asked twice; a failed look keeps the report before it', () => {
    const looking = { askedAt: AT, askedByName: 'Dana Owner', state: 'queued' as const, wake: false }
    const html = tab(impact({ looking }))
    expect(textOf(html)).toContain('Dana Owner is having it looked at.')
    expect(buttons(html)).toEqual([])
    expect(textOf(tab(impact({ looking: { ...looking, state: 'waiting', wake: true } })))).toContain('Waiting for the agent')
    const again = tab(impact({ report: report({ code: { entries: [entry()] } }), looking }))
    expect(/<button[^>]*data-impact-name-add[^>]*>/.exec(again)![0]).toContain('disabled')
    expect(again).not.toContain('data-impact-look=')
    const failed = tab(impact({ report: report({ code: { entries: [entry()] } }), failedAt: AT }))
    expect(textOf(failed)).toContain('The last look failed. Below is the report from before it.')
    expect(buttons(failed).filter((b) => b === 'Look again')).toHaveLength(1)
  })

  test('several things of a name wait for a choice, which only people who edit make', () => {
    const thing = (n: number) => ({ match: `m${n}`, name: 'PAY', what: 'procedure', file: `db/${n}.pkb`, line: n, url: null, in: 'PAYROLL' })
    const value = impact({ report: report({}, { names: [{ name: 'PAY' }], starts: [{ ...START, name: 'PAY', state: 'choose', things: [thing(1), thing(2)] }] }) })
    expect(textOf(tab(value))).toContain('Which PAY do you mean?')
    expect(buttons(tab(value)).filter((b) => b === 'This one')).toHaveLength(2)
    expect(buttons(tab(value, false))).toEqual([])
  })
})

describe('the Approve dialog', () => {
  const dialog = (value: SpecImpact, required: boolean, phase: 'requirements' | 'design' = 'design') => render(<ImpactApproveView impact={value} phase={phase} required={required} href="/o/acme/specs/PAY/s/raise-salaries/impact" />)
  test('says how many entries are open, that the report is old, and only with the policy that it stops the design', () => {
    const value = impact({ report: report({ code: { entries: [entry(), entry({ marks: [mark()] }), entry()] } }, { old: { why: ['commits'], files: 0, commits: 51 } }) })
    const text = textOf(dialog(value, false))
    expect(text).toContain('Nobody has looked at 2 entries yet.')
    expect(text).toContain('This report is old. 51 commits came since.')
    expect(dialog(value, false)).not.toContain('data-approve-impact-blocks')
    expect(textOf(dialog(value, true))).toContain('Look at every entry before approving.')
    expect(dialog(value, true, 'requirements')).not.toContain('data-approve-impact-blocks')
    // an old report whose entries were all looked at does not stop it
    const done = impact({ report: report({ code: { entries: [entry({ marks: [mark()] })] } }, { old: { why: ['commits'], files: 0, commits: 51 } }) })
    expect(dialog(done, true)).not.toContain('data-approve-impact-blocks')
  })

  test('without a report it says so for the design alone', () => {
    expect(textOf(dialog(impact(), true))).toContain('It has to be looked at before the design can be approved.')
    expect(dialog(impact(), false)).toContain('Go to Impact')
    expect(dialog(impact(), true, 'requirements')).toBe('')
  })

  test('a refusal says what is open, or that nobody had it looked at', () => {
    const refused = (details: Record<string, unknown>) => approvalProblem(new PlatformApiError({ status: 409, code: 'impact_not_looked_at', message: 'x', requestId: 'r', details }))
    expect(refused({ count: 3 })).toEqual({ key: 'specs.approvals.errors.impact', values: { count: 3 } })
    expect(refused({ reason: 'no_report' })).toEqual({ key: 'specs.approvals.errors.impactNone' })
  })
})

describe('the words and the way to an entry', () => {
  test('every group, every way and everything that can be missing has words', () => {
    for (const name of IMPACT_GROUPS) expect(hasWords(GROUP_KEYS[name])).toBe(true)
    for (const reason of IMPACT_MISSING) expect(hasWords(MISSING_KEYS[reason])).toBe(true)
    for (const how of IMPACT_WAYS) for (const steps of [0, 1, 3]) expect(howOf({ how, steps, from: [0, 0, 7] }, [START], t).length).toBeGreaterThan(5)
    expect(howOf({ how: 'reads', steps: 1, from: [0, 1, 2, 3] }, ['a', 'b', 'c', 'd'].map((name) => ({ name })), t)).toBe('Reads it: a, b, c, …')
    expect(entryWhat('code', 'procedure', t)).toBe('procedure')
    expect(entryWhat('designs', 'system_design', t)).toBe('system design')
    expect(entryWhat('designs', 'constructor', t)).toBe('')
    expect(missingOf([{ reason: 'newer', repository: 'a/b' }]).isPartly).toBe(false)
  })

  test('a document, a spec, an item, a test case and a project open on their own page', () => {
    const at = (over: Partial<ImpactTarget>) => entryHref(target(over), 'acme')
    expect(entryHref(null, 'acme')).toBeNull()
    expect(at({ documentKind: 'system_design', name: 'architecture' })).toBe('/o/acme/specs/PAY/design/architecture')
    expect(at({ documentKind: 'design', name: null, spec: 'raise' })).toBe('/o/acme/specs/PAY/s/raise/design')
    expect(at({ documentKind: 'contract', name: 'pay.yaml', spec: 'raise' })).toBe(`/o/acme/specs/PAY/s/raise/contract/${id(9)}`)
    expect(at({ kind: 'spec', documentKind: null, name: null, spec: 'raise' })).toBe('/o/acme/specs/PAY/s/raise')
    expect(at({ kind: 'work_item', documentKind: null, name: null, spec: 'raise', number: 12 })).toBe('/o/acme/specs/PAY/items/PAY-12')
    expect(at({ kind: 'test_case', documentKind: null, name: null, number: 3 })).toBe('/o/acme/specs/PAY/tests/cases/3')
    expect(at({ kind: 'project', project: 'HRD' })).toBe('/o/acme/specs/HRD')
  })

  test('the address names an approval by its id only', () => {
    expect(approvalOf(`?approval=${id(7)}`)).toBe(id(7))
    for (const search of ['', '?approval=', '?approval=../../x', '?thread=1']) expect(approvalOf(search)).toBeNull()
  })
})

describe('what a mark and a name make', () => {
  test('an answer changes the marks of its entries and the number that are open; one about another report changes nothing', () => {
    const [a, b] = [entry(), entry()]
    const now = report({ code: { entries: [a] }, rules: { entries: [b] } })
    const answer = { reportId: now.id, entries: [{ key: b.key, marks: [mark({ isMine: true })] }], open: 1 }
    const next = withMarks(now, answer)
    expect([next.open, next.groups.code.entries[0]!.marks.length, next.groups.rules.entries[0]!.marks.length]).toEqual([1, 0, 1])
    expect(withMarks(now, { ...answer, reportId: id(99) })).toBe(now)
  })

  test('a name is added once; a choice goes to the name that has none', () => {
    expect(withName([{ name: 'PAY' }], { name: 'PAY' })).toBeNull()
    expect(withName([{ name: 'PAY', match: 'm1' }], { name: 'PAY' })).toEqual([{ name: 'PAY', match: 'm1' }, { name: 'PAY' }])
    expect(withChoice([{ name: 'PAY' }, { name: 'RUN' }], 'PAY', 'm2')).toEqual([{ name: 'PAY', match: 'm2' }, { name: 'RUN' }])
  })

  test('a mark on a report that is not the newest, or on what is gone, has the page read again', () => {
    const problem = (status: number, code: string, details?: Record<string, unknown>) => impactProblem(new PlatformApiError({ status, code, message: 'x', requestId: 'r', ...(details ? { details } : {}) } as never))
    expect(problem(409, 'conflict', { reason: 'newer_report' })).toMatchObject({ key: 'specs.impact.errors.newer', stale: true })
    expect(problem(404, 'not_found')).toMatchObject({ stale: true })
    expect(problem(403, 'feature_disabled').key).toBe('specs.impact.errors.off')
    expect(problem(503, 'unavailable').stale).toBeUndefined()
  })
})
