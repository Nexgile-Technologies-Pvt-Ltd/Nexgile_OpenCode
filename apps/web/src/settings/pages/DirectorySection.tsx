/**
 * "People from your directory" on the single sign-on page (docs/cloud/directory.md): the address and the tokens with which Entra ID, Okta or
 * another directory calls, who of its people stands where, its groups with the roles they give, and whom it does not know. Owners only.
 * The rules are in `directory-model.ts`; what the directory does here is the server's (`apps/platform-api/src/modules/directory/`).
 */
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Plus, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DIRECTORY_TOKENS_MAX, type ApiToken, type DirectoryPersonEntry, type DirectorySettings } from '@nexgile/platform-client'
import { TokenRevealDialog } from '../../account/tokens/TokenRevealDialog'
import { expiresSoon } from '../../account/tokens/token-form'
import { formatDate, formatNumber, formatRelative } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsTable, type SettingsColumn } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { DIRECTORY_LIST_HINTS, DIRECTORY_LIST_KEYS, directoryConnection, directoryTabs, firstTab, sentPeople, type DirectoryList } from './directory-model'
import { CopyValue, useWrite } from './sso-parts'
import { ssoProblem } from './sso-model'
import { holdsWords } from '../../shell/find-words'
import { useDrawnEachMinute } from '../../shell/use-now'

const ROLE_KEYS = { owner: 'web.orgs.role.owner', admin: 'web.orgs.role.admin', editor: 'web.orgs.role.editor', viewer: 'web.orgs.role.viewer' } as const
const SEARCH_PAUSE_MS = 300
const HEADING = 'text-label-sm font-medium'
const PART = 'flex min-w-0 flex-col gap-3 border-t border-border pt-4'

export function DirectorySection({ settings, onChange }: { settings: DirectorySettings; onChange(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [naming, setNaming] = useState(false)
  const [made, setMade] = useState<{ token: string; name: string } | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const [list, setList] = useState<DirectoryList | null>(null)
  const people = useRef<HTMLDivElement>(null)
  const connection = directoryConnection(settings)
  const working = settings.tokens.filter(token => token.state === 'active').length
  const address = <CopyValue label={t('web.sso.directory.address')} hint={t('web.sso.directory.addressHint')} value={settings.url} name="directory-address" />

  return (
    <SettingsCard
      id="settings-sso-directory"
      icon={Users}
      title={t('web.sso.directory.title')}
      subtitle={t('web.sso.directory.description')}
      toolbar={connection.is === 'none' && (
        <div className="flex justify-end">
          <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => setNaming(true)} data-directory-connect=""><Plus aria-hidden="true" className="size-4" />{t('web.sso.directory.connect')}</PrimaryButton>
        </div>
      )}
    >
      {connection.is === 'none' && <p className="text-label-sm text-secondary" data-directory-connection="none">{t('web.sso.directory.none')}</p>}
      {connection.is === 'cut' && <div data-directory-connection="cut"><Notice>{t('web.sso.directory.cut')}</Notice></div>}
      {(connection.is === 'quiet' || connection.is === 'calls') && (
        <p className="text-label" data-directory-connection={connection.is}>
          {connection.is === 'calls' ? t('web.sso.directory.calls', { when: formatRelative(connection.last, serverNow()) }) : t('web.sso.directory.quiet')}
        </p>
      )}
      {!settings.signInOn && <Notice tone="info">{t('web.sso.directory.noProvider')}</Notice>}
      {settings.unknownMembers > 0 && (
        <Notice tone="info">
          <span data-directory-unknown="">{t('web.sso.directory.unknown', { count: settings.unknownMembers, number: formatNumber(settings.unknownMembers) })}</span>{' '}
          <button
            type="button"
            className="font-medium text-accent underline underline-offset-2"
            onClick={() => {
              setList('unknown')
              people.current?.querySelector<HTMLElement>('[data-directory-tab="unknown"]')?.focus()
            }}
            data-directory-show-unknown=""
          >
            {t('web.sso.directory.showUnknown')}
          </button>
        </Notice>
      )}
      {connection.is !== 'none' && (
        <>
          {address}
          <Tokens tokens={settings.tokens} full={working >= DIRECTORY_TOKENS_MAX} onNew={() => setNaming(true)} onChange={onChange} />
          {sentPeople(settings.people) > 0 && <div ref={people}><People settings={settings} chosen={list} onChoose={setList} /></div>}
          {settings.groups.total > 0 && <Groups groups={settings.groups} />}
          <div className="border-t border-border pt-4">
            <DangerButton onClick={() => setDisconnecting(true)} data-directory-disconnect="">{t('web.sso.directory.disconnect')}</DangerButton>
          </div>
        </>
      )}
      {naming && (
        <NameDialog
          first={connection.is === 'none'}
          onClose={() => setNaming(false)}
          onMade={(token, name) => {
            setNaming(false)
            setMade({ token, name })
            onChange()
          }}
        />
      )}
      {made && <TokenRevealDialog token={made.token} name={made.name} onClose={() => setMade(null)}>{address}</TokenRevealDialog>}
      {disconnecting && (
        <ConfirmDialog
          danger
          name="directory-disconnect"
          title={t('web.sso.directory.disconnectTitle')}
          description={t('web.sso.directory.disconnectDescription')}
          confirmLabel={t('web.sso.directory.disconnect')}
          busyLabel={t('web.sso.directory.disconnecting')}
          describe={ssoProblem}
          onClose={() => setDisconnecting(false)}
          onConfirm={async () => {
            await platform.call('sso.directory.forget', { params: { orgId: org.orgId } })
            setDisconnecting(false)
            onChange()
          }}
        />
      )}
    </SettingsCard>
  )
}

/** The name by which the owners know the token again; then the token is made, and shown once with the address it goes with. */
function NameDialog({ first, onClose, onMade }: { first: boolean; onClose(): void; onMade(token: string, name: string): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [name, setName] = useState('')
  const write = useWrite()

  function submit() {
    let answer: { token: string; apiToken: ApiToken } | null = null
    void write.run(
      async () => { answer = await platform.call('sso.directory.token', { params: { orgId: org.orgId }, body: { name: name.trim() } }) },
      () => answer && onMade(answer.token, answer.apiToken.name),
    )
  }

  return (
    <SettingsDialog
      name="directory-token"
      wide
      title={t(first ? 'web.sso.directory.connect' : 'web.sso.directory.newTokenTitle')}
      description={<p>{t('web.sso.directory.newTokenDescription')}</p>}
      busy={write.busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={write.busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={write.busy || name.trim() === ''} aria-busy={write.busy} data-directory-token-create="">
            {write.busy ? t('web.apiTokens.create.creating') : t('web.apiTokens.create.submit')}
          </PrimaryButton>
        </>
      }
    >
      <TextField
        id={`${id}-name`}
        autoFocus
        label={t('web.sso.directory.tokenName')}
        hint={t('web.sso.directory.tokenNameHint')}
        value={name}
        maxLength={80}
        autoComplete="off"
        spellCheck={false}
        onChange={event => setName(event.target.value)}
      />
      <ProblemNotice problem={write.problem} />
    </SettingsDialog>
  )
}

function Tokens({ tokens, full, onNew, onChange }: { tokens: readonly ApiToken[]; full: boolean; onNew(): void; onChange(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [removing, setRemoving] = useState<ApiToken | null>(null)
  const now = new Date(serverNow())
  return (
    <div className={PART} data-directory-tokens="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className={HEADING}>{t('web.sso.directory.tokens')}</h3>
        <SecondaryButton className="gap-2" disabled={full} onClick={onNew} data-directory-token-new=""><Plus aria-hidden="true" className="size-4" />{t('web.sso.directory.newToken')}</SecondaryButton>
      </div>
      <p className="text-label-sm text-secondary">{t(full ? 'web.sso.conflict.token_limit' : 'web.sso.directory.tokensHint')}</p>
      {tokens.length > 0 && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {tokens.map(token => (
            <li key={token.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5" data-directory-token={token.name}>
              <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                <span className="text-label font-medium wrap-anywhere">{token.name}</span>
                <span className="text-label-sm text-secondary">
                  <code className="font-mono">{token.displayPrefix}</code>{' · '}
                  {token.lastUsedAt ? t('web.sso.directory.tokenUsed', { when: formatRelative(token.lastUsedAt, now.getTime()) }) : t('web.sso.directory.tokenUnused')}
                </span>
              </div>
              <span className={`text-label-sm ${token.state === 'expired' || expiresSoon(token, now) ? 'font-medium text-destructive' : 'text-secondary'}`}>
                {t(token.state === 'expired' ? 'web.sso.directory.tokenEnded' : 'web.sso.directory.tokenEnds', { date: formatDate(token.expiresAt) })}
              </span>
              <SecondaryButton className="!text-destructive" aria-label={t('web.sso.directory.removeTokenOf', { name: token.name })} onClick={() => setRemoving(token)}>{t('web.sso.directory.removeToken')}</SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      {removing && (
        <ConfirmDialog
          danger
          name="directory-token-remove"
          title={t('web.sso.directory.removeTokenTitle', { name: removing.name })}
          description={t('web.sso.directory.removeTokenDescription')}
          confirmLabel={t('web.sso.directory.removeToken')}
          busyLabel={t('web.sso.removing')}
          describe={ssoProblem}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await platform.call('orgs.apiTokens.revoke', { params: { orgId: org.orgId, tokenId: removing.id } })
            setRemoving(null)
            onChange()
          }}
        />
      )}
    </div>
  )
}

function People({ settings, chosen, onChoose }: { settings: DirectorySettings; chosen: DirectoryList | null; onChoose(list: DirectoryList): void }) {
  const { t } = useTranslation()
  const id = useId()
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const tabs = directoryTabs(settings)
  // the last one of a list can be gone when the page reads again
  const open = tabs.some(tab => tab.list === chosen) ? chosen! : firstTab(settings.people)

  function onKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = tabs.length - 1
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : null
    if (next === null) return
    event.preventDefault()
    onChoose(tabs[next]!.list)
    buttons.current[next]?.focus()
  }

  return (
    <div className={PART} data-directory-people="">
      <h3 id={`${id}-title`} className={HEADING}>{t('web.sso.directory.people')}</h3>
      <div role="tablist" aria-labelledby={`${id}-title`} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-sunken p-1 max-sm:w-full">
        {tabs.map(({ list, count }, index) => (
          <button
            key={list}
            ref={element => { buttons.current[index] = element }}
            type="button"
            role="tab"
            id={`${id}-tab-${list}`}
            aria-selected={open === list}
            aria-controls={`${id}-panel`}
            tabIndex={open === list ? 0 : -1}
            onClick={() => onChoose(list)}
            onKeyDown={event => onKey(event, index)}
            data-directory-tab={list}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:w-full max-sm:justify-between ${open === list ? 'bg-raised text-accent shadow-lift-1' : 'text-secondary hover:text-foreground'}`}
          >
            {t(DIRECTORY_LIST_KEYS[list])}
            <span className="tabular-nums">{formatNumber(count)}</span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${open}`} className="flex min-w-0 flex-col gap-3">
        <p className="text-label-sm text-secondary">{t(DIRECTORY_LIST_HINTS[open])}</p>
        {/* read again when the directory moved somebody, which changes the counts */}
        <PeopleTable key={`${open}:${tabs.map(tab => tab.count).join('.')}`} list={open} />
      </div>
    </div>
  )
}

const SINCE_KEYS: Readonly<Partial<Record<DirectoryList, string>>> = { off: 'web.sso.directory.offSince', unknown: 'web.sso.directory.memberSince' }

function PeopleTable({ list }: { list: DirectoryList }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [q, setQ] = useState('')
  const typing = useRef<ReturnType<typeof setTimeout>>()
  const [people, paged] = usePagedList<DirectoryPersonEntry>(`directory:${org.orgId}:${list}:${q}`, cursor =>
    platform.call('sso.directory.people', { params: { orgId: org.orgId }, query: { state: list, limit: 25, ...(q ? { q } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const columns: SettingsColumn<DirectoryPersonEntry>[] = [
    {
      key: 'person',
      header: t('web.sso.directory.person'),
      cell: person => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium wrap-anywhere">{person.displayName ?? person.email ?? person.userName}</span>
          {person.displayName && <span className="text-secondary wrap-anywhere">{person.email ?? person.userName}</span>}
        </span>
      ),
    },
    ...(list === 'member' || list === 'unknown' ? [{ key: 'role', header: t('web.sso.directory.role'), cell: (person: DirectoryPersonEntry) => person.role && t(ROLE_KEYS[person.role]) }] : []),
    { key: 'since', header: t(SINCE_KEYS[list] ?? 'web.sso.directory.onSince'), wideOnly: true, cell: person => formatDate(person.since) },
  ]
  return (
    <SettingsTable
      name="directory-people"
      caption={t(DIRECTORY_LIST_KEYS[list])}
      columns={columns}
      snapshot={people}
      rowKey={person => person.id}
      rowLabel={person => person.displayName ?? person.email ?? person.userName}
      filter={{
        label: t('web.sso.directory.search'),
        // the server looks through all of them, the page through what it shows while the answer is on its way
        match: (person, text) => holdsWords(text, person.displayName ?? '', person.email ?? '', person.userName),
        onSearch: (text) => {
          clearTimeout(typing.current)
          typing.current = setTimeout(() => setQ(text.trim().slice(0, 200)), text.trim() ? SEARCH_PAUSE_MS : 0)
        },
      }}
      emptyText={t('web.sso.directory.nobody')}
      onLoadMore={() => void paged.loadMore()}
      onRetry={() => void (people.status === 'error' ? paged.load() : paged.loadMore())}
    />
  )
}

function Groups({ groups }: { groups: DirectorySettings['groups'] }) {
  const { t } = useTranslation()
  const more = groups.total - groups.items.length
  return (
    <div className={PART} data-directory-groups="">
      <h3 className={HEADING}>{t('web.sso.directory.groups')}</h3>
      <p className="text-label-sm text-secondary">{t('web.sso.directory.groupsHint')}</p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {groups.items.map(group => (
          <li key={group.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-label-sm" data-directory-group={group.name}>
            <bdi className="min-w-0 flex-1 basis-48 text-label font-medium wrap-anywhere">{group.name}</bdi>
            <span className="tabular-nums text-secondary">{t('web.sso.directory.groupPeople', { count: group.people, number: formatNumber(group.people) })}</span>
            <span className={`rounded-full px-2.5 py-0.5 text-caption font-medium ${group.role ? 'bg-accent-tint text-accent' : 'bg-sunken text-secondary'}`} data-role={group.role ?? ''}>
              {group.role ? t(ROLE_KEYS[group.role]) : t('web.sso.directory.groupNoRole')}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="text-label-sm text-secondary">{t('web.sso.directory.groupsMore', { count: more, number: formatNumber(more) })}</p>}
    </div>
  )
}
