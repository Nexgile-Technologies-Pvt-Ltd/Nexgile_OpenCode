/** Where no AI is used (Settings > AI), the parts of a page that offer an agent leave it out, and people are offered what is theirs to do. */
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { useTranslation } from 'react-i18next'
import type { SpecWorkPlan, Standards } from '@nexgile/platform-client'
import { en, render, textOf } from './fixtures'
import { flagsStore } from '../../shell/flags'
import { detail, verdict } from '../feedback/desk/__tests__/fixtures'
import { WhatNext } from '../feedback/desk/WhatNext'
import { BuildCard } from '../plan/BuildCard'
import { SpaceWording } from '../../shell/space-wording'
import { useMayAsk } from '../agent/may-ask'
import { buildersOf, buildingPeople } from '../plan/build-model'
import { i18n } from './fixtures'
import { ComparisonView } from '../compare-systems/ComparisonPage'
import { featuresInBar } from '../features/FeaturesPage'
import { PointFiltersBar } from '../open-points/OpenPointsPage'
import { NO_FILTERS } from '../open-points/model'
import { StandardsSettingsForm } from '../standards/StandardsSettingsForm'
import { withoutAgent } from '../urgent/model'
import { DraftSection } from '../urgent/UrgentFixPage'
import { createBody, emptyForm } from '../word-changes/model'
import { WordsForm } from '../word-changes/WordsForm'

const noop = () => {}
let usesAi = true
let isOn: ReturnType<typeof spyOn>
beforeEach(() => {
  isOn = spyOn(flagsStore, 'isOn').mockImplementation(((_org: string | null, flag: string) => flag !== 'cloud.ai' || usesAi) as never)
})
afterEach(() => {
  usesAi = true
  isOn.mockRestore()
})
/** What `draw` shows with AI, and without. */
const both = (draw: () => string) => [true, false].map((is) => { usesAi = is; return draw() }) as [string, string]

test('the pages of a project have no agent, and their sentences are those for people', () => {
  const Asks = () => <>{useMayAsk({ orgId: 'o1', guest: false } as never, 'p1') ? 'asks' : 'no agent'}</>
  expect(both(() => render(<Asks />))).toEqual(['asks', 'no agent'])
  const Says = () => <>{useTranslation().t('specs.alerts.draftTests')}</>
  expect(both(() => render(<SpaceWording personal={false} usesAi={usesAi}><Says /></SpaceWording>))).toEqual(['Draft the tests', 'Write the tests'])
})

describe('who builds a story', () => {
  const plan = { spec: { id: 's1', projectId: 'p1', slug: 'returns', title: 'Returns', type: 'feature' }, stories: [], others: [], runs: [] } as unknown as SpecWorkPlan
  const place = { client: { call: () => new Promise(noop) }, orgId: 'o1', orgSlug: 'acme', projectKey: 'SHOP', project: { id: 'p1', guest: false }, me: 'u1' } as never
  test('people only: no choice between agents, and no agent is the first answer', () => {
    const [withAi, without] = both(() => render(<BuildCard place={place} plan={plan} chosen={[]} onDone={noop} onPlanChanged={noop} />))
    expect(withAi.match(/type="radio"/g)).toHaveLength(4)
    expect(withAi).toContain('data-build="cloud"')
    expect(without).not.toContain('type="radio"')
    expect(without).toContain('data-build="colleague"')
    expect(textOf(without)).not.toMatch(/agent|merge/i)
  })
  test('in a personal space too, where the only one is the person', () => {
    expect(buildersOf(true)).not.toContain('colleague')
    expect(buildersOf(true, false)).toEqual(['colleague'])
    expect(buildersOf(false, false)).toEqual(['colleague'])
  })
  test('and they can take the tasks themselves; whoever sees a part only is given none', () => {
    const people = [{ userId: 'u1' }, { userId: 'u2' }, { userId: 'u3', onPart: true as const }]
    expect(buildingPeople(people, 'u1', true).map((p) => p.userId)).toEqual(['u2'])
    expect(buildingPeople(people, 'u1', false).map((p) => p.userId)).toEqual(['u1', 'u2'])
  })
})

describe('what people said', () => {
  const box = (theme: Parameters<typeof WhatNext>[0]['theme']) => render(<WhatNext orgSlug="acme" projectKey="SHOP" theme={theme} canTriage now={Date.parse('2026-12-02T12:00:00.000Z')} giving={null} problem={null} wasDecided={false} isAsking={false} onAnswer={noop} onAsk={noop} onStart={noop} />)
  test('nobody waits for an agent that never looks; the answers of a person stay', () => {
    const [withAi, without] = both(() => box(detail()))
    expect(withAi).toContain('data-desk-ask')
    expect(without).not.toContain('data-desk-ask')
    expect(textOf(without)).not.toMatch(/agent/i)
    expect(without.match(/data-desk-answer=/g)).toEqual(withAi.match(/data-desk-answer=/g))
  })
  test('what an agent said before stays readable', () => {
    const [withAi, without] = both(() => box(detail({ look: { verdict: verdict(), pending: false, problem: null } as never })))
    expect(without).toBe(withAi)
    expect(without).toContain('data-desk-look="looked"')
  })
})

describe('the company\'s rules', () => {
  test('the kinds of project stay; the agent\'s check and what it costs do not', () => {
    const standards: Standards = { enabled: true, dailyCostUsd: 5, kinds: ['Web app'], version: 1, mayManage: true, files: [] }
    const [withAi, without] = both(() => render(<StandardsSettingsForm client={{} as never} orgId="o1" standards={standards} spentTodayUsd={1.2} isUnpriced={false} onSaved={noop} onChanged={noop} />))
    expect(withAi).toContain('data-standards-enabled')
    expect(without).not.toContain('data-standards-enabled')
    expect(textOf(without)).not.toContain('$')
    expect(without).toContain('Web app')
    expect(textOf(without)).toContain(en('specs.standards.settings.kindsHint'))
  })
})

describe('one word for another in every rule', () => {
  const form = (given: Partial<ReturnType<typeof emptyForm>> = {}) =>
    render(<WordsForm client={{ call: () => new Promise(noop) } as never} params={{ orgId: 'o1', projectId: 'p1' }} seq={0} otherId={null} form={{ ...emptyForm(), ...given }} onForm={noop} onOther={noop} onMade={noop} onStale={noop} />)
  test('the words are exchanged; nobody writes rules again or puts the grammar in order', () => {
    const [withAi, without] = both(() => form())
    expect(withAi).toContain('value="rewrite"')
    expect(withAi).toContain('data-words-tick="grammar"')
    expect(without).not.toContain('value="rewrite"')
    expect(without).not.toContain('data-words-tick="grammar"')
    expect(without).toContain('data-words-tick="keep"')
  })
  test('a form that began with an agent goes on without one', () => {
    const [withAi, without] = both(() => form({ way: 'rewrite', writing: 'Shorter.' }))
    expect(withAi).toContain('data-words-form="rewrite"')
    expect(without).toContain('data-words-form="exchange"')
    expect(without).not.toContain('Shorter.')
    // the default asks for the grammar, so what is sent has to say that nobody does it
    expect(createBody(emptyForm())).toMatchObject({ way: 'exchange', grammar: true })
  })
})

describe('an urgent fix', () => {
  const pr = { state: 'merged' }
  const fix = (over: object) => ({ state: 'open', allowed: [], report: null, draft: null, pullRequest: pr, ...over }) as never
  const failed = { state: 'failed', reason: 'feature_disabled', at: '2026-12-02T12:00:00.000Z', pending: 0, accepted: 0, rejected: 0 }
  const box = (of: never, is: boolean) => render(<DraftSection projectId="p1" orgSlug="acme" projectKey="SHOP" fix={of} busy={false} usesAi={is} onDraft={noop} />)
  test('says what a person does next, not that an agent failed', () => {
    expect(box(fix({ draft: failed }), true)).toContain('data-urgent-draft-part="failed"')
    const html = box(fix({ draft: failed }), false)
    expect(html).toContain('data-urgent-draft-part="merged"')
    expect(textOf(html)).not.toContain(en('specs.urgentFixes.draft.failed'))
  })
  test('what an agent wrote before stays; so does why the pull request could not be read', () => {
    const report = { behaviour: ['Coupons work again.'], changes: [], tests: [] }
    expect(textOf(box(fix({ draft: failed, report }), false))).toContain('Coupons work again.')
    expect(withoutAgent(fix({ draft: { ...failed, reason: 'access_lost' }, pullRequest: { state: null } }) as { draft: unknown; pullRequest: never; report: null } as never)).toMatchObject({ draft: { reason: 'access_lost' } })
    expect(withoutAgent(fix({}) as never)).toMatchObject({ draft: null })
  })
})

describe('pages about features', () => {
  test('the list of designs is for having the agent write them', () => {
    const entries = (is: boolean) => (featuresInBar(i18n.t, { count: 3, mayCreate: true, usesAi: is, onNew: noop, onDesigns: noop }).entries ?? []).filter(Boolean)
    expect([entries(true).length, entries(false).length]).toEqual([1, 0])
  })
  test('a comparison of systems says nothing of an agent that compares them', () => {
    const system = (id: string) => ({ project: { id, key: id.toUpperCase(), name: id }, features: [{ id: `f-${id}`, title: `Basket ${id}`, name: 'basket', rules: 2, isCompared: false }] })
    const comparison = { id: 'c1', enabled: true, mayChange: true, mayCompare: false, systems: [system('a'), system('b')], job: null, comparedAt: null, rows: [], left: [], spentUsd: 0 } as never
    const [withAi, without] = both(() => render(<ComparisonView orgId="o1" orgSlug="acme" comparison={comparison} busy={false} onCompare={noop} onStop={noop} onTakeOut={noop} onDelete={noop} />))
    expect(textOf(withAi)).toContain(en('specs.compareSystems.one.compareHelp'))
    expect(textOf(without)).not.toMatch(/agent/i)
    expect(textOf(without)).toContain('Basket a')
  })
})

test('the open points: what an agent proposed is a filter only while there is some', () => {
  const states = (proposed: number, is: boolean, state: 'open' | 'proposed' = 'open') =>
    render(<PointFiltersBar at={{ orgId: 'o1', orgSlug: 'acme', projectKey: 'SHOP' } as never} usesAi={is} filters={{ ...NO_FILTERS, state }} counts={{ open: 2, proposed, decided: 0, confirmed: 0, wrong: 0, dismissed: 0 } as never} members={[]} specs={[]} me="u1" onFilters={noop} />).includes('value="proposed"')
  expect([states(0, true), states(0, false), states(1, false), states(0, false, 'proposed')]).toEqual([true, false, true, true])
})
