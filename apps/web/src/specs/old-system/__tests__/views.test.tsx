/** OLD-1: what the page draws: the cards, what is next, a piece of code, and the first visit. Clicks are in the browser test. */
import { describe, expect, test } from 'bun:test'
import type { OldSystem, OldSystemNext } from '@nexgile/platform-client'
import { ALLOWED, project, render, textOf } from '../../__tests__/fixtures'
import { FirstSystem } from '../OldSystemPage'
import { NextStep } from '../NextStep'
import { DecideButtons, Looks, PieceKind } from '../Pieces'
import { StepCards } from '../StepCards'
import { AT, OLIVIA, piece, POLICY, step, steps, STEPS, system, uid } from './fixtures'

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
      'Check : done . 8,102 agree with the code, 318 do not',
      'Compare : done . 266 differ from the handbook',
      'Experts : going on . 148 of 400 asked rules are confirmed',
      'Publish : coming . coming pages, Excel, JSON',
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
})

describe('what is next', () => {
  const show = (over: Partial<OldSystem>, props: Partial<Parameters<typeof NextStep>[0]> = {}) => render(<NextStep system={system(over)} mayStart mayBudget={false} acceptHref={null} onGo={nothing} onShow={nothing} onAuto={nothing} {...props} />)
  const next = (over: Partial<OldSystemNext> = {}): OldSystemNext => ({ step: 'sort', action: 'start', id: uid(60), repositoryIds: [], money: { budgetUsd: null, spentUsd: 0, estimate: { lowUsd: 0.11, highUsd: 1.07, measured: false } }, ...over })
  const begun = steps(step('sort', 'not_begun', { businessShare: null }))
  test('is one step with its cost and one button', () => {
    const html = show({ next: next(), steps: begun })
    expect(textOf(html)).toBe('Question: Next: sort the code Two agents say of each piece of code whether it is about the business or only technical. It costs about $0.11 to $1.07. Sort the code')
    expect(html.match(/<button/g)).toHaveLength(1)
  })
  test('one that stopped says why and goes on where it was, with what it cost', () => {
    const html = show({ next: next({ money: { budgetUsd: 1, spentUsd: 0.98, estimate: { lowUsd: 0.2, highUsd: 0.4, measured: true } } }), steps: steps(step('sort', 'needs_you', {}, 'budget')) })
    expect(textOf(html)).toBe('Question: Next: sort the code It paused, because the amount for it is spent. It costs about $0.20 to $0.40. $0.98 is spent already. Go on')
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
    const on = textOf(show({ next: next(), steps: begun, auto }, { mayBudget: true }))
    expect(on).toEndWith('Sort the code The next step starts by itself while all steps together cost less than $40.00. They cost $3.20 until now. Olivia Owner allowed it.')
    expect(textOf(show({ next: next(), steps: begun, auto: { ...auto, error: 'budget' } }, { mayBudget: true }))).toEndWith('Go on by itself… The next step did not start by itself: there is not enough left of the amount. The steps cost $3.20 of $40.00.')
    for (const error of ['not_allowed', 'agent_unavailable'] as const) expect(textOf(show({ auto: { ...auto, error } }))).toContain('The next step did not start by itself, because')
  })
  test('else it is what waits for a person, what goes on, or nothing', () => {
    expect(textOf(show({ steps: steps(step('sort', 'needs_you', { person: 2 }, 'pieces_to_decide')) }))).toBe('Question: Sort waits for you The agents do not agree about 2 pieces of code. Please decide. Show it')
    expect(textOf(show({ steps: steps(step('sort', 'needs_you', { person: 2 }, 'pieces_to_decide')) }, { mayStart: false }))).toBe('Sort waits for somebody who edits this project.')
    // the text of new documents is accepted where it stands
    const accept = { steps: steps(step('write', 'needs_you', { toAccept: 2 }, 'texts_to_accept')) }
    const link = show(accept, { acceptHref: '/o/acme/specs/POL/features/reminders?source=agent' })
    expect(textOf(link)).toBe('Question: Write waits for you 2 new documents hold the text of the agent as suggestions. Their rules count once somebody accepts them. Read and accept')
    expect(link).toContain('href="/o/acme/specs/POL/features/reminders?source=agent"')
    expect(textOf(show(accept, { mayStart: false, acceptHref: '/x' }))).toBe('Write waits for somebody who edits this project.')
    expect(textOf(show({}))).toBe('Experts is going on. You can leave this page.')
    expect(textOf(show({ steps: steps(step('experts')) }))).toBe('Nothing waits to be started.')
    expect(textOf(show({ steps: steps(step('experts'), step('check', 'unavailable', null)) }))).toBe('What is next is not known now, because a step cannot be read.')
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
  const first = (role: keyof typeof ALLOWED, view: Partial<Parameters<typeof FirstSystem>[0]['view']>) => render(<FirstSystem view={{ free: [POLICY], allowed: ['create'], ...view }} project={project({ allowed: ALLOWED[role] })} orgSlug="acme-dev" onAdd={nothing} />)
  test('says what it is for, with one button', () => {
    const html = first('editor', {})
    expect(textOf(html)).toBe('What does your old system do? Nexgile reads the code of an old system, writes its rules in plain words, and has your experts confirm them. It starts with reading, which costs nothing. Read an old system')
    expect(html.match(/<button/g)).toHaveLength(1)
  })
  test('without a repository leads to connecting one, for who may', () => {
    expect(first('owner', { free: [] })).toMatch(/<a [^>]*href="\/o\/acme-dev\/specs\/NEX\/settings\/repositories"[^>]*>Connect a repository/)
    const reader = first('viewer', { free: [] , allowed: ['create'] })
    expect(textOf(reader)).toEndWith('No repository is connected yet. Somebody who manages this project can connect one.')
    expect(reader).not.toContain('<button')
  })
  test('a reader sees what it is for and no button', () => {
    const html = first('viewer', { allowed: [] })
    expect(textOf(html)).toEndWith('Nobody has begun yet. Somebody who edits this project can.')
    expect(html).not.toMatch(/<button|<a /)
  })
})
