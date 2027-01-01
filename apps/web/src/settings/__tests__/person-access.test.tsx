/**
 * BRN-4: "Agents read only repositories the person can open on the Git host" on the organisation's Git page
 * (`PersonAccessPanel.tsx`). Owners and admins get a switch (the route's own check, `git.installation.manage`),
 * labelled and described, disabled while its request runs; editors and viewers read the value in words; everyone gets
 * the way to link their own GitHub account; a stored change says what follows.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { ORG_ROLES, PlatformApiError, roleAllows } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { gitControls } from '../pages/git-model'
import { PersonAccessView, type PersonAccessViewProps } from '../PersonAccessPanel'
import { settingsProblem } from '../settings-errors'

const words = en as Record<string, string>
const view = (over: Partial<PersonAccessViewProps> = {}) =>
  render(createElement(PersonAccessView, { enabled: false, canEdit: true, busy: false, saved: false, problem: null, onChange: () => {}, ...over }))

describe('whose access the agent reads with (BRN-4)', () => {
  test('owners and admins switch it (git.installation.manage, as the route checks); editors and viewers read it', () => {
    for (const role of ORG_ROLES) {
      expect([role, gitControls({ role }).canManage]).toEqual([role, roleAllows(role, 'git.installation.manage')])
      expect([role, gitControls({ role }).canManage]).toEqual([role, role === 'owner' || role === 'admin'])
    }
  })

  test('the switch: off by default, labelled, described by the help, checked when on, disabled while its request runs', () => {
    const off = view()
    expect(off).toContain('role="switch"')
    expect(off).not.toContain('checked=""')
    expect(off).toContain('data-person-access="off"')
    expect(textOf(off)).toContain(words['web.settings.git.personAccess.label'])
    expect(textOf(off)).toContain('GitHub is asked again at most every 10 minutes.')
    const described = /aria-describedby="([^"]+)"/.exec(off)?.[1]
    expect(described).toBeTruthy()
    expect(off).toContain(`id="${described}"`)
    expect(off).not.toContain('disabled=""')
    const on = view({ enabled: true })
    expect(on).toContain('checked=""')
    expect(on).toContain('data-person-access="on"')
    expect(view({ busy: true })).toContain('disabled=""')
  })

  test('the section is a labelled region with a heading', () => {
    const html = view()
    const labelled = /<section aria-labelledby="([^"]+)"/.exec(html)?.[1]
    expect(labelled).toBeTruthy()
    expect(html).toContain(`<h2 id="${labelled}"`)
    expect(textOf(html)).toContain(words['web.settings.git.personAccess.title'])
  })

  test('editors and viewers read the value in words, with who may change it, and get no switch', () => {
    const on = view({ canEdit: false, enabled: true })
    expect(on).not.toContain('role="switch"')
    expect(textOf(on)).toContain('On: the agent reads only the repositories you can open on GitHub. Only owners and admins can change this.')
    expect(textOf(view({ canEdit: false }))).toContain('Off: the Specs agent reads every connected repository. Only owners and admins can change this.')
  })

  test('everyone gets the link to their own Git accounts tab', () => {
    for (const canEdit of [true, false]) {
      const html = view({ canEdit })
      expect(html).toContain('href="/account/git-accounts"')
      expect(textOf(html)).toContain('Each person links their own GitHub account in their account settings.')
    }
  })

  test('a stored change says what follows, and only then', () => {
    expect(textOf(view({ saved: true, enabled: true }))).toContain(words['web.settings.git.personAccess.savedOn'])
    expect(textOf(view({ saved: true, enabled: false }))).toContain(words['web.settings.git.personAccess.savedOff'])
    expect(textOf(view({ saved: false }))).not.toContain(words['web.settings.git.personAccess.savedOff'])
  })

  test('a refusal of the switch is worded by its code (a 403 when the role changed meanwhile, a 429, a network failure)', () => {
    const refusal = (status: number, code: string, extra: { retryAfterSeconds?: number } = {}) =>
      settingsProblem(new PlatformApiError({ status, code: code as never, message: `${code} (test)`, requestId: 'req_test_1', ...extra }))
    for (const problem of [refusal(403, 'forbidden'), refusal(429, 'rate_limited', { retryAfterSeconds: 5 }), refusal(500, 'internal')]) {
      expect(problem.silent ?? false).toBe(false)
      expect(words[problem.key], problem.key).toBeString()
    }
  })
})
