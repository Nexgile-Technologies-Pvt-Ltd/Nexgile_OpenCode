/** MAP-4: the line about the design on a feature's page and on the design's own page: what each state offers, and to whom. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps } from 'react'
import { FEATURE_DESIGN_STATES } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { DocumentAlertsContext, type DocumentAlert } from '../../editor/DocumentAlerts'
import { PageList } from '../../editor/page-list'
import { HowItWorksInside, HowItWorksInsideView } from '../HowItWorksInside'
import { designOf, notIn } from './fixtures'

const EVIL = '<img src=x onerror=alert(1)>'
type Props = ComponentProps<typeof HowItWorksInsideView>
const view = (design: Props['design'], over: Partial<Props> = {}) => (
  <HowItWorksInsideView orgSlug="acme" projectKey="SHOP" design={design} on="feature" mayWrite mayCreate busy={false} problem={null} onWrite={async () => {}} onWriteMyself={() => {}} {...over} />
)
const behind = designOf({ state: 'behind', behind: [notIn('Gift cards', { state: 'not_updated', reason: 'no_ai_connection' }), notIn('Basket')], behindCount: 2 })
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => textOf(m[1]!).trim())

describe('on the page of a feature', () => {
  test('nothing stands there until the list is read, on the screens of before, and for a feature that has no line (it is retired)', () => {
    const project = { id: 'p1', key: 'SHOP', allowedActions: ['document.edit', 'spec.create'] } as unknown as ComponentProps<typeof HowItWorksInside>['project']
    const client = { call: () => new Promise(() => {}) } as unknown as ComponentProps<typeof HowItWorksInside>['client']
    expect(render(<HowItWorksInside client={client} orgId="o1" orgSlug="acme" project={project} featureId="f1" on="feature" />)).toBe('')
  })
  test('without a design: the agent writes it, or the person does', () => {
    const html = render(view(designOf({ state: 'none', finishedSpecs: 2 })))
    expect(textOf(html)).toContain('Nobody has written it yet. 2 finished specs have a design to start from.')
    expect(buttons(html)).toEqual(['Let the agent write it', 'Write it myself'])
    expect(html).not.toContain('data-feature-design-link')
  })
  test('with one: the way to it, its state in words, and nothing to press while nothing is to be done', () => {
    for (const state of FEATURE_DESIGN_STATES) {
      if (state === 'none') continue
      const html = render(view(designOf({ state, suggestions: 2, behindCount: 1, behind: state === 'behind' ? [notIn('Gift cards')] : [] })))
      expect(html).toContain('href="/o/acme/specs/SHOP/design/saved-basket"')
      expect([state, buttons(html)]).toEqual([state, state === 'empty' ? ['Let the agent write it'] : state === 'behind' ? ['Bring it up to date'] : []])
    }
    expect(textOf(render(view(designOf({ state: 'suggested', suggestions: 2 }))))).toContain('2 suggestions of the agent wait in it.')
  })
  test('out of date: a card names the last finished spec, how many more there are, and why the agent did not do it by itself', () => {
    const html = render(view(behind))
    expect(html).toContain('data-alert-card="warning"')
    for (const words of ['The design is out of date', 'It is older than “Gift cards”', 'and 1 more finished spec.']) expect(textOf(html)).toContain(words)
    expect(textOf(html)).toMatch(/finished spec\. \S.*AI/)
  })
  test('who only reads sees the state and what it is older than, and no button', () => {
    for (const design of [behind, designOf({ state: 'none', finishedSpecs: 1 }), designOf({ state: 'empty' })]) expect(render(view(design, { mayWrite: false, mayCreate: false }))).not.toContain('<button')
    expect(textOf(render(view(behind, { mayWrite: false, mayCreate: false })))).toContain('It is older than “Gift cards”')
  })
  test('where the page has cards for what waits, the card is one of them', () => {
    const list = new PageList<DocumentAlert>()
    const html = render(<DocumentAlertsContext.Provider value={list}>{view(behind)}</DocumentAlertsContext.Provider>)
    expect(html).not.toContain('data-alert-card')
    expect(textOf(html)).toContain('2 finished specs are not in it yet.')
  })
  test('while it is asked no button takes a second press; what was refused is said', () => {
    const html = render(view(designOf({ state: 'none' }), { busy: true, problem: { key: 'specs.featureDesigns.refused.nothingToWriteFrom' } }))
    expect([...html.matchAll(/<button[^>]* disabled=""/g)]).toHaveLength(2)
    expect(textOf(html)).toContain('There is nothing to write it from yet.')
  })
})

describe('on the page of the design', () => {
  test('it names the feature and leads to it', () => {
    const html = render(view(designOf(), { on: 'design' }))
    expect(html).toContain('href="/o/acme/specs/SHOP/features/saved-basket"')
    expect(textOf(html)).toContain('How this feature works inside: Saved basket')
    expect(html).not.toContain('data-feature-design-link')
  })
  test('names are text, whatever is in them', () => {
    const html = render(view({ ...behind, featureTitle: EVIL, behind: [notIn(EVIL)], behindCount: 1 }, { on: 'design' }))
    expect(html).not.toContain('<img')
  })
})
