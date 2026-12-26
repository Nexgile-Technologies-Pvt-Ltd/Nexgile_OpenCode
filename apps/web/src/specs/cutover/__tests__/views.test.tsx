/** RPL-5: what the page of a switch-over shows: what does not fit, a step, the agent's proposal, a run's step and its buttons, and the sheet for the printer. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { CutoverRun, FlagKey } from '@nexgile/platform-client'
import { cutoverFindings, forecastOf, scheduleOf } from '@nexgile/spec-model/cutover'
import { render, textOf } from '../../__tests__/fixtures'
import { uid } from '../../parity/__tests__/fixtures'
import { askForStepsShown } from '../ask-agent'
import { modelOf, stateOf, stepNow } from '../model'
import { Findings, PlanStep, Proposal, Runs } from '../PlanView'
import { forecastKey, RunStep } from '../RunView'
import { Sheet } from '../Sheet'
import { at, BEFORE, plan, run, S, STEPS, T0 } from './fixtures'

const nothing = () => {}
const client = { call: () => Promise.reject(new Error('no request')) } as unknown as Parameters<typeof Proposal>[0]['client']
const names = new Map(STEPS.map((s, n) => [s.id, `${n + 1}. ${s.name}`]))
const clock = { full: (time: number) => `[${(time - T0) / 60_000}]`, range: (time: { start: number; end: number }) => `[${(time.start - T0) / 60_000}-${(time.end - T0) / 60_000}]` }
const EVIL = '<img src=x onerror=alert(1)>'
const pressed = (html: string) => [...html.matchAll(/data-cutover-press="(\w+)"/g)].map((m) => m[1])

describe('a plan', () => {
  test('says what does not fit, once for each kind, with the names of the steps', () => {
    const steps = STEPS.map((s) => (s.id === S.decide ? { ...s, conditions: [], owner: null } : s.id === S.close ? { ...s, owner: null, undo: null } : s))
    const p = plan({ steps, endsAt: '2027-05-01T23:00' })
    const html = render(createElement(Findings, { findings: cutoverFindings(modelOf(p)), steps }))
    const text = textOf(html)
    expect(text).toContain('The last step ends 1 h after the window.')
    expect(text).toContain('Nobody does these steps yet: 1. Close the old shop and 4. Go or no go.')
    expect(text).toContain('Nobody wrote how to undo this step: 1. Close the old shop.')
    expect(text).toContain('This decision has no conditions: 4. Go or no go.')
    expect([...html.matchAll(/data-cutover-finding=/g)]).toHaveLength(4)
    expect(render(createElement(Findings, { findings: [], steps }))).toBe('')
  })

  test('a step shows its time, whether it is on the longest chain, who does it, and what it waits for; buttons only for editors', () => {
    const step = STEPS[0]!
    const card = (over = {}, mayEdit = true) => render(createElement(PlanStep, { step: { ...step, ...over }, number: 1, names, time: { start: T0, end: T0 + 900_000 }, onChain: true, clock, mayEdit, onChange: nothing, onDelete: nothing }))
    const text = textOf(card())
    for (const words of ['1. Close the old shop', '[0-15]', '15 min', 'On the longest chain', 'Work', 'Eddie Editor', 'Deputy: Lea Typed', 'How to check it', 'It shows the notice.', 'How to undo it', 'Open it again.']) expect(text).toContain(words)
    expect(card()).toContain('aria-label="Change 1. Close the old shop"')
    expect(card({}, false)).not.toContain('<button')
    expect(textOf(card({ owner: null }))).toContain('Nobody yet')
    expect(textOf(card({ owner: { userId: null, name: null } }))).toContain('Former member')
    expect(card({ name: EVIL, check: EVIL, undo: EVIL })).not.toContain('<img')
    expect(textOf(render(createElement(PlanStep, { step: STEPS[3]!, number: 4, names, time: { start: T0, end: T0 }, onChain: false, clock, mayEdit: false, onChange: nothing, onDelete: nothing })))).toContain('Waits for 2. Copy the orders and 3. Tell the call centre')
  })

  test('the steps another waits for stand in the order of the plan, however they were kept', () => {
    const step = { ...STEPS[3]!, waitsFor: [STEPS[2]!.id, STEPS[1]!.id] }
    expect(textOf(render(createElement(PlanStep, { step, number: 4, names, time: { start: T0, end: T0 }, onChain: false, clock, mayEdit: false, onChange: nothing, onDelete: nothing })))).toContain('Waits for 2. Copy the orders and 3. Tell the call centre')
    const steps = [1, 2, 3].map((n) => ({ name: `Step ${n}`, kind: 'work' as const, minutes: 10, waitsFor: n === 3 ? [2, 1] : [], conditions: [] }))
    const html = render(createElement(Proposal, { plan: plan({ mayEdit: true, proposal: { id: uid(30), at: at(0), steps } }), client, params: { orgId: uid(1), projectId: uid(2), planId: uid(10) }, onSaved: nothing, onStale: nothing }))
    expect(textOf(html)).toContain('after 1 and 2')
  })

  test('the proposal of the agent is only words until somebody who edits takes it', () => {
    const steps = [
      { name: EVIL, kind: 'work' as const, minutes: 90, waitsFor: [], conditions: [], undo: 'Back' },
      { name: 'Decide', kind: 'decision' as const, minutes: 10, waitsFor: [1], conditions: ['All there'], owner: 'The product owner', waitsForPlan: [STEPS[1]!.id, uid(99)] },
    ]
    const of = (mayEdit: boolean) => render(createElement(Proposal, { plan: plan({ mayEdit, proposal: { id: uid(30), at: at(0), steps } }), client, params: { orgId: uid(1), projectId: uid(2), planId: uid(10) }, onSaved: nothing, onStale: nothing }))
    const html = of(true)
    expect(textOf(html)).toContain('The agent proposes 2 steps')
    expect(textOf(html)).toContain('Decision · 10 min · The product owner · after 1')
    // the step of the plan by its name; one that was deleted since is not there
    expect([...html.matchAll(/data-cutover-proposed-after=""[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual([`After these steps of the plan: 2. ${STEPS[1]!.name}`])
    expect(html).toContain('data-cutover-accept="2"')
    expect([...html.matchAll(/type="checkbox"[^>]*checked/g)]).toHaveLength(2)
    expect(html).not.toContain('<img')
    expect(of(false)).not.toMatch(/<button|<input/)
  })

  test('the agent is asked only by who edits the plan, with every switch it needs on', () => {
    const shown = (mayEdit: boolean, off: FlagKey | null) => askForStepsShown(uid(1), { mayEdit }, (_, key) => key !== off)
    expect([shown(true, null), shown(false, null), shown(true, 'specs.cutover'), shown(true, 'specs.agent_chat'), shown(true, 'specs.agent_writes')]).toEqual([true, false, false, false, false])
  })

  test('its runs say what they were and how they ended', () => {
    const one = { id: uid(20), kind: 'rehearsal' as const, startedAt: at(0), endedAt: at(100), outcome: 'done' as const, behind: 18 }
    const text = textOf(render(createElement(Runs, { runs: [{ ...one, kind: 'real', endedAt: null, outcome: null, behind: null }, one, { ...one, behind: -5 }, { ...one, behind: 0 }, { ...one, outcome: 'stopped' }], timeZone: 'Asia/Tokyo', hrefOf: (id) => `?run=${id}` })))
    for (const words of ['Real run, ', 'Going on', 'Every step is over · 18 min behind the plan', 'Every step is over · 5 min ahead of the plan', 'Every step is over · On time']) expect(text).toContain(words)
    expect(text).toMatch(/Stopped before the end$/)
    // the times of the plan's time zone, which the run's own page says too, whatever clock the reader has
    const inTokyo = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'short', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(one.startedAt))
    expect(text.split(inTokyo)).toHaveLength(6)
  })
})

describe('a step of a run', () => {
  const card = (r: CutoverRun, id: string, viewer: Partial<Pick<CutoverRun, 'mayRun' | 'mine' | 'enabled'>> = {}, minute = 60) => {
    const state = stateOf(r)
    const now = T0 + minute * 60_000
    const forecast = forecastOf(modelOf(r.plan), state, { startedAt: T0, rehearsal: false, now })
    const step = r.plan.steps.find((s) => s.id === id)!
    return render(createElement(RunStep, { step, number: 1 + r.plan.steps.indexOf(step), state, now: stepNow(r.plan.steps, state, step, { ...r, ...viewer }), forecast, clock, at: now, names, act: async () => {}, onStale: nothing, onAsk: nothing }))
  }

  test('has the large buttons of where it stands, each with its step for people who do not see the card', () => {
    const html = card(run([['started', 0, S.close]]), S.close)
    expect(pressed(html)).toEqual(['done', 'problem', 'reopen'])
    expect(html).toContain('aria-label="Done: 1. Close the old shop"')
    expect([...html.matchAll(/min-h-14/g)]).toHaveLength(2)
    expect(textOf(html)).toContain('Since [0].')
    expect(textOf(html)).toContain('45 min longer than planned.')
    expect(textOf(card(run([['started', 0, S.close]]), S.close, {}, 10))).not.toContain('longer than planned')
  })

  test('says why it is closed', () => {
    expect(textOf(card(run(), S.copy))).toContain('Waits for 1. Close the old shop.')
    expect(textOf(card(run(), S.open))).toContain('Closed until this is decided: 4. Go or no go.')
    const decision = card(run(BEFORE), S.decide, { mine: [S.decide] })
    expect(textOf(decision)).toContain('2 conditions are not ticked yet.')
    // Go on is off until then; the other answer is always there
    expect(decision).toMatch(/<button[^>]*disabled=""[^>]*data-cutover-press="go"/)
    expect(decision).not.toMatch(/<button[^>]*disabled=""[^>]*data-cutover-press="no_go"/)
  })

  test('of a run that is over it says what became of it: undone, done, or not done, and waits for nothing', () => {
    const undone = run([['started', 0, S.close], ['done', 12, S.close], ['started', 12, S.copy], ['going_back', 20], ['undone', 25, S.copy], ['undone', 26, S.close], ['finished', 30]])
    for (const [id, words] of [[S.copy, 'Undone'], [S.close, 'Undone']] as const) {
      const html = card(undone, id)
      expect(textOf(html)).toContain(words)
      expect(textOf(html)).not.toMatch(/Under way|Done/)
      expect(pressed(html)).toEqual([])
    }
    expect(textOf(card(undone, S.close))).toContain('[0-12]. Planned: ')
    expect(textOf(card(undone, S.open))).not.toMatch(/Waits for|Closed until/)
    const stopped = run([['started', 0, S.close], ['stopped', 5]])
    expect([S.close, S.copy].map((id) => stepNow(stopped.plan.steps, stateOf(stopped), stopped.plan.steps.find((s) => s.id === id)!, stopped).place)).toEqual(['later', 'later'])
    expect(textOf(card(stopped, S.close))).toContain('Under way')
  })

  test('a reader sees it without buttons, and cannot tick', () => {
    const html = card(run(BEFORE), S.decide, { mayRun: false })
    expect(pressed(html)).toEqual([])
    expect(html).toMatch(/<fieldset[^>]*disabled=""/)
  })
})

describe('how a run stands', () => {
  test('is one sentence about the plan and the window', () => {
    expect([[18, 10], [18, -5], [-3, 0], [-3, -1], [0, 1], [0, -1]].map(([behind, spare]) => forecastKey({ behind: behind!, spare: spare! }).split('.').at(-1))).toEqual(['behindHolds', 'behindLate', 'aheadHolds', 'aheadLate', 'onTimeHolds', 'onTimeLate'])
  })
})

describe('the sheet for the printer', () => {
  test('holds everything of the plan in words, and what happened in a run', () => {
    const p = plan()
    const sheet = (state?: ReturnType<typeof stateOf>) => render(createElement(Sheet, { title: p.name, plan: p, schedule: scheduleOf(modelOf(p)), clock, ...(state ? { state } : {}) }))
    const text = textOf(sheet())
    for (const words of ['The night', '(Europe/Berlin)', 'The call stays open.', 'Copy the orders', '[15-105]', '1 h 30 min', 'Lea Typed', 'Deputy: Lea Typed', 'Point of no return', '☐ All orders are there', 'What happened', '2, 3']) expect(text).toContain(words)
    expect(text).not.toContain('Not started')
    const after = textOf(sheet(stateOf(run([['started', 0, S.close], ['done', 12, S.close], ['started', 12, S.copy], ['ticked', 13, S.decide, { condition: 1 }]]))))
    for (const words of ['[0-12]', 'Since [12].', 'Under way', 'Not started', '☑ The totals are equal']) expect(after).toContain(words)
    expect(sheet()).toContain('class="print-sheet hidden"')
  })
})
