/** CTL-10: the words of an installation that one company runs for itself. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import en from '../../../../../packages/shared/src/i18n/locales/en.json'
import { InvitationAside } from '../../pages/first-run/InvitationAside'
import { signInErrorKey } from '../../pages/SignInPage'
import { installationWords, OWN_WORDS } from '../own-installation'

const words = en as Record<string, string>
/** Texts that name our account or our support and stay as they are there, with why. */
const STAYS: Record<string, string> = {
  'web.account.gitAccounts.error.alreadyLinked': 'an account in the product, whoever runs it',
  'web.account.name.hint': 'names the sign-in of the company too',
  'web.oauth.consent.title': 'an account in the product, whoever runs it',
  'web.settings.people.column.way.more': 'a list of every way there is',
  'web.signUp.continue': 'nobody signs up there: the page leads to the sign-in',
  'web.signUp.createAccount': 'nobody signs up there: the page leads to the sign-in',
  'web.signUp.description': 'nobody signs up there: the page leads to the sign-in',
}

describe('the words', () => {
  test('every text is there, and none of the company\'s own names our account or our support', () => {
    for (const [key, own] of Object.entries(OWN_WORDS)) {
      expect([key, typeof words[key], typeof words[own]]).toEqual([key, 'string', 'string'])
      expect(words[own]).not.toMatch(/Nexgile/)
    }
  })

  test('a text of the web app that names our account or our support has words for such an installation, or the reason why not stands here', () => {
    const named = Object.keys(words).filter((key) => key.startsWith('web.') && /Nexgile (account|support)/.test(words[key]!) && !/^web\.(notifications|privacy|legal)\./.test(key) && !key.endsWith('_personalSpace'))
    expect(named.length).toBeGreaterThan(10)
    expect(named.filter((key) => !(key in OWN_WORDS) && !(key in STAYS))).toEqual([])
    expect(Object.keys(STAYS).filter((key) => !named.includes(key))).toEqual([])
  })

  test('elsewhere each text is as it was', () => {
    for (const key of Object.keys(OWN_WORDS)) expect([installationWords(key, undefined), installationWords(key, false)]).toEqual([key, key])
    expect(installationWords('web.shell.retry', true)).toBe('web.shell.retry')
  })

  test('somebody who was not invited hears whom to ask, and not that sign-ups are closed for now', () => {
    expect([signInErrorKey('signup_closed', true), signInErrorKey('signup_closed'), signInErrorKey('email_unverified', true)]).toEqual(['web.oneOrg.notInvited', 'web.signIn.error.signup_closed', signInErrorKey('email_unverified')])
  })
})

describe('the card beside the button', () => {
  const invitation = { orgName: 'Acme Works', inviterName: 'Rosa Berg', role: 'editor' as const, expiresAt: '2027-01-08T10:00:00.000Z' }
  const html = (element: React.ReactElement) => renderToStaticMarkup(element)

  test('the first owner sees what the link is, and nobody who invited', () => {
    const shown = html(<InvitationAside invitation={{ ...invitation, inviterName: null, role: 'owner' }} isSingleOrg />)
    for (const key of ['title', 'line', 'once', 'nobody', 'chip']) expect(shown).toContain(`web.invite.first.${key}`)
    expect(shown).toContain('web.firstRun.role.owner')
    expect(shown).not.toContain('data-invitation-inviter')
  })

  test('whoever is invited there reads nothing of a personal space, which nobody has', () => {
    expect(html(<InvitationAside invitation={invitation} isSingleOrg />)).toContain('web.oneOrg.belongs')
    expect(html(<InvitationAside invitation={invitation} />)).toContain('web.firstRun.join.belongs')
  })
})
