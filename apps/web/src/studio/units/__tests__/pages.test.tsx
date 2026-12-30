/** The page "Business units" (ORG-3) as HTML, for each kind of person and state. In the browser: apps/web/e2e/studio/units.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { StudioUnitDetail, StudioUnitSight, type StudioUnit } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { RulesCard } from '../RulesCard'
import { Sight } from '../Sight'
import { Tree } from '../Tree'
import { UnitCard } from '../UnitCard'
import { inUnit } from '../UnitFilter'
import { placesOf } from '../unit-dialogs'
import { EUROPE, FINANCE, NOTHING_HOLDS, rulesOf, SPAIN, unit, UNITS } from './made-up'

setupI18n()
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').trim()
/** Every text of the page is a text, and none is the name of one. */
const whole = (node: ReactNode) => {
  const shown = html(node)
  expect(words(shown)).not.toMatch(/\{\{|studio\.unit|undefined|\[object|NaN/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}
const contains = (shown: string, parts: readonly string[]) => {
  for (const part of parts) expect(words(shown), part).toContain(part)
}
const { fetch } = fakeFetch(() => errorAnswer(500, 'internal'))
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
const nothing = () => {}

const detailOf = (of: StudioUnit, more: object = {}) =>
  StudioUnitDetail.parse({ unit: of, above: [], people: 214, has: { units: 2, projects: 38, runtimes: 2, texts: 0, storeEntries: 0 }, costUsd: '3034.2', createdAt: '2026-12-03T10:00:00.000Z', ...more })

describe('the tree', () => {
  const tree = (units: readonly StudioUnit[], chosen: string | null = null) => whole(<Tree units={units} chosen={chosen} orgName="Acme <b>Group</b>" orgSlug="acme" />)
  const links = (shown: string) => [...shown.matchAll(/data-unit-link="([\w-]+)"/g)].map(([, id]) => id)

  test('a few units: all of them, the organisation first, and the open one is marked', () => {
    const shown = tree(UNITS, FINANCE)
    contains(shown, ['Acme <b>Group</b>', 'Asia', 'Europe', 'Finance', 'Spain', 'Sales'])
    expect(links(shown).length).toBe(6)
    expect(links(shown)[0]).toBe('company')
    expect(shown.match(/aria-current="page"/g)).toHaveLength(1)
    expect(shown).toMatch(new RegExp(`aria-current="page"[^>]*data-unit-link="${FINANCE}"`))
    // no search for five
    expect(shown).not.toContain('type="search"')
    expect(shown.match(/data-unit-open/g)).toHaveLength(2)
    contains(shown.replaceAll(/aria-label="([^"]+)"/g, '>$1<'), ['Units below Europe', 'Units below Finance'])
  })
  test('many: the top, the way to the open one, and a search', () => {
    const many = Array.from({ length: 120 }, (_, at) => unit(`0198a000-0000-7000-8001-${String(at).padStart(12, '0')}`, `Plant ${at}`, at < 20 ? null : `0198a000-0000-7000-8001-${String(at % 20).padStart(12, '0')}`))
    expect(links(tree(many)).length).toBe(21)
    const chosen = many[45]!
    const shown = tree(many, chosen.id)
    expect(links(shown).length).toBe(21 + 5)
    expect(links(shown)).toContain(chosen.id)
    expect(shown).toContain('type="search"')
  })
  test('a unit without its unit above it cannot hide the page', () => {
    expect(links(tree([unit(SPAIN, 'Spain', FINANCE)], SPAIN))).toEqual(['company'])
  })
})

describe('the card of a unit', () => {
  const card = (props: Partial<ComponentProps<typeof UnitCard>> = {}) =>
    whole(<UnitCard place={{ detail: detailOf(unit(EUROPE, 'Europe', null)), rules: rulesOf({ costUsd: '3034.2', here: { ...NOTHING_HOLDS, budget: { monthUsd: '4000', of: { id: EUROPE, name: 'Europe' } } } }) }} orgName="Acme Group" orgSlug="acme" units={5} mayRename mayMove onRename={nothing} onMove={nothing} onClose={nothing} {...props} />)
  const tile = (shown: string, name: string) => words(new RegExp(`data-unit-tile="${name}">(.*?)</dd>`).exec(shown)?.[1] ?? '')

  test('its four numbers, and the way to its projects', () => {
    const shown = card()
    expect(['people', 'projects', 'runtimes', 'month'].map((name) => tile(shown, name))).toEqual(['People 214', 'Projects 38 Show them', 'Runtimes 2', 'This month 3,034 of 4,000 USD'])
    contains(shown, ['It also has 2 units below.', 'Rename', 'Move', 'Close this unit'])
    expect(shown).not.toContain('data-unit-full')
  })
  test('a budget that is used up says so', () => {
    const shown = card({ place: { detail: detailOf(unit(EUROPE, 'Europe', null)), rules: rulesOf({ costUsd: '4000.01', here: { ...NOTHING_HOLDS, budget: { monthUsd: '4000', of: { id: EUROPE, name: 'Europe' } } } }) } })
    expect(tile(shown, 'month')).toBe('This month 4,000 of 4,000 USD Used up: nothing new starts')
  })
  test('a budget from above is shared, and no budget says so', () => {
    const at = { detail: detailOf(unit(FINANCE, 'Finance', EUROPE), { above: [{ id: EUROPE, name: 'Europe' }] }), rules: rulesOf({ unit: { id: FINANCE, name: 'Finance' }, costUsd: '12.5', here: { ...NOTHING_HOLDS, budget: { monthUsd: '4000', of: { id: EUROPE, name: 'Europe' } } } }) }
    expect(tile(card({ place: at }), 'month')).toBe('This month 12.50 USD Europe has 4,000 USD for all of it')
    expect(tile(card({ place: { ...at, rules: rulesOf({ unit: { id: FINANCE, name: 'Finance' }, here: { ...NOTHING_HOLDS, budget: { monthUsd: '9000', of: null } } }) } }), 'month')).toBe('This month 0 USD Acme Group has 9,000 USD for all of it')
    expect(tile(card({ place: { ...at, rules: rulesOf({ unit: { id: FINANCE, name: 'Finance' } }) } }), 'month')).toBe('This month 0 USD No budget')
  })
  test('who runs only the unit itself renames it, and reads who can do the rest', () => {
    const shown = card({ place: { detail: detailOf(unit(FINANCE, 'Finance', EUROPE), { above: [{ id: EUROPE, name: 'Europe' }] }), rules: rulesOf() }, mayMove: false })
    contains(shown, ['Rename', 'Whoever manages Europe can move or close this unit.'])
    expect(shown).not.toMatch(/data-unit-move=|data-unit-close=/)
    expect(card({ mayRename: false, mayMove: false })).not.toContain('<button')
  })
  test('the whole organisation: its units, its Runtimes and its month', () => {
    const shown = card({ place: { detail: null, rules: rulesOf({ unit: null, costUsd: '99.994', runtimes: { all: 3, take: 1, divides: 0 } }) } })
    expect(['units', 'runtimes', 'month'].map((name) => tile(shown, name))).toEqual(['Units 5', 'Runtimes 3', 'This month 99.99 USD No budget'])
    expect(shown).not.toContain('<button')
  })
})

describe('what a unit may decide itself', () => {
  const rules = (of: object = {}, props: Partial<ComponentProps<typeof RulesCard>> = {}) =>
    whole(<RulesCard client={client} orgId={IDS.acme} orgName="Acme Group" rules={rulesOf(of)} isAtTop onChanged={nothing} onRefused={nothing} {...props} />)
  const rowsOf = (shown: string) => [...shown.matchAll(/data-unit-rule="(\w+)"(.*?)<\/tr>/g)].map(([, field, row]) => [field, row!.includes('data-same="true"'), [...row!.matchAll(/data-rule-change="(\w+)"/g)].length])

  test('five rows for a unit, each with its button for whoever writes them', () => {
    const shown = rules()
    contains(shown, ['What Europe may decide itself', 'Models', 'Ready connections', 'Budget', 'Who approves a release', 'Content rules', 'A unit can be stricter than the unit above it, never looser.'])
    expect(rowsOf(shown)).toEqual([['content', true, 1], ['models', true, 1], ['connections', true, 1], ['monthUsd', true, 1], ['approverOfUnit', true, 1]])
  })
  test('who only looks after the people writes the budget alone, and who only looks writes nothing', () => {
    expect(rowsOf(rules({ writes: { layer: 'own', budgetOnly: true } })).map(([field, , buttons]) => [field, buttons])).toEqual([['content', 0], ['models', 0], ['connections', 0], ['monthUsd', 1], ['approverOfUnit', 0]])
    const shown = rules({ writes: null })
    expect(rowsOf(shown).every(([, , buttons]) => buttons === 0)).toBe(true)
    expect(shown).not.toContain('<button')
  })
  test('the whole organisation has no unit whose people approve, and no content rules yet', () => {
    const shown = rules({ unit: null })
    expect(rowsOf(shown).map(([field]) => field)).toEqual(['models', 'connections', 'monthUsd'])
    contains(shown, ['What holds for the whole organisation', 'Every unit has these rules, and can be stricter.'])
  })
  test('what is stricter than above stands there, with who wrote it, and which Runtimes keep to it', () => {
    const shown = rules({
      above: { ...NOTHING_HOLDS, models: ['gpt-large', 'gpt-small', 'tiny'], budget: { monthUsd: '9000', of: null } },
      here: { ...NOTHING_HOLDS, models: ['tiny'], budget: { monthUsd: '4000', of: { id: EUROPE, name: 'Europe' } }, approverOf: { id: EUROPE, name: 'Europe' } },
      sets: [{ layer: 'given', number: 3, rules: { models: ['tiny'], connections: null, monthUsd: '4000', approverOfUnit: true, content: [], limits: [] }, by: { id: IDS.acme, name: 'Olivia Owner' }, at: '2026-12-03T10:00:00.000Z', reason: 'More people work on Saturdays.' }],
      runtimes: { all: 2, take: 1, divides: 0 },
    })
    contains(shown, ['3 allowed', 'gpt-large, gpt-small, and tiny', '1 of them', '9,000 USD', '4,000 USD', 'Somebody of Europe', 'What Europe got from above was last changed by Olivia Owner on Dec 3, 2026. Why: “More people work on Saturdays.”', '1 of 2 Runtimes take rules from Studio. The others keep only to their own settings.'])
    expect(rowsOf(shown).filter(([, isSame]) => isSame).map(([field]) => field)).toEqual(['content', 'connections'])
  })
})

describe('small parts', () => {
  const sight = (more: object) => words(whole(<Sight sight={StudioUnitSight.parse({ before: 12, after: 40, gain: { total: 0, names: [] }, lose: { total: 0, names: [] }, ...more })} />))
  test('who sees it before and after', () => {
    expect(sight({})).toBe('The same people see it as before.')
    expect(sight({ gain: { total: 30, names: ['Mia Member', 'Eddie Editor'] }, lose: { total: 1, names: ['Victor Viewer'] } }))
      .toBe('Who sees it: 12 people now, 40 people then. Owners and Admins always do. 30 people see it for the first time: Mia Member, Eddie Editor, and 28 more One person doesn’t see it any more: Victor Viewer')
    expect(sight({ after: null, gain: { total: 2, names: ['Mia Member', 'Gus Member'] } })).toBe('Who sees it: 12 people now, everybody then. Owners and Admins always do. 2 people see it for the first time: Mia Member and Gus Member')
  })
  test('the filter keeps what belongs to the unit and to those below it', () => {
    const of = (id: string) => ({ unit: { id, name: 'One of them', may: 'change' as const } })
    const things = [of(SPAIN), of(EUROPE), {}, of(FINANCE)]
    expect(inUnit(UNITS, FINANCE, things)).toEqual([things[0]!, things[3]!])
  })
  test('the places in a choice are written with the way to them', () => {
    expect(placesOf(UNITS, 'Acme', { company: true, fits: () => true }).map(({ name }) => name)).toEqual(['Acme', 'Asia', 'Europe', 'Europe / Finance', 'Europe / Finance / Spain', 'Europe / Sales'])
  })
})
