/**
 * Settings > AI and the provider screens for each role, in the cloud (WEB-06 steps 1, 3, 4 and 6, D11), against
 * RUN-10's real table of lowest roles (`channelMinRole`):
 *
 * - only the owner adds, edits, renames, duplicates or removes a connection; an editor keeps Validate (it tests the
 *   stored connection) and a viewer has no menu; others see `cloud.ai.ownerManages`, and with the organisation's
 *   connections only (`allowWorkspaceConnections: false`) Add connection is hidden behind `cloud.ai.orgConnectionsOnly`;
 * - the provider list holds what a hosted runner can use, the rest (Qwen Code, the local model, the sign-ins not
 *   offered, Bedrock's AWS profile and environment, Foundry's Entra ID) in a closed "Only in the desktop app"
 *   disclosure with each reason;
 * - the key form: a masked stored key with Replace key, a key field kept from autofill and spelling services, no
 *   localhost default for LM Studio or LiteLLM, the address check's reason, Vertex AI by pasted JSON only;
 * - on the desktop, nothing of this shows.
 *
 * The screens are rendered on the server (no effects run), as host-consumers.test.tsx does; clicks and the runner's
 * answers are in the e2e test (apps/web/e2e/ai-connections.e2e.ts).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { presetsForProviderType } from '@config/provider-presets'
import { cloudDefaultBaseUrl } from '@config/provider-availability'
import type { WorkspaceAccess } from '@/host'
import { hostRoleAllows, installAppHost, resetAppHostForTests } from '@/host'
import { createConsoleLogger } from '@/host/console'
import { createTestHost } from '@/host/test'
import { ApiKeyInput, type ApiKeyInputProps } from '@/components/apisetup/ApiKeyInput'
import { availabilityFor, cannotAddConnectionKey, CLOUD_FORM_LIMITS, resetCloudProviderPolicyForTests } from '@/components/apisetup/cloud-setup'
import { ProviderSelectStep } from '@/components/onboarding/ProviderSelectStep'
import { AI_SETTINGS_CHANNELS, aiSettingsControls, connectionRowActions, hasAnyAction, type ConnectionRowActions } from '@/pages/settings/ai-settings-roles'
import { ConnectionRow } from '@/pages/settings/AiSettingsPage'
import { enterpriseTextKeys } from '@/pages/settings/EnterpriseSettingsPage'
import type { LlmConnectionWithStatus } from '../../../../../packages/app-ui/src/shared/types'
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
const ROLES: WorkspaceAccess[] = ['owner', 'editor', 'viewer']
const DEV_HOSTS = ['127.0.0.1:4120', 'host.docker.internal:4120']

/** The role check Settings > AI uses, with RUN-10's table. */
const allowsFor = (access: WorkspaceAccess) => (channel: string) => hostRoleAllows({ workspaceAccess: access, minRoleOf: channelMinRole }, channel)

/** Installs a host: the web host's (`'cloud'`, a role, RUN-10's table) or the desktop's. */
function install(options: { cloud: boolean; access?: WorkspaceAccess; devHosts?: string[] }) {
  resetAppHostForTests()
  const host = createTestHost({
    logger: quiet,
    capabilities: { providerHost: options.cloud ? 'cloud' : 'desktop' },
    ...(options.cloud ? { workspaceAccess: options.access ?? 'owner' } : {}),
  })
  // eslint-disable-next-line craft-agent/no-localstorage -- a stub of the window property, nothing is stored
  g.window = { electronAPI: host.api, localStorage: undefined }
  installAppHost({
    ...host,
    ...(options.cloud ? { minRoleOf: channelMinRole } : {}),
    ...(options.devHosts ? { devEndpointHosts: options.devHosts } : {}),
  })
}

function render(node: React.ReactElement): string {
  return renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
}

/** A translation as React writes it into the markup. */
function text(key: string, options?: Record<string, unknown>): string {
  return String(i18n.t(key, options)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
}

/** The ids listed in one "Only in the desktop app" group. */
function desktopOnlyIds(html: string, testId: string): string[] {
  const start = html.indexOf(`data-testid="${testId}"`)
  if (start < 0) return []
  const end = html.indexOf('</ul>', start)
  return [...html.slice(start, end).matchAll(/data-desktop-only="([^"]+)"/g)].map(match => match[1]!)
}

/** The value of the base URL field, or null when it is not on screen. */
function baseUrlValue(html: string): string | null {
  const input = html.match(/<input[^>]*id="base-url"[^>]*>/)?.[0]
  if (!input) return null
  return input.match(/value="([^"]*)"/)?.[1] ?? ''
}

/**
 * The key form with a provider chosen. The provider step's choice is applied by an effect, which a server render does
 * not run, so it is also given as the form's first preset (as Settings > AI's Edit does).
 */
function keyForm(props: Partial<ApiKeyInputProps> = {}): string {
  const initialValues = props.preset ? { activePreset: props.preset, ...props.initialValues } : props.initialValues
  return render(<ApiKeyInput status="idle" onSubmit={() => {}} providerType="pi_api_key" {...props} initialValues={initialValues} />)
}

function providerStep(onSkip?: () => void): string {
  return render(<ProviderSelectStep onSelect={() => {}} onChooseApiKey={() => {}} onSubmitCredential={() => {}} status="idle" onSkip={onSkip} />)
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

describe('Settings > AI by role (RUN-10\'s table)', () => {
  test('the channels it calls have the lowest roles this screen assumes', () => {
    expect(channelMinRole(AI_SETTINGS_CHANNELS.save)).toBe('owner')
    expect(channelMinRole(AI_SETTINGS_CHANNELS.setup)).toBe('owner')
    expect(channelMinRole(AI_SETTINGS_CHANNELS.getApiKey)).toBe('owner')
    expect(channelMinRole(AI_SETTINGS_CHANNELS.test)).toBe('editor')
  })

  test('the owner adds, edits, renames, duplicates, removes and sets the default', () => {
    expect(aiSettingsControls('owner', allowsFor('owner'), true)).toEqual({ manage: true, add: true, noticeKey: null, changeDefaults: true })
    expect(connectionRowActions('owner', allowsFor('owner'))).toEqual({ rename: true, addProfile: true, setDefault: true, edit: true, validate: true, settings: true, delete: true })
  })

  test('an editor sees the list with Validate only, and why', () => {
    expect(aiSettingsControls('editor', allowsFor('editor'), true)).toEqual({ manage: false, add: false, noticeKey: 'cloud.ai.ownerManages', changeDefaults: false })
    expect(connectionRowActions('editor', allowsFor('editor'))).toEqual({ rename: false, addProfile: false, setDefault: false, edit: false, validate: true, settings: false, delete: false })
  })

  test('a viewer sees the list with no menu, and why', () => {
    expect(aiSettingsControls('viewer', allowsFor('viewer'), true)).toEqual({ manage: false, add: false, noticeKey: 'cloud.ai.ownerManages', changeDefaults: false })
    const actions = connectionRowActions('viewer', allowsFor('viewer'))
    expect(hasAnyAction(actions)).toBe(false)
  })

  test('with the organisation\'s connections only, the owner has no Add connection and sees why', () => {
    expect(aiSettingsControls('owner', allowsFor('owner'), false)).toEqual({ manage: true, add: false, noticeKey: 'cloud.ai.orgConnectionsOnly', changeDefaults: true })
    // An editor still reads the owner's note
    expect(aiSettingsControls('editor', allowsFor('editor'), false).noticeKey).toBe('cloud.ai.ownerManages')
  })

  test('a connection that cannot work from a hosted runner cannot be made the default', () => {
    expect(connectionRowActions('owner', allowsFor('owner'), true)).toMatchObject({ setDefault: false, edit: true, delete: true })
  })

  test('WEB-17: a connection the organisation shares keeps only Set as default and Validate, for its owner too', () => {
    expect(connectionRowActions('owner', allowsFor('owner'), false, true)).toEqual({ rename: false, addProfile: false, setDefault: true, edit: false, validate: true, settings: false, delete: false })
    expect(connectionRowActions('editor', allowsFor('editor'), false, true)).toEqual({ rename: false, addProfile: false, setDefault: false, edit: false, validate: true, settings: false, delete: false })
    expect(hasAnyAction(connectionRowActions('viewer', allowsFor('viewer'), false, true))).toBe(false)
  })

  test('on the desktop (no role, no table) every control shows, as before', () => {
    const desktop = (channel: string) => hostRoleAllows(null, channel)
    expect(aiSettingsControls('owner', desktop, true)).toEqual({ manage: true, add: true, noticeKey: null, changeDefaults: true })
    expect(Object.values(connectionRowActions('owner', desktop)).every(Boolean)).toBe(true)
  })

  test('a row shows its ··· menu only when the role has an action, and why the cloud cannot use it', () => {
    const connection = { slug: 'lm', name: 'LM Studio', providerType: 'pi_compat', authType: 'api_key', baseUrl: 'http://localhost:1234/v1', isAuthenticated: true, createdAt: 0 } as unknown as LlmConnectionWithStatus
    const row = (actions: ConnectionRowActions, cloudProblem?: string) => render(
      <ConnectionRow
        connection={connection}
        isLastConnection={false}
        onRenameClick={() => {}}
        onDelete={() => {}}
        onSetDefault={() => {}}
        onValidate={() => {}}
        onReauthenticate={() => {}}
        onEdit={() => {}}
        onSetMidStreamBehavior={() => {}}
        onAddProfile={() => {}}
        onSetReasoningEffort={() => {}}
        onOpenModelSettings={() => {}}
        validationState="idle"
        actions={actions}
        cloudProblem={cloudProblem}
      />,
    )
    install({ cloud: true, access: 'viewer' })
    const more = `aria-label="${text('common.more')}"`
    expect(row(connectionRowActions('viewer', allowsFor('viewer')))).not.toContain(more)
    expect(row(connectionRowActions('editor', allowsFor('editor')))).toContain(more)
    expect(row(connectionRowActions('owner', allowsFor('owner')), 'cloud.ai.url.localAddress')).toContain(text('cloud.ai.url.localAddress'))
  })

  test('WEB-17: a shared connection shows the "Organisation" label; a workspace\'s own does not', () => {
    const shared = { slug: 'org-acme-openai', name: 'Acme OpenAI', providerType: 'pi', authType: 'api_key', piAuthProvider: 'openai', isAuthenticated: true, createdAt: 0 } as unknown as LlmConnectionWithStatus
    const row = (managedByOrg: boolean) => render(
      <ConnectionRow
        connection={shared}
        isLastConnection={false}
        onRenameClick={() => {}}
        onDelete={() => {}}
        onSetDefault={() => {}}
        onValidate={() => {}}
        onReauthenticate={() => {}}
        onEdit={() => {}}
        onSetMidStreamBehavior={() => {}}
        onAddProfile={() => {}}
        onSetReasoningEffort={() => {}}
        onOpenModelSettings={() => {}}
        validationState="idle"
        actions={connectionRowActions('owner', allowsFor('owner'), false, managedByOrg)}
        managedByOrg={managedByOrg}
      />,
    )
    install({ cloud: true, access: 'owner' })
    const label = `data-testid="org-connection-label">${text('cloud.ai.orgConnection')}<`
    expect(row(true)).toContain(label)
    expect(row(false)).not.toContain('org-connection-label')
    expect(text('cloud.ai.orgConnection')).toBe('Organisation')
  })
})

describe('Settings > Enterprise in the cloud (WEB-17)', () => {
  test('a managed value says it was set by the organisation in Nexgile Cloud, never a path on the runner; the desktop keeps "from <location>"', () => {
    expect(enterpriseTextKeys('cloud').origin).toBe('cloud.enterprise.source')
    expect(text('cloud.enterprise.source')).toBe('Set by your organisation in Nexgile Cloud')
    expect(enterpriseTextKeys('desktop').origin).toBe('settings.enterprise.managed.from')
  })

  test('the page and its managed section name the organisation in the cloud, never MDM, Group Policy or a policy file', () => {
    const cloud = enterpriseTextKeys('cloud')
    for (const key of [cloud.page, cloud.managed, cloud.none]) {
      expect(text(key), key).toMatch(/organisation/)
      expect(text(key), key).not.toMatch(/MDM|Group Policy|policy file|managed-settings\.json|audit/)
    }
    expect(enterpriseTextKeys('desktop')).toEqual({
      page: 'settings.enterprise.description',
      managed: 'settings.enterprise.managed.description',
      none: 'settings.enterprise.managed.noneDesc',
      origin: 'settings.enterprise.managed.from',
    })
  })
})

describe('the provider list in the cloud', () => {
  test('what a hosted runner cannot use is in a closed "Only in the desktop app" group, each with its reason', () => {
    install({ cloud: true, access: 'owner' })
    const html = providerStep()
    expect(desktopOnlyIds(html, 'desktop-only-group').sort()).toEqual(['chatgpt', 'claude', 'key:qwen-code', 'local'])
    expect(html).toContain(text('cloud.ai.desktopOnly.title', { count: 4 }))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toMatch(/<ul[^>]*hidden=""/)
    for (const key of ['cloud.ai.localCredentialFile', 'cloud.ai.signInNotOffered', 'cloud.ai.localAddress']) expect(html, key).toContain(text(key))
  })

  test('every other provider of the list is available, in the desktop\'s order', () => {
    const keys = presetsForProviderType('pi_api_key').map(preset => preset.key)
    const shown = presetsForProviderType('pi_api_key')
      .filter(preset => availabilityFor({ preset: preset.key, ...(preset.catalog ? { catalogId: preset.catalog.id } : {}) }, 'cloud', new Set()).available)
      .map(preset => preset.key)
    expect(shown).toEqual(keys.filter(key => key !== 'qwen-code'))
    expect(shown).toContain('deepseek')
  })

  test('the first open of a workspace offers Skip for now to the owner', () => {
    install({ cloud: true, access: 'owner' })
    const html = providerStep(() => {})
    expect(html).toContain('data-testid="provider-skip"')
    expect(html).toContain(text('cloud.ai.skipForNow'))
    expect(html).toContain('data-testid="api-provider"')
  })

  test('an editor or viewer sees only the owner\'s note and Continue to the workspace', () => {
    for (const access of ['editor', 'viewer'] as const) {
      install({ cloud: true, access })
      const html = providerStep(() => {})
      expect(html, access).toContain('data-testid="ai-owner-manages"')
      expect(html, access).toContain(text('cloud.ai.ownerManages'))
      expect(html, access).toContain(text('cloud.ai.continueWithout'))
      // #1116: the page of somebody who may not choose does not ask them to
      expect(html, access).toContain(text('onboarding.providerForm.titleReadOnly'))
      expect(html, access).not.toContain(text('onboarding.providerForm.title'))
      expect(html, access).not.toContain(text('onboarding.providerForm.description'))
      expect(html, access).not.toContain('data-testid="api-provider"')
      expect(html, access).not.toContain('data-testid="desktop-only-group"')
    }
  })

  test('while the organisation allows only its shared connections, everybody is sent to an admin, the workspace\'s owner too', () => {
    for (const access of ['owner', 'editor', 'viewer'] as const) {
      install({ cloud: true, access })
      resetCloudProviderPolicyForTests({ enabledSignIns: [], allowWorkspaceConnections: false, orgConnectionSlugs: [] })
      const html = providerStep(() => {})
      expect(html, access).toContain(text('cloud.ai.orgPolicy.workspaceConnectionsOff'))
      expect(html, access).toContain(text('cloud.ai.continueWithout'))
      expect(html, access).not.toContain(text('cloud.ai.ownerManages'))
      expect(html, access).not.toContain('data-testid="api-provider"')
    }
    // The desktop asks no organisation, whatever was read before
    expect(cannotAddConnectionKey('desktop', 'owner', { allowWorkspaceConnections: false })).toBeNull()
    expect(cannotAddConnectionKey('cloud', 'owner', { allowWorkspaceConnections: true })).toBeNull()
  })

  test('on the desktop: no group, no skip, no note', () => {
    install({ cloud: false })
    const html = providerStep()
    expect(html).not.toContain('desktop-only-group')
    expect(html).not.toContain('provider-skip')
    expect(html).not.toContain('ai-owner-manages')
    expect(html).toContain('data-testid="api-provider"')
  })
})

describe('the key form in the cloud', () => {
  test('the key field is a password kept from autofill and spelling services', () => {
    install({ cloud: true })
    const input = keyForm({ preset: 'deepseek' }).match(/<input[^>]*id="api-key"[^>]*>/)?.[0] ?? ''
    expect(input).toContain('type="password"')
    // with "off" a browser fills the key that it has saved for another provider (packages/ui/src/lib/__tests__/key-field.test.ts)
    expect(input).toMatch(/autocomplete="new-password"/i)
    expect(input).toContain('spellcheck="false"')
  })

  test('editing shows the stored key masked, with Replace key, and no key field', () => {
    install({ cloud: true })
    const html = keyForm({ preset: 'deepseek', initialValues: { apiKey: 'sk-••••••••abcd', connectionSlug: 'deepseek', activePreset: 'deepseek' } })
    expect(html).toContain('data-testid="masked-api-key"')
    expect(html).toContain('sk-••••••••abcd')
    expect(html).toContain(text('cloud.ai.replaceKey'))
    expect(html).not.toContain('id="api-key"')
  })

  test('the form\'s own menu lists Qwen Code under "Only in the desktop app"', () => {
    install({ cloud: true })
    expect(desktopOnlyIds(keyForm(), 'desktop-only-presets')).toEqual(['qwen-code'])
  })

  test('LM Studio and LiteLLM have no localhost default address', () => {
    // The form pre-fills a chosen provider's address with RUN-11's cloudDefaultBaseUrl (the e2e test chooses them)
    const presets = presetsForProviderType('pi_api_key')
    for (const key of ['lmstudio', 'litellm']) {
      const preset = presets.find(entry => entry.key === key)!
      const url = preset.url || preset.catalog?.defaultBaseUrl || ''
      expect(url, key).toMatch(/localhost|127\.0\.0\.1/)
      expect(cloudDefaultBaseUrl(url, 'cloud'), key).toBeUndefined()
      expect(cloudDefaultBaseUrl(url, 'desktop'), key).toBe(url)
    }
    // A form opened on LM Studio has no address field value from the desktop
    install({ cloud: true })
    expect(baseUrlValue(keyForm({ preset: 'lmstudio' })) ?? '').not.toMatch(/localhost/)
  })

  test('an address the cloud refuses shows its reason and the hint; the local stack\'s address passes in development', () => {
    install({ cloud: true })
    const html = keyForm({ preset: 'custom', initialValues: { baseUrl: 'http://localhost:1234/v1', activePreset: 'custom' } })
    expect(html).toContain('data-reason="cloud.ai.url.localAddress"')
    expect(html).toContain(text('cloud.ai.url.localAddress'))
    expect(html).toContain(text('cloud.ai.url.hint'))
    expect(html).toMatch(/<input[^>]*id="base-url"[^>]*aria-invalid="true"/)
    const long = keyForm({ preset: 'custom', initialValues: { baseUrl: `https://llm.example.com/${'a'.repeat(2048)}`, activePreset: 'custom' } })
    expect(long).toContain('data-reason="cloud.ai.url.tooLong"')

    install({ cloud: true, devHosts: DEV_HOSTS })
    expect(keyForm({ preset: 'custom', initialValues: { baseUrl: 'http://127.0.0.1:4120/v1', activePreset: 'custom' } })).not.toContain('base-url-error')
  })

  test('a key over 4 KiB says it is too long', () => {
    install({ cloud: true })
    const html = keyForm({ preset: 'deepseek', initialValues: { apiKey: 'k'.repeat(CLOUD_FORM_LIMITS.credentialBytes + 1), activePreset: 'deepseek' } })
    expect(html).toContain('data-testid="api-key-error"')
    expect(html).toContain(text('cloud.ai.error.tooLong'))
    expect(html).toMatch(/<input[^>]*id="api-key"[^>]*aria-invalid="true"/)
  })

  test('Vertex AI takes a pasted service account JSON only', () => {
    install({ cloud: true })
    const html = keyForm({ preset: 'vertex' })
    expect(html).toContain('id="vertex-credentials-json"')
    expect(html).not.toContain('id="vertex-key-file"')
  })

  test('Bedrock offers access keys and its API key; the AWS profile and environment are desktop only', () => {
    install({ cloud: true })
    const html = keyForm({ preset: 'amazon-bedrock' })
    expect(html).toContain('data-testid="bedrock-auth-iam_credentials"')
    expect(html).toContain('data-testid="bedrock-auth-api_key"')
    expect(html).not.toContain('data-testid="bedrock-auth-profile"')
    expect(html).not.toContain('data-testid="bedrock-auth-environment"')
    expect(desktopOnlyIds(html, 'desktop-only-bedrock-auth').sort()).toEqual(['bedrock-environment', 'bedrock-profile'])
  })

  test('Foundry\'s Entra ID is desktop only', () => {
    install({ cloud: true })
    expect(desktopOnlyIds(keyForm({ preset: 'microsoft-foundry' }), 'desktop-only-foundry-auth')).toEqual(['foundry-entra_id'])
  })
})

describe('the key form on the desktop, unchanged', () => {
  test('Vertex AI keeps its key file, Bedrock every sign-in; no group, no check', () => {
    install({ cloud: false })
    expect(keyForm({ preset: 'vertex' })).toContain('id="vertex-key-file"')
    const bedrock = keyForm({ preset: 'amazon-bedrock' })
    for (const auth of ['iam_credentials', 'profile', 'api_key', 'environment']) expect(bedrock, auth).toContain(`data-testid="bedrock-auth-${auth}"`)
    const html = keyForm()
    expect(html).not.toContain('desktop-only')
    expect(keyForm({ preset: 'custom', initialValues: { baseUrl: 'http://localhost:1234/v1', activePreset: 'custom' } })).not.toContain('base-url-error')
    expect(keyForm({ preset: 'deepseek', initialValues: { apiKey: 'k'.repeat(10_000), activePreset: 'deepseek' } })).not.toContain('api-key-error')
  })
})
