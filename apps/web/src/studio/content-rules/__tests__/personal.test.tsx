/** The page "Personal data that is found" (GRD-7): what one switch does to a version, and its cards as HTML. In the browser: apps/web/e2e/studio/personal-data.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { CONTENT_SHAPES } from '@nexgile/agent-spec/content'
import { changesOfRules, type OrganizationRules, OrganizationRulesSchema } from '@nexgile/agent-spec/content-rules'
import type { StudioCloudCompared } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Beside } from '../BesideOurs'
import type { CardProps } from '../parts'
import { hiddenAsOf, isOn, SMALL_KINDS, WHOLE_KINDS, withHiddenAs, withKind } from '../personal'
import { PersonalData } from '../PersonalData'
import { Clouds } from '../Listed'
import { Kinds } from '../PersonalPage'
import { type Change, KIND_CHOICES, KINDS, type Rules, rulesOfKind, withKinds } from '../rules'
import { askedPlaces } from '../use-places'

setupI18n()
const all = (...changes: Change[]): Rules => changes.reduce<Rules>((rules, change) => change(rules), {})
const isRight = (rules: Rules) => expect(OrganizationRulesSchema.safeParse(rules).error?.issues ?? []).toEqual([])
const edit: CardProps['edit'] = { orgId: 'o', choose: () => {}, save: async () => {} }
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
const whole = (node: ReactNode) => {
  const shown = html(node)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN/)
  return shown
}

describe('one switch', () => {
  test('on, a model reads a sign and the systems get the true value; off, nothing is said about the kind any more', () => {
    for (const kind of [...SMALL_KINDS, ...WHOLE_KINDS]) {
      const on = all(withKind(kind, true))
      isRight(on)
      expect([kind, on]).toEqual([kind, { content: { places: { to_model: { [kind]: 'hide' } } } }])
      expect([isOn({}, kind), isOn(on, kind)]).toEqual([false, true])
      expect(withKind(kind, false)(on)).toEqual({})
    }
  })
  test('each kind is alone: another one that is on stays as it is, also with a rule of its own for each place', () => {
    const before = all(withKinds(new Map([['town', KIND_CHOICES.refuse]])), withKind('job', true))
    const after = withKind('country', true)(before)
    expect([rulesOfKind(after, 'town'), rulesOfKind(after, 'job')]).toEqual([KIND_CHOICES.refuse, KIND_CHOICES.models])
    expect(changesOfRules(before as OrganizationRules, after as OrganizationRules).map(({ what }) => what)).toEqual(['country'])
  })
  test('how a date and a link are hidden: all of it until somebody says less, each by itself, and gone with its switch', () => {
    const rules = all(withKind('date', true), withKind('link', true))
    expect([hiddenAsOf(rules, 'date'), hiddenAsOf(rules, 'link')]).toEqual(['whole', 'whole'])
    const moved = all(withKind('date', true), withKind('link', true), withHiddenAs('date', 'moved'), withHiddenAs('link', 'person'))
    isRight(moved)
    expect(moved.content!.hiddenAs).toEqual({ date: 'moved', link: 'person' })
    expect(withKind('date', false)(moved).content!.hiddenAs).toEqual({ link: 'person' })
    expect(withKind('link', false)(withKind('date', false)(moved))).toEqual({})
  })
  test('the two tables list every kind once, and only keys and passwords have a card elsewhere', () => {
    expect([...SMALL_KINDS, ...WHOLE_KINDS].toSorted()).toEqual(CONTENT_SHAPES.filter((kind) => kind !== 'secret').toSorted())
    expect(KINDS).toHaveLength(SMALL_KINDS.length + WHOLE_KINDS.length)
  })
})

describe('the tables', () => {
  const RULES = all(withKind('date', true), withHiddenAs('date', 'moved'), withKind('town', true), withKinds(new Map([['link', { ...KIND_CHOICES.note, to_model: 'hide' }]])))
  test('each kind has an example, what happens and a switch; a date and a link say how much of them a model still reads', () => {
    const shown = whole(<Kinds of="small" kinds={SMALL_KINDS} rules={RULES} edit={edit} />)
    expect(shown.match(/role="switch"/g)).toHaveLength(SMALL_KINDS.length)
    expect(shown.match(/aria-checked="true"/g)).toHaveLength(3)
    for (const words of ['12 March 1984', 'Essen', 'Austria', 'Northwind Lamps', 'head of buying', '42 years old', '203.0.113.14', '48.2082, 16.3738', 'shop.example/u/kim', '123 456 782', 'Hidden from models', 'Not the same everywhere', 'Shift all dates of a case', 'Only the part with the person']) expect(plain(shown)).toContain(words)
    expect(shown).toMatch(/<option value="moved" selected="">/)
    expect(shown).toMatch(/<option value="whole" selected="">/)
    // nobody asks how a kind is hidden that is not
    expect(whole(<Kinds of="small" kinds={SMALL_KINDS} rules={all(withKind('town', true))} edit={edit} />)).not.toContain('<select')
    expect(whole(<Kinds of="whole" kinds={WHOLE_KINDS} rules={{}} edit={edit} />)).not.toContain('aria-checked="true"')
  })
  test('whoever only reads presses nothing, and reads the same', () => {
    const shown = whole(<Kinds of="small" kinds={SMALL_KINDS} rules={RULES} edit={null} />)
    expect(shown.match(/aria-disabled="true"/g)).toHaveLength(SMALL_KINDS.length)
    expect(shown).not.toMatch(/<select|data-rules-change/)
    expect(shown).toContain('data-personal-hidden="date"')
    expect(plain(shown)).toContain('Shift all dates of a case')
  })
  test('the card of the rules counts them all, and leads there; an older version leads nowhere', () => {
    const shown = whole(<PersonalData rules={RULES} edit={edit} slug="acme" />)
    expect(plain(shown)).toContain('29 kinds')
    expect(shown).toContain('/studio/content-rules?view=personal')
    expect(whole(<PersonalData rules={RULES} edit={null} slug={null} />)).not.toContain('view=personal')
  })
})

describe('the service of a cloud beside ours', () => {
  type Compared = Extract<StudioCloudCompared, { isAnswered: true }>['compared']
  const compared: Compared = {
    name: 'Azure for people', service: 'azure-ai-language', region: 'West Europe', hasNoKey: true, least: 0.6, text: 'Kim Berg lives in Essen.', tookMs: 80,
    rows: [
      { kind: 'name', as: 'Person', words: 'Kim Berg', ours: 0.91, theirs: { sure: 0.97, counts: true }, then: 'hide' },
      { kind: 'town', as: 'City', words: 'Essen', ours: 0.88, theirs: { sure: 0.52, counts: false }, then: 'let_through' },
      { kind: 'ip_address', as: null, words: '203.0.113.14', ours: 1, theirs: null, then: 'refuse' },
      { kind: 'own', as: 'Something', words: 'KD-1', ours: null, theirs: { sure: null, counts: true }, then: 'hide' },
      { kind: 'kind_of_tomorrow', as: 'New', words: 'x', ours: null, theirs: { sure: 1, counts: true }, then: 'note' },
    ],
  }
  test('each value with both numbers and what holds; what is too unsure, not found or of another kind says so', () => {
    // on a phone each number stands beside the head of its column, which a screen reader has said already
    const shown = plain(whole(<Beside compared={compared} />).replaceAll(/<span aria-hidden="true"[^>]*>[^<]*<\/span>/g, ' '))
    for (const words of ['Azure for people beside ours', 'Region West Europe, no key', 'Names of people Kim Berg 0.91 0.97 Hidden', 'Towns Essen 0.88 0.52, too unsure Nothing', 'IP addresses 203.0.113.14 1.00 not found Refused', 'Another kind: Something KD-1 not found found Hidden', 'less sure of than 0.60 does not count', 'leaves the network']) expect(shown).toContain(words)
  })
  test('without a place and with a key it says neither, and a service without a number says only which holds', () => {
    const shown = plain(whole(<Beside compared={{ ...compared, region: null, hasNoKey: false, least: null }} />))
    expect(shown).not.toMatch(/Region|no key|No key|does not count/)
    expect(plain(whole(<Beside compared={{ ...compared, region: null }} />))).toContain('No key')
    expect(plain(whole(<Beside compared={{ ...compared, hasNoKey: false }} />))).toContain('Region West Europe')
  })
  test('only an area for tests of a connected Runtime that takes texts is asked', () => {
    const area = (id: string, texts: boolean) => ({ id, texts, models: [] })
    const runtimes = [{ id: 'a', name: 'Kiel', state: 'connected', areas: [area('finance', false), area('try-out', true)] }, { id: 'b', name: 'Bonn', state: 'silent', areas: [area('try-out', true)] }]
    expect(askedPlaces({ runtimes } as unknown as Parameters<typeof askedPlaces>[0]).map(({ key }) => key)).toEqual(['a try-out'])
  })
})

test('which services of clouds may read texts: a choice for whoever writes, and words for whoever reads', () => {
  const rules: Rules = { clouds: { services: ['azure-ai-language', 'house'] } }
  const written = whole(<Clouds rules={rules} edit={edit} />)
  expect(written.match(/type="checkbox"/g)).toHaveLength(6)
  expect(written.match(/checked=""/g)).toHaveLength(2)
  const read = whole(<Clouds rules={rules} edit={null} />)
  expect(read).not.toMatch(/<input|<select/)
  expect(plain(read)).toContain('Azure AI Language')
  expect(plain(whole(<Clouds rules={{ clouds: { services: [] } }} edit={null} />))).toContain('None: no text leaves for a check')
})
