/**
 * A page of an organisation that is not the session's current one. The service does not answer the switch to it while `down` says so.
 * With `renamed` the organisation has another URL name than the page was opened with.
 */
import { createRoot } from 'react-dom/client'
import { OrgRoute } from '../../OrgRoute'
import { SessionStore, type SessionStoreDeps } from '../../session'

const service = { down: true as boolean | number, asked: 0, current: 'o1', renamed: false }
if (window.location.pathname.startsWith('/o/')) service.down = false

const membership = (orgId: string, slug: string) => ({ orgId, slug, name: slug, role: 'owner' })
const call = async (route: string, input: { body?: { orgId: string } }) => {
  if (route === 'me.get') {
    const memberships = [membership('o1', 'first'), ...(service.down === 404 ? [] : [service.renamed ? { ...membership('o2', 'second-now'), formerSlugs: ['second-once', 'second'] } : membership('o2', 'second')])]
    return { user: { id: 'u', displayName: 'Ada' }, memberships, currentOrgId: service.current, csrfToken: 'c' }
  }
  service.asked++
  if (service.down === 404) throw Object.assign(new Error('not found'), { status: 404, code: 'not_found' })
  if (service.down) throw Object.assign(new Error('no network'), { code: 'network_error' })
  service.current = input.body!.orgId
  return undefined
}
const store = new SessionStore({ client: { call, setCsrfToken: () => {} } as unknown as SessionStoreDeps['client'], clearBrowserData: async () => {} })
if (window.location.search.includes('renamed')) service.renamed = true
Object.assign(window, { service, store })
await store.ensureLoaded()

createRoot(document.getElementById('root')!).render(
  <OrgRoute slug="second" store={store}>
    <textarea aria-label="Words" />
  </OrgRoute>,
)
