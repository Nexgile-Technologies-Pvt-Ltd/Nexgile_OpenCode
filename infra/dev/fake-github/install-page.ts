/**
 * The fake GitHub's install page (WEB-04 step 10; development and tests only).
 *
 * `GET /apps/:slug/installations/new` with `?installation=<id>` keeps PLT-05's immediate redirect.
 * Without it, the person sees this page: an account name (default `e2e-<6 random hex>`) and the
 * fixture repositories as checkboxes. Install (`POST` to the same address) makes a new
 * installation on that account with copies of the chosen bare repositories, then sends the person
 * back exactly as the immediate redirect does. Both go through `installRedirect`, so the parameter
 * names cannot drift. The page escapes every value and has no script.
 */
import { randomBytes } from 'node:crypto'

export interface InstallRedirect {
  /** A new user-authorization code (PLT-05 trades it for the person's user token). */
  code: string
  installationId: number
  /** `install` for a new installation, `update` when an existing one changed its repositories (as GitHub sends). */
  setupAction: 'install' | 'update'
  /** The install attempt's `state`, sent back unchanged; none when the request had none. */
  state: string | null
}

/** Where GitHub sends the person after an installation: the callback URL with the code, installation, action and state. */
export function installRedirectUrl(callbackUrl: string, r: InstallRedirect): string {
  const back = new URL(callbackUrl)
  back.searchParams.set('code', r.code)
  back.searchParams.set('installation_id', String(r.installationId))
  back.searchParams.set('setup_action', r.setupAction)
  if (r.state) back.searchParams.set('state', r.state)
  return back.toString()
}

/** The 302 both the immediate redirect and the page's Install answer with. */
export function installRedirect(callbackUrl: string, r: InstallRedirect): Response {
  return new Response(null, { status: 302, headers: { location: installRedirectUrl(callbackUrl, r) } })
}

/** The account name the page suggests: `e2e-` and 6 random hex digits, so parallel tests never share one. */
export function suggestedAccount(): string {
  return `e2e-${randomBytes(3).toString('hex')}`
}

/** GitHub's rule for a login: 1 to 39 letters, digits or single hyphens, not starting or ending with a hyphen. */
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/

/** Why `login` cannot be an account name on GitHub, or null. */
export function accountLoginProblem(login: string): string | null {
  if (login === '') return 'Enter an account name.'
  if (login.length > 39) return 'An account name has at most 39 characters.'
  if (!LOGIN.test(login)) return 'An account name may contain only letters, digits and single hyphens, and cannot start or end with a hyphen.'
  return null
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

export interface InstallPageRepository {
  /** The fixture repository copied on Install (the checkbox's value). */
  fullName: string
  /** Its name under the new account. */
  name: string
  description?: string
  checked: boolean
}

export interface InstallPageOptions {
  appName: string
  /** The form posts back here: `/apps/<slug>/installations/new`. */
  action: string
  state: string | null
  /** Who installs (the fixture user the code is for); kept across the form. */
  user: string | null
  account: string
  repositories: InstallPageRepository[]
  error?: string
}

/**
 * The page's HTML. Every value is escaped; no script, no external request. The caller sends it with a policy that
 * allows no script (`INSTALL_PAGE_HEADERS`).
 */
export function renderInstallPage(o: InstallPageOptions): string {
  const e = escapeHtml
  const hidden = (name: string, value: string | null) => value === null ? '' : `<input type="hidden" name="${name}" value="${e(value)}">`
  const repos = o.repositories.map((r, i) => `
      <li><label for="repo-${i}"><input type="checkbox" id="repo-${i}" name="repository" value="${e(r.fullName)}"${r.checked ? ' checked' : ''}>
        <strong>${e(r.name)}</strong>${r.description ? ` <span class="muted">${e(r.description)}</span>` : ''}</label></li>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Install ${e(o.appName)} (fake GitHub)</title>
<style>
  body { font: 15px/1.5 system-ui, sans-serif; max-width: 40rem; margin: 2rem auto; padding: 0 1rem; color: #1f2328; background: #fff; }
  h1 { font-size: 1.4rem; }
  .muted { color: #59636e; }
  .error { color: #d1242f; border: 1px solid #d1242f; padding: .5rem .75rem; border-radius: 6px; }
  ul { list-style: none; padding: 0; }
  li { margin: .25rem 0; }
  input[type=text] { font: inherit; padding: .25rem .5rem; width: 100%; box-sizing: border-box; }
  button { font: inherit; padding: .4rem 1rem; }
</style>
</head>
<body>
<main>
  <h1>Install ${e(o.appName)} (fake GitHub)</h1>
  <p class="muted">The local stack's fake GitHub. Install makes a new installation on the account below with copies of the chosen repositories, then returns to Nexgile.</p>
  ${o.error ? `<p class="error" role="alert">${e(o.error)}</p>` : ''}
  <form method="post" action="${e(o.action)}">
    ${hidden('state', o.state)}${hidden('user', o.user)}
    <p><label for="account">Account</label><br><input type="text" id="account" name="account" value="${e(o.account)}" maxlength="39" autocomplete="off" spellcheck="false" required></p>
    <fieldset>
      <legend>Repositories</legend>
      <ul>${repos}
      </ul>
    </fieldset>
    <p><button type="submit">Install</button></p>
  </form>
</main>
</body>
</html>
`
}

/** The page's headers: HTML, and a policy that allows no script and no request to another origin. */
export const INSTALL_PAGE_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
}
