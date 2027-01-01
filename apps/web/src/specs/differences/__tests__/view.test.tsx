/**
 * DFT-3: what the page of a difference says to whom, drawn with the English strings: the cards of the sides, the answers and what each
 * of them changes, what the agent thinks, and what stands there after an answer. Pressing, the keys and the focus run in the browser
 * (`e2e/specs/specs-differences.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { Difference } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { questionAbout } from '../ask-agent'
import { DifferenceView, resultWords, type DifferenceViewProps } from '../DifferenceView'
import { formatDate } from '../../../format'
import { sinceWords, standingWords } from '../say'
import { SideCards } from '../SideCards'
import { askedToo, bug, changes, code, design, difference, EDDIE, NOTHING, OLIVIA, plan, requirement, responsible, S1, VICTOR } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const client = { call: () => new Promise(() => {}), events: () => ({ close() {} }) } as unknown as SpecsClient
const org: DifferenceViewProps['org'] = { orgId: ORG_ID, slug: 'acme', personal: false }
const view = (d: Difference, props: Partial<DifferenceViewProps> = {}) =>
  render(<DifferenceView client={client} org={org} project={{ id: PROJECT_ID, key: 'SHOP' }} difference={d} onChanged={() => {}} reload={async () => {}} {...props} />)
/** The part of the markup with this attribute, as text, each as often as it is there. */
const parts = (html: string, attribute: string, tag: string) => [...html.matchAll(new RegExp(`<${tag}[^>]*${attribute}[^>]*>(.*?)</${tag}>`, 'gs'))].map((m) => textOf(m[1]!))
const cards = (html: string) => parts(html, 'data-difference-side=', 'li')
const answers = (html: string) => parts(html, 'data-difference-answer=', 'li')
const AT = '2026-12-21T09:00:00.000Z'

test('the made-up differences are what the server answers', () => {
  expect(Difference.parse(difference())).toEqual(difference())
})

describe('the sides', () => {
  test('as the target picture has them: the place, the words, who wrote it, the odd one in words too', () => {
    const html = view(difference({ places: [requirement({ agreed: { by: OLIVIA, at: AT, others: 0 } }), design(), code()] }))
    const [first, second, third] = cards(html)
    expect(first).toStartWith('Requirement Agreed by Olivia Owner Open the place: Saved basket, 2.2 After 90 days without use, the shop empties the basket. Written by Olivia Owner, ')
    expect(second).toStartWith('Design Follows the requirement Open the place: Checkout service, Clearing job The nightly job removes baskets that were not used for 90 days . Written by Adam Admin, ')
    expect(third).toBe('Code Differs from both Open the place: jobs/clear-baskets.ts, line 14 const KEEP_DAYS = 60 Pull request 214 (opens in a new tab) by mia-member, "Smaller basket table"')
    expect(html.match(/data-difference-alone/g)).toHaveLength(1)
    expect([...html.matchAll(/<mark[^>]*>(.*?)<\/mark>/g)].map((m) => m[1])).toEqual(['90 days', '90 days', '60'])
    expect(html).toContain('data-difference-sides="3"')
  })

  test('code that they cannot open: no path, no line, no value, no name', () => {
    const hidden = code({ readable: false, says: null, value: null, code: null, since: null, by: null })
    const html = view(difference({ places: [requirement(), hidden], pullRequest: null, may: NOTHING }))
    expect(cards(html)[1]).toBe('Code Differs from the requirement It is in the code of a repository that you cannot open.')
    expect(html).not.toContain('KEEP_DAYS')
  })

  test('a side that says nothing, one that is gone, and lines of code', () => {
    const said = cards(render(<SideCards difference={difference({ places: [requirement({ gone: true, says: null }), design({ says: null, value: null, by: null, since: null }), code({ says: 'a = 1\nb = 60', code: { ...code().code!, lineTo: 15 } })], pullRequest: null })} />))
    expect(said[0]).toContain('No longer there Saved basket, 2.2 This place is no longer there.')
    expect(said[1]).toBe('Design Open the place: Checkout service, Clearing job The design says nothing about it.')
    expect(said[2]).toContain('jobs/clear-baskets.ts, lines 14 to 15')
  })

  test('code that cannot be read now: its last words stay, with a line that says so; a place that is gone says only that', () => {
    const unread = { why: 'suspended', since: AT } as const
    const withUnread = (o: Partial<Parameters<typeof code>[0]> = {}) => code({ code: { ...code().code!, unread }, ...o })
    const html = render(<SideCards difference={difference({ places: [requirement(), withUnread()] })} />)
    expect(cards(html)[1]).toContain('const KEEP_DAYS = 60 Nexgile cannot read this repository now. The code said this when it was read last.')
    expect(html.match(/data-difference-unread="suspended"/g)).toHaveLength(1)
    expect(render(<SideCards difference={difference({ places: [requirement(), withUnread({ gone: true })] })} />)).not.toContain('data-difference-unread')
    expect(render(<SideCards difference={difference({ places: [requirement(), code({ code: { ...code().code!, unread: null } })] })} />)).not.toContain('data-difference-unread')
  })

  test('the words a passage comes from stand on its card, with the way to their file: the code may not know of them yet', () => {
    const named = { name: 'Weekly, 28 December.md', quote: 'From now on a basket is kept for <b>21</b> days.', at: '2026-12-28T09:00:00.000Z', fileId: PROJECT_ID }
    const html = render(<SideCards difference={difference({ places: [requirement({ named }), design(), code()] })} />)
    expect(cards(html)[0]).toContain('It comes from these words: From now on a basket is kept for <b>21</b> days. Weekly, 28 December.md , named on Dec 28, 2026')
    expect(html).not.toContain('<b>21')
    expect(html.match(/data-difference-named/g)).toHaveLength(1)
    // a statement has no name and no file
    const said = render(<SideCards difference={difference({ places: [requirement({ named: { ...named, name: null, fileId: null } }), code()] })} />)
    expect(cards(said)[0]).toContain('</b> days. named on Dec 28, 2026')
  })

  test('words that look like markup stay words', () => {
    const html = view(difference({ places: [requirement({ says: '<img src=x onerror=alert(1)> 90 days' }), code({ says: 'if (a < b && c > 60) {}' })], pullRequest: { ...difference().pullRequest!, title: '<b>big</b>' } }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>big')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('the answers', () => {
  test('each names the side and its value, says what follows from it and who does it, and none is chosen before', () => {
    const html = view(difference())
    expect(answers(html)).toEqual([
      'The requirement: 90 days 1 Makes a bug for the code that holds what each side says, and gives it to Mia Member. A test for 90 days is drafted. Fix the code Send it to Cowork now',
      'The code: 60 days 2 The agent suggests the change in the requirement and the design, and in the other documents and tests that say the same. Nothing changes until somebody accepts it. Change the documents',
      'Somebody else must say 3 Asks a person, and keeps the question in the list until it is answered. Ask Olivia Owner? Ask a person',
    ])
    expect(textOf(html)).toContain('You can take an answer back. Press 1 to 3 to go to an answer, and Enter to give it.')
    expect(html).toContain('Which one is right?')
    expect(html).not.toMatch(/aria-(checked|selected|current|pressed)/)
    expect(textOf(html)).toContain('What the agent thinks: the requirement. 60 days stands in no document.')
    expect(textOf(html)).toContain('Olivia Owner is asked first, because the drift checks of this project run in their name.')
  })

  test('two requirements that say different things: which text, and no word of the code', () => {
    const html = view(difference({ places: [requirement(), requirement({ position: 2, value: '30 days', says: 'It is emptied after 30 days.', anchor: '4.1', document: { ...design().document!, kind: 'requirements', specTitle: 'Gift list' } })], opinion: { side: 'unsure', reason: null }, pullRequest: null }))
    expect(html).toContain('Which text is right?')
    expect(answers(html).slice(0, 2)).toEqual([
      'The requirement Saved basket, 2.2: 90 days 1 The agent suggests the change in the requirement Gift list, 4.1, and in the other documents and tests that say the same. Nothing changes until somebody accepts it. Change the requirement',
      'The requirement Gift list, 4.1: 30 days 2 The agent suggests the change in the requirement Saved basket, 2.2, and in the other documents and tests that say the same. Nothing changes until somebody accepts it. Change the requirement',
    ])
    expect(textOf(html)).not.toMatch(/\bcode\b/i)
    expect(textOf(html)).toContain('What the agent thinks: it cannot tell.')
  })

  test('the design is the odd one, and the requirement is: what has to change is said by name', () => {
    const odd = answers(view(difference({ places: [requirement(), design({ value: '30 days' }), code({ value: '90 days' })] })))
    expect(odd[0]).toContain('The agent suggests the change in the design, and')
    expect(odd[0]).toEndWith('Change the design')
    // the bug is for the code alone, so the requirement gets its suggestion beside it; a design has no criterion that a test could check
    expect(odd[1]).toEndWith('Makes a bug for the code that holds what each side says, and gives it to Mia Member. The agent suggests the change in the requirement, and in the other documents and tests that say the same. Nothing changes until somebody accepts it. Change the others Send it to Cowork now')
    // for a guest the agent does not start, and who had agreed is asked again
    const agreed = { by: EDDIE, at: AT, others: 0 }
    const later = answers(view(difference({ places: [requirement({ value: '21 days' }), design({ agreed }), code()], plan: plan({ suggests: false }) })))
    expect(later[0]).toContain('Somebody who works in the whole project then lets the agent suggest the change in the design. Eddie Editor is asked to agree again.')
  })

  const follows = (o: Partial<Difference>) => answers(view(difference(o)))
  test('a guest, or somebody with a role on a part of the project: the page does not promise that the agent starts', () => {
    const second = follows({ plan: plan({ suggests: false }) })[1]!
    expect(second).toContain('Keeps your answer. Somebody who works in the whole project then lets the agent suggest the change in the requirement and the design.')
    expect(second).not.toContain('The agent suggests')
  })

  test('what follows is said as it will be: whose bug it is, the test, who agrees again, and when it starts', () => {
    const first = (o: Partial<Difference['plan'] & object>, more: Partial<Difference> = {}) => follows({ plan: plan(o), ...more })[0]!
    expect(first({ assignee: null })).toContain('Makes a bug for the code that holds what each side says. Nobody has it yet. A test for 90 days is drafted.')
    expect(first({ test: 'exists' })).toContain('gives it to Mia Member. There is a test for it already.')
    expect(first({ test: null })).not.toContain('test')
    expect(first({ item: bug('canceled') })).toContain('90 days 1 Takes the bug SHOP-41 up again.')
    // without a value it is only "it"
    expect(first({}, { places: [requirement({ value: null }), code({ value: null })] })).toContain('A test for it is drafted.')
    // before the reader is known
    expect(follows({ plan: null })[0]).toEndWith('Makes a bug for the code that holds what each side says. Nobody has it yet. Fix the code')
    const agreed = { by: OLIVIA, at: AT, others: 0 }
    expect(follows({ places: [requirement({ agreed }), design(), code()] })[1]).toContain('Olivia Owner is asked to agree again.')
    expect(follows({ places: [requirement({ agreed }), design({ agreed: { ...agreed, by: EDDIE } }), code()] })[1]).toContain('Olivia Owner and Eddie Editor are asked to agree again.')
    expect(follows({ places: [requirement({ agreed }), design({ agreed }), code()] })[1]).toContain('Olivia Owner is asked to agree again.')
    const early = follows({ beforeMerge: true, waits: false })
    for (const card of early.slice(0, 2)) expect(card).toContain('This starts when the pull request is merged.')
    expect(early[0]).not.toContain('Cowork')
  })

  test('the same mistake was decided about before: the page says where, and the answer adds to the bug that is there (QAL-2)', () => {
    const joins = { ...bug('in_progress'), key: 'SHOP-7', difference: 3 }
    const bugs = [{ id: S1, key: 'BUG-1', openPoint: 13 }]
    const first = (o: Partial<Difference['plan'] & object>, more: Partial<Difference> = {}) => follows({ plan: plan(o), ...more })[0]!
    expect(first({ joins })).toContain('90 days 1 Adds it to SHOP-7, the bug of difference 3: whoever repairs one has repaired both. A test for 90 days is drafted.')
    expect(first({ joins: { ...joins, difference: null }, bugs, plansBugs: true })).toContain('90 days 1 Adds it to SHOP-7, where the bug for the same lines is planned. A test')
    expect(first({ bugs, plansBugs: true })).toContain('gives it to Mia Member. BUG-1 is about the same lines: it is planned there too, and is resolved with it. A test')
    expect(first({ joins, bugs: [...bugs, { id: S1, key: 'BUG-2', openPoint: null }], plansBugs: true })).toContain('repaired both. BUG-1 and BUG-2 are about the same lines: they are planned there too, and are resolved with it.')
    // who may not write tests plans no bug, and is not promised it
    expect(first({ bugs, plansBugs: false })).not.toContain('BUG-1')
    // an answer against the first requirement is about another value
    const against = answers(view(difference({ places: [requirement(), design({ value: '30 days' }), code()], plan: plan({ joins, bugs, plansBugs: true }) })))
    expect(against.map((a) => [a.includes('SHOP-7'), a.includes('BUG-1')])).toEqual([[true, true], [false, false], [false, false], [false, false]])

    const before = (o: Partial<Difference>) => /<p[^>]*data-difference-before[\s\S]*?<\/p>/.exec(view(difference(o)))?.[0] ?? ''
    const html = before({ plan: plan({ joins, bugs, plansBugs: true }) })
    expect(textOf(html).trim()).toBe('It was decided before that the code has to change here: Difference 3 , OP-13 , BUG-1 , SHOP-7')
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/^.*\/specs\/[^/]+/, ''))).toEqual(['/differences/3', '/open-points/OP-13', '/tests/bugs/1', '/items/SHOP-7'])
    // a decision about an old document has no open point; who may write no tests reads it too
    expect(textOf(before({ plan: plan({ bugs: [{ id: S1, key: 'BUG-1', openPoint: null }], plansBugs: false }) })).trim()).toEndWith('change here: BUG-1')
    expect([before({}), before({ plan: plan({ bugs: [] }) }), before({ plan: null })]).toEqual(['', '', ''])
    expect(before({ state: 'code_wrong', waits: false, plan: plan({ joins }) })).toBe('')
  })

  test('Cowork: started by who may, asked for by who may not, and not there when nobody can', () => {
    const asks = follows({ plan: plan({ start: 'ask' }) })
    expect(asks[0]).toEndWith('You may not start Cowork yourself. "Send it to Cowork" asks somebody who may. Fix the code Send it to Cowork')
    expect(asks.slice(1).join(' ')).not.toContain('Cowork')
    expect(follows({ plan: plan({ start: 'off' }) }).join(' ')).not.toContain('Cowork')
    // who may not say that the code is wrong cannot send it either
    expect(follows({ may: { ...NOTHING, textWrong: true, ask: true } })[0]).not.toContain('Cowork')
  })

  test('open again: why, above the answers; also for who only reads', () => {
    const again = (by: NonNullable<Difference['openedAgain']>['by'], problem: string | null = null) => textOf(view(difference({ openedAgain: { by, at: AT, problem }, may: NOTHING })))
    expect(again('item')).toMatch(/It is open again: the bug for it was closed, and the sides still say different things \(.+2026.*\)\./)
    expect(again('suggestions')).toContain('the suggestions for the documents were decided, and the sides still say different things')
    for (const by of ['person', 'check', 'code', 'text'] as const) expect(again(by)).toMatch(/open(ed it)? again/)
    // one answer for several was given, and the agent could not suggest anything for this one
    expect(again('suggestions', 'nothing_written')).toMatch(/It is open again, because the documents could not be brought up to date \(.+2026.*\)\. The agent found nothing to change\./)
    expect(view(difference())).not.toContain('data-difference-again')
  })

  test('an answer that this person may not give is off, with the words why', () => {
    const html = view(difference({ may: { ...NOTHING, textWrong: true, ask: true } }))
    expect(answers(html)[0]).toEndWith('Fix the code You cannot give this answer, because it makes work for others. Editors, Admins and Owners of the project can.')
    expect(html.match(/<button[^>]*data-difference-press="code_wrong"[^>]*>/)![0]).toContain('disabled')
    expect(html.match(/<button[^>]*data-difference-press="text_wrong"[^>]*>/)![0]).not.toContain('disabled=""')
    expect(html).not.toContain('data-difference-way="not"')
  })

  test('who only reads sees the sides, and nothing to press', () => {
    const html = view(difference({ may: NOTHING, waitsForMe: false }))
    expect(cards(html)).toHaveLength(3)
    expect(html).not.toContain('data-difference-press')
    expect(html).not.toContain('data-difference-way')
    expect(textOf(html)).toContain('You can read this question, but not answer it. Editors, Admins and Owners of the project can answer it.')
    // who is asked is for everybody who sees the question
    expect(parts(html, 'data-difference-who=', 'div')).toEqual(['Olivia Owner is asked first, because the drift checks of this project run in their name.'])
  })

  test('in a personal space there is nobody to give it to', () => {
    expect(view(difference())).toContain('data-difference-way="handOver"')
    const html = view(difference(), { org: { ...org, personal: true } })
    expect(html).not.toContain('data-difference-way="handOver"')
    expect(html).toContain('data-difference-way="not"')
  })

  test('one side is left: it says so, and the question can still be handed on or ended', () => {
    const html = view(difference({ places: [requirement(), code({ gone: true })] }))
    expect(textOf(html)).toContain('Only one side is still there, so there is nothing to choose between.')
    expect(answers(html)).toHaveLength(1)
    expect(html).toContain('data-difference-way="not"')
    expect(html).not.toContain('data-difference-keys')
  })

  test('who is asked stands under what the agent thinks (DFT-5): who was asked too, who is next, and why it is this one', () => {
    const d = difference({
      responsible: responsible({ why: 'agreed', document: requirement().document, at: '2026-12-03T10:00:00.000Z' }),
      askedToo: [askedToo(EDDIE, 'next')],
      next: { person: null, afterDays: 7, at: AT },
    })
    const html = view(d)
    expect(parts(html, 'data-difference-who=', 'div')).toEqual([
      'Nobody answered, so Eddie Editor is asked too since Dec 23, 2026. After 7 working days without an answer, the Owners and Admins of the project are asked too. Olivia Owner is asked first, because they agreed to the requirement on Dec 3, 2026.',
    ])
    const at = ['data-difference-opinion', 'data-difference-asked-too', 'data-difference-asked-next', 'data-difference-responsible', 'data-difference-way'].map((name) => html.indexOf(name))
    expect(at).toEqual(at.toSorted((a, b) => a - b))
    expect(at[0]).toBeGreaterThan(0)
    // answered: nobody is asked any more
    expect(view({ ...d, state: 'not_a_difference', decision: { by: OLIVIA, at: AT, reason: 'Both', right: null } })).not.toContain('data-difference-who')
  })

  test('given to somebody (DFT-5): who asked whom stands above the answers, with the line as it was written', () => {
    const html = view(difference({ responsible: responsible({ ...EDDIE, why: 'person', at: AT, by: OLIVIA, words: 'You know the baskets.\n<b>Which one?</b>' }) }))
    expect(parts(html, 'data-difference-given=', 'div')).toEqual([expect.stringMatching(/^Olivia Owner asked Eddie Editor instead \(Dec 21, 2026.*\)\. You know the baskets\. <b>Which one\?<\/b>$/s)])
    expect(html).not.toContain('<b>Which')
    expect(html.indexOf('data-difference-given')).toBeLessThan(html.indexOf('data-difference-answers'))
    expect(html).not.toContain('data-difference-responsible')
  })

  test('the person who was asked reads who asks, with the words', () => {
    const asked = difference({ state: 'asked', asked: { person: OLIVIA, by: EDDIE, at: AT, words: 'You settled it in the kick-off.' } })
    expect(textOf(view(asked))).toContain('Eddie Editor asked Olivia Owner to say which one is right (')
    expect(textOf(view(asked))).toContain('You settled it in the kick-off.')
    // the page of nobody in particular has no session: "you" is said in the browser test
    expect(textOf(view({ ...asked, asked: { ...asked.asked!, words: null, person: { userId: null, name: null } } }))).toContain('Eddie Editor asked Unnamed member')
  })
})

describe('after an answer', () => {
  const decision = (right: number | null, reason: string | null = null) => ({ by: OLIVIA, at: AT, reason, right })
  const place = { orgSlug: 'acme', projectKey: 'SHOP' }
  const said = (d: Difference, me: string | null = OLIVIA.userId) => {
    const { title, lines } = resultWords(d, me, place, t)
    return [title, ...lines.map((line) => textOf(render(<>{line}</>)))]
  }

  test('it says which side is right, what has to change and who decided', () => {
    const d = difference({ state: 'code_wrong', waits: false, decision: decision(1), may: { ...NOTHING, reopen: true } })
    expect(said({ ...d, item: bug() }).slice(0, 3)).toEqual(['The requirement is right', expect.stringMatching(/^You decided this on .+\.$/), 'The code has to change. The question ends by itself when the code says the same.'])
    expect(said(d, VICTOR.userId)[1]).toStartWith('Olivia Owner decided this on ')
    expect(said({ ...d, state: 'text_wrong', decision: decision(3) })).toEqual(['The code is right', expect.any(String), 'The requirement and the design have to change. The question ends by itself when the words are changed.'])
    // an answer of before the sides had a name
    expect(said({ ...d, decision: decision(null) })[0]).toBe('The requirement is right')
    expect(said({ ...d, places: [], decision: decision(null) })[0]).toBe('The code has to change')
    const html = view(d)
    expect(answers(html)).toEqual([])
    expect(html).not.toContain('data-difference-opinion')
  })

  test('no difference, with the words of the person', () => {
    expect(said(difference({ state: 'not_a_difference', waits: false, decision: decision(null, 'The test shop keeps them for 60 days.') }))).toEqual(['It is not a difference', expect.any(String), 'The test shop keeps them for 60 days.'])
    // MAP-5: what the answer kept has its own page
    const kept = difference({ state: 'not_a_difference', waits: false, decision: decision(null, 'Their letters count on it.'), mustStay: { number: 12, title: 'Baskets are kept for 60 days' } })
    expect(said(kept).at(-1)).toBe('The code stays as it is: Baskets are kept for 60 days')
    expect(view(kept)).toContain('href="/o/acme/specs/SHOP/open-points/OP-12"')
  })

  test('the bug and the test that came of it, and what there is while nothing came of it', () => {
    const d = difference({ state: 'code_wrong', waits: false, decision: decision(1), item: bug('in_progress'), test: { id: PROJECT_ID, key: 'TC-3', title: 'A basket is there after 89 days', status: 'draft' } })
    expect(said(d).slice(3)).toEqual(['The bug for it: SHOP-41 Keep a basket for 90 days (In progress)', 'The draft of a test for it: TC-3 A basket is there after 89 days'])
    expect(view(d)).toContain('href="/o/acme/specs/SHOP/tests/cases/3"')
    // another document says the old thing too: it ends when all of them say the same
    const both = { ...d, places: [requirement({ value: '21 days' }), design(), code()] }
    expect(said(both)[2]).toBe('The design and the code have to change. The question ends by itself when the code and the documents say the same.')
    expect(said({ ...d, test: { ...d.test!, status: 'active' } }).at(-1)).toStartWith('The test for it: TC-3')
    expect(said({ ...d, item: null, test: null }).at(-1)).toBe('There is no bug for it yet.')
    expect(said({ ...d, item: null, test: null, beforeMerge: true }).at(-1)).toBe('This starts when the pull request is merged.')
    // over, and somebody still works on the bug
    const gone = difference({ state: 'gone', waits: false, decision: decision(1), item: bug('in_progress'), ended: { why: 'agree', at: AT, commit: null, commitUrl: null, document: null, revision: null, sameAs: null } })
    expect(said(gone).at(-1)).toBe('The bug for it is still open: SHOP-41 Keep a basket for 90 days (In progress)')
    expect(said({ ...gone, item: bug('done') }).at(-1)).toBe('The bug for it: SHOP-41 Keep a basket for 90 days (Done)')
    // no bug could be made: who may answer makes it with one press
    const none = { ...d, item: null, test: null }
    expect(view({ ...none, may: { ...NOTHING, again: true } })).toContain('data-difference-make-bug')
    expect(view({ ...none, may: NOTHING })).not.toContain('data-difference-make-bug')
  })

  describe('what the agent suggests', () => {
    const wrong = (o: Parameters<typeof changes>[0] = {}, more: Partial<Difference> = {}) => difference({ state: 'text_wrong', waits: false, decision: decision(3), may: { ...NOTHING, reopen: true }, changes: changes(o), ...more })
    const section = (d: Difference) => textOf(/<section[^>]*data-difference-changes.*<\/section>/s.exec(view(d))![0])

    test('not started, because who answered may not start it: the page says who can', () => {
      const words = section(wrong({ status: 'failed', problem: 'not_for_part' }))
      expect(words).toContain('Somebody who works in the whole project can start it.')
      expect(words).not.toContain('not_for_part')
    })

    test('each document leads to its first suggestion, and nothing changes by itself', () => {
      const d = wrong()
      expect(section(d)).toBe('The change in the documents 3 suggestions wait for a decision. Nothing changes until somebody accepts them. Saved basket › Requirements 2 wait Checkout service › Design 1 waits')
      expect(view(d)).toContain(`href="/o/acme/specs/SHOP/s/baskets/requirements?suggestion=${S1}"`)
      expect(view(d)).not.toContain('data-changes-again')
    })

    test('decided, and written while the reader looks', () => {
      const documents = changes().documents.map((x) => ({ ...x, waiting: 0, first: null }))
      expect(section(wrong({ waiting: 0, accepted: 2, rejected: 1, documents }))).toStartWith('The change in the documents All suggestions are decided: 2 accepted, 1 rejected. Saved basket › Requirements decided')
      expect(section(wrong({ waiting: 0, accepted: 3, documents }))).toContain('All 3 suggestions were accepted.')
      expect(view(wrong({ waiting: 0, accepted: 3, documents }))).not.toContain('?suggestion=')
      const writing = wrong({ status: 'writing', waiting: 0, documents: documents.map((x) => ({ ...x, suggestions: 0 })) })
      expect(section(writing)).toBe('The change in the documents The agent reads the documents and writes its suggestions. You do not have to wait here. Saved basket › Requirements Checkout service › Design')
    })

    test('it could not: why, the documents for a person, and "Try again" for who may', () => {
      const failed = (problem: string | null, may = { ...NOTHING, again: true }) => section(wrong({ status: 'failed', problem, waiting: 0, documents: changes().documents.map((x) => ({ ...x, suggestions: 0, waiting: 0, first: null })) }, { may }))
      expect(failed('nothing_written')).toBe('The change in the documents The agent found nothing to change. Change these documents yourself, or try again: Saved basket › Requirements Checkout service › Design Try again')
      expect(failed('no_ai_connection')).toContain('had no AI connection it could use. An Owner or Admin can check it under Settings, AI.')
      expect(failed('quota_exceeded')).toContain('The agent has done as much as it may for now')
      expect(failed('something_new')).toContain('The agent could not suggest anything.')
      expect(failed(null, NOTHING)).not.toContain('Try again Try')
      expect(failed('timeout', NOTHING)).toEndWith('Checkout service › Design')
      for (const problem of ['rate_limited', 'no_verdict', 'decider_left', 'no_right_side', 'connection_failing', 'connection_not_shared', 'plan_limit', 'canceled', 'feature_disabled']) expect(failed(problem)).not.toMatch(/specs\.|could not suggest anything/)
    })

    test('what is right changed since: do not accept it, and it can be suggested again', () => {
      expect(section(wrong({ outdated: true }, { may: { ...NOTHING, again: true } }))).toContain('What is right changed after the agent wrote this, so do not accept it any more.')
      expect(section(wrong({ outdated: true }, { may: { ...NOTHING, again: true } }))).toEndWith('Suggest it again')
      const over = { state: 'gone', ended: { why: 'agree', at: AT, commit: null, commitUrl: null, document: null, revision: null, sameAs: null } } as const
      expect(section(wrong({ outdated: true }, over))).toContain('3 suggestions wait for a decision. They still wait for somebody to decide them.')
      expect(section(wrong({ outdated: true }, over))).not.toContain('do not accept')
    })

    test('what it left with its reason, and a test with both texts, taken over by who may', () => {
      const tests = [{ id: PROJECT_ID, key: 'TC-7', title: 'A basket goes', state: 'waiting' as const, changes: [{ part: 'action' as const, step: 1, was: 'Wait 90 days', now: 'Wait <b>60</b> days' }, { part: 'title' as const, step: null, was: 'After 90', now: 'After 60' }] }]
      const d = wrong({ left: [{ document: design().document!, why: 'It is about another job.', isRequirement: false }], tests }, { may: { ...NOTHING, takeTests: true } })
      expect(section(d)).toEndWith('The agent left these as they are: Checkout service › Design : It is about another job. The agent would also change these tests: TC-7 A basket goes Step 2, what to do: Deletes: Wait 90 days Inserts: Wait <b>60</b> days Title: Deletes: After 90 Inserts: After 60 Change this test')
      expect(view(d)).not.toContain('<b>60')
      expect(section({ ...d, may: NOTHING })).not.toContain('Change this test')
      expect(section(wrong({ tests: [{ ...tests[0]!, state: 'taken' }] }, { may: { ...NOTHING, takeTests: true } }))).toEndWith('This test was changed.')
      expect(section(wrong({ tests: [{ ...tests[0]!, state: 'changed' }] }, { may: { ...NOTHING, takeTests: true } }))).toEndWith('Somebody changed this test since then, so change it there yourself.')
    })

    test('a requirement that says the old thing too is not changed with several others', () => {
      expect(section(wrong({ left: [{ document: requirement().document!, why: '', isRequirement: true }] }))).toEndWith('The agent left these as they are: Saved basket › Requirements : This requirement says the old thing too. A requirement is not changed together with others, so decide it by itself.')
    })

    test('beside the bug for the code: the documents that say the old thing too, and "Try again" that makes no second bug', () => {
      const beside = (o: Parameters<typeof changes>[0], again: boolean) => difference({ state: 'code_wrong', waits: false, decision: decision(1), item: bug(), may: { ...NOTHING, again }, changes: changes(o) })
      expect(section(beside({}, false))).toStartWith('The change in the documents 3 suggestions wait for a decision.')
      const failed = beside({ status: 'failed', problem: 'feature_disabled', waiting: 0 }, true)
      expect(section(failed)).toEndWith('Try again')
      expect(view(failed)).not.toContain('data-difference-make-bug')
      // no bug yet: that comes first, with its own button
      const none = view({ ...failed, item: null })
      expect(none).toContain('data-difference-make-bug')
      expect(none).not.toContain('data-changes-again')
    })

    test('it is not there where the code alone was wrong', () => {
      expect(view(difference({ state: 'code_wrong', waits: false, decision: decision(1), item: bug() }))).not.toContain('data-difference-changes')
      expect(view(difference())).not.toContain('data-difference-changes')
    })
  })

  test('the work item of a status that is not known yet', () => {
    expect(said(difference({ state: 'code_wrong', waits: false, decision: decision(1), item: { id: PROJECT_ID, key: 'SHOP-41', title: 'Keep a basket for 90 days', status: 'todo' } as never })).at(-1)).toBe('The bug for it: SHOP-41 Keep a basket for 90 days')
  })

  const ended = (o: Partial<NonNullable<Difference['ended']>>) => difference({ state: 'gone', waits: false, ended: { why: 'agree', at: AT, commit: null, commitUrl: null, document: null, revision: null, sameAs: null, ...o } })
  test('it ended by itself: the change, the document, the other difference, or the pull request that was closed', () => {
    expect(said(ended({ commit: '1a2b3c4d5e6f', commitUrl: 'https://github.test/c/1a2b3c4' }))).toEqual(['Both sides say the same now', expect.stringMatching(/^On .+, with the change 1a2b3c4 \(opens in a new tab\)$/)])
    expect(said(ended({ document: requirement().document }))[1]).toEndWith('with the new words of Saved basket')
    expect(said(ended({ why: 'same', sameAs: 9 }))).toEqual(['It is the same as another difference', 'Open difference 9'])
    expect(said(ended({ why: 'not_merged' }))[0]).toBe('Pull request 214 was closed without a merge')
    expect(said(ended({}))).toHaveLength(2)
  })
  test('a commit that ended it, such as a merge taken back, brought the lines of now: they do not stand under the pull request (#2231)', () => {
    const cardsOf = (d: Difference) => textOf(render(<SideCards difference={d} />))
    expect(cardsOf(ended({ document: requirement().document }))).toContain('Pull request 214')
    expect(cardsOf(ended({ commit: '1a2b3c4d5e6f' }))).not.toContain('Pull request 214')
  })

  test('Next leads to the next one that waits; after the last one it leads home', () => {
    const d = difference({ state: 'not_a_difference', waits: false, decision: decision(null, 'x') })
    expect(view(d, { next: { href: '/o/acme/specs/SHOP/differences/15', onPress() {} } })).toMatch(/<a[^>]*href="\/o\/acme\/specs\/SHOP\/differences\/15"/)
    expect(textOf(view(d, { next: null }))).toContain("To the project's home")
    expect(textOf(view(d))).not.toContain('Next')
  })
})

describe('the sentences above', () => {
  test('since when, and between what', () => {
    expect(sinceWords(difference(), t)).toMatch(/^The code and the requirement say different things since pull request 214 was merged (on|at) .+\.$/)
    expect(sinceWords(difference({ pullRequest: null }), t)).toMatch(/^The code and the requirement say different things\. This was found .+\.$/)
    expect(sinceWords(difference({ beforeMerge: true, pullRequest: { ...difference().pullRequest!, mergedAt: null } }), t)).toBe('The code and the requirement say different things in pull request 214, which is not merged yet. Nobody has to answer before that.')
    expect(sinceWords(difference({ state: 'gone' }), t)).toContain('said different things after pull request 214 was merged')
    expect(sinceWords(difference({ places: [requirement(), code({ gone: true })] }), t)).toStartWith('Only one side is still there.')
    expect(sinceWords(difference({ places: [requirement(), design({ value: '30 days' }), code()] }), t)).toStartWith('The requirement, the design, and the code say different things')
  })

  describe('who changed the code, when a commit came without a pull request', () => {
    const SHA = 'c'.repeat(40)
    const LATE = '2026-12-22T09:05:00.000Z'
    const pushed = (o: { name?: string | null; words?: string | null; url?: string | null; since?: string | null } = {}) =>
      code({ since: o.since === undefined ? LATE : o.since, by: o.name === null ? null : { userId: null, name: o.name ?? 'Ana Perez' }, code: { ...code().code!, change: { commit: SHA, url: o.url === undefined ? `https://github.test/octo-org/shop/commit/${SHA}` : o.url, words: o.words === undefined ? 'Baskets after two weeks' : o.words } } })
    const of = (places: Difference['places'], o: Partial<Difference> = {}) => difference({ pullRequest: null, places, ...o })

    test('the sentence says it when the change came after the words of the documents, and only then', () => {
      expect(sinceWords(of([requirement(), design(), pushed()]), t)).toMatch(/^The code and the requirement say different things since Ana Perez changed the code on .+\.$/)
      expect(sinceWords(of([requirement(), pushed()], { state: 'gone' }), t)).toMatch(/said different things after Ana Perez changed the code/)
      // a document has its words since later, or nobody knows since when; nobody knows whose commit it was; two places in the code
      for (const places of [[requirement({ since: '2026-12-23T09:05:00.000Z' }), pushed()], [requirement(), design({ since: null }), pushed()], [requirement(), pushed({ name: null })], [requirement(), pushed({ since: null })], [requirement(), pushed(), pushed()]]) {
        expect(sinceWords(of(places), t)).toMatch(/This was found/)
      }
    })

    test('a commit after the merge counts more than the pull request, one before it does not', () => {
      expect(sinceWords(difference({ places: [requirement(), pushed()] }), t)).toContain('since Ana Perez changed the code')
      expect(sinceWords(difference({ places: [requirement(), pushed({ since: '2026-12-20T16:39:00.000Z' })] }), t)).toContain('since pull request 214 was merged')
      expect(textOf(view(difference({ places: [requirement(), pushed()] })))).toContain('"Baskets after two weeks"')
      expect(textOf(view(difference({ places: [requirement(), pushed({ since: '2026-12-20T16:39:00.000Z' })] })))).toContain('Pull request 214')
    })

    test('the card of the code has the name, the day and the words, with the way to the commit', () => {
      const html = view(of([requirement(), pushed()]))
      expect(textOf(html)).toContain(`Changed by Ana Perez, ${formatDate(LATE)}: "Baskets after two weeks"`)
      expect(html).toContain(`href="https://github.test/octo-org/shop/commit/${SHA}"`)
      // without words the commit itself, without a name the day, without a page of the host no link
      expect(textOf(view(of([requirement(), pushed({ words: null })])))).toContain(`: commit ${SHA.slice(0, 7)}`)
      expect(textOf(view(of([requirement(), pushed({ name: null })])))).toContain(`Changed on ${formatDate(LATE)}: "Baskets`)
      expect(textOf(view(of([requirement(), pushed({ name: null, since: null })])))).toContain('Changed with "Baskets')
      expect(view(of([requirement(), pushed({ url: null })]))).not.toContain('/commit/')
    })
  })

  test('whom it waits for', () => {
    const of = (o: Partial<Difference>) => standingWords(difference(o), t)
    expect([
      of({}),
      of({ waitsForMe: false }),
      of({ waitsForMe: false, responsible: null }),
      of({ waitsForMe: false, state: 'asked', asked: { person: VICTOR, by: OLIVIA, at: AT, words: null } }),
      of({ waits: false, waitsForMe: false }),
      of({ waits: false, waitsForMe: false, beforeMerge: true }),
      of({ waits: false, waitsForMe: false, state: 'text_wrong' }),
      of({ waits: false, waitsForMe: false, state: 'gone' }),
    ]).toEqual(['Waits for you', 'Waits for Olivia Owner', 'Waits, and nobody looks after it', 'Waits for Victor Viewer', 'Nothing to answer now', 'Found before the merge', 'Answered', 'Ended'])
  })
})

test('"Ask about it" tells the agent what each side says and where, and leaves the answer to the person', () => {
  const d = difference({ places: [requirement(), design({ says: null, value: null }), code()] })
  expect(questionAbout(d, t)).toBe(
    [
      'Look at difference 12, "How long is a basket kept?" These places say different things:',
      '- Requirement (Saved basket, 2.2): "90 days"',
      '- Design (Checkout service, Clearing job): it says nothing about it',
      '- Code (jobs/clear-baskets.ts:14): "60 days"',
      'What speaks for each side? Read the places and what stands around them. I decide which one is right.',
    ].join('\n'),
  )
  expect(questionAbout(difference({ places: [requirement({ gone: true }), code({ readable: false, says: null, value: null, code: null })] }), t)).toContain('- Code: I cannot open it')
})

describe('the AI provider refuses', () => {
  const shown = (o: Parameters<typeof changes>[0]) => {
    const d = difference({ state: 'text_wrong', waits: false, decision: { by: OLIVIA, at: AT, reason: null, right: 3 }, may: { ...NOTHING, again: true }, changes: changes(o), updatedAt: minutesAgo(2) })
    return renderRefused(<DifferenceView client={client} org={org} project={{ id: REFUSED_PROJECT, key: 'SHOP' }} difference={d} onChanged={() => {}} reload={async () => {}} />)
  }
  test('where the agent suggested nothing for no reason of its own, an owner reads why', async () => {
    expect(refusals(await shown({ status: 'failed', problem: 'turn_failed' }))).toBe(1)
    expect(refusals(await shown({ status: 'failed', problem: 'nothing_written' }))).toBe(0)
    expect(refusals(await shown({ status: 'written' }))).toBe(0)
  })
})
