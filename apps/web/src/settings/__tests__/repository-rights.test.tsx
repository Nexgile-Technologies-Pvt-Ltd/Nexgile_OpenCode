/** CTL-5: "Which repositories does a person see?" on the Git page, and what stands under a person on a workspace's list. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { REPOSITORY_RIGHTS_PROBLEMS, type WorkspaceAccessEntry } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { render, textOf } from '../../specs/__tests__/fixtures'
import { PersonAccessView } from '../PersonAccessPanel'
import { PlaceOnList, withRights } from '../repository-rights/PlaceOnList'
import { RepositoryRightsView, type RepositoryRightsViewProps, type RepositoryRule } from '../repository-rights/RepositoryRightsPanel'
import { alsoAllowed, namesOf, THEIR_REASONS } from '../repository-rights/rights-words'

const words = en as Record<string, string>
const RULE: RepositoryRule = { by: 'person', closedWorkspaces: 2, people: { linked: 18, total: 22 }, silent: [] }
const view = (rule: Partial<RepositoryRule> = {}, over: Partial<RepositoryRightsViewProps> = {}) =>
  render(createElement(RepositoryRightsView, { rule: { ...RULE, ...rule }, canEdit: true, busy: false, said: null, problem: null, onChoose: () => {}, onRemind: () => {}, onOpenList: () => {}, ...over }))

describe('which repositories a person sees', () => {
  test('two answers in one group, named and described, with the one that counts', () => {
    const html = view()
    expect(html).toContain('role="radiogroup"')
    expect(html.match(/type="radio"/g)).toHaveLength(2)
    expect(html).toMatch(/<input(?=[^>]*data-choice="repository-rule:person")(?=[^>]*checked="")[^>]*>/)
    expect(html).not.toMatch(/<input(?=[^>]*data-choice="repository-rule:list")(?=[^>]*checked="")[^>]*>/)
    for (const key of ['title', 'list', 'listHint', 'person', 'personHint']) expect(textOf(html)).toContain(words[`web.settings.git.rights.${key}`])
    for (const [, id] of html.matchAll(/aria-(?:labelledby|describedby)="([^"]+)"/g)) expect(html).toContain(`id="${id}"`)
  })

  test('whoever may not change it reads it, without a number and without a way to the list', () => {
    const html = view({ closedWorkspaces: null, people: null, silent: null }, { canEdit: false })
    expect(html).not.toContain('type="radio"')
    expect(html).not.toContain('<button')
    expect(textOf(html)).toContain(words['web.settings.git.rights.person'])
    expect(textOf(html)).toContain(words['web.settings.git.commitNames.whoChanges'])
  })

  test('the pill says for how many workspaces somebody waits, and is not there without one', () => {
    expect(textOf(view())).toContain('2 workspaces hold a repository that a member may not read')
    expect(textOf(view({ closedWorkspaces: 1 }))).toContain('1 workspace holds a repository that a member may not read')
    expect(view({ closedWorkspaces: 0 })).not.toContain('data-closed-workspaces')
  })

  test('how many have linked an account, and Remind while somebody has not', () => {
    expect(textOf(view())).toContain('18 of 22 people have linked an account that can be asked')
    expect(view()).toContain('data-rule-remind')
    expect(view({ people: { linked: 22, total: 22 } })).not.toContain('data-rule-remind')
    expect(view({ by: 'list' })).not.toContain('data-rule-people')
  })

  test('the servers that cannot say what a person may read, by what helps there', () => {
    const silent: RepositoryRule['silent'] = [
      { provider: 'gitlab', host: 'gitlab.example', repositories: 3, why: 'no_sign_in' }, { provider: 'bitbucket', host: 'bitbucket.org', repositories: 1, why: 'no_sign_in' },
      { provider: 'generic', host: 'git.example', repositories: 1, why: 'no_rights' },
    ]
    const text = textOf(view({ silent }))
    expect(text).toContain('People cannot sign in at gitlab.example and bitbucket.org from here')
    expect(text).toContain('git.example is no kind of server that says what a person may read')
    expect(view({ silent, by: 'list' })).not.toContain('data-silent')
  })

  test('what follows is said once it is saved', () => {
    expect(textOf(view({}, { said: { kind: 'chosen' } }))).toContain(words['web.settings.git.rights.savedPerson'])
    expect(textOf(view({ by: 'list' }, { said: { kind: 'chosen' } }))).toContain(words['web.settings.git.rights.savedList'])
    expect(textOf(view({}, { said: { kind: 'reminded', people: 4 } }))).toContain('4 people were reminded.')
  })

  test('agents read with the rights of each person then, so their own switch is part of it', () => {
    const html = render(createElement(PersonAccessView, { enabled: true, isIncluded: true, canEdit: true, busy: false, saved: true, problem: null, onChange: () => {} }))
    expect(html).toMatch(/<input(?=[^>]*checked="")(?=[^>]*disabled="")[^>]*>/)
    expect(textOf(html)).toContain(words['web.settings.git.personAccess.included'])
    expect(textOf(html)).not.toContain(words['web.settings.git.personAccess.savedOn'])
  })
})

const ONE = { id: '01890000-0000-7000-8000-00000000000a', fullName: 'acme/one' }
const TWO = { id: '01890000-0000-7000-8000-00000000000b', fullName: null }
const CLOSED = { why: 'no_access', provider: 'github', baseUrl: 'https://github.com', host: 'github.com' } as const
const ENTRY: WorkspaceAccessEntry = { userId: 'u1', displayName: 'Mia Member', role: 'editor', addedBy: 'u0', createdAt: '2026-12-31T00:00:00.000Z' }
const place = (entry: Partial<WorkspaceAccessEntry>, mayAllow = true) =>
  render(createElement(PlaceOnList, { entry: { ...ENTRY, ...entry }, name: 'Mia Member', mayAllow, busy: false, onAllow: () => {}, onTakeBack: () => {} }))

describe('a person on the list of a workspace', () => {
  test('nothing stands there while the workspace is open for them', () => {
    expect(place({})).toBe('')
  })

  test('which repository is in the way, by name for whoever may read it; an Owner lets them in, somebody else reads who can', () => {
    const own = place({ closed: CLOSED, repositories: [ONE, TWO] })
    expect(textOf(own)).toContain('github.com does not let them read it: acme/one and a repository that you may not read either')
    expect(own).toContain('data-allow')
    const other = place({ closed: CLOSED, repositories: [ONE] }, false)
    expect(other).not.toContain('<button')
    expect(textOf(other)).toContain(words['web.settings.git.rights.closedAdmin'])
  })

  test('a button is called by its own words, and then says for whom', () => {
    for (const [text, name] of [['allow', 'allowOne'], ['allow', 'allowOf'], ['takeBack', 'takeBackOf']] as const) {
      expect(words[`web.settings.git.rights.${name}`]).toStartWith(words[`web.settings.git.rights.${text}`]!)
      expect(words[`web.settings.git.rights.${name}`]).toContain('{{person}}')
    }
  })

  test('what was allowed by name can be taken back by an Owner', () => {
    expect(place({ allowed: [ONE] })).toContain('data-take-back')
    expect(place({ allowed: [ONE] }, false)).not.toContain('<button')
  })

  test('every reason has its words', () => {
    for (const why of REPOSITORY_RIGHTS_PROBLEMS) expect(words[THEIR_REASONS[why]], why).toContain('{{host}}')
  })

  test('what was allowed before stays in the next list, each repository once', () => {
    expect(alsoAllowed([ONE], [TWO, ONE])).toEqual([ONE.id, TWO.id])
    expect(namesOf([ONE, TWO], 'one of others')).toEqual(['acme/one', 'one of others'])
  })

  test('the answer of the platform takes the place of what stood there', () => {
    const closed = { ...ENTRY, closed: CLOSED, repositories: [ONE] }
    expect(withRights(closed, { closed: null, repositories: [], allowed: [ONE] })).toEqual({ ...ENTRY, allowed: [ONE] })
    expect(withRights({ ...ENTRY, allowed: [ONE] }, { closed: CLOSED, repositories: [ONE], allowed: [] })).toEqual(closed)
  })
})
