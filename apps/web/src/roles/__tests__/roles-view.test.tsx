import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { BUILT_IN_ROLES, RIGHT_IDS, rightsOfRole, type MemberRights, type OwnRole, type OwnRoleList, type RightId } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { formOf, unseenRights } from '../model'
import { RightsView } from '../PersonRights'
import { BuiltInCard, OwnRoleCard, type Draft } from '../RoleCard'
import { heldBy } from '../RoleDialogs'
import { en } from '../../specs/__tests__/fixtures'

const ID = '018f0000-0000-7000-8000-000000000001'
const role = (over: Partial<OwnRole> = {}): OwnRole => ({
  id: ID, name: 'Release lead', description: 'Merges', madeFrom: 'editor', rights: ['cowork.approve', 'cowork.merge'], newRights: [], version: 3,
  holders: { people: 1, groups: 1, tokens: 0, reach: 3 }, createdBy: null, createdAt: '2026-12-01T00:00:00.000Z', updatedBy: { id: ID, name: 'Adam Admin' }, updatedAt: '2026-12-01T00:00:00.000Z', ...over,
})
const nothing = () => {}
function card(over: { role?: OwnRole; mine?: readonly string[]; draft?: Draft | null; isSaved?: boolean } = {}): string {
  const shown = over.role ?? role()
  const list: OwnRoleList = { builtIn: BUILT_IN_ROLES.map(id => ({ id, rights: [], people: 0 })) as OwnRoleList['builtIn'], own: [shown], mine: [...(over.mine ?? RIGHT_IDS)], limit: 200 }
  return render(createElement(OwnRoleCard, { orgId: ID, isMapOn: true, list, role: shown, draft: over.draft ?? null, isSaved: over.isSaved ?? false, onDraft: nothing, onSaved: nothing, onReadAgain: nothing, onCopy: nothing, onDelete: nothing }))
}
/** The row of a right: its markup. */
const row = (markup: string, right: RightId) => markup.split(`data-role-right="${right}"`)[1]!.split('</li>')[0]!
const button = (markup: string, mark: string) => markup.split('<button').find(part => part.includes(mark)) ?? ''

describe('an own role', () => {
  test('has a switch for every right that the person has, on for those of the role, and says what goes along', () => {
    const markup = card()
    expect(markup.match(/role="switch"/g)?.length).toBe(RIGHT_IDS.length)
    expect(row(markup, 'cowork.merge')).toContain('checked=""')
    expect(row(markup, 'usage.read')).not.toContain('checked=""')
    expect(textOf(row(markup, 'cowork.merge'))).toContain('Takes “Approve” along')
    expect(markup).not.toContain('data-role-right-locked')
    expect(textOf(markup)).toContain('Made from Editor')
    expect(textOf(markup)).toContain('Changed by Adam Admin on')
  })

  test('a right that the person does not have has a lock in place of its switch, and one that needs such a right too', () => {
    const markup = card({ mine: RIGHT_IDS.filter(id => id !== 'usage.read') })
    for (const right of ['usage.read', 'budgets.manage'] as const) {
      expect(row(markup, right), right).toContain('data-role-right-locked')
      expect(row(markup, right), right).not.toContain('role="switch"')
    }
    expect(textOf(row(markup, 'usage.read'))).toContain('You do not have it')
    expect(textOf(row(markup, 'usage.read'))).toContain('You cannot give it to others.')
    expect(textOf(row(markup, 'budgets.manage'))).not.toContain('You do not have it')
    expect(textOf(row(markup, 'budgets.manage'))).toContain('it takes “See the use and its cost” along, which you do not have')
  })

  test('one that the role has already can be turned off by somebody who does not have it', () => {
    const markup = card({ mine: [] })
    expect(row(markup, 'cowork.merge')).toContain('role="switch"')
    expect(textOf(row(markup, 'cowork.merge'))).toContain('Once that is saved, you cannot turn it on again.')
  })

  test('a right that came since the role was saved is marked new', () => {
    const markup = card({ role: role({ newRights: ['wiki.edit'] }) })
    expect(textOf(row(markup, 'wiki.edit'))).toContain('New')
    expect(markup.match(/data-role-right-new/g)?.length).toBe(1)
  })

  test('Save waits for a change; Discard is there when there is one', () => {
    expect(button(card(), 'data-role-save')).toMatch(/disabled=""|aria-disabled="true"/)
    expect(card()).not.toContain('data-role-discard')
    const draft = { form: { ...formOf(role()), name: 'Lead' }, was: role() }
    expect(button(card({ draft }), 'data-role-save')).not.toMatch(/disabled=""|aria-disabled="true"/)
    expect(card({ draft })).toContain('data-role-discard')
  })

  test('once saved it says for whom it holds, until something else is changed', () => {
    expect(textOf(card({ isSaved: true }))).toContain('Saved. It holds for 1 person and 1 group within a minute.')
    expect(textOf(card({ isSaved: true, role: role({ holders: { people: 0, groups: 0, tokens: 0, reach: 0 } }) }))).toContain('Saved. Nobody has the role yet.')
    expect(textOf(card())).not.toContain('Saved.')
    expect(textOf(card({ isSaved: true, draft: { form: { ...formOf(role()), name: 'Lead' }, was: role() } }))).not.toContain('Saved.')
  })

  test('says who changed the role meanwhile before anything is saved, and offers both ways on', () => {
    const draft = { form: { ...formOf(role()), name: 'Lead' }, was: role({ version: 2 }) }
    const markup = card({ draft })
    expect(textOf(markup)).toContain('Adam Admin changed this role while you were working on it.')
    expect(markup).toContain('data-role-keep-mine')
    expect(markup).toContain('data-role-take-theirs')
    expect(button(markup, 'data-role-save')).toMatch(/disabled=""|aria-disabled="true"/)
    expect(textOf(card({ draft, role: role({ updatedBy: null }) }))).toContain('Somebody else changed this role meanwhile.')
  })

  test('a name that is taken or empty is said under the field, and a name with signs of HTML stays text', () => {
    expect(textOf(card({ draft: { form: { ...formOf(role()), name: 'Owner' }, was: role() } }))).toContain('There is a role with this name already.')
    const markup = card({ role: role({ name: '<b>bold</b>' }) })
    expect(markup).not.toContain('<b>bold')
    expect(textOf(markup)).toContain('<b>bold</b>')
  })
})

test('a built-in role is only looked at: no switch, what it has and has not is said', () => {
  const markup = render(createElement(BuiltInCard, { role: { kind: 'builtIn', id: 'editor', rights: rightsOfRole('editor') as RightId[], people: 4 }, isMapOn: true, onCopy: nothing }))
  expect(markup).not.toContain('role="switch"')
  expect(markup).not.toContain('data-role-save')
  expect(textOf(row(markup, 'cowork.merge'))).toContain('Yes')
  expect(textOf(row(markup, 'budgets.manage'))).toContain('No')
  expect(textOf(markup)).toContain('A built-in role cannot be changed.')
})

test('without the company map no right in it is named, unless an own role has it (#2424)', () => {
  const builtIn = (isMapOn: boolean) => textOf(render(createElement(BuiltInCard, { role: { kind: 'builtIn', id: 'editor', rights: rightsOfRole('editor') as RightId[], people: 4 }, isMapOn, onCopy: nothing })))
  const person = (isMapOn: boolean) => textOf(render(createElement(RightsView, { isMapOn, answer: { userId: ID, role: 'editor', roles: [], rights: [{ right: 'company_map.write', from: [{ via: 'role', role: null, group: null }] }] } })))
  for (const shown of [builtIn, person]) expect([shown(true), shown(false)].map((said) => /company map/i.test(said))).toEqual([true, false])
  // the numbers say what stands there
  const all = RIGHT_IDS.length
  const has = rightsOfRole('editor').length
  expect([builtIn(true).includes(`${has} of ${all}`), builtIn(false).includes(`${has - 1} of ${all - 2}`)]).toEqual([true, true])
  expect([...unseenRights(false)]).toEqual(['company_map.write', 'company_map.approve'])
  expect([...unseenRights(false, ['company_map.approve'])]).toEqual(['company_map.write'])
  expect([...unseenRights(true)]).toEqual([])
})

test('what somebody may do: through which role and which group, and No', () => {
  const group = { id: ID, name: 'Shop team', fromDirectory: false }
  const answer: MemberRights = {
    userId: ID, role: 'editor', roles: [{ id: ID, name: 'Release lead', direct: true, groups: ['Shop team'] }],
    rights: [
      { right: 'cowork.threads.start', from: [{ via: 'role', role: null, group: null }, { via: 'group', role: { id: ID, name: 'Release lead' }, group }] },
      { right: 'cowork.merge', from: [{ via: 'own_role', role: { id: ID, name: 'Release lead' }, group: null }] },
      { right: 'audit.read', from: [{ via: 'auditor', role: null, group: null }] },
    ],
  }
  const markup = render(createElement(RightsView, { answer, isMapOn: true }))
  const said = (right: RightId) => textOf(markup.split(`data-person-right="${right}"`)[1]!.split('</li>')[0]!).replace(/\s+/g, ' ')
  expect(textOf(markup)).toContain('Built-in role: Editor. Own roles: Release lead.')
  expect(said('cowork.threads.start')).toContain('Editor and Release lead (group Shop team)')
  expect(said('cowork.merge')).toContain('Release lead')
  expect(said('audit.read')).toContain('Auditor')
  expect(said('budgets.manage')).toMatch(/ No$/)
  expect(textOf(markup)).toContain('2 of 10')
})

test('who has a role, in words', () => {
  const held = (people: number, groups: number, tokens: number) => heldBy({ holders: { people, groups, tokens, reach: 0 } }, en, 'en')
  expect([held(0, 0, 0), held(1, 0, 0), held(2, 1, 1), held(1000, 0, 2)]).toEqual(['Nobody', '1 person', '2 people, 1 group, and 1 service token', '1,000 people and 2 service tokens'])
})
