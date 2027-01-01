/**
 * #2419: the body of the "what a member set up" dialog (`MemberLeftoversView`). It lists the four kinds that outlive
 * a membership — task-start addresses, pending invitations, feedback alarms and handed-over steps of the setup — each with a Withdraw, shows only the
 * last four characters of an address, and reads the right way while it loads, when there is nothing, and while a row
 * is being withdrawn. Rendered with the real English strings (`react-dom/server`; the repository has no DOM library).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { MemberCreatedAccess } from '@nexgile/platform-client'
import { MemberLeftoversView } from '../pages/MemberLeftovers'
import { en, render, textOf } from '../../specs/__tests__/fixtures'

const SOME: MemberCreatedAccess = {
  taskStarts: [{ workspaceId: 'w1', taskId: 'build-site', ends: 'ab12', madeAt: '2026-12-01T00:00:00.000Z', lastUsedAt: null }],
  invitations: [{ id: 'i1', email: 'newbie@acme.test', role: 'editor', createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z' }],
  alarms: [{ projectId: 'p1', projectName: 'Checkout', ends: 'cd34', madeAt: '2026-12-01T00:00:00.000Z', lastHeardAt: null }],
  handovers: [{ id: 'h1', step: 'sign_in', email: 'it@outside.test', createdAt: '2026-12-01T00:00:00.000Z', expiresAt: '2026-12-08T00:00:00.000Z' }],
}
const view = (access: MemberCreatedAccess | null, over: { busy?: string | null } = {}) =>
  render(createElement(MemberLeftoversView, { name: 'Mia', access, problem: null, busy: over.busy ?? null, onWithdraw: () => {} }))

describe('what a member set up, that outlives their membership (#2419)', () => {
  test('while it loads, it says so', () => {
    const markup = view(null)
    expect(markup).toContain('data-member-leftovers="loading"')
    expect(textOf(markup)).toContain(en('web.settings.members.leftovers.loading'))
  })

  test('it lists the four kinds, each with a Withdraw and only the last four characters of an address', () => {
    const markup = view(SOME)
    const text = textOf(markup)
    expect(markup).toContain('data-member-leftovers="loaded"')
    // every kind has its heading
    expect(text).toContain(en('web.settings.members.leftovers.taskStarts'))
    expect(text).toContain(en('web.settings.members.leftovers.invitations'))
    expect(text).toContain(en('web.settings.members.leftovers.alarms'))
    expect(text).toContain(en('web.settings.members.leftovers.handovers'))
    // the rows
    expect(text).toContain(en('web.settings.members.leftovers.taskStart', { task: 'build-site' }))
    expect(text).toContain('newbie@acme.test')
    expect(text).toContain('Checkout')
    expect(text).toContain(`it@outside.test ${en('web.home.setup.signIn.name')}`)
    // the address: last four only, never a whole secret
    expect(text).toContain(en('web.settings.members.leftovers.ends', { ends: 'ab12' }))
    expect(text).toContain(en('web.settings.members.leftovers.ends', { ends: 'cd34' }))
    // one Withdraw button per row (four rows)
    expect([...markup.matchAll(/<button[^>]*>[^<]*Withdraw[^<]*<\/button>/g)]).toHaveLength(4)
  })

  test('with nothing to withdraw, it says the member set up nothing', () => {
    const markup = view({ taskStarts: [], invitations: [], alarms: [], handovers: [] })
    expect(markup).toContain('data-member-leftovers="empty"')
    expect(textOf(markup)).toContain(en('web.settings.members.leftovers.none', { name: 'Mia' }))
    expect(markup).not.toContain('Withdraw')
  })

  test('the row being withdrawn reads busy and is disabled, the others stay ready', () => {
    const markup = view(SOME, { busy: 'task:w1:build-site' })
    // the busy row's button is disabled and shows the busy label
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>[^<]*Withdrawing/)
    expect(textOf(markup)).toContain(en('web.settings.members.leftovers.withdrawing'))
    // the other three rows are still offered
    expect([...markup.matchAll(/<button[^>]*>[^<]*Withdraw<\/button>/g)]).toHaveLength(3)
  })
})
