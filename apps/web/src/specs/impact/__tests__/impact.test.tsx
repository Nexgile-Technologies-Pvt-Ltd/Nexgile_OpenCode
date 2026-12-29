/**
 * IMP-1.2 in the web app: the Impact tab with IMP-2's rules without a test, what the Approve dialog and the approval
 * history say of it, and the policy's checkbox, rendered with `react-dom/server` and the real English strings. Marking, looking again and the keyboard run in
 * the browser (`e2e/specs/specs-impact.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { IMPACT_GROUPS, IMPACT_MISSING, IMPACT_WAYS, PlatformApiError, SpecImpact, type ImpactEntry, type ImpactGroupName, type ImpactHold, type ImpactMark, type ImpactReport, type ImpactStart, type ImpactTarget } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { approvalProblem } from '../../approvals/model'
import { ImpactApproveView } from '../ImpactApproveNotice'
import { ImpactView } from '../ImpactTab'
import { ImpactHolds } from '../ImpactHolds'
import { approvalOf, chosenAtFirst, entryHref, entryWhat, GROUP_KEYS, howOf, impactProblem, isOpen, MISSING_KEYS, missingOf, openOf, rulesOfHolds, sentenceOf, valuesOfRule, withChoice, withHolds, withMarks, withName } from '../model'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = '2026-12-20T10:00:00.000Z'
const t = (key: string, values?: Record<string, unknown>) => en(key, values)
/** Whether a string has words of its own, and is not just its key. */
const hasWords = (key: string) => en(key) !== key
const place = { orgSlug: 'acme', projectKey: 'PAY', spec: { id: id(1), slug: 'raise-salaries' } }
const noLook = () => Promise.resolve(true)
const noHold = async () => ({ problem: { key: 'x' } })

let keys = 0
const entry = (over: Partial<ImpactEntry> = {}): ImpactEntry => ({ key: (++keys).toString(16).padStart(32, '0'), name: 'RAISE', what: 'procedure', how: 'writes', steps: 1, through: null, in: 'PAYROLL', repository: 'acme/pay', file: 'db/payroll.pkb', line: 12, url: 'https://git.test/pay/payroll.pkb#L12', target: null, project: null, tested: null, testsInCode: null, hold: null, from: [0], marks: [], ...over })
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
    counts: { files: 14, modules: 3, routes: 2, jobs: 0, rules: 6, rulesWithoutTest: 2, rulesTestUnknown: 0, specs: 0 }, groups: all, missing: [], open: openOf({ groups: all }), old: null, ...over,
  }
}
/** Checked by the wire's own schema. */
const impact = (over: Partial<SpecImpact> = {}): SpecImpact => SpecImpact.parse({ specId: id(1), report: null, looking: null, failedAt: null, approval: null, ...over })
const tab = (value: SpecImpact, mayEdit = true, asking = false) => render(<ImpactView impact={value} place={place} mayEdit={mayEdit} asking={asking} problem={null} onLook={noLook} onMark={() => async () => null} onHold={mayEdit ? () => noHold : null} byHandOn />)
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => textOf(m[1]!).trim())

describe('the sentence', () => {
  const counts = { files: 14, modules: 3, routes: 2, jobs: 0, rules: 6, rulesWithoutTest: 2, rulesTestUnknown: 0, specs: 0 }
  test("is the story's, with its plurals", () => {
    const say = (over: Partial<typeof counts>) => sentenceOf({ ...counts, ...over }, t)
    expect(say({})).toBe('Touches 14 files in 3 modules, 2 routes and 6 rules. No test was found for 2 of these rules.')
    expect(say({ files: 1, modules: 1, routes: 0, rules: 1, rulesWithoutTest: 1 })).toBe('Touches 1 file in 1 module and 1 rule. No test was found for this rule.')
    expect(say({ rules: 3, rulesWithoutTest: 1, jobs: 1, specs: 2 })).toBe('Touches 14 files in 3 modules, 2 routes, 1 job, 3 rules and 2 other open specs. No test was found for 1 of these rules.')
    expect(say({ files: 0, routes: 0, rules: 0, rulesWithoutTest: 0 })).toBe('Touches nothing that Nexgile knows of.')
    // one who may not read tests is told nothing about them
    expect(sentenceOf({ ...counts, rulesWithoutTest: null, rulesTestUnknown: null }, t)).not.toContain('test')
  })

  test('IMP-2: says of how many rules nobody knows whether they have a test, and does not count them as without', () => {
    const say = (over: Partial<typeof counts>) => sentenceOf({ ...counts, files: 0, routes: 0, ...over }, t)
    expect(say({ rulesWithoutTest: 0, rulesTestUnknown: 2 })).toBe('Touches 6 rules. It is not known whether 2 of these rules have a test.')
    expect(say({ rulesWithoutTest: 3, rulesTestUnknown: 1 })).toBe('Touches 6 rules. No test was found for 3 of these rules. It is not known whether 1 of these rules has a test.')
    expect(say({ rules: 1, rulesWithoutTest: 0, rulesTestUnknown: 1 })).toBe('Touches 1 rule. It is not known whether this rule has a test.')
  })

  test('is the same on the tab and in the Approve dialog, and says when code could not be looked at', () => {
    const value = impact({ report: report({ rules: { entries: [entry()] } }, { missing: [{ reason: 'asleep', repository: 'acme/pay' }] }) })
    const of = (html: string) => textOf(/<p[^>]*data-impact-sentence="[^"]*"[^>]*>.*?<\/p>/s.exec(html)![0])
    const dialog = render(<ImpactApproveView impact={value} phase="design" required={false} href="/x" />)
    expect(of(tab(value))).toContain('Touches 14 files in 3 modules, 2 routes and 6 rules. No test was found for 2 of these rules. Not all of the code could be looked at.')
    expect(of(dialog)).toBe(of(tab(value)))
  })
})

describe('what looks wrong and somebody may rely on (IMP-7)', () => {
  const oddity = (over: Partial<ImpactEntry> = {}) => entry({ name: 'The order export has the customer number after the total.', what: 'keep', how: 'same_file', in: '40 customers read it by position.', file: 'src/export/orders.ts', line: 2, target: target({ kind: 'open_point', documentKind: null, name: null, number: 12 }), ...over })
  const value = impact({ report: report({ routes: { entries: [entry()] }, rules: { entries: [entry()] }, oddities: { entries: [oddity(), oddity({ what: 'fix', how: 'evidence', in: null }), oddity({ what: '', how: 'changes', file: null, line: null, repository: null, url: null })] } }) })

  test('is the first group, whatever else is touched, and says why it is there', () => {
    const html = tab(value)
    expect([...html.matchAll(/data-impact-group="([a-z_]+)"/g)].map((m) => m[1])).toEqual(['oddities', 'routes', 'rules'])
    expect(textOf(html)).toContain('Looks wrong, and somebody may rely on it (3)')
    expect(textOf(html)).toContain('Read these first')
  })

  test('each says whether it stays, who relies on it and how it was found, and opens its page', () => {
    const text = textOf(tab(value))
    for (const words of ['Kept on purpose', 'To be fixed', 'Not decided yet', 'Who relies on it : 40 customers read it by position.', 'It is in a file that is touched', 'It is in code that is touched', 'This spec changes the rule', 'src/export/orders.ts:2']) expect(text).toContain(words)
    // it is in the code itself: no rule rests on it, and nobody is "in" anything
    for (const not of ['The rule rests on', 'in 40 customers']) expect(text).not.toContain(not)
    expect(tab(value)).toContain('href="/o/acme/specs/PAY/open-points/OP-12"')
    expect(tab(value).match(/data-impact-relied-on/g)).toHaveLength(2)
  })

  test('is marked as any entry, and not where nobody may', () => {
    expect(tab(value)).toContain('data-impact-mark-all')
    expect(tab(value, false)).not.toContain('data-impact-mark-all')
    // a rule of a document keeps its words
    expect(howOf(entry({ how: 'evidence' }), [], t, 'rules')).toBe('The rule rests on code that is touched')
  })
})

describe('the tab', () => {
  test('a constant of an enumeration is no column of a table', () => {
    const start = (what: string, name: string): ImpactStart => ({ ...START, things: [{ match: 'src/Kind.java:3', name, what, file: 'src/Kind.java', line: 3, in: null, url: null }], column: { name: 'REFUND', without: 2 } } as ImpactStart)
    const words = (one: ImpactStart) => textOf(tab(impact({ report: report({}, { starts: [one] }) })))
    expect(words(start('enum', 'Kind'))).toContain('2 more pieces of code use Kind without the word REFUND.')
    expect(words(start('enum', 'Kind'))).not.toContain('SELECT')
    expect(words(start('table', 'kinds'))).toContain('2 more pieces of code use the table without the word REFUND. They may still touch the column')
  })

  test('before the first report: people who edit can have it looked at, and everybody reads how to add starting points', () => {
    const html = tab(impact())
    expect(textOf(html)).toContain('Nobody has looked at what this spec touches yet')
    expect(buttons(html)).toEqual(['Look at what it touches', 'Add and look'])
    for (const how of ['Add the name of a table, a column or a routine below.', 'under Modules and Files', 'under Rule changes']) expect(textOf(html)).toContain(how)
    // rules can be linked and files named already: whether there is a starting point is known after the first look
    expect(textOf(html)).toContain('The look starts from the code that this spec names.')
    expect(textOf(html)).not.toContain('has no starting point')
    const reader = tab(impact(), false)
    expect(buttons(reader)).toEqual([])
    expect(textOf(reader)).toContain('Somebody who may edit the spec can have it looked at.')
  })

  test('a spec without links to code says how to add starting points', () => {
    const value = impact({ report: report({}, { starts: [], names: [], counts: { files: 0, modules: 0, routes: 0, jobs: 0, rules: 0, rulesWithoutTest: 0, rulesTestUnknown: 0, specs: 0 } }) })
    expect(tab(value)).toContain('data-impact-how-to-start')
    expect(textOf(tab(value))).toContain('This spec has no starting point in the code yet.')
    expect(textOf(tab(value))).not.toContain('Touches nothing')
    expect(textOf(tab(value, false))).toContain('Somebody who may edit the spec adds the name of a table')
  })

  test('a start says how many use it, one or many, whatever the number in all', () => {
    const says = (direct: number, total: number) => textOf(tab(impact({ report: report({}, { starts: [{ ...START, direct, total }] }) })))
    expect(says(1, 3)).toContain('1 uses it directly, 3 in all.')
    expect(says(0, 1)).toContain('0 use it directly, 1 in all.')
    expect(says(2, 14)).toContain('2 use it directly, 14 in all.')
  })

  test('an entry says what it is, how it was found and where; names are never read as markup', () => {
    const name = '<img src=x> {{name}} שלום 👩🏽‍🚀'
    const html = tab(impact({ report: report({ code: { entries: [entry({ name, steps: 2, through: 'PAYROLL.POST' })] }, rules: { entries: [entry({ name: 'Paid within 5 days', what: 'REQ-PAY-001', how: 'evidence', in: 'Salaries', file: null, line: null, url: null, tested: false, target: target(), project: { key: 'HRD', name: 'HR desk' } })] } }) }))
    expect(html).not.toContain('<img')
    const text = textOf(html)
    for (const words of [name, 'procedure', 'in PAYROLL', 'Changes something that uses it: employees.salary', '2 steps away', 'through PAYROLL.POST', 'db/payroll.pkb:12', 'Paid within 5 days', 'REQ-PAY-001', 'The rule rests on code that is touched', 'HR desk', 'No test']) expect(text).toContain(words)
    expect(html).toContain('href="/o/acme/specs/PAY/features/salaries"')
  })

  test('with code of several repositories each file is named with its own, since two may have the same path', () => {
    const of = (names: string[]) => tab(impact({ report: report({ code: { entries: [entry({ repository: 'acme/pay' })] } }, { repositories: names.map((fullName) => ({ fullName, commit: 'abcdef0123456789', builtAt: AT })) }) }))
    const repository = (html: string) => /data-impact-repository=""[^>]*>([^<]*)</.exec(html)?.[1]
    expect(repository(of(['acme/pay', 'acme/pay-old']))).toBe('in acme/pay')
    expect(repository(of(['acme/pay']))).toBeUndefined()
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
    expect(textOf(asleep)).toContain('acme/big : This repository has no code graph, because it is too large for the agent\'s machine.')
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

test('lines of a rule that no other code can use, such as settings, are not called a name that is misspelt', () => {
  const at = (over: object) => textOf(tab(impact({ report: report({}, { starts: [{ ...START, state: 'not_found', things: [], ...over }] }) })))
  const ofRule = at({ origin: 'rule', name: 'src/cart/appsettings.json', lines: { from: 10, to: 13 } })
  expect(ofRule).toContain('Nothing at these lines can be used by other code')
  expect(ofRule).not.toContain('Check the spelling')
  expect(at({ origin: 'name' })).toContain('The code has nothing of this name. Check the spelling.')
  // a design links a page or a setting that is there: the index has none of these
  expect(at({ origin: 'file', name: 'web/static/orders.html' })).toContain('it is not there yet, or it is of a kind that the index does not read')
})

test('a name that the repositories that answered do not have was looked at, although another one is missing', () => {
  const at = (repositories: ImpactReport['repositories'], over: object = {}) => textOf(tab(impact({ report: report({}, { repositories, starts: [{ ...START, origin: 'name', repository: null, state: 'not_asked', things: [], ...over }] }) })))
  const looked = report().repositories
  expect(looked).not.toEqual([])
  expect(at(looked)).toContain('Not found in the code that was looked at.')
  expect(at([])).toContain('Not looked at. The reason is under')
  // the file of a rule stands in one repository, and that one is missing
  expect(at(looked, { origin: 'rule', repository: 'acme/pay' })).toContain('Not looked at. The reason is under')
})

describe('IMP-2: rules without a test', () => {
  const rule = (over: Partial<ImpactEntry> = {}) => entry({ name: 'An order of 100.00 EUR or more gets 5 percent off.', what: 'REQ-SHOP-003', how: 'changes', in: 'Orders', file: null, line: null, url: null, tested: false, target: target(), ...over })
  const held = (over: Partial<ImpactHold> = {}): ImpactHold => ({ item: 'PAY-12', status: 'ready', testCase: null, tests: [], ...over })
  const section = (entries: ImpactEntry[], over: { may?: boolean; byHandOn?: boolean; counts?: Partial<ImpactReport['counts']> } = {}) => {
    const value = report({ rules: { entries } })
    return render(<ImpactHolds report={{ ...value, counts: { ...value.counts, ...over.counts } }} orgSlug="acme" onHold={over.may === false ? null : noHold} byHandOn={over.byHandOn ?? true} />)
  }
  const checked = (html: string, what: string) => [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]).filter((i) => i.includes(what)).map((i) => /\schecked(=|\s|\/|>)/.test(i))

  test('lists them with the values on both sides of each limit; those known to have none are chosen, and can be held by hand', () => {
    const html = section([rule(), rule({ name: 'Old orders are kept.', what: '', how: 'evidence', tested: null })])
    const text = textOf(html)
    for (const words of ['Rules that may have no test (2)', 'REQ-SHOP-003 An order of 100.00 EUR or more', 'Values to test: 99.99, 100.00 and 100.01', 'This spec changes the rule', 'in Orders', 'The rule rests on code that is touched', 'Not known whether it has a test', '1 of 2 chosen']) expect(text).toContain(words)
    expect(text.match(/Not known whether/g)).toHaveLength(1)
    expect(checked(html, 'data-impact-rule-choose')).toEqual([true, false])
    // only what is chosen asks how it is to be held
    expect(checked(html, 'data-impact-rule-by-hand')).toEqual([false])
    expect(html).toContain('aria-label="By hand: REQ-SHOP-003"')
    expect(buttons(html)).toEqual(["Hold today's behaviour", 'Choose all'])
    expect(section([rule()], { byHandOn: false })).not.toContain('By hand')
  })

  test('the heading says that a rule has no test only when that is known of each; a sleeping machine knows it of none', () => {
    const [none, unknown] = [rule(), rule({ tested: null, name: 'Old orders are kept.' })]
    const words = (entries: ImpactEntry[], may = true) => textOf(section(entries, { may }))
    const how = "Hold today's behaviour makes work items that write such tests first."
    for (const [entries, title, intro] of [
      [[none, rule({ name: 'Two' })], 'Rules without a test (2)', 'No test was found that reaches the code of these rules, so it may go unseen'],
      [[none, unknown], 'Rules that may have no test (2)', 'No test was found that reaches the code of these rules, or it is not known whether there is one. It may go unseen'],
      [[unknown], 'Rules that may have no test (1)', 'It is not known whether a test reaches the code of these rules, so it may go unseen'],
    ] as Array<[ImpactEntry[], string, string]>) {
      expect(words(entries)).toContain(title)
      expect(words(entries)).toContain(intro)
      expect(words(entries)).toContain(how)
      // who may not make work items is not told what a button that is not there does
      expect([words(entries, false).includes(intro), words(entries, false).includes(how)]).toEqual([true, false])
    }
  })

  test('a rule with a test is not listed; without any the section is not there', () => {
    expect(section([rule({ tested: true }), entry({ tested: true })])).toBe('')
    expect(textOf(section([rule({ tested: true, name: 'Tested' }), rule()]))).not.toContain('Tested')
  })

  test('one who may not read tests is told nothing about them, and one who may not make items has nothing to press', () => {
    expect(section([rule({ tested: null })], { counts: { rulesWithoutTest: null, rulesTestUnknown: null } })).toBe('')
    const reader = section([rule()], { may: false })
    expect(textOf(reader)).toContain('Values to test')
    expect([buttons(reader), reader.includes('<input')]).toEqual([[], false])
  })

  test('a rule of another project is listed, and held only there', () => {
    const other = rule({ project: { key: 'HRD', name: 'HR <desk>' } })
    const html = section([other])
    expect(textOf(html)).toContain('A rule of HR <desk>. It can be held only there.')
    expect([buttons(html), html.includes('<input')]).toEqual([[], false])
    expect(chosenAtFirst(report({ rules: { entries: [other, rule({ tested: null })] } })).size).toBe(0)
    // nobody knows it of one of another project: that is not said here
    expect(section([{ ...other, tested: null }])).toBe('')
  })

  test('held ones name their item, their tests, and whether these have to change or to stay', () => {
    const changed = rule({ hold: held({ tests: ['src/checkout/discount.test.ts'], status: 'done' }) })
    const neighbour = rule({ how: 'evidence', what: 'REQ-SHOP-004', tested: true, hold: held({ tests: ['a.test.ts', 'b.test.ts'] }) })
    const byHand = rule({ how: 'evidence', what: 'REQ-SHOP-005', hold: held({ testCase: 7, item: 'PAY-13' }) })
    const html = section([changed, neighbour, byHand])
    const text = textOf(html)
    expect(html).not.toContain('data-impact-without-test')
    expect(text).toContain('Rules held as they are today (3)')
    expect(text).toContain('This spec changes the rule, so this test has to change with it: src/checkout/discount.test.ts')
    expect(text).toContain('This spec does not change the rule, so these tests have to stay as they are: a.test.ts, b.test.ts')
    expect(text).toContain('This spec does not change the rule, so its tests have to stay as they are.')
    for (const href of ['/o/acme/specs/PAY/items/PAY-12', '/o/acme/specs/PAY/tests/cases/7']) expect(html).toContain(`href="${href}"`)
    expect(html.match(/data-impact-held-changes/g)).toHaveLength(1)
  })

  test('a finished item that has no test named after the rule says so, and does not claim that its tests have to stay', () => {
    const none = rule({ how: 'evidence', what: 'REQ-SHOP-006', hold: held({ status: 'done' }) })
    const open = rule({ how: 'evidence', what: 'REQ-SHOP-007', hold: held({ status: 'ready' }) })
    const byHand = rule({ how: 'evidence', what: 'REQ-SHOP-008', hold: held({ status: 'done', testCase: 7 }) })
    const html = section([none, open, byHand])
    expect(html.match(/data-impact-held-missing/g)).toHaveLength(1)
    expect(textOf(html).match(/none of its tests names this rule/g)).toHaveLength(1)
    expect(textOf(html).match(/its tests have to stay as they are/g)).toHaveLength(2)
  })

  test('is on the tab of the newest report, and not in the report of an approval', () => {
    const value = (over: Partial<SpecImpact> = {}) => impact({ report: report({ rules: { entries: [rule()] } }), ...over })
    expect(tab(value())).toContain('data-impact-without-test="1"')
    expect(tab(value({ approval: { id: id(7), phase: 'design', at: AT, byName: 'Olga Owner', open: 2 } }), false)).not.toContain('data-impact-without-test')
  })

  test('lists 50 at first', () => {
    const html = section(Array.from({ length: 120 }, (_, i) => rule({ what: `REQ-${i}` })))
    expect(html.match(/data-impact-rule=/g)).toHaveLength(50)
    expect(textOf(html)).toContain('120 of 120 chosen')
    expect(buttons(html)).toEqual(['Show 50 more of 70', "Hold today's behaviour", 'Choose none'])
  })

  test('an answer puts the items at their rules; one about another report changes nothing', () => {
    const [a, b] = [rule(), rule()]
    const now = report({ rules: { entries: [a, b] } })
    const answer = { reportId: now.id, items: [{ key: 'PAY-12', title: 'Write tests', rules: 1, isNew: true }], entries: [{ key: a.key, hold: held() }] }
    const next = withHolds(now, answer)
    expect(next.groups.rules.entries.map((e) => e.hold?.item ?? null)).toEqual(['PAY-12', null])
    expect([rulesOfHolds(next).open.map((e) => e.key), rulesOfHolds(next).held.map((e) => e.key)]).toEqual([[b.key], [a.key]])
    expect(withHolds(now, { ...answer, reportId: id(99) })).toBe(now)
  })

  test('the values are those of the work item, for each limit', () => {
    expect(valuesOfRule({ name: 'Between 1 and 5 items' }, t)).toBe('0, 1 and 2; 4, 5 and 6')
    expect(valuesOfRule({ name: 'The board approves it' }, t)).toBe('')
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

  test('a report with nothing in it does not say that every entry was looked at', () => {
    const none = impact({ report: report({}, { missing: [{ reason: 'asleep', repository: 'acme/pay' }] }) })
    expect(textOf(dialog(none, false))).toContain('Not all of the code could be looked at.')
    expect(textOf(dialog(none, false))).not.toContain('Every entry was looked at.')
    expect(textOf(dialog(impact({ report: report({ code: { entries: [entry({ marks: [mark()] })] } }) }), false))).toContain('Every entry was looked at.')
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
    expect(problem(409, 'conflict', { reason: 'rule_gone' })).toEqual({ key: 'specs.impact.errors.ruleGone' })
    expect(problem(404, 'not_found')).toMatchObject({ stale: true })
    expect(problem(403, 'feature_disabled').key).toBe('specs.impact.errors.off')
    expect(problem(503, 'unavailable').stale).toBeUndefined()
  })
})
