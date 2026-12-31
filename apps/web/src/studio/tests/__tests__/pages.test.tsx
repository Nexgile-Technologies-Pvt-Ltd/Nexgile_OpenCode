/** The page about the tests of a project (EVL-4) as HTML, for each role and state. In the browser: apps/web/e2e/studio/tests.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { StudioSetWithRelease, StudioTestCase, StudioTests, StudioTestSet } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { CaseCard } from '../CaseCard'
import { ColumnsForm } from '../ColumnsForm'
import { FileCases } from '../FileCases'
import { FilePage } from '../FilePage'
import { Overview } from '../Overview'
import { Marked } from '../parts'
import { placeOf } from '../place'
import { formOf } from '../reading-form'
import { SetForm } from '../SetForm'
import { SetPage } from '../SetPage'
import { fieldsOf } from '../values'
import { whatRuns } from '../WithRelease'
import { AT, looked, OLIVIA, read, REFUND_MODEL, set, SET, settled, tests } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (page: string) => {
  expect(words(page)).not.toMatch(/\{\{|studio\.tests|undefined|\[object/)
  return page
}

const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const params = { orgId: IDS.acme, projectId: IDS.created }
const shared = { client, params, hrefOf: (to: object) => `/tests?${JSON.stringify(to)}`, onMove: () => {}, heading: { current: null }, place: placeOf(''), version: 3 }
const fields = fieldsOf(REFUND_MODEL, { kind: 'rule', id: 'refund-allowed' })

describe('all tests of a project', () => {
  const show = (more: Partial<StudioTests> = {}, mayEdit = true) => whole(html(<Overview {...shared} checkHref={(entry) => `/map?entry=${entry.replace(':', '/')}`} runHref="/releases" tests={tests(more)} mayEdit={mayEdit} hasQuality={false} classSteps={0} onChanged={() => {}} onReload={async () => {}} />))

  test('the sets with what they test, who answers, and how many cases pass', () => {
    const text = words(show())
    for (const part of ['Refunds of 2027', 'Tests the rule “When a refund is allowed”.', 'Olivia Owner answers its questions.', '12 cases are ready, 1 waits for an answer', 'With the newest version: 11 pass, 1 fails.', 'Written by hand: 4. Made from the rules and the limits of actions: 18.', 'At least one test touches each rule']) expect(text, part).toContain(part)
    expect(text).not.toContain('locked')
    // where they run is one press away, and with none there is nothing to run (#2211)
    expect(show()).toMatch(/<a href="\/releases"[^>]*data-to-run-tests/)
  })
  test('an empty project, and a set whose rule is gone', () => {
    const empty = show({ sets: [], tested: [], package: { byHand: 0, made: 0, old: [], without: [], unreadable: 0 }, untouched: { rules: [], actions: [], agents: [], workflows: [], all: { rules: 0, rows: 0, actions: 0, agents: 0, workflows: 0, steps: 0 } } })
    expect(empty).toContain('data-no-sets')
    expect(empty).not.toContain('data-to-run-tests')
    expect(words(empty)).toContain('The project has no rules, workflows, actions or agents yet.')
    const gone = show({ sets: [set({ isThere: false, owner: null })], tested: [] })
    expect(words(gone)).toContain('Nobody answers its questions.')
    expect(gone).toContain('data-set-not-there')
    expect(gone).not.toContain('data-set-results')
    expect(words(gone)).toContain('Tests the rule “refund-allowed”.')
    expect(words(show({ untouched: null }))).toContain('too large to work this out')
  })
  test('old and missing tests are named with why, and only an editor can make them again', () => {
    const waiting = { package: { byHand: 0, made: 9, old: [{ entry: 'rule:a', title: 'A <b>', tests: 3, why: 'changed' as const }, { entry: 'rule:b', title: 'B', tests: 1, why: 'gone' as const }, { entry: 'action:c', title: 'C', tests: 1, why: 'not_approved' as const }], without: [{ entry: 'rule:d', title: 'D' }], unreadable: 1 } }
    const text = words(show(waiting))
    for (const part of ['The tests of 3 rules and actions are old', '“A <b>” says something else now.', '“B” is not in the package any more.', '“C” is not approved any more.', '1 approved rule or action has no tests yet D', '1 file of the package cannot be read']) expect(text, part).toContain(part)
    expect(show(waiting)).toContain('data-make-tests')
    expect(show(waiting, false)).not.toMatch(/data-make-tests|data-new-set/)
    expect(show()).not.toContain('data-make-tests')
  })
  test('nobody is offered to make the tests of what is not approved yet: the page says what comes first, and leads there', () => {
    const old = [{ entry: 'rule:who-does-it', title: 'Who does it?', tests: 3, why: 'not_approved' as const }]
    const only = { package: { byHand: 0, made: 9, old, without: [], unreadable: 0 } }
    for (const mayEdit of [true, false]) {
      const page = show(only, mayEdit)
      expect(page).not.toContain('data-make-tests')
      expect(words(page)).toContain('has to be approved first')
      expect(page).toContain('href="/map?entry=rule/who-does-it"')
      expect(page).toContain('aria-label="Check it: Who does it?"')
    }
    // beside others that can be made, the button is there, and only what waits has the link
    for (const more of [{ old: [...old, { entry: 'rule:b', title: 'B', tests: 1, why: 'changed' as const }], without: [] }, { old, without: [{ entry: 'rule:d', title: 'D' }] }]) {
      const page = show({ package: { ...only.package, ...more } })
      expect(page).toContain('data-make-tests')
      expect(page).not.toContain('data-approve-first')
      expect(page.match(/data-check-first/g)).toHaveLength(1)
    }
  })
  test('what no test touches is named by title, and who sees no locked cases is told so', () => {
    const untouched = {
      rules: [{ id: 'r', title: 'Rule R', isTouched: true, rows: [{ id: 'x', title: 'Row X' }, { id: 'y', title: 'Row Y' }] }, { id: 's', title: 'Rule S', isTouched: false, rows: [{ id: 'z', title: 'Row Z' }] }], actions: [{ id: 'a', title: 'Book' }], agents: [],
      workflows: [{ id: 'w', title: 'Flow', isTouched: true, steps: [{ id: 't', title: 'Tell', kind: 'action' }] }], all: { rules: 2, rows: 1_200, actions: 4, agents: 0, workflows: 1, steps: 9 },
    }
    const text = words(show({ untouched }))
    for (const part of ['3 rows of rules, of 1,200', 'Rule R Row X Row Y', 'Rule S (no test at all)', '1 step of a workflow, of 9 Flow Tell', '1 action, of 4 Book']) expect(text, part).toContain(part)
    expect(text).not.toContain('Row Z')
    expect(text).not.toContain('agent, of')
    const locked = { untouched, sets: [set({ locked: 3 })] }
    expect(show({ ...locked, mayDecide: false })).toContain('data-without-locked')
    expect(show(locked)).not.toContain('data-without-locked')
  })
})

describe('one set', () => {
  const show = (more: Partial<StudioTestSet> = {}, may: Partial<Pick<ComponentProps<typeof SetPage>, 'mayEdit' | 'mayDecide' | 'list' | 'search' | 'hrefOf' | 'hasQuality'>> = {}) =>
    whole(html(<SetPage {...shared} set={set(more)} testedTitle="When a refund is allowed" fields={fields} list={null} search="" onSearch={() => {}} mayEdit mayDecide hasQuality version={3} onChanged={() => {}} onSay={() => {}} onDeleted={() => {}} {...may} />))
  const lists = (page: string) => [...page.matchAll(/data-case-list="(\w+)"/g)].map(([, name]) => name)
  const buttons = (page: string) => ['add-file', 'edit-set', 'delete-set', 'lock'].filter((name) => page.includes(`data-${name}=""`))

  test('opens with its questions, and with its cases when there are none', () => {
    expect(show()).toMatch(/aria-current="page"[^>]*data-case-list="open"/)
    expect(show({ cases: { ready: 12, open: 0, leftOut: 0 } })).toMatch(/aria-current="page"[^>]*data-case-list="ready"/)
    expect(words(show())).toContain('11 pass, 1 fails.')
    const waiting = { passed: 0, failed: 0, couldNotRun: 0 }
    expect(words(show({ cases: { ready: 0, open: 1, leftOut: 0 }, results: { open: waiting, locked: waiting } }))).toContain('No case is ready yet, so there is nothing to run.')
    expect(show({}, { list: 'left_out' })).toMatch(/aria-current="page"[^>]*data-case-list="left_out"/)
  })
  test('an editor gets a number of the locked cases, and no way to them', () => {
    const locked = { locked: 5, results: { open: { passed: 11, failed: 1, couldNotRun: 0 }, locked: { passed: 3, failed: 1, couldNotRun: 1 } } }
    const editor = show(locked, { mayDecide: false })
    expect(words(editor)).toContain('5 locked cases: 3 pass, 1 fails, 1 cannot be run.')
    expect(lists(editor)).toEqual(['open', 'ready', 'left_out'])
    expect(buttons(editor)).toEqual(['add-file'])
    // an address that somebody sent them opens another list
    expect(show(locked, { mayDecide: false, list: 'locked' })).toMatch(/aria-current="page"[^>]*data-case-list="open"/)
    expect(lists(show(locked))).toEqual(['open', 'ready', 'locked', 'left_out'])
    expect(buttons(show(locked))).toEqual(['add-file', 'edit-set', 'delete-set', 'lock'])
    expect(buttons(show(locked, { mayDecide: false, mayEdit: false }))).toEqual([])
  })
  test('a search among its cases from six on, or when a link has one, and every list keeps it (#1663)', () => {
    const few = { ready: 2, open: 3, leftOut: 0 }
    expect(show({ cases: few })).not.toContain('data-find-case')
    expect(show({ cases: few, locked: 1 })).toContain('data-find-case')
    const found = show({ cases: few }, { search: 'paid 1,200.00', hrefOf: ({ list, search }) => `/tests?${new URLSearchParams({ list: list!, search: search! })}` })
    expect(found).toMatch(/type="search"[^>]* value="paid 1,200.00"/)
    expect([...found.matchAll(/href="([^"]*)"[^>]*data-case-list/g)].map(([, href]) => new URLSearchParams(href!.replaceAll('&amp;', '&').split('?')[1]).get('search'))).toEqual(['paid 1,200.00', 'paid 1,200.00', 'paid 1,200.00', 'paid 1,200.00'])
    // Whoever may not read the locked cases hears that they are not searched, and not whether one of them has the words
    expect(words(show({ locked: 5 }, { search: 'x' }))).not.toContain('not searched')
    expect(words(show({ locked: 5 }, { search: 'x', mayDecide: false }))).toContain('The 5 locked cases are not searched, because only Owners, Admins and Studio approvers can read them.')
    expect(words(show({ locked: 1 }, { search: 'x', mayDecide: false }))).toContain('The locked case is not searched')
  })
  test('without cases it asks for a file; without its rule it takes none', () => {
    const empty = show({ cases: { ready: 0, open: 0, leftOut: 0 } })
    expect(empty).toContain('data-set-empty')
    expect(lists(empty)).toEqual([])
    expect(buttons(empty)).toEqual(['add-file', 'edit-set', 'delete-set'])
    expect(buttons(show({ isThere: false }, { mayDecide: false }))).toEqual([])
    expect(words(show({ owner: null }))).toContain('Nobody answers its questions.')
  })
  test('the cases of a workflow run in a Runtime: with the switch off only the locked ones, and with it the page asks which', () => {
    const flow = { tests: { kind: 'workflow' as const, id: 'refund' }, results: null, locked: 2 }
    const off = show(flow, { hasQuality: false })
    expect(words(off)).toMatch(/Studio itself runs only the cases of rules\. The locked cases of this set run in a Runtime, with the tests of a release\..*2 cases are locked\./)
    expect(off).not.toContain('data-tests-part="release"')
    const on = show(flow)
    expect(on).toContain('data-tests-part="release"')
    expect(on).not.toContain('data-tests-part="results"')
    // what somebody said while the switch was on goes on, so the page goes on saying it
    expect(show({ ...flow, allWithRelease: true }, { hasQuality: false })).toContain('data-tests-part="release"')
    // a rule has both: what comes out here, and what runs with a release
    expect([show(), show({}, { hasQuality: false })].map((page) => [...page.matchAll(/data-tests-part="(\w+)"/g)].map(([, name]) => name))).toEqual([['results', 'release', 'lock'], ['results', 'lock']])
  })
  test('one sentence says which cases run with a release, for each kind of set', () => {
    const says = (value: Partial<StudioSetWithRelease>, { isOfRuns = false, isAll = false } = {}) =>
      whatRuns(i18n.t.bind(i18n) as never, { ready: 0, locked: 0, open: 0, noRoom: 0, notThere: 0, ifAll: null, times: 3, inAll: 0, last: null, ...value }, { isOfRuns, isAll })
    expect(says({})).toBe('No case of this set is ready, so none runs.')
    expect(says({ ready: 88 })).toBe('None of its 88 ready cases runs, because none is locked.')
    expect(says({ ready: 1 })).toBe('Its ready case does not run, because it is not locked.')
    expect(says({ ready: 100, locked: 12 })).toBe('The 12 locked cases run. The other 88 that are ready do not.')
    expect(says({ ready: 2, locked: 1 })).toBe('The locked case runs. The other one that is ready does not.')
    expect(says({ ready: 12, locked: 12 })).toBe('All 12 ready cases run.')
    expect(says({ ready: 100, locked: 12, open: 88 }, { isAll: true })).toBe('All 100 ready cases run.')
    // the rest has a sentence of its own: no room, or not in the newest version
    expect(says({ ready: 2_100, locked: 10, open: 1_990, noRoom: 100 }, { isAll: true })).toBe('2,000 of its cases run.')
    expect(says({ ready: 5, locked: 1, notThere: 4 })).toBe('1 of its cases runs.')
    expect(says({}, { isOfRuns: true })).toBe('No run of this set is a row of the project yet, so none runs.')
    expect(says({ ready: 35, locked: 5, open: 30 }, { isOfRuns: true })).toBe('All 35 runs of this set that are in the project run again.')
    expect(says({ ready: 1, open: 1 }, { isOfRuns: true })).toBe('The run of this set that is in the project runs again.')
    expect(says({ ready: 35, open: 30, notThere: 5 }, { isOfRuns: true })).toBe('30 of its cases run.')
  })
})

describe('a case', () => {
  const show = (more: Partial<StudioTestCase> = {}, mayDecide = true) => whole(html(<CaseCard client={client} params={{ ...params, setId: SET }} one={settled(more)} number={7} fields={fields} kind="rule" mayDecide={mayDecide} onChanged={() => {}} onOutdated={() => {}} />))
  const choices = (page: string) => [...page.matchAll(/data-who="([\w-]+)"/g)].map(([, name]) => name)

  test('that is ready: what went in, what was decided, what the test expects', () => {
    const text = words(show())
    for (const part of ['Case 7, decided on Feb 15, 2027', 'amount 1,200.00', 'status paid', 'Decided then: allowed: Yes', 'Today’s rule decides: allowed: Yes, reason: The invoice is paid. (row “paid”)', 'The test expects: allowed: Yes (it passes)', 'Decide again', 'Lock this case']) expect(text, part).toContain(part)
    expect(show()).not.toContain('data-decide-case')
    expect(show({}, false)).not.toMatch(/data-decide-again|data-lock-one/)
    expect(words(show({ locked: true }))).toContain('Unlock this case')
  })
  test('that is a question: everybody who was there can be right, today\'s rule, neither or nobody', () => {
    const open = { state: 'open' as const, because: 'two_decisions' as const, right: null, said: [{ decision: { allowed: true }, day: null, times: 3 }, { decision: { allowed: false }, day: null, times: 1 }], now: { decision: { allowed: false }, row: null, result: null, message: null } }
    const page = show(open)
    expect(choices(page)).toEqual(['said-0', 'said-1', 'rule', 'other', 'nobody'])
    expect(page).not.toContain('checked=""')
    expect(words(page)).toContain('Decided then: allowed: Yes (3 times)')
    expect(words(page)).toContain('was decided in different ways')
    const editor = show(open, false)
    expect(editor).not.toContain('<form')
    expect(words(editor)).toContain('An Owner, Admin or Studio approver answers this.')
  })
  test('a rule that decides nothing here cannot be right', () => {
    const page = show({ state: 'open', because: 'rule_differs', right: null, now: { decision: null, row: null, result: null, message: 'No row fits <this>.' } })
    expect(choices(page)).toEqual(['said-0', 'other', 'nobody'])
    expect(words(page)).toContain('Today’s rule decides nothing here. No row fits <this>.')
  })
  test('that was decided says who, when and why; a text of a case is never code', () => {
    const page = show({ whoWasRight: 'rule', decidedBy: OLIVIA, decidedAt: AT, note: '<img src=x onerror=alert(1)>', input: { amount: '1.00', status: '<script>x</script>' } })
    expect(words(page)).toMatch(/Olivia Owner said on Mar 1, 2027[^.]* that the rule is right\. “<img/)
    expect(page).not.toMatch(/<img|<script/)
    expect(words(show({ state: 'left_out', right: null, whoWasRight: null, decidedBy: null, decidedAt: AT }))).toContain('somebody left this case out on')
  })
})

describe('a set to make or change', () => {
  test('names what can be tested, by kind, and who can answer; a set that is there keeps what it tests', () => {
    const page = whole(html(<SetForm {...shared} tests={tests()} set={null} onDone={() => {}} />))
    expect([...page.matchAll(/<optgroup label="(\w+)"/g)].map(([, label]) => label)).toEqual(['Rules', 'Workflows'])
    expect(words(page)).toContain('Olivia Owner')
    const change = whole(html(<SetForm {...shared} tests={tests()} set={set()} onDone={() => {}} />))
    expect(change).not.toContain('data-set-tested')
    expect(change).toContain('value="Refunds of 2027"')
    expect(html(<SetForm {...shared} tests={tests({ tested: [] })} set={null} onDone={() => {}} />)).toContain('data-nothing-to-test')
  })
})

describe('a file', () => {
  test('is asked for first, and nothing can be kept', () => {
    const page = whole(html(<FilePage {...shared} set={set()} testedTitle="When a refund is allowed" model={REFUND_MODEL as ComponentProps<typeof FilePage>['model']} onKept={() => {}} />))
    expect(page).toContain('data-choose-file')
    expect(page).not.toMatch(/data-keep-cases|data-show-cases/)
    expect(words(page)).toContain('at most 10.0 MB')
  })
  const columns = (of = looked(), more: Partial<ComponentProps<typeof ColumnsForm>> = {}) => whole(html(<ColumnsForm looked={of} form={formOf(of)} onChange={() => {}} kind="rule" places={['shop.orders.0.amount']} disabled={false} wrong={[]} {...more} />))

  test('every control of the columns has a label, and what is needed says so', () => {
    const page = columns(looked({ proposal: { input: { amount: { always: 'x' }, status: { column: 'Status' } }, decision: { allowed: { column: 'Genehmigt' } }, writing: {}, personal: {} } }), { wrong: ['input.amount'], kind: 'workflow' })
    const ids = [...page.matchAll(/<(?:select|input|textarea)[^>]*\bid="([^"]+)"/g)].map(([, id]) => id!)
    expect(ids.length).toBeGreaterThan(8)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(page).toContain(`for="${id}"`)
    const text = words(page)
    for (const part of ['Amount (needed)', 'Write a number with a point', 'What 1 word means', '“bezahlt” means', 'What 2 words mean', '“ja” means', 'The file does not show it clearly.', 'Add a place']) expect(text, part).toContain(part)
    expect(text).not.toContain('“open” means')
    // people may leave out what the rule decides besides
    expect(text).not.toContain('Allowed (needed)')
    // a reason in the words of a person is never the one of the rule
    expect(page).not.toContain('data-free-text')
    const free = columns(looked({ proposal: { input: {}, decision: { reason: { column: 'Kunde' }, allowed: { column: 'Genehmigt' } } } }))
    expect(free.match(/data-free-text/g)!.length).toBe(1)
    expect(words(free)).toContain('compares this word for word')
    expect(columns()).not.toContain('data-add-place')
  })
  test('a problem stands at its field', () => {
    const page = columns(looked({ problems: [{ field: 'input.amount', message: 'Say where "amount" comes from: it is needed.' }] }))
    expect(page).toMatch(/data-source-of="input\.amount".*aria-invalid="true".*Say where &quot;amount&quot; comes from.*data-source-of="input\.status"/s)
  })
  test('a column that is called like a part of the language is a column', () => {
    const page = columns(looked({ file: { ...looked().file, columns: ['__proto__', 'constructor', '', 'x"y'] }, proposal: {} }))
    expect(page.match(/data-choice=/g)!.length).toBe(4 + 3)
  })

  const cases = (more: Parameters<typeof read>[0] = {}, isFresh = true, names: readonly string[] = []) =>
    whole(html(<FileCases looked={looked()} read={read(more)} form={{ ...formOf(looked()), names }} onForm={() => {}} isFresh={isFresh} heading={{ current: null }} disabled={false} leaveOut={[2]} onLeaveOut={() => {}} foot={null} />))
  test('shows what would be stored, marks what may be a name, and says why a line gives no case', () => {
    const page = cases()
    const text = words(page)
    for (const part of ['2 cases that can be tests', '1 of them is decided in another way by today’s rule', '1 line gives no case', 'Line 4: Betrag: This cell holds a formula.', '1 case may still have the name of a person in it.', '3 pieces of personal data are replaced.', 'Perhaps a name: Ann Lee', 'Today’s rule decides: Allowed: No (row “too-much”)', 'Line 2, decided on Feb 15, 2027', 'What you keep now is stored as you see it.']) expect(text, part).toContain(part)
    expect(page).toMatch(/data-leave-out="2"[^>]*checked=""/)
    expect(page).toMatch(/<input type="checkbox"[^>]*data-name="Ann Lee"/)
    // in the text of the decision too
    expect(page).toMatch(/<mark[^>]*>Ann Lee<\/mark> said yes\./)
    expect(page).not.toMatch(/data-name="[^>]*checked=""/)
  })
  test('a name that was replaced can be taken back, and after a change the cases have to be shown again', () => {
    const page = cases({ names: [], withNames: 0 }, false, ['Ann Lee'])
    expect(page).toMatch(/data-name="Ann Lee"[^>]*checked=""/)
    expect(words(page)).toContain('Show the cases again before you keep them.')
    expect(words(page)).not.toContain('stored as you see it')
    expect(words(cases({ sample: [{ ...read().sample[0]!, isBlind: true, perhapsNames: [] }] }))).toContain('cannot be found by a program')
  })
  test('without a case there is nothing to look at', () => {
    const page = cases({ cases: 0, differ: 0, sample: [], withNames: 0, names: [] })
    expect(page).not.toMatch(/data-names|data-sample/)
    expect(words(page)).toContain('0 cases that can be tests')
  })
  test('the longest name is marked, and a text stays the same text', () => {
    expect(html(<Marked text="Ann Lee and Ann (x)" words={['Ann', 'Ann Lee', '(x)', '']} />).replaceAll(/ class="[^"]*"| data-perhaps-name=""/g, '')).toBe('<mark>Ann Lee</mark> and <mark>Ann</mark> <mark>(x)</mark>')
    expect(html(<Marked text="no names" words={['Ann']} />)).toBe('no names')
  })
})
