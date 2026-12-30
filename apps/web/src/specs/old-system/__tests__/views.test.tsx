/** OLD-1: what the page draws: the cards, what is next, a piece of code, and the first visit. Clicks are in the browser test. */
import { describe, expect, test } from 'bun:test'
import type { OldSystem, OldSystemNext } from '@nexgile/platform-client'
import { ALLOWED, project, render, textOf } from '../../__tests__/fixtures'
import { FirstSystem } from '../OldSystemPage'
import { CheckedRules, SecondLooks } from '../CheckStep'
import { inCard, NextStep } from '../NextStep'
import { DecideButtons, Looks, PieceKind } from '../Pieces'
import { UnknownKinds } from '../ReadStep'
import { StepCards } from '../StepCards'
import { AT, checked, OLIVIA, piece, POLICY, step, steps, STEPS, system, uid } from './fixtures'

const nothing = () => {}

describe('the cards', () => {
  const cards = (over: Partial<Parameters<typeof StepCards>[0]> = {}) => render(<StepCards steps={STEPS} open="write" panelId="work" mayAct onOpen={nothing} {...over} />)
  const names = (html: string) => [...html.matchAll(/<li>(.*?)<\/li>/gs)].map(([row]) => textOf(row.replace(/<span class="old-step-mark" aria-hidden="true">.*?<\/span><span class="old-step-name"/gs, '<span class="old-step-name"')))
  test('are a list of buttons that say their state in words, and which one is open', () => {
    const html = cards()
    expect(html).toContain('<ol role="list" aria-label="The seven steps"')
    expect(names(html)).toEqual([
      'Read : done . 2,140 programs and jobs',
      'Sort : done . 61% is business, the rest is technical',
      'Write : done . 8,420 rules in plain words',
      'Check : done . 8,102 in line with the code, 318 written again',
      'Compare : done . 266 differ from the handbook',
      'Experts : going on . 148 of 400 asked rules are confirmed',
      'Publish : not begun . not yet pages, Excel, PDF, JSON',
    ])
    expect([...html.matchAll(/aria-expanded="(\w+)" aria-controls="work"/g)].map((m) => m[1])).toEqual(['false', 'false', 'true', 'false', 'false', 'false', 'false'])
  })
  test('a step keeps its number of the seven, also when one is left out', () => {
    const marks = (html: string) => [...html.matchAll(/class="old-step-mark" aria-hidden="true">(.*?)<\/span>/gs)].map((m) => (m[1]!.startsWith('<svg') ? /lucide-([a-z-]+)/.exec(m[1]!)![1] : m[1]))
    expect(marks(cards({ steps: steps(step('sort', 'needs_you', {}, 'pieces_to_decide'), step('compare', 'not_begun', {}), step('check', 'unavailable', null)) }))).toEqual(['check', '2', 'check', 'circle-alert', '5', 'loader-circle', '7'])
  })
  test('a reader is not told that a step waits for them', () => {
    const needs = steps(step('sort', 'needs_you', {}, 'pieces_to_decide'))
    expect(names(cards({ steps: needs }))[1]).toContain('needs you')
    expect(names(cards({ steps: needs, mayAct: false }))[1]).toContain('waits for somebody')
  })
  test('nor somebody who edits the project, when only the person whose run it was can go on', () => {
    const needs = steps(step('write', 'needs_you', { toReview: 2, toReviewBy: OLIVIA }, 'documents_to_review'))
    expect(names(cards({ steps: needs, userId: OLIVIA.id }))[2]).toContain('needs you')
    expect(names(cards({ steps: needs, userId: uid(99) }))[2]).toContain('waits for somebody')
  })
})

describe('what was not read', () => {
  const text = (kinds: Parameters<typeof UnknownKinds>[0]['kinds']) => textOf(render(<UnknownKinds kinds={kinds} />))
  test('is named with its kinds and their number, because the page would say otherwise that this is all', () => {
    expect(text([{ ending: '.prg', files: 1_200 }, { ending: '.scx', files: 40 }, { ending: '', files: 3 }, { ending: null, files: 7 }])).toEndWith(
      '1,250 files were not read, because Nexgile does not know their kind: 1,200 .prg, 40 .scx, 3 without an ending, and 7 of other kinds. If some of them are code of the old system, their rules are missing here.',
    )
    expect(text([{ ending: '.prg', files: 1 }])).toEndWith('One file was not read, because Nexgile does not know its kind: 1 .prg. If it is code of the old system, its rules are missing here.')
  })
})

describe('what is next', () => {
  const show = (over: Partial<OldSystem>, props: Partial<Parameters<typeof NextStep>[0]> = {}) => render(<NextStep system={system(over)} mayStart mayBudget={false} acceptHref={null} onGo={nothing} onShow={nothing} onAuto={nothing} {...props} />)
  const next = (over: Partial<OldSystemNext> = {}): OldSystemNext => ({ step: 'sort', action: 'start', id: uid(60), repositoryIds: [], startsItself: false, money: { budgetUsd: null, spentUsd: 0, estimate: { lowUsd: 0.11, highUsd: 1.07, measured: false } }, whole: null, ...over })
  const begun = steps(step('sort', 'not_begun', { businessShare: null }))
  test('goes on with the handbook for rules that are newer than the comparison, and says how many', () => {
    const newer = steps(step('compare', 'needs_you', { rules: { all: 5_120, looked: 4_999, left: 121 } }, 'rules_left'))
    const html = show({ next: next({ step: 'compare', id: uid(80) }), steps: newer })
    expect(textOf(html)).toStartWith('Question: Next: compare with the handbook 121 rules were not looked for in the handbook yet. It costs about $0.11 to $1.07.')
    expect(html.match(/<button/g)).toHaveLength(1)
  })
  test('is one step with its cost and one button', () => {
    const html = show({ next: next(), steps: begun })
    expect(textOf(html)).toBe('Question: Next: sort the code Two agents say of each piece of code whether it is about the business or only technical. It costs about $0.11 to $1.07. Sort the code')
    expect(html.match(/<button/g)).toHaveLength(1)
  })
  test('a model without a price: the step says that its cost is not known, nothing is added up, and no amount stops the steps', () => {
    const whole = { lowUsd: 0.6, highUsd: 9.1, steps: ['sort', 'write'] as Array<'sort' | 'write'> }
    const card = textOf(show({ next: next({ whole }), steps: begun }, { isUnpriced: true }))
    expect(card).toContain("What this costs is not known: nobody entered a price for the agent's model.")
    expect(card).not.toContain('$')
    const auto = { budgetUsd: 10, spentUsd: 0, by: null, at: '2026-12-22T09:00:00.000Z', error: null }
    expect(textOf(show({ next: next({ startsItself: true }), steps: begun, auto }, { isUnpriced: true }))).toContain('The next step starts by itself, and no amount stops it')
    expect(textOf(show({ next: next(), steps: begun, auto }, { isUnpriced: true }))).toContain('Once a person has done this, the next step starts by itself, and no amount stops it')
    expect(textOf(show({ next: null, steps: steps(), auto }, { isUnpriced: true }))).toContain('No step is left to start by itself now. New code is still sorted, and no amount stops that')
    // one that stopped says why, as before
    expect(textOf(show({ next: next(), steps: begun, auto: { ...auto, error: 'budget' } }, { isUnpriced: true }))).toContain('there is not enough left of the amount')
  })
  test('says what all steps that are left cost together, before the first one, and what is not in it', () => {
    const whole = { lowUsd: 0.6, highUsd: 9.1, steps: ['sort', 'write', 'check'] as Array<'sort' | 'write' | 'check' | 'compare'> }
    const line = (html: string) => /data-old-next-whole=""[^>]*>([^<]*)</.exec(html)?.[1]
    const without = steps(step('sort', 'not_begun', { businessShare: null }), step('compare', 'not_begun', { planId: null, name: null }))
    expect(line(show({ next: next({ whole }), steps: without }))).toBe('All steps that are left cost about $0.60 to $9.10 together (Sort, Write, and Check). A comparison with an old handbook is not in it, because none is chosen yet.')
    const chosen = steps(step('sort', 'not_begun', { businessShare: null }), step('compare', 'not_begun', { planId: uid(61), name: 'Handbook' }))
    expect(line(show({ next: next({ whole: { ...whole, steps: [...whole.steps, 'compare'] } }), steps: chosen }))).toBe('All steps that are left cost about $0.60 to $9.10 together (Sort, Write, Check, and Compare).')
    // where nobody says what comes after, there is no line
    expect(line(show({ next: next(), steps: without }))).toBeUndefined()
  })
  test('one that stopped says why and goes on where it was, with what it cost', () => {
    const html = show({ next: next({ money: { budgetUsd: 1, spentUsd: 0.98, estimate: { lowUsd: 0.2, highUsd: 0.4, measured: true } } }), steps: steps(step('sort', 'needs_you', {}, 'budget')) })
    expect(textOf(html)).toBe('Question: Next: sort the code It paused, because the amount for it is spent. It costs about $0.20 to $0.40. $0.98 is spent already. Go on')
  })
  test('what does not fit in the card stands whole under it, and nothing is cut', () => {
    const write = steps(step('write', 'not_begun', {}, 'planned'))
    const html = show({ next: next({ step: 'write' }), steps: write })
    expect(textOf(html)).toBe('Question: Next: write the rules An agent reads one area of the code after the other and writes its rules in plain words. It costs about $0.11 to $1.07. Show it Somebody who manages this project says first what it may cost.')
    expect(html).toContain('data-old-next-more')
    // a card without more has no empty line
    expect(show({ next: next(), steps: begun })).not.toContain('data-old-next-more')
    const long = `${'x'.repeat(150)}.`
    expect(inCard([long, 'Short.', 'More.'])).toEqual({ text: `${long} Short.`, below: 'More.' })
    expect(inCard([long, 'It is longer.', 'S.'])).toEqual({ text: long, below: 'It is longer. S.' })
    expect(inCard([long])).toEqual({ text: long, below: '' })
  })
  test('without the right to see costs there is no amount, and without the right to start no button', () => {
    expect(textOf(show({ next: next({ money: null }), steps: begun }))).not.toContain('$')
    const reader = show({ next: next({ money: null }), steps: begun }, { mayStart: false })
    expect(reader).not.toContain('<button')
    expect(textOf(reader)).toEndWith('Somebody who edits this project can start it.')
  })
  test('who manages the money can let the steps go on by themselves, and everybody sees that they do', () => {
    expect(textOf(show({ next: next(), steps: begun }, { mayBudget: true }))).toEndWith('Sort the code Go on by itself…')
    const auto = { budgetUsd: 40, spentUsd: 3.2, by: OLIVIA, at: AT, error: null }
    const itself = next({ startsItself: true })
    const on = show({ next: itself, steps: begun, auto }, { mayBudget: true })
    // no question that waits for an answer: it says when it begins, and whoever cannot wait presses
    expect(textOf(on)).toBe('Good to know: Next: sort the code It starts by itself within a few minutes. You can leave this page. It costs about $0.11 to $1.07. Start it now Two agents say of each piece of code whether it is about the business or only technical. The next step starts by itself while all steps together cost less than $40.00. They cost $3.20 until now. Olivia Owner allowed it.')
    expect(on.match(/<button/g)).toHaveLength(1)
    // who may not see what it costs, or not start it, reads the same
    expect(textOf(show({ next: { ...itself, money: null }, steps: begun, auto: null }, { mayStart: false }))).toBe('Next: sort the code It starts by itself within a few minutes. You can leave this page. Two agents say of each piece of code whether it is about the business or only technical.')
    // nor does it wait for an amount that somebody says first
    const toWrite = { step: 'write' as const, money: { budgetUsd: null, spentUsd: 0, estimate: null } }
    const planned = steps(step('write', 'not_begun', {}, 'planned'))
    expect(textOf(show({ next: next(toWrite), steps: planned, auto: null }))).toContain('says first what it may cost')
    expect(textOf(show({ next: next({ ...toWrite, startsItself: true }), steps: planned, auto }))).not.toContain('says first what it may cost')
    expect(textOf(show({ next: next(), steps: begun, auto: { ...auto, error: 'budget' } }, { mayBudget: true }))).toEndWith('Go on by itself… The next step did not start by itself: there is not enough left of the amount. The steps cost $3.20 of $40.00.')
    // it says that a step starts by itself only while one does
    const after = 'Once a person has done this, the next step starts by itself, while all steps together cost less than $40.00.'
    const line = (over: Partial<OldSystem>) => textOf(show({ auto, ...over }))
    expect(line({ next: next({ action: 'continue' }), steps: steps(step('sort', 'needs_you', {}, 'person')) })).toContain(after)
    for (const reason of ['documents_to_review', 'texts_to_accept'] as const) expect(line({ steps: steps(step('write', 'needs_you', { toReview: 1, toAccept: 1 }, reason)) })).toContain(after)
    expect(line({ steps: steps(step('check', 'needs_you', checked({ toAccept: 1 }), 'words_to_accept')) })).toContain(after)
    for (const s of [step('sort', 'going'), step('read', 'going'), step('write', 'not_begun', {}, 'planning'), step('compare', 'unavailable', null)]) expect(line({ steps: steps(s) })).toContain('The next step starts by itself while')
    for (const s of [step('experts'), step('experts', 'going'), step('publish', 'going'), step('compare', 'needs_you', {}, 'differences_to_decide'), step('check', 'needs_you', checked({ person: 2 }), 'rules_to_decide')]) expect(line({ steps: steps(s) })).toContain('No step is left to start by itself now. New code is still sorted, while all steps together cost less than $40.00. They cost $3.20 until now.')
    for (const error of ['not_allowed', 'agent_unavailable'] as const) expect(textOf(show({ auto: { ...auto, error } }))).toContain('The next step did not start by itself, because')
  })
  test('the check says what it is for, waits for its amount like the writing, and leads to the rules to decide', () => {
    const left = steps(step('check', 'not_begun', checked({ agree: 0, again: 0, left: 8_420 })))
    expect(textOf(show({ next: next({ step: 'check', action: 'plan', id: null, money: null }), steps: left }))).toBe('Question: Next: check the rules Another agent reads each rule beside its lines of code. What is wrong is written again. See the rules')
    const planned = steps(step('check', 'not_begun', checked({ agree: 0, again: 0, left: 8_420 }), 'planned'))
    const start = (mayBudget: boolean, budgetUsd: number | null) => textOf(show({ next: next({ step: 'check', money: { budgetUsd, spentUsd: 0, estimate: { lowUsd: 4, highUsd: 9, measured: false } } }), steps: planned }, { mayBudget }))
    expect(start(false, 40)).toContain('It costs about $4.00 to $9.00.')
    expect(start(false, 40)).toEndWith('Check the rules')
    expect(start(false, null)).not.toEndWith('Check the rules')
    expect(textOf(show({ steps: steps(step('check', 'needs_you', checked({ person: 2 }), 'rules_to_decide')) }))).toBe('Question: Check waits for you 2 rules wait for somebody to say what is right. Show it')
    expect(textOf(show({ steps: steps(step('check', 'needs_you', checked({ person: 2 }), 'rules_to_decide')) }, { mayStart: false }))).toBe('Check waits for somebody who edits this project.')
  })
  test('when all is done but publishing: that, also for who may only read, and only with rules and where it is allowed', () => {
    const done = (...more: Parameters<typeof steps>) => show({ steps: steps(step('experts'), ...more) })
    const says = 'Question: Next: publish what the system does Everybody can read the rules then, as pages, Excel, PDF or JSON, each with its proof. Show it'
    expect(textOf(done())).toBe(says)
    expect(textOf(show({ steps: steps(step('experts')) }, { mayStart: false }))).toBe(says)
    expect(textOf(done(step('write', 'done', { rules: 0 })))).toBe('Nothing waits to be started.')
    expect(textOf(done(step('publish', 'not_begun', {}, 'switched_off')))).toBe('Nothing waits to be started.')
    expect(textOf(done(step('publish', 'going')))).toBe('Publish is going on. You can leave this page.')
  })
  test('documents that one person alone can create wait for them by name, without a button that leads nowhere', () => {
    const review = (toReviewBy: typeof OLIVIA | null) => ({ steps: steps(step('write', 'needs_you', { toReview: 1, toReviewBy }, 'documents_to_review')) })
    expect(textOf(show(review(OLIVIA), { userId: OLIVIA.id }))).toBe('Question: Write waits for you 1 document waits for somebody to review and create it. Show it')
    const other = show(review(OLIVIA), { userId: uid(99) })
    expect(textOf(other)).toBe('Write waits for Olivia Owner.')
    expect(other).not.toContain('<button')
    expect(textOf(show(review(OLIVIA), { userId: uid(99), mayStart: false }))).toBe('Write waits for Olivia Owner.')
    // their account is gone: whoever edits the project sees what there is
    expect(textOf(show(review(null), { userId: uid(99) }))).toContain('Write waits for you')
  })
  test('else it is what waits for a person, what goes on, or nothing', () => {
    expect(textOf(show({ steps: steps(step('sort', 'needs_you', { person: 2 }, 'pieces_to_decide')) }))).toBe('Question: Sort waits for you The agents do not agree about 2 pieces of code. Please decide. Show it')
    expect(textOf(show({ steps: steps(step('sort', 'needs_you', { person: 2 }, 'pieces_to_decide')) }, { mayStart: false }))).toBe('Sort waits for somebody who edits this project.')
    // the text of new documents is accepted where it stands
    const accept = { steps: steps(step('write', 'needs_you', { toAccept: 2 }, 'texts_to_accept')) }
    const link = show(accept, { acceptHref: '/o/acme/specs/POL/features/reminders?source=agent' })
    expect(textOf(link)).toBe('Question: Write waits for you 2 new documents hold the text of the agent as suggestions. Their rules count once somebody accepts them. Read and accept')
    expect(link).toContain('href="/o/acme/specs/POL/features/reminders?source=agent"')
    // … or that of all documents at once, for who may
    const all = { acceptHref: '/x', onAcceptAll: async () => undefined }
    expect(textOf(show(accept, all))).toEndWith('Read and accept Accept all')
    expect(textOf(show(accept, { ...all, acceptHref: null }))).toEndWith('Show it')
    expect(textOf(show({ steps: steps(step('sort', 'needs_you', { person: 2 }, 'pieces_to_decide')) }, all))).not.toContain('Accept all')
    expect(textOf(show(accept, { mayStart: false, acceptHref: '/x' }))).toBe('Write waits for somebody who edits this project.')
    // the same for the new words of rules that the code does not bear out
    const words = { steps: steps(step('check', 'needs_you', checked({ toAccept: 2 }), 'words_to_accept')) }
    expect(textOf(show(words, all))).toBe('Question: Check waits for you For 2 rules the check found new words, because the old ones do not say what the code does. They wait in the documents until somebody accepts them. Read and accept Accept all')
    expect(textOf(show(words, { ...all, onAcceptAll: undefined }))).toEndWith('Read and accept')
    expect(textOf(show(words, { mayStart: false, acceptHref: '/x' }))).toBe('Check waits for somebody who edits this project.')
    expect(textOf(show({}))).toBe('Experts is going on. You can leave this page.')
    expect(textOf(show({ steps: steps(step('experts'), step('publish')) }))).toBe('Nothing waits to be started.')
    expect(textOf(show({ steps: steps(step('experts'), step('check', 'unavailable', null)) }))).toBe('What is next is not known now, because a step cannot be read.')
  })
})

describe('the step Check', () => {
  const ways = { runHref: (id: string) => `/recovery?run=${id}`, ruleHref: (feature: string, anchor: string) => `/features/${feature}?place=${anchor}`, mayEdit: true }
  const rules = (over: Parameters<typeof checked>[0], shownRun: string | null = uid(71), mayEdit = true) => render(<CheckedRules rules={checked(over).rules!} shownRun={shownRun} {...ways} mayEdit={mayEdit} />)
  const facts = (html: string) => [...html.matchAll(/data-old-fact="(\w+)"/g)].map((m) => m[1])
  test('has a number only for what there is', () => {
    expect(facts(rules({}))).toEqual(['agree', 'again'])
    expect(textOf(rules({}))).toStartWith('Agree with the code 8,102 of 8,420 Written again before they agreed 318')
    expect(facts(rules({ toAccept: 1, person: 2, decided: 3, left: 4, hidden: 5, noCode: 13 }))).toEqual(['agree', 'again', 'toAccept', 'person', 'decided', 'left', 'hidden', 'noCode'])
    expect(textOf(rules({ noCode: 13 }))).toContain('Name no lines of code 13')
    // nothing is checked yet: a row of zeros says nothing
    expect(facts(rules({ agree: 0, again: 0, left: 8_420 }))).toEqual([])
    expect(textOf(rules({ agree: 0, again: 0, left: 8_420 }))).toStartWith('An agent that did not write a rule reads it')
  })
  test('leads to the rules in new words, which are not compared with their code before somebody says that it still fits', () => {
    const rewordedFirst = [{ name: 'late', title: 'Late <premiums>', anchor: 'REQ-LAT-001' }, { name: 'late', title: 'Late <premiums>', anchor: 'REQ-LAT-002~2' }]
    const html = rules({ reworded: 1_202, rewordedFirst })
    expect(facts(html)).toEqual(['agree', 'again', 'reworded'])
    expect(textOf(html)).toContain('Words changed since their code was named 1,202')
    expect(textOf(html)).toContain('press Still right at its lines if they do what it says now. Then it is checked. REQ-LAT-001 in Late <premiums> REQ-LAT-002 in Late <premiums> And 1,200 more')
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual(['/features/late?place=REQ-LAT-001', '/features/late?place=REQ-LAT-002~2'])
    // also when it is the only rule: nothing is checked, and the page says why
    const alone = { withCode: 0, agree: 0, again: 0, reworded: 1, rewordedFirst: rewordedFirst.slice(0, 1) }
    expect(facts(rules(alone))).toEqual(['reworded'])
    expect(textOf(rules(alone))).not.toContain('more')
    // who may not write is not told to press
    expect(textOf(rules(alone, null, false))).toContain('until somebody says that the lines still fit. REQ-LAT-001 in')
    expect(textOf(rules(alone, null, false))).not.toContain('press')
    expect(rules({})).not.toContain('data-old-check-reworded')
  })
  test('leads to the new words that wait, and lets who may accept all of them', () => {
    const words = (toAccept: number, accept: Parameters<typeof CheckedRules>[0]['accept']) => render(<CheckedRules rules={checked({ toAccept }).rules!} shownRun={uid(71)} {...ways} accept={accept} />)
    const all = { isBusy: false, onPress: async () => undefined }
    const html = words(3, { href: '/features/late?source=agent', all })
    expect([html.match(/data-old-check-words="(\d+)"/)?.[1], html.includes('href="/features/late?source=agent"'), textOf(html)]).toEqual(['3', true, expect.stringContaining('New words to accept 3 Read and accept Accept all')])
    expect(words(3, { href: '/x', all: { ...all, isBusy: true } })).toContain('aria-busy="true"')
    expect(textOf(words(3, { href: '/x', all: null }))).not.toContain('Accept all')
    expect(words(0, { href: '/x', all })).not.toContain('data-old-check-words')
    expect(words(3, null)).not.toContain('data-old-check-words')
  })
  test('leads to the rules that wait in runs that it does not show itself', () => {
    const personIn = [{ runId: uid(71), rules: 2 }, { runId: uid(72), rules: 1 }, { runId: uid(73), rules: 1_200 }]
    const html = rules({ person: 1_203, personIn })
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([uid(72), uid(73)].map((id) => `/recovery?run=${id}`))
    expect(textOf(html)).toEndWith('Decide about 1 rule Decide about 1,200 rules')
    expect(rules({ person: 2, personIn: personIn.slice(0, 1) })).not.toContain('href')
  })
  test('leads to the list of the rules where no run shows it here', () => {
    const at = (over: Parameters<typeof checked>[0], shownRun: string | null, list = { href: '/old-system?step=write&rules=all', onOpen: () => {} }) => render(<CheckedRules rules={checked(over).rules!} shownRun={shownRun} {...ways} list={list} />)
    expect(at({}, null)).toContain('href="/old-system?step=write&amp;rules=all"')
    expect(textOf(at({}, null))).toEndWith('Read the rules beside their code')
    expect(at({}, uid(71))).not.toContain('data-old-check-list')
    // nothing was read beside its code yet
    expect(at({ agree: 0, again: 0, left: 8_420 }, null)).not.toContain('data-old-check-list')
  })
  test('has the second look below, with a heading only when the rules stand above it', () => {
    const numbers = (over: object) => ({ ...(step('check').numbers as object), ...over }) as never
    const under = render(<SecondLooks numbers={numbers({})} featuresHref="/features" under />)
    expect(textOf(under)).toStartWith('What nobody wrote yet ')
    expect(facts(under)).toEqual(['looked', 'same', 'different', 'onlyDocument', 'onlyCode'])
    const alone = render(<SecondLooks numbers={numbers({ looked: 0 })} featuresHref="/features" under={false} />)
    expect([alone.includes('<h3'), facts(alone), alone.includes('href="/features"')]).toEqual([false, [], true])
  })
})

describe('a piece of code', () => {
  test('has what each agent said, and the third look only when there was one', () => {
    expect(textOf(render(<Looks piece={piece()} />))).toBe('First look: does it say something about the business? Business : It sends a reminder after 14 days. Second look: must a new system do the same? Technical : It only writes a file.')
    const third = render(<Looks piece={piece({ looks: { first: { kind: 'business', why: '' }, second: null, third: { kind: 'mixed', why: 'Both.', sure: false } } })} />)
    expect(textOf(third)).toBe('First look: does it say something about the business? Business Second look: must a new system do the same? No answer yet Third look, by a stronger model that knew both Both : Both. It was not sure.')
    expect(render(<Looks piece={piece({ looks: { first: null, second: null, third: null } })} />)).toBe('')
  })
  test('is decided with one press, and what it is now is marked', () => {
    const html = render(<DecideButtons kind="mixed" busy={false} name="2200-REMIND" onDecide={nothing} />)
    expect(html).toContain('aria-label="What is 2200-REMIND about?"')
    expect([...html.matchAll(/aria-pressed="(\w+)"/g)].map((m) => m[1])).toEqual(['false', 'false', 'true'])
    expect(textOf(html)).toBe('Business Technical Both')
  })
  test('says its kind, or what it waits for', () => {
    const kind = (over: Parameters<typeof piece>[0]) => textOf(render(<PieceKind piece={piece(over)} />))
    expect([kind({ kind: 'business', state: 'settled' }), kind({}), kind({ state: 'waiting' })]).toEqual(['Business', 'Waits for a person', 'Not sorted yet'])
  })
})

describe('the first visit', () => {
  const first = (role: keyof typeof ALLOWED, view: Partial<Parameters<typeof FirstSystem>[0]['view']>, takesUploads = false) =>
    render(<FirstSystem view={{ free: [POLICY], allowed: ['create'], ...view }} project={project({ allowed: ALLOWED[role] })} orgSlug="acme-dev" takesUploads={takesUploads} onAdd={nothing} />)
  test('says what it is for, with one button', () => {
    const html = first('editor', {})
    expect(textOf(html)).toBe('What does your old system do? Nexgile reads the code of an old system, writes its rules in plain words, and has your experts confirm them. It starts with reading, which costs nothing. Read an old system')
    expect(html.match(/<button/g)).toHaveLength(1)
  })
  test('without a repository leads to connecting one, for who may', () => {
    expect(first('owner', { free: [] })).toMatch(/<a [^>]*href="\/o\/acme-dev\/specs\/NEX\/settings\/repositories\?for=old-system"[^>]*>Connect a repository/)
    const reader = first('viewer', { free: [] , allowed: ['create'] })
    expect(textOf(reader)).toEndWith('No repository is connected yet. Somebody who manages this project can connect one.')
    expect(reader).not.toContain('<button')
  })
  test('code that is in no repository comes as files, for who may add it, and only as long as there is nothing to read', () => {
    const html = first('owner', { free: [] }, true)
    expect(textOf(html)).toEndWith('Connect a repository Upload its files')
    expect(html).toMatch(/<button[^>]*>Upload its files/)
    for (const other of [first('owner', { free: [] }), first('owner', {}, true), first('viewer', { free: [] }, true), first('viewer', { allowed: [] }, true)]) expect(textOf(other)).not.toContain('Upload its files')
  })
  test('a reader sees what it is for and no button', () => {
    const html = first('viewer', { allowed: [] })
    expect(textOf(html)).toEndWith('Nobody has begun yet. Somebody who edits this project can.')
    expect(html).not.toMatch(/<button|<a /)
  })
})
