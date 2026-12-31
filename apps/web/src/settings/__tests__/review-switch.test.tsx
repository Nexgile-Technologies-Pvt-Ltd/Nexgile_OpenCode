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
import { reviewFunction } from '../pages/git-model'

const words = en as Record<string, string>
const view = (choice: ReviewChoice | null, over: { canEdit?: boolean; isBusy?: boolean; archived?: boolean; fullName?: string; hasForks?: boolean } = {}) =>
  render(createElement(ReviewSwitch, { repository: { fullName: over.fullName ?? 'acme/shop', archived: over.archived ?? false }, choice, ...(over.hasForks === undefined ? {} : { hasForks: over.hasForks }), canEdit: over.canEdit ?? true, isBusy: over.isBusy ?? false, onChange: () => {} }))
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
  test('PRQ-3: forks are not asked for where the host gives their commits to nobody', () => {
    const on = view(ON, { hasForks: false })
    expect(on).toContain('role="switch"')
    expect(on).not.toContain('data-review-forks')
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

describe('PRQ-3: what a connection can do for the review', () => {
  type Connection = Parameters<typeof reviewFunction>[1]
  const says = (provider: string, over: Partial<Connection> = {}) => {
    const { key, state, scope, needs } = reviewFunction(provider, { host: 'git.acme.test', scopes: ['api'], canPush: true, webhook: true, credentialState: 'valid', ...over } as Connection)
    expect(words[key]).toBeString()
    return [key.endsWith('MergeRequests') ? 'merge' : 'pull', state, scope ?? (needs ? words[needs] : null)]
  }
  const relay = { problem: null, webhooks: true } as unknown as Connection['relay']

  test('it works at once with the webhook, and within five minutes without', () => {
    expect(says('gitlab')).toEqual(['merge', 'works', null])
    expect(says('gitlab', { webhook: false })).toEqual(['merge', 'later', 'Works within 5 minutes. With the webhook: at once'])
    expect(says('bitbucket', { host: 'bitbucket.org', scopes: ['pullrequest'] })).toEqual(['pull', 'works', null])
    expect(says('bitbucket', { scopes: [] })).toEqual(['pull', 'works', null])
    // Azure DevOps tells nobody what the token may do: the right is named in any case
    expect(says('azure_devops', { scopes: [] })).toEqual(['pull', 'works', 'Works with the permission Contribute to pull requests'])
    expect(says('azure_devops', { scopes: [], webhook: false })).toEqual(['pull', 'later', expect.stringContaining('within 5 minutes')])
  })

  test('a token that only reads is told as one', () => {
    expect(says('gitlab', { scopes: ['read_api', 'read_repository'] })).toEqual(['merge', 'scope', 'api'])
    expect(says('bitbucket', { host: 'bitbucket.org', scopes: ['repository'] }).slice(0, 2)).toEqual(['pull', 'scope'])
    expect(says('gitlab', { credentialState: 'invalid' as never })).toEqual(['merge', 'token', null])
  })

  test('through the relay: what its file allows', () => {
    expect(says('gitlab', { relay, scopes: [], webhook: false })).toEqual(['merge', 'works', null])
    expect(says('gitlab', { relay, scopes: [], canPush: false })).toEqual(['merge', 'scope', null])
    expect(says('bitbucket', { relay: { problem: null, webhooks: false } as never, scopes: [] })).toEqual(['pull', 'later', 'Works within 5 minutes. With the webhook: at once'])
    expect(says('gitlab', { relay: { problem: 'away', webhooks: true } as never })).toEqual(['merge', 'token', null])
  })
})
