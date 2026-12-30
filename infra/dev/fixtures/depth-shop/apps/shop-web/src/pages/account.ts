import { goTo, typed } from '../../../../packages/pages/src/forms.ts'
import { html } from '../../../../packages/pages/src/html.ts'
import type { PageOf } from '../pages.ts'
import { show } from '../show.ts'
import { sessionCookie, toSignIn } from '../visitor.ts'

const EMAIL = html`<label>Email <input name="email" type="email" autocomplete="username" required></label>`
const password = (words: string, use: string) => html`<label>${words} <input name="password" type="password" autocomplete="${use}" required></label>`

export const signInPage: PageOf = ({ url }, visitor) => show(url, visitor, 'Sign in', html`
  <form method="post" action="/sign-in"><input type="hidden" name="back" value="${url.searchParams.get('back') ?? '/'}">${EMAIL}${password('Password', 'current-password')}<button>Sign in</button></form>
  <p><a href="/register?back=${encodeURIComponent(url.searchParams.get('back') ?? '/')}">New here? Make an account</a> · <a href="/password">I forgot my password</a></p>`)

export const registerPage: PageOf = ({ url }, visitor) => show(url, visitor, 'Make an account', html`
  <form method="post" action="/register"><input type="hidden" name="back" value="${url.searchParams.get('back') ?? '/'}"><label>Name <input name="name" autocomplete="name" required></label>${EMAIL}${password('Password, at least 10 characters', 'new-password')}<button>Make the account</button></form>`)

/** Signs in or registers, and takes the basket of the visitor along. */
const enter = (path: '/sessions' | '/accounts'): PageOf => async ({ request }, visitor, { accounts, basket }) => {
  const { back, ...given } = await typed(request)
  const { token, account } = await accounts.ask<{ token: string; account: { id: string } }>('POST', path, given)
  if (!visitor.customer) await basket.ask('POST', `/baskets/${account.id}/merge`, { visitorId: visitor.basketId })
  return goTo(back?.startsWith('/') && !back.startsWith('//') ? back : '/', undefined, sessionCookie(token))
}
export const signIn = enter('/sessions')
export const register = enter('/accounts')

export const accountPage: PageOf = ({ url }, visitor) => {
  if (!visitor.customer) return toSignIn(url.pathname)
  return show(url, visitor, 'My account', html`
    <p>${visitor.customer.name}, ${visitor.customer.email}</p>
    <form method="post" action="/sign-out"><button class="quiet">Sign out</button></form>
    <h2>Delete my account</h2><p>Your name, your address and your password are deleted. Your orders stay with us, for the tax office. This cannot be taken back.</p>
    <form method="post" action="/account/delete">${password('Password', 'current-password')}<button class="quiet">Delete my account</button></form>`)
}

export const signOut: PageOf = async (_, visitor, { accounts }) => {
  if (visitor.session) await accounts.ask('DELETE', '/sessions', undefined, { 'x-session': visitor.session })
  return goTo('/', undefined, sessionCookie(''))
}

export const removeAccount: PageOf = async ({ request }, visitor, { accounts }) => {
  if (!visitor.session) return toSignIn('/account')
  await accounts.ask('POST', '/me/delete', { password: (await typed(request)).password }, { 'x-session': visitor.session })
  return goTo('/', 'Your account is deleted.', sessionCookie(''))
}

export const forgottenPage: PageOf = ({ url }, visitor) => show(url, visitor, 'A new password', html`<form method="post" action="/password">${EMAIL}<button>Send me a link</button></form>`)

export const sendLink: PageOf = async ({ request }, _, { accounts }) => {
  await accounts.ask('POST', '/password/forgotten', { email: (await typed(request)).email })
  return goTo('/sign-in', 'If there is an account with this address, a link is on its way.')
}

export const newPasswordPage: PageOf = ({ url }, visitor) => show(url, visitor, 'A new password', html`
  <form method="post" action="/password/new"><input type="hidden" name="token" value="${url.searchParams.get('token') ?? ''}">${password('New password, at least 10 characters', 'new-password')}<button>Save</button></form>`)

export const newPassword: PageOf = async ({ request }, _, { accounts }) => {
  const { token, password: chosen } = await typed(request)
  await accounts.ask('POST', '/password/new', { token, password: chosen })
  return goTo('/sign-in', 'Your new password counts from now on.')
}
