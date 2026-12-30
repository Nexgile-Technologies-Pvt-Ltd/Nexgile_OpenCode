/**
 * PRQ-1: the switch of the automatic review in the lists of Settings › Git (`ReviewSwitch.tsx`). Whoever may change it is the route's own check
 * (`git.installation.manage`); the others read the value. What a press does with the platform is in `apps/web/e2e/git-settings.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { choiceOf, type ReviewChoice } from '../review-repositories'
import { ReviewSwitch } from '../ReviewSwitch'

const words = en as Record<string, string>
const view = (choice: ReviewChoice | null, over: { canEdit?: boolean; isBusy?: boolean; archived?: boolean; fullName?: string } = {}) =>
  render(createElement(ReviewSwitch, { repository: { fullName: over.fullName ?? 'acme/shop', archived: over.archived ?? false }, choice, canEdit: over.canEdit ?? true, isBusy: over.isBusy ?? false, onChange: () => {} }))
const ON = { isOn: true, forks: false }
const OFF = { isOn: false, forks: false }

describe('the automatic review of a repository', () => {
  test('off: one switch that names its repository; forks are asked for only where it is on', () => {
    const off = view(OFF)
    expect(off).toContain('role="switch"')
    expect(off).toContain('aria-label="Review the pull requests of acme/shop"')
    expect(off).not.toContain('checked=""')
    expect(off).not.toContain('data-review-forks')
    const on = view(ON)
    expect(on.match(/checked=""/g)).toHaveLength(1)
    expect(on).toContain('aria-label="Review pull requests from forks of acme/shop too"')
    expect(textOf(on)).toContain(words['web.settings.git.review.forks']!)
    expect(view({ isOn: true, forks: true }).match(/checked=""/g)).toHaveLength(2)
  })
  test('while it is saved it takes no press, and keeps the focus', () => {
    const busy = view(ON, { isBusy: true })
    expect(busy.match(/aria-disabled="true"/g)).toHaveLength(2)
    expect(busy).not.toContain('disabled=""')
  })
  test('editors and viewers read it, and get nothing to press', () => {
    expect(textOf(view(ON, { canEdit: false }))).toBe('On')
    expect(textOf(view(OFF, { canEdit: false }))).toBe('Off')
    expect(view(ON, { canEdit: false })).not.toContain('<input')
  })
  test('nothing is said before it is known, nor of an archived repository that is off; one that is on can be switched off', () => {
    expect(view(null)).toBe('')
    expect(view(OFF, { archived: true })).toBe('')
    expect(view(ON, { archived: true })).toContain('role="switch"')
  })
  test('a repository that the answer does not name is off', () => {
    expect(choiceOf(new Map([['a', ON]]), 'a')).toEqual(ON)
    expect(choiceOf(new Map([['a', ON]]), 'b')).toEqual(OFF)
  })
})
