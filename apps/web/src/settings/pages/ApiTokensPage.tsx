/**
 * API tokens (WEB-18 step 5): `/o/<slug>/settings/api-tokens`, for owners and admins (`api_token.service.manage`).
 *
 * - Two tabs. Service tokens (`orgs.apiTokens.list?kind=service`): the organisation's `ngs_` tokens, with name,
 *   scopes, role, expiry, last use and who created them. Members' tokens (`kind=personal`): every member's own `ngp_`
 *   tokens here, with their owner. Revoked tokens are not listed; each row's Revoke asks first, naming the token.
 * - "Create service token" opens WEB-15's `CreateTokenDialog` with a Role select (Admin, Editor, Viewer; none above
 *   the person's role). The token's scopes follow its role. The secret shows once in `TokenRevealDialog`, which says it
 *   will not be shown again, and leaves this page's state when that dialog closes.
 * - While `cloud.start_outside` is on (DOR-2): a service token with a right for threads gets **Workspaces**, the ones in which it may use it
 *   (`TokenWorkspacesDialog`), which opens by itself after such a token was made; and below stand the ways in that an administrator can close
 *   (`ThreadDoorsCard`), and the hosts that hear of changes (`CallbackHostsCard`).
 * - While `cloud.company_map` is on (USE-8): whether other AI tools may use the company map (`MapToolsCard`).
 * - While `cloud.settings_api` is on (CLI-10): what a token can set, and what only a person does (`WhatATokenCanSet`).
 * - Refusals (`api-tokens-model.ts`): `role_above_creator` under the Role select, `name_taken` under Name, the
 *   service-token limit with a link to Usage; `reauth_required` sends the person to sign in again and back here.
 */
import { lazy, Suspense, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { KeyRound, Plus, UserRound } from 'lucide-react'
import { serverNow } from '../../server-clock'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount, ListEmpty } from '../components/SettingsList'
import { useTranslation } from 'react-i18next'
import { ASK_NUMBERS_SCOPE, type ApiToken } from '@nexgile/platform-client'
import { CreateTokenDialog, TOKEN_FIELD, type CreateTokenBody } from '../../account/tokens/CreateTokenDialog'
import { TokenRevealDialog } from '../../account/tokens/TokenRevealDialog'
import { expiresSoon, isForThreads, SERVICE_TOKEN_SCOPES, type CreatedToken } from '../../account/tokens/token-form'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { useNamesInOrg } from '../told-apart-in-org'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatDate } from '../format'
import { settingsPath } from '../registry'
import { CallbackHostsCard } from './CallbackHostsCard'
import { MapToolsCard } from './MapToolsCard'
import { ThreadDoorsCard } from './ThreadDoorsCard'
import { TokenWorkspacesDialog } from './TokenWorkspacesDialog'
import { WhatATokenCanSet } from './WhatATokenCanSet'
import { defaultTokenRole, listOrgTokens, namelessKey, revokeOrgToken, serviceTokenProblem, TOKEN_ROLE_KEYS, tokenRolesFor, type ServiceTokenRole, type TokenListKind } from './api-tokens-model'

/** The numbers that a token may ask (USE-9): loaded when somebody opens them. */
const TokenNumbersDialog = lazy(() => import('../../account/tokens/TokenNumbersDialog'))

const TABS: readonly TokenListKind[] = ['service', 'personal']
const TOKENS_REFRESH_MS = 20_000

const TOKEN_LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover xl:[&_td]:py-3',
  'max-xl:[&_thead]:sr-only max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto] max-xl:[&_tbody_tr]:items-center max-xl:[&_tbody_tr]:p-3',
  'max-xl:[&_td]:px-0 max-xl:[&_td]:py-1 max-xl:[&_td:first-child]:col-span-full max-xl:[&_td:last-child]:col-span-full max-xl:[&_td:last-child]:pt-2',
].join(' ')

export default function ApiTokensPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const id = useId()
  const [tab, setTab] = useState<TokenListKind>('service')
  const [creating, setCreating] = useState(false)
  const [tokenRole, setTokenRole] = useState<ServiceTokenRole>(() => defaultTokenRole(org))
  const [revealed, setRevealed] = useState<CreatedToken | null>(null)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)
  const [naming, setNaming] = useState<ApiToken | null>(null)
  const threads = useSetFlag('cloud.start_outside', org.orgId)
  const settings = useSetFlag('cloud.settings_api', org.orgId)
  const mapOn = useSetFlag('cloud.company_map', org.orgId)
  const [numbersOf, setNumbersOf] = useState<ApiToken | null>(null)
  const createButton = useRef<HTMLButtonElement>(null)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [service, serviceList] = usePagedList<ApiToken>(`tokens:${org.orgId}:service`, cursor => listOrgTokens(platform, org.orgId, 'service', cursor))
  const [personal, personalList] = usePagedList<ApiToken>(`tokens:${org.orgId}:personal`, cursor => listOrgTokens(platform, org.orgId, 'personal', cursor))
  const nameInOrg = useNamesInOrg(org.orgId, useMemo(() => [...service.items, ...personal.items].flatMap(({ owner, createdBy }) => [owner, createdBy]), [service.items, personal.items]))
  // Two of one name are told apart: a token of the wrong one must not be revoked
  const nameOf = (person: ApiToken['owner'] | ApiToken['createdBy'] | null): string | null => nameInOrg(person)?.trim() || null
  const usage = settingsPath(org.slug, 'usage')
  const now = new Date(serverNow())

  const day = (iso: string | null) => (iso ? formatDate(iso, locale) ?? '' : t('web.apiTokens.list.never'))
  const roles = tokenRolesFor(org)

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'ArrowRight' ? (index + 1) % TABS.length : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length : event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : null
    if (next === null) return
    event.preventDefault()
    openTab(TABS[next]!)
    tabRefs.current[next]?.focus()
  }

  const nameCell = (token: ApiToken) => (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="[overflow-wrap:anywhere] font-semibold" data-org-token-name="">{token.name}</span>
      <code className="font-mono text-foreground/70" data-org-token-prefix="">{token.displayPrefix}</code>
      {token.state === 'expired' && <span className="text-destructive">{t('web.apiTokens.list.expired')}</span>}
      <span className="[overflow-wrap:anywhere] font-mono text-caption text-secondary xl:hidden">{token.scopes.join(', ')}</span>
    </div>
  )
  const expiresCell = (token: ApiToken) => (
    <div className="flex flex-col">
      <span><span className="mr-1 text-tertiary xl:hidden">{t('web.apiTokens.list.expires')}</span>{day(token.expiresAt)}</span>
      {expiresSoon(token, now) && <span className="mt-0.5 self-start rounded bg-destructive/10 px-1.5 text-destructive">{t('web.apiTokens.list.expiresSoon')}</span>}
    </div>
  )
  const revokeCell = (token: ApiToken) => (
    <SecondaryButton onClick={() => setRevoking(token)} aria-label={t('web.apiTokens.revoke.actionOf', { name: token.name })} className="!text-destructive !text-label-sm max-sm:w-full" data-org-token-revoke="">
      {t('web.apiTokens.revoke.action')}
    </SecondaryButton>
  )

  const serviceActions = (token: ApiToken) => (
    <div className="flex flex-wrap gap-2 xl:justify-end">
      {threads && isForThreads(token) && (
        <SecondaryButton onClick={() => setNaming(token)} aria-label={t('web.settings.apiTokens.workspaces.actionOf', { name: token.name })} className="!text-label-sm max-sm:w-full" data-org-token-workspaces="">
          {t('web.settings.apiTokens.workspaces.action')}
        </SecondaryButton>
      )}
      {mapOn && token.state === 'active' && token.scopes.includes(ASK_NUMBERS_SCOPE) && (
        <SecondaryButton onClick={() => setNumbersOf(token)} aria-label={t('web.apiTokens.numbers.actionOf', { name: token.name })} className="!text-label-sm max-sm:w-full" data-org-token-numbers="">{t('web.apiTokens.numbers.action')}</SecondaryButton>
      )}
      {revokeCell(token)}
    </div>
  )

  const serviceColumns: Column<ApiToken>[] = [
    { key: 'name', header: t('web.apiTokens.list.name'), cell: nameCell },
    { key: 'scopes', header: t('web.apiTokens.list.scopes'), wideOnly: 'xl', cell: token => <span className="[overflow-wrap:anywhere] font-mono text-caption text-secondary">{token.scopes.join(', ')}</span> },
    { key: 'role', header: t('web.settings.apiTokens.role'), cell: token => <span className="rounded-full bg-accent-tint px-2 py-1 text-caption font-medium text-accent" data-org-token-role={token.role ?? ''}>{token.role ? t(TOKEN_ROLE_KEYS[token.role]) : '—'}</span> },
    { key: 'expires', header: t('web.apiTokens.list.expires'), cell: expiresCell },
    { key: 'lastUsed', header: t('web.apiTokens.list.lastUsed'), wideOnly: true, cell: token => <><span className="mr-1 text-tertiary xl:hidden">{t('web.apiTokens.list.lastUsed')}</span>{day(token.lastUsedAt)}</> },
    {
      key: 'createdBy',
      header: t('web.settings.apiTokens.createdBy'),
      wideOnly: true,
      cell: token => (
        <span className="break-words">
          <span className="mr-1 text-tertiary xl:hidden">{t('web.settings.apiTokens.createdBy')}</span>
          {nameOf(token.createdBy) ?? t(namelessKey(token))}
          {!token.creatorIsMember && nameOf(token.createdBy) && <span className="block text-foreground/65">{t('web.settings.apiTokens.creatorLeft')}</span>}
        </span>
      ),
    },
    { key: 'revoke', header: <span className="sr-only">{t('web.apiTokens.list.actions')}</span>, cell: serviceActions },
  ]

  const personalColumns: Column<ApiToken>[] = [
    { key: 'name', header: t('web.apiTokens.list.name'), cell: nameCell },
    { key: 'owner', header: t('web.settings.apiTokens.owner'), cell: token => <span className="break-words" data-org-token-owner="">{nameOf(token.owner) ?? t(namelessKey(token))}</span> },
    { key: 'scopes', header: t('web.apiTokens.list.scopes'), wideOnly: 'xl', cell: token => <span className="[overflow-wrap:anywhere] font-mono text-caption text-secondary">{token.scopes.join(', ')}</span> },
    { key: 'expires', header: t('web.apiTokens.list.expires'), cell: expiresCell },
    { key: 'lastUsed', header: t('web.apiTokens.list.lastUsed'), wideOnly: true, cell: token => <><span className="mr-1 text-tertiary xl:hidden">{t('web.apiTokens.list.lastUsed')}</span>{day(token.lastUsedAt)}</> },
    { key: 'revoke', header: <span className="sr-only">{t('web.apiTokens.list.actions')}</span>, cell: revokeCell },
  ]

  const activeList = tab === 'service' ? service : personal
  // Members make and revoke their tokens on their own pages: a list is read again when its tab opens, and while it is open
  const readAgain = (kind: TokenListKind) => void (kind === 'service' ? serviceList : personalList).refresh()
  const openTab = (kind: TokenListKind) => {
    setTab(kind)
    readAgain(kind)
  }
  usePeriodicRefresh(() => readAgain(tab), TOKENS_REFRESH_MS)

  const created = (answer: CreatedToken) => {
    setCreating(false)
    setRevealed(answer)
    serviceList.update(items => [answer.apiToken, ...items.filter(item => item.id !== answer.apiToken.id)])
  }

  const closeReveal = () => {
    // The token leaves this page's state with the dialog
    const token = revealed?.apiToken
    setRevealed(null)
    createButton.current?.focus()
    // without a workspace it can start no thread
    if (token && threads && isForThreads(token)) setNaming(token)
    void serviceList.refresh()
  }

  const create = (body: CreateTokenBody) => platform.call('orgs.apiTokens.create', { params: { orgId: org.orgId }, body: { ...body, role: tokenRole } })
  // The role is this page's state and the rest of the form the dialog's, which is new each time: without this the
  // second token of a visit would silently start with the role of the first (#1137)
  const openCreate = () => {
    setTokenRole(defaultTokenRole(org))
    setCreating(true)
  }

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.apiTokens.title')}>{t('web.settings.apiTokens.description')}</SettingsPageHeading>

      <SettingsCard
        id={`${id}-tokens`}
        icon={tab === 'service' ? KeyRound : UserRound}
        title={<>{t('web.settings.apiTokens.directory')}{activeList.status === 'ready' && <ListCount count={activeList.items.length} more={activeList.hasMore} />}</>}
        toolbar={
          <div role="tablist" aria-label={t('web.settings.apiTokens.tabs')} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-sunken p-1 max-sm:w-full">
            {TABS.map((kind, index) => (
              <button
                key={kind}
                ref={el => {
                  tabRefs.current[index] = el
                }}
                type="button"
                role="tab"
                id={`${id}-tab-${kind}`}
                aria-selected={tab === kind}
                aria-controls={`${id}-panel-${kind}`}
                tabIndex={tab === kind ? 0 : -1}
                onClick={() => openTab(kind)}
                onKeyDown={event => onTabKey(event, index)}
                data-org-tokens-tab={kind}
                className={`flex-1 rounded-md px-3 py-1.5 sm:flex-none text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${tab === kind ? 'bg-raised text-accent shadow-lift-1' : 'text-secondary hover:text-foreground'}`}
              >
                {t(kind === 'service' ? 'web.settings.apiTokens.serviceTab' : 'web.settings.apiTokens.personalTab')}
              </button>
            ))}
          </div>
        }
      >
        <div role="tabpanel" id={`${id}-panel-service`} aria-labelledby={`${id}-tab-service`} hidden={tab !== 'service'} className="flex flex-col gap-3" data-org-tokens-panel="service">
          <div className="flex flex-wrap items-center gap-3">
            <p className="min-w-0 flex-1 basis-72 text-label-sm text-secondary">{t('web.settings.apiTokens.serviceIntro')}</p>
            <PrimaryButton ref={createButton} onClick={openCreate} className="min-h-9 gap-2 max-sm:w-full" data-org-tokens-create=""><Plus className="size-4" aria-hidden="true" />{t('web.settings.apiTokens.create')}</PrimaryButton>
          </div>
          <SettingsTable
            name="service-tokens"
            caption={t('web.settings.apiTokens.serviceCaption')}
            className={TOKEN_LAYOUT}
            columns={serviceColumns}
            snapshot={service}
            rowKey={token => token.id}
            rowLabel={token => token.name}
            emptyText={<span data-org-tokens-empty="service"><ListEmpty icon={KeyRound} title={t('web.settings.apiTokens.serviceEmpty')} /></span>}
            onLoadMore={() => void serviceList.loadMore()}
            onRetry={() => void (service.items.length > 0 ? serviceList.loadMore() : serviceList.load())}
          />
        </div>

        <div role="tabpanel" id={`${id}-panel-personal`} aria-labelledby={`${id}-tab-personal`} hidden={tab !== 'personal'} className="flex flex-col gap-3" data-org-tokens-panel="personal">
          <p className="text-label-sm text-foreground/70">{t('web.settings.apiTokens.personalIntro')}</p>
          <SettingsTable
            name="personal-tokens"
            caption={t('web.settings.apiTokens.personalCaption')}
            className={TOKEN_LAYOUT}
            columns={personalColumns}
            snapshot={personal}
            rowKey={token => token.id}
            rowLabel={token => `${token.name}, ${nameOf(token.owner) ?? t(namelessKey(token))}`}
            emptyText={<span data-org-tokens-empty="personal"><ListEmpty icon={UserRound} title={t('web.settings.apiTokens.personalEmpty')} /></span>}
            onLoadMore={() => void personalList.loadMore()}
            onRetry={() => void (personal.items.length > 0 ? personalList.loadMore() : personalList.load())}
          />
        </div>
      </SettingsCard>

      {threads && <ThreadDoorsCard />}
      {threads && <CallbackHostsCard />}
      {mapOn && <MapToolsCard />}
      {settings && <WhatATokenCanSet />}

      {numbersOf && <Suspense fallback={null}><TokenNumbersDialog orgId={org.orgId} token={numbersOf} onClose={(isTokenGone) => { setNumbersOf(null); if (isTokenGone) readAgain(numbersOf.kind) }} /></Suspense>}
      {naming && <TokenWorkspacesDialog token={naming} onClose={() => setNaming(null)} />}
      {creating && (
        <CreateTokenDialog
          orgId={org.orgId}
          who={{ role: tokenRole }}
          scopes={SERVICE_TOKEN_SCOPES}
          scopeNotAllowed={t('web.settings.apiTokens.scopeAboveRole')}
          title={t('web.settings.apiTokens.createTitle')}
          create={create}
          onMaybeCreated={() => readAgain('service')}
          describe={serviceTokenProblem}
          usage={{
            href: usage,
            label: t('web.settings.usageLink'),
            onClick: (event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
              event.preventDefault()
              navigateShell(usage)
            },
          }}
          onCreated={created}
          onClose={() => setCreating(false)}
        >
          {problem => <RoleSelect value={tokenRole} roles={roles} onChange={setTokenRole} error={problem?.field === 'role' ? t(problem.key, problem.values) : null} />}
        </CreateTokenDialog>
      )}
      {revealed && <TokenRevealDialog token={revealed.token} name={revealed.apiToken.name} onClose={closeReveal} />}
      {revoking && (
        <ConfirmDialog
          name="revoke-org-token"
          danger
          title={t('web.apiTokens.revoke.title', { name: revoking.name })}
          description={<p>{t(revoking.kind === 'service' ? 'web.apiTokens.revoke.body' : 'web.settings.apiTokens.revokePersonalBody', { owner: nameOf(revoking.owner) ?? t(namelessKey(revoking)) })}</p>}
          confirmLabel={t('web.apiTokens.revoke.confirm')}
          busyLabel={t('web.apiTokens.revoke.busy')}
          onConfirm={async () => {
            const gone = revoking
            await revokeOrgToken(platform, org.orgId, gone.id)
            const list = gone.kind === 'service' ? serviceList : personalList
            list.update(items => items.filter(item => item.id !== gone.id))
            setRevoking(null)
          }}
          onClose={() => setRevoking(null)}
        />
      )}
    </SettingsColumn>
  )
}

function RoleSelect({ value, roles, onChange, error }: { value: ServiceTokenRole; roles: readonly ServiceTokenRole[]; onChange(role: ServiceTokenRole): void; error: string | null }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-role`} className="text-label-sm font-medium">{t('web.settings.apiTokens.role')}</label>
      <select
        id={`${id}-role`}
        value={value}
        onChange={event => onChange(event.target.value as ServiceTokenRole)}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-role-hint${error ? ` ${id}-role-error` : ''}`}
        data-create-token-role=""
        className={TOKEN_FIELD}
      >
        {roles.map(role => <option key={role} value={role}>{t(TOKEN_ROLE_KEYS[role])}</option>)}
      </select>
      <p id={`${id}-role-hint`} className="text-label-sm text-foreground/65">{t('web.settings.apiTokens.roleHint')}</p>
      {error && <p id={`${id}-role-error`} className="text-label-sm text-destructive" data-create-token-role-error="">{error}</p>}
    </div>
  )
}
