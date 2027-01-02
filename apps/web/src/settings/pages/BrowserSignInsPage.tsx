/**
 * `/o/<slug>/settings/browser-sign-ins` (SHW-9, docs/cloud/browser-sign-ins.md): for owners and admins, the sign-ins at test environments that every workspace of
 * the organisation gets: who shared each, with which test account it signs in again, which workspaces opened it and when; making one new, and ending it.
 *
 * A sign-in begins in the browser of a workspace, not here. What a project file marks as production stands at the end, and never has one.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import type { BrowserSignIn, BrowserSignInList, BrowserSignInUse, ProductionPlace } from '@nexgile/platform-client'
import { workspacePath } from '../../cloud/agents/agents-model'
import { badgeOf, problemWords, shownAddress, signInProblem, stateWords, wordsOfUse, workspaceName, type Badge } from '../../cloud/browser-sign-ins/model'
import { formatRelative } from '../../format'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsDialog } from '../components/SettingsDialog'
import { ListCount, ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsGuide } from '../components/SettingsGuide'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { useSettled } from '../components/use-settled'
import { formatShortDateTime } from '../format'
import { useDrawnEachMinute } from '../../shell/use-now'

const SEARCH_MS = 300
/** A sign-in that is made new, or that somebody ends in another tab, shows after so long. */
const REFRESH_MS = 20_000

type Row = { signIn: BrowserSignIn } | { production: ProductionPlace }
type Page = BrowserSignInList & { items: BrowserSignIn[] }
type Asked = { what: 'end' | 'renew' | 'uses'; one: BrowserSignIn }

const BADGE = 'inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-caption font-medium'
const BADGES: Record<Badge, { key: string; tone: string }> = {
  renewed: { key: 'web.settings.browserSignIns.badge.renewed', tone: 'bg-success-tint text-success' },
  waits: { key: 'web.settings.browserSignIns.badge.waits', tone: 'bg-info-tint text-info' },
  problem: { key: 'web.settings.browserSignIns.badge.problem', tone: 'bg-destructive-tint text-destructive' },
  ended: { key: 'web.settings.browserSignIns.badge.ended', tone: 'bg-fill-selected text-secondary' },
}

export default function BrowserSignInsPage() {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const { orgId } = org
  const [text, setText] = useState('')
  const search = useSettled(text.trim(), SEARCH_MS)
  const [notice, setNotice] = useState<string | null>(null)
  const [asked, setAsked] = useState<Asked | null>(null)
  const [signIns, list] = usePagedList<BrowserSignIn, Page>(`browser-sign-ins:${orgId}:${search}`, (cursor) => platform.call('browserSignIns.list', { params: { orgId }, query: { ...(search && { q: search }), ...(cursor && { cursor }) } }), {
    keyOf: (one) => one.id,
    // Only the first page names what is marked as production
    join: (before, next) => ({ ...next, production: before.production }),
    quiet: true,
  })
  usePeriodicRefresh(() => { if (signIns.status === 'ready') void list.refresh() }, REFRESH_MS)
  const production = signIns.page?.production
  const rows = useMemo(() => {
    const items: Row[] = signIns.items.map((signIn) => ({ signIn }))
    return { ...signIns, items: signIns.status === 'ready' && !signIns.hasMore ? [...items, ...(production ?? []).map((one) => ({ production: one }))] : items, page: null }
  }, [production, signIns])
  const total = signIns.page?.total ?? 0

  const columns = useMemo<Column<Row>[]>(() => [
    {
      key: 'environment',
      header: t('web.settings.browserSignIns.column.environment'),
      className: 'align-top min-w-0',
      cell: (row) => 'production' in row ? (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium text-secondary wrap-anywhere">{shownAddress(row.production.address)}</span>
          <span className="text-secondary wrap-anywhere">{t('web.settings.browserSignIns.production', { environment: row.production.environment })}</span>
        </div>
      ) : <SignInCell one={row.signIn} locale={locale} onUses={() => setAsked({ what: 'uses', one: row.signIn })} />,
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('web.settings.browserSignIns.column.actions')}</span>,
      className: 'align-top text-end',
      cell: (row) => 'production' in row ? <span className={`${BADGE} bg-destructive-tint text-destructive`} data-sign-in-badge="never">{t('web.settings.browserSignIns.badge.never')}</span> : <Actions one={row.signIn} onAsk={setAsked} />,
    },
  ], [locale, t])
  const isEmpty = signIns.status === 'ready' && rows.items.length === 0

  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.browserSignIns.title')}>{t('web.settings.browserSignIns.description')} <SettingsGuide guide="show-others" section="sign-in-once-for-all-workspaces" /></SettingsPageHeading>
      <SettingsCard
        id="settings-browser-sign-ins"
        icon={KeyRound}
        title={<>{t('web.settings.browserSignIns.list')}{total > 0 && <ListCount count={total} />}</>}
        subtitle={<span className={`${BADGE} bg-fill-selected text-secondary`}>{t('cloud.browser.signInForAll')}</span>}
        toolbar={isEmpty && text === '' ? undefined : <ListSearch label={t('web.settings.browserSignIns.search')} value={text} onChange={setText} />}
      >
        {notice && <Notice tone="info">{notice}</Notice>}
        <SettingsTable
          name="browser-sign-ins"
          caption={t('web.settings.browserSignIns.caption')}
          columns={columns}
          snapshot={rows}
          rowKey={(row: Row) => 'production' in row ? `production ${row.production.environment} ${row.production.address}` : row.signIn.id}
          rowLabel={(row) => shownAddress('production' in row ? row.production.address : row.signIn.address)}
          emptyText={search ? t('web.settings.table.noMatch') : <ListEmpty icon={KeyRound} title={t('web.settings.browserSignIns.empty')}>{t('web.settings.browserSignIns.emptyHint')}</ListEmpty>}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (signIns.status === 'error' ? list.load() : list.loadMore())}
        />
      </SettingsCard>
      {asked?.what === 'uses' && <Uses orgId={orgId} orgSlug={org.slug} one={asked.one} onClose={() => setAsked(null)} />}
      {asked && asked.what !== 'uses' && (
        <Change
          orgId={orgId}
          asked={{ what: asked.what, one: asked.one }}
          onClose={() => { setAsked(null); void list.refresh() }}
          onDone={(sentence) => { setAsked(null); setNotice(sentence); void list.refresh() }}
        />
      )}
    </SettingsColumn>
  )
}

function SignInCell({ one, locale, onUses }: { one: BrowserSignIn; locale: string; onUses(): void }) {
  const { t } = useTranslation()
  const problem = problemWords(one, locale, t)
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5" data-browser-sign-in-row={one.state}>
      <span className="font-medium wrap-anywhere">{shownAddress(one.address)}</span>
      <span className="text-secondary wrap-anywhere">{t('web.settings.browserSignIns.of', { environment: one.environment, state: stateWords(one, locale, t) })}</span>
      {problem && <span className="text-destructive wrap-anywhere" data-sign-in-problem="">{problem}</span>}
      {one.used.last ? (
        <button type="button" onClick={onUses} aria-haspopup="dialog" className="min-w-0 text-start text-secondary underline decoration-dotted underline-offset-2 wrap-anywhere hover:text-foreground pointer-coarse:min-h-11" data-sign-in-uses="">{wordsOfUse(one, locale, t)}</button>
      ) : <span className="text-secondary">{wordsOfUse(one, locale, t)}</span>}
    </div>
  )
}

function Actions({ one, onAsk }: { one: BrowserSignIn; onAsk(asked: Asked): void }) {
  const { t } = useTranslation()
  const badge = badgeOf(one)
  const name = shownAddress(one.address)
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 lg:flex-nowrap">
      {badge && <span className={`${BADGE} ${BADGES[badge].tone}`} data-sign-in-badge={badge}>{t(BADGES[badge].key)}</span>}
      {one.account && !one.ended && (one.state === 'works' || one.problem) && (
        <SecondaryButton aria-label={t('web.settings.browserSignIns.renewOf', { name })} onClick={() => onAsk({ what: 'renew', one })} data-sign-in-renew="">{t('web.settings.browserSignIns.renew')}</SecondaryButton>
      )}
      {!one.ended && <DangerButton aria-label={t('web.settings.browserSignIns.endOf', { name })} onClick={() => onAsk({ what: 'end', one })} data-sign-in-end="">{t('web.settings.browserSignIns.end')}</DangerButton>}
    </div>
  )
}

function Change({ orgId, asked: { what, one }, onClose, onDone }: { orgId: string; asked: { what: 'end' | 'renew'; one: BrowserSignIn }; onClose(): void; onDone(sentence: string): void }) {
  const { t } = useTranslation()
  const words = { name: shownAddress(one.address), environment: one.environment, account: one.account }
  const params = { orgId, signInId: one.id }
  return what === 'end' ? (
    <ConfirmDialog
      name="end-browser-sign-in"
      danger
      title={t('web.settings.browserSignIns.endTitle', words)}
      description={<p>{t('web.settings.browserSignIns.endText', words)}</p>}
      confirmLabel={t('web.settings.browserSignIns.end')}
      busyLabel={t('web.settings.browserSignIns.ending')}
      describe={signInProblem}
      onClose={onClose}
      onConfirm={async () => {
        await platform.call('browserSignIns.end', { params })
        onDone(t('web.settings.browserSignIns.endedNow', words))
      }}
    />
  ) : (
    <ConfirmDialog
      name="renew-browser-sign-in"
      title={t('web.settings.browserSignIns.renewTitle', words)}
      description={<p>{t('web.settings.browserSignIns.renewText', words)}</p>}
      confirmLabel={t('web.settings.browserSignIns.renew')}
      busyLabel={t('web.settings.browserSignIns.renewing')}
      describe={signInProblem}
      onClose={onClose}
      onConfirm={async () => {
        await platform.call('browserSignIns.renew', { params, body: { version: one.version } })
        onDone(t('web.settings.browserSignIns.renewAsked', words))
      }}
    />
  )
}

/** Which workspaces opened it, the last one first. */
function Uses({ orgId, orgSlug, one, onClose }: { orgId: string; orgSlug: string; one: BrowserSignIn; onClose(): void }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [uses, list] = usePagedList<BrowserSignInUse>(`browser-sign-in-uses:${one.id}`, (cursor) => platform.call('browserSignIns.uses', { params: { orgId, signInId: one.id }, query: { ...(cursor && { cursor }) } }))
  const columns = useMemo<Column<BrowserSignInUse>[]>(() => [
    {
      key: 'workspace',
      header: t('web.settings.browserSignIns.column.workspace'),
      className: 'align-top wrap-anywhere',
      cell: ({ workspace }) => workspace ? <ShellLink href={workspacePath(orgSlug, workspace.id)} className="rounded-sm text-accent underline-offset-2 hover:underline">{workspaceName(workspace, t)}</ShellLink> : <span className="text-secondary">{workspaceName(null, t)}</span>,
    },
    {
      key: 'last',
      header: t('web.settings.browserSignIns.column.last'),
      className: 'align-top',
      cell: ({ at }) => <time dateTime={at} title={formatShortDateTime(at, locale) ?? undefined}>{formatRelative(at, undefined, { locale })}</time>,
    },
    { key: 'week', header: t('web.settings.browserSignIns.column.week'), className: 'align-top tabular-nums', cell: ({ week }) => t('web.settings.browserSignIns.times', { count: week }) },
  ], [locale, orgSlug, t])
  return (
    <SettingsDialog
      name="browser-sign-in-uses"
      wide="lg"
      scrollBody
      title={t('web.settings.browserSignIns.usesTitle', { name: shownAddress(one.address) })}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose}>{t('common.close')}</SecondaryButton>}
    >
      <SettingsTable
        name="browser-sign-in-uses"
        caption={t('web.settings.browserSignIns.usesCaption')}
        columns={columns}
        snapshot={uses}
        rowKey={({ workspace, at }) => workspace?.id ?? `gone ${at}`}
        rowLabel={({ workspace }) => workspaceName(workspace, t)}
        emptyText={t('web.settings.browserSignIns.notUsed')}
        onLoadMore={() => void list.loadMore()}
        onRetry={() => void (uses.status === 'error' ? list.load() : list.loadMore())}
      />
    </SettingsDialog>
  )
}
