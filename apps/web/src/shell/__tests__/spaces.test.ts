/**
 * ADR 0014: the person, their personal space and their organisations, as the shell tells them apart. `/welcome` asks
 * for the person's own name alone before anything about a space; a personal space is named by the word for it and
 * listed first; organisations keep their own names and the order the platform gave them.
 */
import { describe, expect, test } from 'bun:test'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { organisationsOf, PERSONAL_SPACE_NAME_KEY, PERSONAL_SPACE_ONLY_YOU_KEY, personalSpaceOf, spaceName, welcomeStep } from '../spaces'
import { ACME, BETA, IDS } from './fake-fetch'

const strings = en as Record<string, string>
const t = (key: string) => strings[key] ?? key
const PERSONAL = { orgId: IDS.created, slug: 'personal-abcdefghijkl', name: 'Personal', role: 'owner' as const, personal: true as const }

describe('welcomeStep', () => {
  const user = (displayName: string | null) => ({ displayName })

  test('someone without a name is asked for it first, whatever spaces they have', () => {
    expect(welcomeStep({ user: user(null), memberships: [] })).toBe('you')
    expect(welcomeStep({ user: user(''), memberships: [] })).toBe('you')
    expect(welcomeStep({ user: user('   '), memberships: [] })).toBe('you')
    // An invited person who signed up by email: a member already, and still without a name
    expect(welcomeStep({ user: user(null), memberships: [ACME] })).toBe('you')
  })

  test('with a name and no space: the choice of where to work; with a space: the list', () => {
    expect(welcomeStep({ user: user('Ada Lovelace'), memberships: [] })).toBe('where')
    expect(welcomeStep({ user: user('Ada Lovelace'), memberships: [PERSONAL] })).toBe('spaces')
    expect(welcomeStep({ user: user('Ada Lovelace'), memberships: [ACME, BETA] })).toBe('spaces')
  })
})

describe('spaces', () => {
  test("a personal space is named by the word for it, never by its stored name; an organisation by its own", () => {
    expect(spaceName(PERSONAL, t)).toBe('Personal')
    expect(spaceName({ ...PERSONAL, name: 'Something stored' }, t)).toBe('Personal')
    expect(spaceName(ACME, t)).toBe('Acme Dev')
    // An organisation somebody named "Personal" is still an organisation
    expect(spaceName({ ...ACME, name: 'Personal' }, key => `[${key}]`)).toBe('Personal')
    expect(spaceName(PERSONAL, key => `[${key}]`)).toBe(`[${PERSONAL_SPACE_NAME_KEY}]`)
  })

  test('the personal space apart from the organisations, which keep their order', () => {
    expect(personalSpaceOf([ACME, PERSONAL, BETA])).toBe(PERSONAL)
    expect(personalSpaceOf([ACME, BETA])).toBeUndefined()
    expect(organisationsOf([BETA, PERSONAL, ACME])).toEqual([BETA, ACME])
    expect(organisationsOf([PERSONAL])).toEqual([])
  })

  test('every word the pages use for them exists', () => {
    for (const key of [
      PERSONAL_SPACE_NAME_KEY,
      PERSONAL_SPACE_ONLY_YOU_KEY,
      'web.welcome.you.title',
      'web.welcome.you.description',
      'web.welcome.name.label',
      'web.welcome.name.hint',
      'web.welcome.name.continue',
      'web.welcome.personal.title',
      'web.welcome.personal.description',
      'web.welcome.personal.start',
      'web.welcome.personal.starting',
      'web.welcome.org.title',
      'web.welcome.org.description',
      'web.welcome.createOrg',
      'web.orgs.create.nameHint',
      'web.orgs.switcher.startPersonal',
      'web.settings.navLabel_personalSpace',
      'web.settings.general.personal.title',
      'web.settings.general.description_personalSpace',
      'web.settings.general.personal.onlyYou',
      'web.settings.general.personal.account',
      'web.settings.general.personal.accountAction',
    ]) expect([key, typeof strings[key]]).toEqual([key, 'string'])
  })

  test("the name step says whose name it is, and the organisation's name field says it is not the person's", () => {
    expect(strings['web.welcome.name.label']).toBe('Your name')
    expect(strings['web.welcome.you.description']).toContain('your own name')
    expect(strings['web.orgs.create.name']).toBe('Organisation name')
    expect(strings['web.orgs.create.nameHint']).toContain('Not your own name')
  })

  test('the account page says what replaces a name a person typed there (#1136)', () => {
    expect(strings['web.account.name.hint']).toContain("If your company's sign-in or your Nexgile account has a name for you, that name replaces it")
  })
})
