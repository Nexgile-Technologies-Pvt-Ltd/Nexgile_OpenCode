/** PRQ-5: "People may approve their own pull requests" on the organisation's Git page (`OwnApprovalsPanel.tsx`): a switch for Owners and Admins, words for everybody else. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { PlatformApiError } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { OwnApprovalsView, type OwnApprovalsViewProps } from '../OwnApprovalsPanel'
import { settingsProblem } from '../settings-errors'

const words = (key: string) => (en as Record<string, string>)[`web.settings.git.ownApprovals.${key}`]!
const view = (over: Partial<OwnApprovalsViewProps> = {}) => render(createElement(OwnApprovalsView, { isAllowed: false, canEdit: true, busy: false, saved: false, problem: null, onChange: () => {}, ...over }))

describe('approving one’s own work', () => {
  test('Owners and Admins have a switch with a name and a help, off at first, and not to be pressed while it works', () => {
    const off = view()
    expect(off).toContain('role="switch"')
    expect(off).toContain('data-own-approvals="off"')
    expect(off).not.toContain('checked=""')
    expect(off).not.toContain('disabled=""')
    expect(textOf(off)).toContain(words('label'))
    expect(off).toContain(`id="${/aria-describedby="([^"]+)"/.exec(off)![1]}"`)
    expect(view({ isAllowed: true })).toContain('checked=""')
    expect(view({ busy: true })).toContain('disabled=""')
  })
  test('everybody else reads what holds, and who may change it', () => {
    for (const [isAllowed, key] of [[true, 'onReadOnly'], [false, 'offReadOnly']] as const) {
      const page = view({ canEdit: false, isAllowed })
      expect(page).not.toContain('role="switch"')
      expect(textOf(page)).toContain(words(key))
    }
  })
  test('a change says what follows, and a refusal why', () => {
    expect(textOf(view({ saved: true, isAllowed: true }))).toContain(words('savedOn'))
    expect(textOf(view({ saved: true }))).toContain(words('savedOff'))
    expect(textOf(view())).not.toContain(words('savedOff'))
    const problem = settingsProblem(new PlatformApiError({ status: 403, code: 'forbidden', message: 'no', requestId: 'req_1' }))
    expect(view({ problem })).toContain('role="alert"')
  })
})
