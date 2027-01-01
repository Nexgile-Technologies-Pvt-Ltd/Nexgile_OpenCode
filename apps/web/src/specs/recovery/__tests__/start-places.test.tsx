/** WHL-6: the places that lead to the one start of the whole product, each in the same words and to the same page; the home and the empty lists are in the e2e. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PROJECT_FIRST_STEPS, type ProjectFirstStep, type SpecProjectDetail } from '@nexgile/platform-client'
import { flagsStore } from '../../../shell/flags'
import { ALLOWED, en, render, textOf } from '../../__tests__/fixtures'
import { SPEC_STARTERS, SpecStarters, starterDraft } from '../../agent/chat/SpecStarters'
import { placesFor } from '../../components/project-places'
import { waysOn } from '../../first-steps/first-steps'
import { FirstStepsView, type FirstStepsViewProps } from '../../first-steps/FirstStepsDrawer'
import { WholeProductBlock } from '../../home/WholeProductBlock'
import { recoveryPath } from '../../paths'
import { START_SAYS, START_TITLE } from '../start-words'

const HREF = '/o/acme/specs/SHOP/recovery'
const TITLE = 'Write down what the product does'
const { isOn, isSetOn } = flagsStore
const on = { full: true, runs: true }
beforeEach(() => {
  Object.assign(on, { full: true, runs: true })
  flagsStore.isOn = (_scope, key) => (key === 'specs.recovery_runs' ? on.runs : true)
  flagsStore.isSetOn = () => on.full
})
afterEach(() => void Object.assign(flagsStore, { isOn, isSetOn }))

describe('the one start of the whole product', () => {
  test('has one name and one address', () => {
    expect([en(START_TITLE), recoveryPath('acme', 'SHOP')]).toEqual([TITLE, HREF])
    expect(en(START_SAYS)).toBe('An agent reads what you have, code or documents, and writes a page for every feature. You agree to one plan before it writes.')
  })

  test('on the home', () => {
    const html = render(<WholeProductBlock place={{ orgSlug: 'acme', projectKey: 'SHOP' } as never} />)
    expect(html).toContain(`href="${HREF}"`)
    expect(textOf(html)).toContain(TITLE)
  })

  test('in Get started, while the project has code and a step is open', () => {
    const steps = (done: readonly ProjectFirstStep[]) => ({ now: { steps: PROJECT_FIRST_STEPS.map((step) => ({ step, done: done.includes(step) })), files: 0, next: { requirement: null, design: null, workItems: null, build: null }, connectors: [] }, isFailed: false, hasEntry: true, isShown: true, isNew: false, retry() {}, open() {}, close() {}, leave() {}, goOn() {} })
    const view = (done: readonly ProjectFirstStep[], props: Partial<FirstStepsViewProps>) => render(<FirstStepsView steps={steps(done)} mayConnect takesRecordings={false} ways={waysOn({ orgSlug: 'acme', projectKey: 'SHOP', mayAddPeople: true })} oldSystemHref="/o/acme/specs/SHOP/old-system" code="shop-web, 542 files" {...props} />)
    const html = view(['code'], { wholeHref: HREF })
    expect(html).toMatch(new RegExp(`href="${HREF}"[^>]*data-first-steps-whole`))
    expect(textOf(html)).toContain(TITLE)
    for (const none of [view(['code'], { wholeHref: null }), view(['code'], {}), view(PROJECT_FIRST_STEPS, { wholeHref: HREF })]) expect(none).not.toContain('data-first-steps-whole')
  })

  test('in a new chat the card for what exists leads there and asks nothing; the others ask as before', () => {
    const cards = () => render(<SpecStarters draft="" place={{ orgSlug: 'acme', projectKey: 'SHOP' }} onDraft={() => {}} />)
    const card = (html: string) => /<(a|button)[^>]*data-spec-starter="existing"[^>]*>.*?<\/\1>/s.exec(html)!
    const [html, tag] = card(cards())
    expect(tag).toBe('a')
    expect(html).toContain(`href="${HREF}"`)
    expect(textOf(html)).toBe(`${TITLE} ${en(START_SAYS)}`)
    expect(cards().match(/<button/g)).toHaveLength(SPEC_STARTERS.length - 1)
    // without the switch, without long runs, and where no page is there
    on.full = false
    expect(card(cards())[1]).toBe('button')
    Object.assign(on, { full: true, runs: false })
    expect(card(cards())[1]).toBe('button')
    on.runs = true
    expect(card(render(<SpecStarters draft="" place={null} onDraft={() => {}} />))[1]).toBe('button')
    expect(starterDraft('a', '')).toBe('a')
  })

  test('in All tools, under planning, for everybody who reads the whole project: whoever may not start it reads who can', () => {
    const place = (role: keyof typeof ALLOWED, off: readonly string[] = [], kind = 'project') =>
      placesFor({ project: { key: 'SHOP', kind, myRole: role, allowed: ALLOWED[role] } as never as SpecProjectDetail, isOn: (flag) => !off.includes(flag), agentOff: false }).find((p) => p.id === 'wholeProduct')
    for (const role of ['owner', 'editor', 'viewer'] as const) {
      const at = place(role)!
      expect([at.name, at.says, at.path('acme', { key: 'SHOP' } as never)]).toEqual([START_TITLE, START_SAYS, HREF])
    }
    for (const flag of ['specs.full_depth', 'specs.recovery_runs', 'cloud.ai']) expect(place('owner', [flag])).toBeUndefined()
    expect(place('owner', [], 'programme')).toBeUndefined()
  })
})
