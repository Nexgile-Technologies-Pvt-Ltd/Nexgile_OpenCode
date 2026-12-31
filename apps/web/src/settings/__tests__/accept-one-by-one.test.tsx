/** BIG-3: "Specs that the agent wrote" on the organisation's AI page (`AcceptOneByOnePanel.tsx`): a switch for owners and admins, words for everybody else. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { ONE_BY_ONE_WORDS } from '../AcceptOneByOnePanel'
import { OrgSwitchView, type OrgSwitchViewProps } from '../OrgSwitchPanel'

const view = (over: Partial<OrgSwitchViewProps> = {}) =>
  render(createElement(OrgSwitchView, { name: 'accept-one-by-one', words: ONE_BY_ONE_WORDS, enabled: false, canEdit: true, busy: false, saved: false, problem: null, onChange: () => {}, ...over }))

describe('the pages of a spec are accepted one by one (BIG-3)', () => {
  test('owners and admins get a switch that says what it is for', () => {
    const off = view()
    expect(off).toContain('data-accept-one-by-one="off"')
    expect(off).toContain('role="switch"')
    expect(textOf(off)).toContain('A spec needs an approval before work begins on it.')
    expect(textOf(off)).toContain('Accept the pages of a spec one by one')
    expect(textOf(view({ enabled: true, saved: true }))).toContain('From now on, the pages of a spec are accepted one by one.')
    expect(textOf(view({ saved: true }))).toContain('From now on, the pages of a spec are accepted with the others.')
  })
  test('everybody else reads how it stands', () => {
    expect(view({ canEdit: false })).not.toContain('role="switch"')
    expect(textOf(view({ canEdit: false }))).toContain('Off: the pages of a spec are accepted with the others.')
    expect(textOf(view({ canEdit: false, enabled: true }))).toContain('On: the pages of a spec are accepted one by one.')
  })
})
