/** The buttons that connect GitHub, of an organisation and of a personal space, on a platform that answers each request with 500. */
import { createRoot } from 'react-dom/client'
import { PlatformApiError } from '@nexgile/platform-client'
import { InstallButton } from '../../InstallButton'
import type { AgentsClient } from '../../workspaces-store'

const client = {
  call: () => Promise.reject(new PlatformApiError({ status: 500, code: 'internal', message: 'made up', routeId: 'git.install' })),
} as unknown as AgentsClient

createRoot(document.getElementById('root')!).render(
  <>
    <section aria-label="Organisation"><InstallButton orgId="o" client={client} label="Connect" teamName="Acme" /></section>
    <section aria-label="Personal"><InstallButton orgId="p" client={client} label="Connect" personal /></section>
  </>,
)
