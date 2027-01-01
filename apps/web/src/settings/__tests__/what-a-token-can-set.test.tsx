/** CLI-10 (#2379): what "What a token can set" on the page of the API tokens says, with the English sentences. With the real platform: `apps/web/e2e/settings-in-code.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import { SETTINGS_AREAS, type SettingsCatalogue } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { CanSetTable } from '../pages/WhatATokenCanSet'
import { AREA_KEYS, areasOf, NOT_SHOWN } from '../pages/token-settings-model'

type Kind = SettingsCatalogue['kinds'][number]
const kind = (name: Kind['kind'], area: Kind['area'], over: Partial<Kind> = {}): Kind => ({
  kind: name, area, page: 'general', title: `The title of ${name}`, why: null, one: false, may: ['create', 'change', 'delete'], isOn: true,
  scopes: { read: `settings_${area}:read`, write: `settings_${area}:write`, protected: null }, ...over,
} as Kind)
const person = (n: number, over: Partial<SettingsCatalogue['not'][number]> = {}): SettingsCatalogue['not'][number] => ({ name: `Thing ${n}`, page: null, why: `the reason ${n}`, readAs: null, ...over })
const catalogue = (kinds: Kind[], not: SettingsCatalogue['not'] = []) => ({ kinds, not }) as SettingsCatalogue
const rows = (html: string) => [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((m) => textOf(m[1]!))

describe('the areas', () => {
  test('come in the order of the platform, without the ones that have no kind', () => {
    const areas = areasOf(catalogue([kind('secrets', 'secrets'), kind('organization', 'general'), kind('budgets', 'budgets')])).map((row) => row.area)
    expect(areas).toEqual(SETTINGS_AREAS.filter((area) => ['secrets', 'general', 'budgets'].includes(area)))
  })

  test('leave out what has a line of its own because it can only be read', () => {
    const kinds = [kind('members', 'people'), kind('single-sign-on', 'people', { may: [] })]
    expect(areasOf(catalogue(kinds, [person(1, { readAs: 'single-sign-on' })]))[0]!.kinds.map((k) => k.kind)).toEqual(['members'])
    expect(areasOf(catalogue(kinds))[0]!.kinds).toHaveLength(2)
  })

  test('each have a name of their own', () => {
    const names = SETTINGS_AREAS.map((area) => en(AREA_KEYS[area]))
    expect(new Set(names).size).toBe(SETTINGS_AREAS.length)
    for (const name of names) expect(name).not.toContain('web.')
  })
})

describe('the table', () => {
  test('says that values of secrets are never read, and what can be written', () => {
    const said = rows(render(<CanSetTable catalogue={catalogue([kind('secrets', 'secrets'), kind('ai-use', 'rules', { may: [] })])} personal={false} />))
    expect(said.find((row) => row.startsWith(en(AREA_KEYS.secrets)))).toMatch(/Names only\s*Yes\s*1 kind/)
    expect(said.find((row) => row.startsWith(en(AREA_KEYS.rules)))).toMatch(/Yes\s*No\s*1 kind/)
  })

  test('says what only a person does and why (on a phone below its name), and that a token may read it where it may', () => {
    const said = rows(render(<CanSetTable catalogue={catalogue([], [person(1), person(2, { readAs: 'single-sign-on' })])} personal={false} />))
    expect(said[1]).toMatch(/^Thing 1\s*The reason 1\.\s*No\s*No\s*The reason 1\.$/)
    expect(said[2]).toMatch(/^Thing 2\s*The reason 2\.\s*Yes\s*No\s*The reason 2\.$/)
  })

  test('shows the first lines of a long list, with a button that says how many there are', () => {
    const many = Array.from({ length: NOT_SHOWN + 2 }, (_, n) => person(n))
    const html = render(<CanSetTable catalogue={catalogue([], many)} personal={false} />)
    expect(html.match(/data-can-set-not/g)).toHaveLength(NOT_SHOWN)
    expect(textOf(html)).toContain(String(many.length))
    expect(render(<CanSetTable catalogue={catalogue([], many.slice(2))} personal={false} />)).not.toContain('data-can-set-all')
  })

  test('marks the sentences of the platform as English, for a page in another language that is read aloud', () => {
    const html = render(<CanSetTable catalogue={catalogue([], [person(1)])} personal={false} />)
    for (const text of ['Thing 1', 'The reason 1.']) {
      const around = html.split(text).slice(0, -1).map((before) => before.slice(before.lastIndexOf('<')))
      expect(around.length).toBeGreaterThan(0)
      for (const tag of around) expect(tag).toContain('lang="en"')
    }
  })

  test('speaks of the space of one person, not of an organisation', () => {
    const not = [person(1, { name: 'Closing the organisation', why: 'the organisation would be gone' })]
    expect(textOf(render(<CanSetTable catalogue={catalogue([], not)} personal={false} />))).toContain('Closing the organisation')
    expect(textOf(render(<CanSetTable catalogue={catalogue([], not)} personal />))).not.toMatch(/organisation/i)
  })
})
