/** MAP-4: what a feature's page and the design's own page say of the design: what each state offers, and to whom. It is one of the facts under the name (PGE-5). */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps } from 'react'
import { FEATURE_DESIGN_STATES, type FeatureDesign } from '@nexgile/platform-client'
import { en, project, render, textOf } from '../../__tests__/fixtures'
import { behindAlert, HowItWorksInsideView, insideWords, notBegun, notUpdated, useWorksInside, type WorksInsideProps } from '../HowItWorksInside'
import { designOf, notIn } from './fixtures'

const EVIL = '<img src=x onerror=alert(1)>'
type Props = ComponentProps<typeof HowItWorksInsideView>
const view = (design: Props['design'], over: Partial<Props> = {}) => (
  <HowItWorksInsideView orgSlug="acme" projectKey="SHOP" design={design} on="feature" mayWrite mayCreate busy={false} problem={null} onWrite={async () => {}} onWriteMyself={() => {}} {...over} />
)
const behind = designOf({ state: 'behind', behind: [notIn('Gift cards', { state: 'not_updated', reason: 'no_ai_connection' }), notIn('Basket')], behindCount: 2 })
const SAID: Record<FeatureDesign['state'], string> = {
  none: 'No design of its own yet',
  empty: 'Its design has no text yet',
  running: 'The agent works on its design',
  behind: 'Its design is out of date',
  suggested: '2 suggestions in its design',
  up_to_date: 'Its design is up to date',
}
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => textOf(m[1]!).trim())

describe('on the page of a feature', () => {
  test('the line under the name says how new it is, in a few words, and that it is out of date as something to know', () => {
    const words = (state: FeatureDesign['state'], more: Partial<FeatureDesign> = {}) => insideWords(designOf({ state, ...more }), 'feature', en)
    expect(FEATURE_DESIGN_STATES.map((state) => words(state, { suggestions: 2 }))).toEqual(FEATURE_DESIGN_STATES.map((state) => SAID[state]))
    expect(words('suggested', { suggestions: 1 })).toBe('1 suggestion in its design')
  })
  test('a design that still says a value that a rule has no more is not up to date, whatever its age', () => {
    const old = designOf({ state: 'up_to_date', oldValue: { rule: 'REQ-BSK-002', was: '90 days', now: '60 days' } })
    expect([insideWords(old, 'feature', en), insideWords(old, 'design', en)]).toEqual(['Its design still says “90 days”', 'How Saved basket works inside, out of date'])
    expect(textOf(render(view(old)))).toContain('It still says “90 days”, and REQ-BSK-002 says “60 days” now.')
    expect(textOf(render(view({ ...old, oldValue: { ...old.oldValue!, now: null } })))).toContain('It still says “90 days”, and REQ-BSK-002 does not say that any more.')
    // something else is to be done first
    expect(insideWords({ ...old, state: 'running' }, 'feature', en)).toBe('The agent works on its design')
    expect(insideWords(designOf({ state: 'up_to_date', oldValue: null }), 'feature', en)).toBe('Its design is up to date')
  })
  test('nothing is said until the list is read, nor of a design of something else', () => {
    const client = { call: () => new Promise(() => {}) } as unknown as WorksInsideProps['client']
    function Fact({ featureId }: { featureId?: string }) {
      const { fact, isReading } = useWorksInside({ client, orgId: 'o1', orgSlug: 'acme', project: project(), featureId, on: 'feature' })
      return <>{JSON.stringify([fact, isReading])}</>
    }
    expect([render(<Fact featureId="f1" />), render(<Fact />)]).toEqual(['[null,true]', '[null,false]'])
  })
  test('without a design: the agent writes it, or the person does', () => {
    const html = render(view(designOf({ state: 'none', finishedSpecs: 2 })))
    expect(textOf(html)).toContain('Nobody has written it yet. 2 finished specs have a design to start from.')
    expect(buttons(html)).toEqual(['Let the agent write it', 'Write it myself'])
    expect(html).not.toContain('data-feature-design-link')
  })
  test('DGN-5: with a place for it, the person writes there: a way to it in place of the window', () => {
    const html = render(view(designOf({ state: 'none', place: { name: 'saved-basket-2', hasText: false } })))
    expect(buttons(html)).toEqual(['Let the agent write it'])
    expect(html).toMatch(/<a href="\/o\/acme\/specs\/SHOP\/design\/saved-basket-2"[^>]*data-feature-design-write-myself=""[^>]*>Write it myself<\/a>/)
    expect(render(view(designOf({ state: 'none', place: { name: 'saved-basket-2', hasText: true } }), { mayCreate: false }))).not.toContain('Write it myself')
  })
  test('with one: the way to it, its state in words, and nothing to press while nothing is to be done', () => {
    for (const state of FEATURE_DESIGN_STATES) {
      if (state === 'none') continue
      const html = render(view(designOf({ state, suggestions: 2, behindCount: 1, behind: state === 'behind' ? [notIn('Gift cards')] : [] })))
      expect(html).toContain('href="/o/acme/specs/SHOP/design/saved-basket"')
      // out of date: the button is on the card
      expect([state, buttons(html)]).toEqual([state, state === 'empty' ? ['Let the agent write it'] : []])
    }
    expect(textOf(render(view(designOf({ state: 'suggested', suggestions: 2 }))))).toContain('2 suggestions of the agent wait in it.')
  })
  test('out of date: a card names the last finished spec, how many more there are, and why the agent did not do it by itself', () => {
    const card = behindAlert(behind, null, async () => {}, en)!
    expect([card.kind, card.title, card.main.label]).toEqual(['warning', 'The design is out of date', 'Bring it up to date'])
    for (const words of ['It is older than “Gift cards”', 'and 1 more finished spec.']) expect(card.text).toContain(words)
    expect(card.text).toMatch(/finished spec\. \S.*AI/)
    expect(behindAlert(designOf({ state: 'up_to_date' }), null, async () => {}, en)).toBeNull()
  })
  test('what was refused after a press stands on the card, as the facts may be closed', () => {
    const { text } = behindAlert(behind, { key: 'specs.featureDesigns.refused.nothingToWriteFrom' }, async () => {}, en)!
    expect(text).toContain('There is nothing to write it from yet.')
    expect(text).not.toContain('AI')
  })
  test('who only reads sees the state and what it is older than, and no button', () => {
    for (const design of [behind, designOf({ state: 'none', finishedSpecs: 1 }), designOf({ state: 'empty' })]) expect(render(view(design, { mayWrite: false, mayCreate: false }))).not.toContain('<button')
    expect(textOf(render(view(behind, { mayWrite: false, mayCreate: false })))).toContain('It is older than “Gift cards”')
  })
  test('while it is asked no button takes a second press; what was refused is said', () => {
    const html = render(view(designOf({ state: 'none' }), { busy: true, problem: { key: 'specs.featureDesigns.refused.nothingToWriteFrom' } }))
    expect([...html.matchAll(/<button[^>]* disabled=""/g)]).toHaveLength(2)
    expect(textOf(html)).toContain('There is nothing to write it from yet.')
  })
})

describe('on the page of the design', () => {
  test('the line under the name says whose design it is, and when it is out of date', () => {
    expect(insideWords(designOf(), 'design', en)).toBe('How Saved basket works inside')
    expect(insideWords(behind, 'design', en)).toBe('How Saved basket works inside, out of date')
  })
  test('it names the feature and leads to it', () => {
    const html = render(view(designOf(), { on: 'design' }))
    expect(html).toContain('href="/o/acme/specs/SHOP/features/saved-basket"')
    expect(textOf(html)).toContain('Saved basket')
    expect(html).not.toContain('data-feature-design-link')
  })
  test('its page asks to bring it up to date (PGE-6); the facts say what it is older than, and a line under the card why the agent did not begin', () => {
    const html = render(view(behind, { on: 'design' }))
    expect(textOf(html)).toContain('It is older than “Gift cards”')
    expect(buttons(html)).toEqual([])
    const line = notBegun(notUpdated(behind, { key: 'specs.featureDesigns.refused.nothingToWriteFrom' }, en)!, async () => {}, en)
    expect([line.isLine, line.text, line.main.label]).toEqual([true, 'There is nothing to write it from yet. Finish a spec that has a design, or connect a repository.', 'Try again'])
    // not by itself when the spec was finished: said before anybody presses
    expect(notUpdated(behind, null, en)).toContain('AI')
    expect(notUpdated({ behind: [notIn('Basket')] }, null, en)).toBeNull()
  })
  test('DGN: where features stand on the map, both pages lead to the parts that this one lives on', () => {
    const design = designOf()
    for (const on of ['feature', 'design'] as const) {
      expect(render(view(design, { on, isOnMap: true }))).toMatch(new RegExp(`<a href="/o/acme/specs/SHOP/design\\?feature=${design.featureId}"[^>]*>Where it lives on the map</a>`))
      expect(render(view(design, { on }))).not.toContain('on the map')
    }
  })
  test('names are text, whatever is in them', () => {
    const html = render(view({ ...behind, featureTitle: EVIL, behind: [notIn(EVIL)], behindCount: 1 }, { on: 'design' }))
    expect(html).not.toContain('<img')
  })
})
