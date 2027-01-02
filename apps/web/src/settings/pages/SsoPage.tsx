/**
 * `/o/<slug>/settings/sso` (PLT-18 step 9): single sign-on for owners (`org.sso.manage`). Four parts:
 * - Domains: add an email domain, publish its TXT record, Verify, remove (PLT-18 step 3's routes), and whether people
 *   of a verified domain join without an invitation, and make organisations of their own (`DomainJoin.tsx`), and who of them
 *   is not here (`DomainPeople.tsx`);
 * - Identity providers: add one (OpenID Connect: issuer, client id and secret; SAML: the identity provider's metadata
 *   XML, pasted or read from a file, which fills its entity id, SSO URL and certificates), with this service's
 *   addresses to give the identity provider and Copy buttons; Test (the owner signs in through it and comes back here
 *   with `?test=succeeded` or `?test=failed&reason=`), Activate, Disable, Remove;
 * - People from your directory (`DirectorySection.tsx`): the company's own list adds people and takes them out;
 * - Enforcement and sign-in: the enforcement switch with its warning and the owner break-glass explanation,
 *   just-in-time membership with its default role, the roles that groups give, and the single sign-on session lifetime (`PATCH …/sso/settings`).
 * A colleague who was handed this step (`org.handedStep`, docs/cloud/setup.md) adds and checks domains, adds a provider and
 * tests it. Who joins, turning the provider on, removing and enforcing stay with the owners, so the page leaves them out.
 * Writes need a sign-in within 5 minutes: a 401 `reauth_required` is the session's (it signs the owner in again and
 * comes back here). The rules are in `sso-model.ts`.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, Globe, KeyRound, Plus, ShieldCheck } from 'lucide-react'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount } from '../components/SettingsList'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from '../components/SettingsLoading'
import type { DirectorySettings, DomainJoin as DomainRules, SsoDomain, SsoGroupRole, SsoProvider, UpdateSsoSettingsBody } from '@nexgile/platform-client'
import { useErrorSummary } from '../../pages/error-summary'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { reasonOf, wasMaybeDone } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { useStillHere } from '../../shell/use-still-here'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { serverNow } from '../../server-clock'
import { settingsNow } from '../merge-settings'
import { settingsPath } from '../registry'
import { ClientSecretLines, NewSecretForm, SecretDayField } from './ClientSecret'
import { DirectorySection } from './DirectorySection'
import { DomainJoin } from './DomainJoin'
import { DomainPeople } from './DomainPeople'
import { GroupRoles } from './GroupRoles'
import {
  activeProviderOf,
  createBody,
  DOMAIN_STATE_KEYS,
  draftFaults,
  EMPTY_DRAFT,
  enforcementBlocker,
  enforcementState,
  ENFORCEMENT_STATE_KEYS,
  groupFaults,
  groupsOfBoth,
  isMetadata,
  metadataProblem,
  PROVIDER_STATE_KEYS,
  providerActions,
  sessionHours,
  settingsChanges,
  settingsDraft,
  ssoProblem,
  testStartProblem,
  testFailureKey,
  testOutcomeFromQuery,
  testSucceededKey,
  withoutTestReturn,
  type DraftField,
  type ProviderAction,
  type ProviderDraft,
  type SettingsDraft,
} from './sso-model'
import { groupsWithoutRole } from './directory-model'
import { CopyValue, useWrite } from './sso-parts'

interface SsoData {
  domains: SsoDomain[]
  providers: SsoProvider[]
  /** What people of a verified domain may do; null for who was handed the step, who does not decide about it. */
  rules: DomainRules | null
}

/** The directory works by itself: its people and groups change while the page is open. */
const DIRECTORY_REFRESH_MS = 60_000

const KIND_KEYS = { oidc: 'web.sso.providers.kind.oidc', saml: 'web.sso.providers.kind.saml' } as const
const ACTION_KEYS: Readonly<Record<ProviderAction, string>> = {
  test: 'web.sso.providers.action.test',
  metadata: 'web.sso.providers.action.metadata',
  secret: 'web.sso.providers.action.secret',
  activate: 'web.sso.providers.action.activate',
  disable: 'web.sso.providers.action.disable',
  remove: 'web.sso.providers.action.remove',
}
const CONFIRM_KEYS = {
  disable: { title: 'web.sso.providers.disableTitle', description: 'web.sso.providers.disableDescription', busy: 'web.sso.disabling' },
  remove: { title: 'web.sso.providers.removeTitle', description: 'web.sso.providers.removeDescription', busy: 'web.sso.removing' },
} as const
const CHECK_RESULT_KEYS = {
  found: 'web.sso.domains.result.found',
  missing: 'web.sso.domains.result.missing',
  unavailable: 'web.sso.domains.result.unavailable',
} as const
const FAULT_KEYS: Readonly<Record<DraftField, string>> = {
  displayName: 'web.sso.providers.form.fault.displayName',
  oidcIssuer: 'web.sso.providers.form.fault.oidcIssuer',
  oidcClientId: 'web.sso.providers.form.fault.oidcClientId',
  oidcClientSecret: 'web.sso.providers.form.fault.oidcClientSecret',
  oidcClientSecretEndsOn: 'web.sso.providers.secret.over',
  samlMetadataXml: 'web.sso.providers.form.fault.samlMetadataXml',
}

export default function SsoPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const handed = org.handedStep !== undefined
  const loaded = useLoaded<SsoData>(org.orgId, async () => {
    const [domains, providers, join] = await Promise.all([
      platform.call('sso.domains.list', { params: { orgId: org.orgId } }),
      platform.call('sso.providers.list', { params: { orgId: org.orgId } }),
      handed ? null : platform.call('orgs.domainJoin.get', { params: { orgId: org.orgId } }),
    ])
    return { domains: domains.items, providers: providers.items, rules: join }
  })
  const directory = useLoaded<DirectorySettings | null>(org.orgId, async () => (handed ? null : platform.call('sso.directory.get', { params: { orgId: org.orgId } })))
  const sent = directory.state.status === 'ready' ? directory.state.data : null
  usePeriodicRefresh(() => { if (sent && sent.tokens.length > 0) directory.refresh() }, DIRECTORY_REFRESH_MS)
  const loadProblem = loaded.state.status === 'error' ? ssoProblem(loaded.state.error) : null
  const [outcome, setOutcome] = useState(() => testOutcomeFromQuery(window.location.search))

  // Said once: a reload, or a new sign-in that a change asks for, does not repeat the result of a test long ago
  useEffect(() => {
    const clean = withoutTestReturn(window.location.href)
    if (clean) window.history.replaceState(window.history.state, '', clean)
  }, [])

  // A change is newer than the test the page came back from: its result is no longer said above everything
  const changed = () => {
    setOutcome(null)
    // a provider that goes on or off, and the roles of its groups, are said with the directory too
    directory.refresh()
    return loaded.refresh()
  }

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t(handed ? 'web.home.setup.signIn.name' : 'web.sso.title')}>{t(handed ? 'web.setupStep.signIn.description' : 'web.sso.description')}</SettingsPageHeading>
      {outcome?.outcome === 'succeeded' && <Notice tone="info">{t(handed ? 'web.setupStep.signIn.done' : 'web.sso.testSucceededOnly')}</Notice>}
      {outcome?.outcome === 'failed' && <Notice>{t(testFailureKey(outcome.reason))}</Notice>}
      {loaded.state.status === 'loading' && <SettingsLoading />}
      {loadProblem?.key === 'web.sso.planNeeded' ? (
        <SettingsCard
          id="settings-sso-plan"
          icon={ShieldCheck}
          accent
          title={t('web.sso.setup')}
          action={
            <a className="inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-border bg-background px-4 text-label font-medium hover:bg-fill-hover max-sm:w-full" href={settingsPath(org.slug, 'usage')}>
              {t('web.settings.usageLink')}
              <ArrowRight aria-hidden="true" className="size-4" />
            </a>
          }
        >
          <p className="text-label-sm text-secondary">{t('web.sso.planNeeded')}</p>
        </SettingsCard>
      ) : loaded.state.status === 'error' && <LoadFailed error={loaded.state.error} onRetry={loaded.reload} problemOf={ssoProblem} name="sso" />}
      {loaded.state.status === 'ready' && (
        <>
          <DomainsSection domains={loaded.state.data.domains} rules={loaded.state.data.rules} onChange={changed} />
          {loaded.state.data.rules && loaded.state.data.domains.some(d => d.state === 'verified') && <DomainPeople key={loaded.state.data.domains.filter(d => d.state === 'verified').map(d => d.id).join()} />}
          <ProvidersSection providers={loaded.state.data.providers} onChange={changed} />
          {sent && <DirectorySection settings={sent} onChange={changed} />}
          {directory.state.status === 'error' && <LoadFailed error={directory.state.error} onRetry={directory.reload} problemOf={ssoProblem} name="sso-directory" />}
          {!handed && <EnforcementSection data={loaded.state.data} directory={sent} onChange={changed} />}
        </>
      )}
    </SettingsColumn>
  )
}

// ---- domains ----

function DomainsSection({ domains, rules, onChange }: { domains: SsoDomain[]; rules: DomainRules | null; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [domain, setDomain] = useState('')
  const add = useWrite()

  function submit(event: FormEvent) {
    event.preventDefault()
    const value = domain.trim()
    if (!value) return
    void add.run(() => platform.call('sso.domains.create', { params: { orgId: org.orgId }, body: { domain: value } }).catch((error: unknown) => {
      // it may stand on the list all the same, or stands there already: whoever reads that looks for it above
      if (wasMaybeDone(error) || reasonOf(error) === 'domain_exists') onChange()
      throw error
    }), () => {
      setDomain('')
      onChange()
    })
  }

  return (
    <SettingsCard
      id="settings-sso-domains"
      icon={Globe}
      title={<>{t('web.sso.domains.title')}<ListCount count={domains.length} /></>}
      subtitle={t('web.sso.domains.description')}
    >
      {domains.length === 0
        ? <p className="text-label-sm text-secondary">{t('web.sso.domains.none')}</p>
        : <ul className="flex flex-col gap-3">{domains.map(d => <DomainRow key={d.id} domain={d} onChange={onChange} />)}</ul>}
      <form noValidate onSubmit={submit} className="grid items-start gap-3 border-t border-border pt-4 lg:grid-cols-[minmax(0,1fr)_auto]" data-sso-domain-form="">
        <TextField id={`${id}-domain`} label={t('web.sso.domains.addLabel')} hint={t('web.sso.domains.addHint')} value={domain} autoComplete="off" spellCheck={false} onChange={event => setDomain(event.target.value)} />
        <div className="lg:mt-6">
          <PrimaryButton type="submit" disabled={add.busy || domain.trim() === ''} className="min-h-9 gap-2 max-sm:w-full" data-sso-domain-add=""><Plus aria-hidden="true" className="size-4" />{t('web.sso.domains.add')}</PrimaryButton>
        </div>
        {add.problem && <div className="col-span-full"><ProblemNotice problem={add.problem} /></div>}
      </form>
      {rules && (rules.role !== null || rules.onlyHere || domains.some(d => d.state === 'verified')) && <DomainJoin rules={rules} onChange={onChange} />}
    </SettingsCard>
  )
}

function DomainRow({ domain, onChange }: { domain: SsoDomain; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const verify = useWrite()
  const [result, setResult] = useState<keyof typeof CHECK_RESULT_KEYS | null>(null)
  const [removing, setRemoving] = useState(false)
  const params = { orgId: org.orgId, domainId: domain.id }
  return (
    <li data-sso-domain={domain.domain} data-state={domain.state}>
      <div role="group" aria-labelledby={`domain-${domain.id}`} className="flex flex-col gap-3 rounded-lg border border-border bg-sunken p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span id={`domain-${domain.id}`} className="break-all font-mono text-label font-medium">{domain.domain}</span>
          <span className="rounded-full bg-raised px-2.5 py-1 text-caption font-medium text-secondary">{t(DOMAIN_STATE_KEYS[domain.state])}</span>
        </div>
        {domain.state !== 'verified' && (
          <>
            <p className="text-label-sm text-secondary">{t('web.sso.domains.recordHint')}</p>
            <CopyValue label={t('web.sso.domains.recordName')} value={domain.record.name} name="record-name" />
            <CopyValue label={t('web.sso.domains.recordValue')} value={domain.record.value} name="record-value" />
          </>
        )}
        {result && <Notice tone="info">{t(CHECK_RESULT_KEYS[result])}</Notice>}
        <ProblemNotice problem={verify.problem} />
        <div className="flex flex-wrap gap-2">
          {domain.state !== 'verified' && (
            <PrimaryButton
              disabled={verify.busy}
              data-sso-domain-verify=""
              onClick={() => void verify.run(async () => setResult((await platform.call('sso.domains.verify', { params })).check.result), onChange)}
            >
              {verify.busy ? t('web.sso.domains.verifying') : t('web.sso.domains.verify')}
            </PrimaryButton>
          )}
          {!org.handedStep && <DangerButton onClick={() => setRemoving(true)}>{t('web.sso.domains.remove')}</DangerButton>}
        </div>
      </div>
      {removing && (
        <ConfirmDialog
          danger
          title={t('web.sso.domains.removeTitle', { domain: domain.domain })}
          description={t('web.sso.domains.removeDescription')}
          confirmLabel={t('web.sso.domains.remove')}
          busyLabel={t('web.sso.removing')}
          describe={ssoProblem}
          onClose={() => setRemoving(false)}
          onConfirm={async () => {
            await platform.call('sso.domains.delete', { params })
            setRemoving(false)
            onChange()
          }}
        />
      )}
    </li>
  )
}

// ---- providers ----

function ProvidersSection({ providers, onChange }: { providers: SsoProvider[]; onChange(): void }) {
  const { t } = useTranslation()
  const [adding, setAdding] = useState(false)
  const active = activeProviderOf(providers)
  return (
    <SettingsCard
      id="settings-sso-providers"
      icon={KeyRound}
      title={<>{t('web.sso.providers.title')}<ListCount count={providers.length} /></>}
      subtitle={t('web.sso.providers.description')}
      toolbar={!adding && (
        <div className="flex justify-end">
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => setAdding(true)} data-sso-provider-new=""><Plus aria-hidden="true" className="size-4" />{t('web.sso.providers.add')}</PrimaryButton>
        </div>
      )}
    >
      {adding && <ProviderForm onDone={() => { setAdding(false); onChange() }} onCancel={() => setAdding(false)} />}
      {providers.length === 0 && <p className="text-label-sm text-secondary">{t('web.sso.providers.none')}</p>}
      {providers.length > 0 && (
        <ul className="flex flex-col gap-3">
          {providers.map(p => <ProviderRow key={p.id} provider={p} otherActive={!!active && active.id !== p.id} onChange={onChange} />)}
        </ul>
      )}
    </SettingsCard>
  )
}

function ProviderRow({ provider, otherActive, onChange }: { provider: SsoProvider; otherActive: boolean; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const write = useWrite()
  const [confirm, setConfirm] = useState<'disable' | 'remove' | null>(null)
  const [opened, setOpened] = useState<'metadata' | 'secret' | null>(null)
  const stillHere = useStillHere()
  const params = { orgId: org.orgId, providerId: provider.id }
  const actions = providerActions(provider, otherActive).filter(action => !org.handedStep || action === 'test')

  const act = (action: ProviderAction) => {
    if (action === 'disable' || action === 'remove') return setConfirm(action)
    if (action === 'metadata' || action === 'secret') return setOpened(action)
    if (action === 'test') {
      // the provider's sign-in page in this tab; it comes back to this page with the result
      const isHere = stillHere()
      return void write.run(async () => {
        const { url } = await platform.call('sso.providers.test', { params })
        if (isHere()) window.location.assign(url)
      }, () => {}, testStartProblem)
    }
    void write.run(() => platform.call('sso.providers.activate', { params }), onChange)
  }

  return (
    <li data-sso-provider={provider.id} data-state={provider.state}>
      <div role="group" aria-labelledby={`provider-${provider.id}`} className="flex flex-col gap-3 rounded-lg border border-border bg-sunken p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span id={`provider-${provider.id}`} className="text-label font-medium">{provider.displayName}</span>
          <span className="text-label-sm text-secondary">
            {t(KIND_KEYS[provider.kind])} · {t(PROVIDER_STATE_KEYS[provider.state])}
          </span>
        </div>
        {provider.oidc && (
          <>
            <p className="break-all text-label-sm text-secondary">{t('web.sso.providers.issuer', { issuer: provider.oidc.issuer })}</p>
            <CopyValue label={t('web.sso.providers.redirectUri')} value={provider.oidc.redirectUri} name="redirect-uri" />
            <ClientSecretLines provider={provider} onChange={onChange} />
          </>
        )}
        {provider.saml && (
          <>
            <p className="break-all text-label-sm text-secondary">{t('web.sso.providers.idpEntityId', { entityId: provider.saml.idpEntityId })}</p>
            <CopyValue label={t('web.sso.providers.metadataUrl')} value={provider.saml.metadataUrl} name="metadata-url" />
            <CopyValue label={t('web.sso.providers.acsUrl')} value={provider.saml.acsUrl} name="acs-url" />
            <ul className="flex flex-col gap-0.5 text-label-sm text-secondary">
              {provider.saml.certificates.map(c => (
                <li key={c.fingerprint} className="break-all">{t('web.sso.providers.certificate', { fingerprint: c.fingerprint, notAfter: c.notAfter.slice(0, 10) })}</li>
              ))}
            </ul>
          </>
        )}
        {provider.lastTest && (
          <Notice tone={provider.lastTest.outcome === 'succeeded' ? 'info' : 'error'}>
            {provider.lastTest.outcome === 'succeeded' ? t(testSucceededKey(actions)) : t(testFailureKey(provider.lastTest.reason ?? 'unknown'))}
          </Notice>
        )}
        {provider.lastTest && Object.keys(provider.lastTest.attributes).length > 0 && (
          <div className="flex flex-col gap-1" data-sso-test-attributes="">
            <p className="text-label-sm font-medium">{t('web.sso.providers.attributes')}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-label-sm text-secondary">
              {Object.entries(provider.lastTest.attributes).map(([name, value]) => (
                <div key={name} className="contents">
                  <dt className="font-mono">{name}</dt>
                  <dd className="break-all">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        <ProblemNotice problem={write.problem} />
        {opened === 'metadata' && <NewMetadataForm provider={provider} onDone={() => { setOpened(null); onChange() }} onCancel={() => setOpened(null)} />}
        {opened === 'secret' && <NewSecretForm provider={provider} onDone={() => { setOpened(null); onChange() }} onCancel={() => setOpened(null)} />}
        <div className="flex flex-wrap gap-2">
          {actions.map(action => {
            const Button = action === 'remove' || action === 'disable' ? DangerButton : action === 'activate' ? PrimaryButton : SecondaryButton
            return (
              <Button key={action} disabled={write.busy} onClick={() => act(action)} data-sso-provider-action={action}>
                {t(ACTION_KEYS[action])}
              </Button>
            )
          })}
        </div>
      </div>
      {confirm && (
        <ConfirmDialog
          danger
          title={t(CONFIRM_KEYS[confirm].title, { name: provider.displayName })}
          description={t(CONFIRM_KEYS[confirm].description)}
          confirmLabel={t(ACTION_KEYS[confirm])}
          busyLabel={t(CONFIRM_KEYS[confirm].busy)}
          describe={ssoProblem}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            if (confirm === 'remove') await platform.call('sso.providers.delete', { params })
            else await platform.call('sso.providers.disable', { params })
            setConfirm(null)
            onChange()
          }}
        />
      )}
    </li>
  )
}

/** New metadata of a SAML provider: the way to a new signing certificate before the old one expires, while people go on signing in. */
function NewMetadataForm({ provider, onDone, onCancel }: { provider: SsoProvider; onDone(): void; onCancel(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [xml, setXml] = useState('')
  const [tried, setTried] = useState(false)
  const write = useWrite()
  const fault = tried && !isMetadata(xml) ? t(FAULT_KEYS.samlMetadataXml) : null

  function submit(event: FormEvent) {
    event.preventDefault()
    setTried(true)
    if (!isMetadata(xml)) return void document.getElementById(id)?.focus()
    void write.run(() => platform.call('sso.providers.update', { params: { orgId: org.orgId, providerId: provider.id }, body: { samlMetadataXml: xml } }), onDone)
  }

  return (
    <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3" data-sso-metadata-form="">
      <p className="text-label-sm text-secondary">{t(provider.state === 'active' ? 'web.sso.providers.metadataHintOn' : 'web.sso.providers.metadataHintOff')}</p>
      <SamlMetadataField id={id} value={xml} error={fault} onChange={setXml} />
      <ProblemNotice problem={metadataProblem(write.problem)} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={write.busy} data-sso-metadata-save="">{write.busy ? t('web.sso.saving') : t('web.sso.providers.metadataSave')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={write.busy}>{t('cloud.common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

function ProviderForm({ onDone, onCancel }: { onDone(): void; onCancel(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [draft, setDraft] = useState<ProviderDraft>(EMPTY_DRAFT)
  const [tried, setTried] = useState(false)
  const write = useWrite()
  const [now] = useState(serverNow)
  const faults = draftFaults(draft, now)
  const fault = (field: DraftField) => (tried && faults.includes(field) ? t(FAULT_KEYS[field]) : null)
  const set = (patch: Partial<ProviderDraft>) => setDraft(current => ({ ...current, ...patch }))
  const errors = useErrorSummary(draft.kind === 'oidc'
    ? [
        { id: `${id}-name`, label: t('web.sso.providers.form.displayName'), message: fault('displayName') },
        { id: `${id}-issuer`, label: t('web.sso.providers.form.issuer'), message: fault('oidcIssuer') },
        { id: `${id}-client`, label: t('web.sso.providers.form.clientId'), message: fault('oidcClientId') },
        { id: `${id}-secret`, label: t('web.sso.providers.form.clientSecret'), message: fault('oidcClientSecret') },
        { id: `${id}-day`, label: t('web.sso.providers.secret.day'), message: fault('oidcClientSecretEndsOn') },
      ]
    : [
        { id: `${id}-name`, label: t('web.sso.providers.form.displayName'), message: fault('displayName') },
        { id: `${id}-metadata`, label: t('web.sso.providers.form.metadata'), message: fault('samlMetadataXml') },
      ])

  function submit(event: FormEvent) {
    event.preventDefault()
    setTried(true)
    if (faults.length > 0) {
      // WEB-12: the summary, and the first field in error takes the focus
      errors.show(true)
      return
    }
    void write.run(() => platform.call('sso.providers.create', { params: { orgId: org.orgId }, body: createBody(draft) }), onDone)
  }

  return (
    <form noValidate onSubmit={submit} className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-sunken p-4 [&_input]:min-w-0" data-sso-provider-form="">
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 text-label-sm font-medium">{t('web.sso.providers.form.kind')}</legend>
        {(['oidc', 'saml'] as const).map(kind => (
          <label key={kind} className="flex items-center gap-2 text-label-sm">
            <input className="accent-accent-solid" type="radio" name={`${id}-kind`} value={kind} checked={draft.kind === kind} onChange={() => set({ kind })} />
            {t(KIND_KEYS[kind])}
          </label>
        ))}
      </fieldset>
      {errors.summary}
      <TextField id={`${id}-name`} label={t('web.sso.providers.form.displayName')} value={draft.displayName} maxLength={80} error={fault('displayName')} onChange={e => set({ displayName: e.target.value })} />
      {draft.kind === 'oidc' ? (
        <div className="grid min-w-0 gap-4 lg:grid-cols-2 [&>div:first-child]:col-span-full [&>div]:min-w-0">
          <TextField id={`${id}-issuer`} label={t('web.sso.providers.form.issuer')} hint={t('web.sso.providers.form.issuerHint')} value={draft.oidcIssuer} spellCheck={false} autoComplete="off" error={fault('oidcIssuer')} onChange={e => set({ oidcIssuer: e.target.value })} />
          <TextField id={`${id}-client`} label={t('web.sso.providers.form.clientId')} value={draft.oidcClientId} spellCheck={false} autoComplete="off" error={fault('oidcClientId')} onChange={e => set({ oidcClientId: e.target.value })} />
          <TextField id={`${id}-secret`} type="password" label={t('web.sso.providers.form.clientSecret')} hint={t('web.sso.providers.form.clientSecretHint')} value={draft.oidcClientSecret} {...KEY_FIELD} error={fault('oidcClientSecret')} onChange={e => set({ oidcClientSecret: e.target.value })} />
          <SecretDayField id={`${id}-day`} value={draft.oidcClientSecretEndsOn} fault={fault('oidcClientSecretEndsOn') ? 'over' : null} now={now} onChange={oidcClientSecretEndsOn => set({ oidcClientSecretEndsOn })} />
        </div>
      ) : (
        <SamlMetadataField id={`${id}-metadata`} value={draft.samlMetadataXml} error={fault('samlMetadataXml')} onChange={samlMetadataXml => set({ samlMetadataXml })} />
      )}
      <ProblemNotice problem={write.problem} />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={write.busy} data-sso-provider-create="">{write.busy ? t('web.sso.saving') : t('web.sso.providers.form.create')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={write.busy}>{t('cloud.common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

/** The identity provider's metadata XML: pasted, or read from a file the owner picks (the server parses it). */
function SamlMetadataField({ id, value, error, onChange }: { id: string; value: string; error: string | null; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t('web.sso.providers.form.metadata')}</label>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.sso.providers.form.metadataHint')}</p>
      <textarea
        id={id}
        rows={8}
        spellCheck={false}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
        onChange={e => onChange(e.target.value)}
        className={`rounded-md border bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${error ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        data-sso-metadata=""
      />
      <label className="text-label-sm">
        {t('web.sso.providers.form.metadataFile')}{' '}
        <input
          type="file"
          accept=".xml,application/xml,text/xml,application/samlmetadata+xml"
          onChange={e => {
            const file = e.target.files?.[0]
            if (file) void file.text().then(onChange)
          }}
        />
      </label>
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive">{error}</p>}
    </div>
  )
}

// ---- enforcement ----

function EnforcementSection({ data, directory, onChange }: { data: SsoData; directory: DirectorySettings | null; onChange(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const active = activeProviderOf(data.providers)
  const blocker = enforcementBlocker(data.providers, data.domains)
  const write = useWrite()
  const [confirmOn, setConfirmOn] = useState(false)
  const [draft, setDraft] = useState(() => settingsDraft(active))
  const [tried, setTried] = useState(false)
  const [saved, setSaved] = useState(false)
  // the groups a colleague saved while this form was open: the draft holds both changes, to look at and save again
  const [changed, setChanged] = useState<SsoGroupRole[] | null>(null)
  // what the server has now, also after a colleague's change
  const stored = JSON.stringify([active?.id, settingsDraft(active)])
  useEffect(() => {
    setDraft((JSON.parse(stored) as [unknown, SettingsDraft])[1])
    setTried(false)
    setChanged(null)
  }, [stored])
  const set = (change: Partial<SettingsDraft>) => {
    setDraft(current => ({ ...current, ...change }))
    setSaved(false)
  }

  const patch = (body: UpdateSsoSettingsBody) => platform.call('sso.settings.update', { params: { orgId: org.orgId }, body })

  const hoursValue = sessionHours(draft.hours)
  const before = changed ?? active?.groupRoles.map(({ group, role }) => ({ group, role })) ?? []
  const changes = active ? settingsChanges(draft, { ...active, groupRoles: before }) : null

  function save(event: FormEvent) {
    event.preventDefault()
    if (!changes || hoursValue === null) return
    setTried(true)
    const wrong = groupFaults(draft.groups.rows).findIndex(fault => fault !== null)
    if (wrong >= 0) return void (event.currentTarget as HTMLFormElement).querySelectorAll<HTMLInputElement>('[data-sso-group] input')[wrong]?.focus()
    setSaved(false)
    let theirs: SsoGroupRole[] | null = null
    const send = async () => {
      try {
        await patch(changes.groupRoles ? { ...changes, expected: { groupRoles: before } } : changes)
      } catch (error) {
        theirs = settingsNow<{ groupRoles: SsoGroupRole[] }>(error)?.groupRoles ?? null
        if (!theirs) throw error
      }
    }
    void write.run(send, () => {
      if (theirs) {
        set({ groups: { ...draft.groups, rows: groupsOfBoth(draft.groups.rows, before, theirs) } })
        setChanged(theirs)
        return
      }
      setSaved(true)
      setChanged(null)
      onChange()
    })
  }

  return (
    <SettingsCard
      id="settings-sso-enforcement"
      icon={ShieldCheck}
      title={t('web.sso.enforcement.title')}
      subtitle={t('web.sso.enforcement.description')}
    >
      <Explanation>{t('web.sso.enforcement.breakGlass')}</Explanation>
      {!active && <p className="text-label-sm text-secondary">{t('web.sso.enforcement.needsActive')}</p>}
      {active && (
        <div className="flex flex-wrap items-center gap-3" data-sso-enforcement={active.enforced ? 'on' : 'off'}>
          <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
            <p className="text-label font-medium">{t(ENFORCEMENT_STATE_KEYS[enforcementState(active, data.domains)], { name: active.displayName })}</p>
            {!active.enforced && blocker === 'no_verified_domain' && <p className="text-label-sm text-secondary">{t('web.sso.conflict.no_verified_domain')}</p>}
          </div>
          {active.enforced
            ? <SecondaryButton className="ms-auto min-h-9 max-sm:w-full" disabled={write.busy} onClick={() => void write.run(() => patch({ enforced: false }), onChange)} data-sso-enforce="off">{t('web.sso.enforcement.turnOff')}</SecondaryButton>
            : <PrimaryButton className="ms-auto min-h-9 max-sm:w-full" disabled={write.busy || blocker !== null} onClick={() => setConfirmOn(true)} data-sso-enforce="on">{t('web.sso.enforcement.turnOn')}</PrimaryButton>}
        </div>
      )}
      {active && (
        <form noValidate onSubmit={save} className="flex flex-col gap-3" data-sso-settings-form="">
          <label className="flex items-center gap-2 text-label-sm">
            <input className="size-4 accent-accent-solid" type="checkbox" checked={draft.jit} onChange={e => set({ jit: e.target.checked })} />
            {t('web.sso.jit.label')}
          </label>
          <p className="text-label-sm text-secondary">{t('web.sso.jit.hint')}</p>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('web.sso.jit.defaultRole')}</label>
            <select id={`${id}-role`} value={draft.role} onChange={e => set({ role: e.target.value as 'editor' | 'viewer' })} className="h-9 w-48 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm">
              <option value="viewer">{t('web.sso.jit.role.viewer')}</option>
              <option value="editor">{t('web.sso.jit.role.editor')}</option>
            </select>
          </div>
          <GroupRoles draft={draft.groups} lastTest={active.lastTest} directory={directory && directory.groups.total > 0 ? groupsWithoutRole(directory) : null} tried={tried} onChange={groups => set({ groups })} />
          <TextField
            id={`${id}-hours`}
            label={t('web.sso.session.label')}
            hint={t('web.sso.session.hint')}
            inputMode="numeric"
            value={draft.hours}
            className="w-32"
            error={hoursValue === null ? t('web.sso.session.fault') : null}
            onChange={e => set({ hours: e.target.value })}
          />
          {changed && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
          <ProblemNotice problem={write.problem} />
          {saved && <Notice tone="info">{t('web.sso.saved')}</Notice>}
          <div>
            <PrimaryButton type="submit" disabled={write.busy || !changes || hoursValue === null} data-sso-settings-save="">{write.busy ? t('web.sso.saving') : t('web.sso.save')}</PrimaryButton>
          </div>
        </form>
      )}
      {confirmOn && active && (
        <ConfirmDialog
          title={t('web.sso.enforcement.confirmTitle')}
          description={t('web.sso.enforcement.confirmDescription', { name: active.displayName })}
          confirmLabel={t('web.sso.enforcement.turnOn')}
          busyLabel={t('web.sso.saving')}
          describe={ssoProblem}
          onClose={() => setConfirmOn(false)}
          onConfirm={async () => {
            await patch({ enforced: true })
            setConfirmOn(false)
            onChange()
          }}
        />
      )}
    </SettingsCard>
  )
}

function Explanation({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-border bg-sunken px-4 py-3 text-label-sm leading-relaxed" data-sso-break-glass="">{children}</p>
}
