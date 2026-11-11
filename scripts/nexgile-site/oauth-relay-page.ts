/**
 * Script of the static OAuth relay page (code.nexgile.com/auth/callback).
 * Bundled into the page by scripts/build-nexgile-site.ts; the redirect rules
 * live in packages/shared/src/auth/oauth-relay.ts so the app and page share them.
 */
import { resolveOAuthRelayRedirect } from '../../packages/shared/src/auth/oauth-relay.ts'

const target = resolveOAuthRelayRedirect(window.location.search)
const status = document.getElementById('status')
if (target) {
  if (status) status.textContent = 'Returning to Nexgile Code…'
  window.location.replace(target)
} else if (status) {
  status.textContent = 'This sign-in link is not valid. Go back to Nexgile Code and start the sign-in again.'
}
