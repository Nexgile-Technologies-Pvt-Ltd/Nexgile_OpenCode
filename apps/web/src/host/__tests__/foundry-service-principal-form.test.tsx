/**
 * RUN-23 (#584): Microsoft Foundry's sign-in choices in the key form. In the cloud: the resource key or a pasted
 * service principal, whose field says the principal needs only the Cognitive Services User role; Entra ID on the
 * person's computer stays in "Only in the desktop app". On the desktop: the key or Entra ID, no service principal.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { installAppHost, resetAppHostForTests } from '@/host'
import { createConsoleLogger } from '@/host/console'
import { createTestHost } from '@/host/test'
import { ApiKeyInput, type ApiKeyInputProps } from '@/components/apisetup/ApiKeyInput'
import { resetCloudProviderPolicyForTests } from '@/components/apisetup/cloud-setup'
import { channelMinRole } from '../shared-app-host'

// As host-consumers.test.tsx: the renderer of the React build another file may have loaded first
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()

const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
const g = globalThis as unknown as { window?: unknown }
const originalWindow = g.window
const originalConsoleError = console.error
const originalConsoleWarn = console.warn

function install(cloud: boolean) {
  resetAppHostForTests()
  const host = createTestHost({ logger: quiet, capabilities: { providerHost: cloud ? 'cloud' : 'desktop' }, ...(cloud ? { workspaceAccess: 'owner' as const } : {}) })
  // eslint-disable-next-line craft-agent/no-localstorage -- a stub of the window property, nothing is stored
  g.window = { electronAPI: host.api, localStorage: undefined }
  installAppHost({ ...host, ...(cloud ? { minRoleOf: channelMinRole } : {}) })
}

function foundryForm(initialValues: ApiKeyInputProps['initialValues'] = {}): string {
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <ApiKeyInput status="idle" onSubmit={() => {}} providerType="pi_api_key" initialValues={{ activePreset: 'microsoft-foundry', ...initialValues }} />
    </I18nextProvider>,
  )
}

/** A translation as React writes it into the markup. */
function text(key: string): string {
  return String(i18n.t(key)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
}

beforeEach(() => {
  resetAppHostForTests()
  resetCloudProviderPolicyForTests()
  // A server render warns about useLayoutEffect: kept out of the output
  console.error = () => {}
  console.warn = () => {}
})
afterEach(() => {
  resetAppHostForTests()
  console.error = originalConsoleError
  console.warn = originalConsoleWarn
  if (originalWindow === undefined) delete g.window
  else g.window = originalWindow
})

describe('Foundry\'s sign-in in the key form (RUN-23)', () => {
  test('the cloud offers the key and a service principal; Entra ID on a computer is desktop only', () => {
    install(true)
    const html = foundryForm()
    expect(html).toContain(`>${text('apiSetup.provider.foundryAuthApiKey')}</button>`)
    expect(html).toContain(`>${text('cloud.ai.foundry.servicePrincipal')}</button>`)
    expect(html).not.toContain(`>${text('apiSetup.provider.foundryAuthEntraId')}</button>`)
    expect(html).toContain('data-desktop-only="foundry-entra_id"')
    // The key is the choice until another is made: no principal field yet
    expect(html).not.toContain('data-testid="foundry-service-principal"')
  })

  test('a service principal: its JSON field, the role it needs, and no API key field', () => {
    install(true)
    const html = foundryForm({ foundry: { resource: 'contoso-ai', auth: 'service_principal' } })
    expect(html).toContain('data-testid="foundry-service-principal"')
    expect(html).toContain(text('cloud.ai.foundry.servicePrincipalHint'))
    expect(i18n.t('cloud.ai.foundry.servicePrincipalHint')).toContain('only the Cognitive Services User role')
    expect(html).not.toMatch(/<input[^>]*id="api-key"/)
    // Editing a connection with one stored: the field says so, and an empty field keeps it
    expect(foundryForm({ foundry: { resource: 'contoso-ai', auth: 'service_principal' }, hasFoundryServicePrincipal: true })).toContain(`placeholder="${text('apiSetup.provider.credentialsStored')}"`)
  })

  test('the desktop keeps the key and Entra ID, without a service principal', () => {
    install(false)
    const html = foundryForm()
    expect(html).toContain(`>${text('apiSetup.provider.foundryAuthEntraId')}</button>`)
    expect(html).not.toContain(`>${text('cloud.ai.foundry.servicePrincipal')}</button>`)
    expect(html).not.toContain('desktop-only')
  })
})
