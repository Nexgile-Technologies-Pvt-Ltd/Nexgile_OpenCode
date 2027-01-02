/**
 * **Plugins** (CTL-14): which ones may be used at all, and the list of the organisation: each with its version and what holds for it, and below it the newer one
 * that waits for somebody to take it over. `isShort`: on the page "Rule sets", with the first few and the way to the whole page.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Blocks } from 'lucide-react'
import { PLUGINS_ALLOWED, type OrgPlugin, type OrgPluginDetail, type OrgPluginRules, type PluginsAllowed } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import { guidePath } from '../../../guides/guides'
import { Notice, SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ShellLink } from '../../../shell/ShellLink'
import { useIsLate } from '../../../shell/use-is-late'
import { Chips, Segments } from '../../components/Segments'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { LoadFailed } from '../../components/LoadFailed'
import { ProblemNotice } from '../../components/ProblemNotice'
import { ToWorkspaces } from '../../components/OlderWorkspaces'
import { SettingsCard } from '../../components/SettingsCard'
import { ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsLoading } from '../../components/SettingsLoading'
import { useSettled } from '../../components/use-settled'
import type { SettingsProblem } from '../../settings-errors'
import { AddDialog, type AddKind } from './AddDialog'
import { ALLOWED_KEYS, changesWords, isChangedMeanwhile, pluginProblem, versionWords, wholeWords } from './model'
import { LINK, PlaceProblem, ROW_BUTTON, StandingPill, Trouble } from './parts'
import { PluginDialog } from './PluginDialog'
import { type Filters, type PluginRulesHere, type Shown, usePluginList } from './use-plugins'
import { UseVersionDialog } from './UseVersionDialog'

const SEARCH_MS = 250
/** From so many on there is a search. */
const SEARCH_FROM = 8
/** So many stand on the page "Rule sets". */
const SHORT = 5

export interface PluginsCardProps {
  orgId: string
  orgSlug: string
  rules: OrgPluginRules
  here: PluginRulesHere
  /** Only those of one marketplace, and the way back to all. */
  market?: { id: string; name: string } | null
  onAllMarkets?(): void
  /** Another card asks for it: what somebody adds. */
  adding?: AddKind | null
  onAddingEnds?(): void
  isShort?: boolean
  /** Where the card stands on another page: the page with all of it. */
  wholeHref?: string
}

type Open = { kind: 'add' } | { kind: 'plugin'; plugin: Pick<OrgPlugin, 'id' | 'name'>; detail?: OrgPluginDetail } | { kind: 'take'; plugin: OrgPlugin } | { kind: 'takeAll'; plugins: readonly OrgPlugin[] }

export function PluginsCard({ orgId, orgSlug, rules, here, market = null, onAllMarkets, adding = null, onAddingEnds, isShort = false, wholeHref }: PluginsCardProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState('')
  const [text, setText] = useState('')
  const [show, setShow] = useState<Shown>('all')
  const q = useSettled(text, SEARCH_MS).trim()
  const filters = useMemo<Filters>(() => ({ q, show, marketplaceId: market?.id ?? null }), [q, show, market?.id])
  const { snapshot, list } = usePluginList(orgId, filters, here.listIs)
  const { counts } = rules
  const count = counts.everybody + counts.recommended + counts.allowed + counts.forbidden + counts.waiting
  const items = isShort ? snapshot.items.slice(0, SHORT) : snapshot.items
  const total = snapshot.page?.total ?? items.length
  const isFiltered = q !== '' || show !== 'all' || market !== null
  const again = () => { void list.refresh(); here.refresh() }
  const openOne = (next: Open) => { setSaid(''); setOpen(next) }
  const endAdding = (next: Open | null, words = '') => { onAddingEnds?.(); setOpen(next); setSaid(words) }
  const toTake = show === 'news' ? snapshot.items.filter(({ used, news, standing }) => used && news && standing !== 'forbidden') : []

  const chips = useMemo(() => {
    const all: Array<readonly [Shown, string]> = [['all', t('web.settings.plugins.show.all')]]
    const add = (value: Shown, n: number, words: string) => { if (n > 0 || show === value) all.push([value, `${words} ${formatNumber(n)}`]) }
    add('news', counts.news, t('web.settings.plugins.show.news'))
    add('waiting', counts.waiting, t('web.settings.plugins.standing.waits'))
    add('everybody', counts.everybody, t('web.settings.plugins.standing.everybody'))
    add('recommended', counts.recommended, t('web.settings.plugins.standing.recommended'))
    add('allowed', counts.allowed, t('web.settings.plugins.standing.allowed'))
    add('forbidden', counts.forbidden, t('web.settings.plugins.standing.forbidden'))
    return all
  }, [counts, show, t])

  return (
    <Frame isShort={isShort} which={<Which orgId={orgId} rules={rules} here={here} onSaid={setSaid} />}>
      <p className="text-label-sm text-secondary" data-plugins-which={rules.allowed}>{t(ALLOWED_KEYS[rules.allowed].hint)}</p>
      <span role="status" data-press-result="" className={said ? 'text-label-sm text-secondary wrap-anywhere' : 'sr-only'} data-plugins-said="">{said}</span>
      {!isShort && <NotHeld workspaces={rules.workspaces} locale={locale} />}
      {!isShort && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {(count >= SEARCH_FROM || text !== '') && <ListSearch label={t('web.settings.plugins.search')} value={text} onChange={setText} />}
          <SecondaryButton className="max-sm:min-h-11 max-sm:w-full pointer-coarse:min-h-11 sm:ms-auto" onClick={() => openOne({ kind: 'add' })} data-plugin-add="">{t('web.settings.plugins.add.open')}</SecondaryButton>
        </div>
      )}
      {!isShort && count > 0 && <Chips<Shown> name="plugins" label={t('web.settings.plugins.show.label')} value={show} options={chips} onChange={setShow} />}
      {market && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-plugins-of={market.id}>
          <span className="wrap-anywhere">{t('web.settings.plugins.show.ofMarketplace', { name: market.name })}</span>
          <button type="button" className={LINK} onClick={onAllMarkets}>{t('web.settings.plugins.show.allMarketplaces')}</button>
        </p>
      )}
      {isFiltered && snapshot.status === 'ready' && <span role="status" className="text-label-sm text-secondary" data-plugins-found={total}>{t('web.settings.plugins.show.found', { count: total, number: formatNumber(total) })}</span>}
      {toTake.length > 1 && <SecondaryButton className="self-start" onClick={() => openOne({ kind: 'takeAll', plugins: toTake.slice(0, 50) })} data-plugins-take-all={toTake.length}>{t('web.settings.plugins.takeAll.open', { count: Math.min(50, toTake.length), number: formatNumber(Math.min(50, toTake.length)) })}</SecondaryButton>}

      {snapshot.status === 'loading' && <SettingsLoading />}
      {snapshot.status === 'error' && snapshot.items.length === 0 && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} name="plugins" />}
      {snapshot.status !== 'loading' && !(snapshot.status === 'error' && snapshot.items.length === 0) && items.length === 0 && (
        isFiltered
          ? <p className="text-label-sm text-secondary" data-plugins-none="filtered">{t('web.settings.plugins.show.nothing')}</p>
          : <ListEmpty icon={Blocks} title={t('web.settings.plugins.empty')}><span className="wrap-anywhere">{t('web.settings.plugins.emptyHint')}</span></ListEmpty>
      )}
      {items.length > 0 && (
        <ul aria-label={t('web.settings.plugins.list')} className="flex min-w-0 flex-col divide-y divide-border" data-plugins={items.length}>
          {items.map((plugin) => <Row key={plugin.id} plugin={plugin} locale={locale} onOpen={() => openOne({ kind: 'plugin', plugin })} onTake={() => openOne({ kind: 'take', plugin })} />)}
        </ul>
      )}
      {!isShort && snapshot.hasMore && (
        <SecondaryButton
          className="self-start" aria-disabled={snapshot.loadingMore || undefined} data-plugins-more=""
          onClick={() => { if (!snapshot.loadingMore) void list.loadMore() }}
        >
          {t(snapshot.loadingMore ? 'web.shell.loading' : 'web.settings.table.loadMore')}
        </SecondaryButton>
      )}
      {snapshot.status === 'error' && snapshot.items.length > 0 && <LoadFailed error={snapshot.error} onRetry={() => void list.loadMore()} name="plugins-more" />}
      <p className="flex flex-wrap gap-x-4 gap-y-2 text-label-sm">
        {wholeHref && <ShellLink href={wholeHref} className={LINK} data-plugins-whole="">{t('web.settings.plugins.whole', { count, number: formatNumber(count) })}</ShellLink>}
        <a href={guidePath('plugin-rules')} target="_blank" rel="noreferrer noopener" className={LINK} data-plugins-guide="">{t('web.settings.plugins.guide')}</a>
      </p>

      {(open?.kind === 'add' || adding) && (
        <AddDialog
          orgId={orgId} first={adding ?? 'file'} onClose={() => endAdding(null)}
          onPlugin={(detail) => { again(); endAdding({ kind: 'plugin', plugin: detail.plugin, detail }) }}
          onForbidden={(plugin) => { again(); endAdding(null, t('web.settings.plugins.said.forbidden', { name: plugin.name })) }}
          onMarketplace={(one) => { here.onMarketplace(one); again(); endAdding(null, t(one.standing === 'forbidden' ? 'web.settings.plugins.said.marketForbidden' : 'web.settings.plugins.said.marketAdded', { name: one.name })) }}
          onThere={(plugin) => endAdding({ kind: 'plugin', plugin })}
        />
      )}
      {open?.kind === 'plugin' && (
        <PluginDialog
          key={open.plugin.id} orgId={orgId} orgSlug={orgSlug} plugin={open.plugin} {...(open.detail && { detail: open.detail })} onClose={() => setOpen(null)}
          onChanged={(_detail, words) => { again(); setSaid(words) }} onGone={(plugin) => { again(); setOpen(null); setSaid(t(plugin.from.kind === 'marketplace' ? 'web.settings.plugins.said.undone' : 'web.settings.plugins.said.removed', { name: plugin.name })) }}
        />
      )}
      {open?.kind === 'take' && open.plugin.news && (
        <UseVersionDialog
          orgId={orgId} plugin={open.plugin} version={open.plugin.news} changes={open.plugin.news.changes} onStale={again} onClose={() => setOpen(null)}
          onUsed={({ plugin }) => { again(); setOpen(null); setSaid(t('web.settings.plugins.said.used', { name: plugin.name, version: plugin.used ? versionWords(plugin.used, t) : '' })) }}
        />
      )}
      {open?.kind === 'takeAll' && (
        <ConfirmDialog
          name="plugins-take-all" wide="lg" scrollBody title={t('web.settings.plugins.takeAll.title', { count: open.plugins.length, number: formatNumber(open.plugins.length) })} description={<p>{t('web.settings.plugins.takeAll.text')}</p>}
          confirmLabel={t('web.settings.plugins.takeAll.confirm')} busyLabel={t('web.settings.network.saving')} describe={pluginProblem} onClose={() => setOpen(null)}
          onConfirm={async () => {
            const { taken, left } = await platform.call('orgPlugins.takeOver', { params: { orgId }, body: { plugins: open.plugins.map(({ id, news }) => ({ id, number: news!.number })) } })
            again()
            setOpen(null)
            setSaid(`${t('web.settings.plugins.said.takenAll', { count: taken, number: formatNumber(taken) })}${left.length > 0 ? ` ${t('web.settings.plugins.said.left', { count: left.length, number: formatNumber(left.length) })}` : ''}`)
          }}
        >
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {open.plugins.map((plugin) => (
              <li key={plugin.id} className="flex min-w-0 flex-col py-2 text-label-sm">
                <span className="font-medium wrap-anywhere">{plugin.name} {versionWords(plugin.news!, t)}</span>
                <span className="text-secondary wrap-anywhere">{changesWords(plugin.news!.changes, t, locale)}</span>
              </li>
            ))}
          </ul>
        </ConfirmDialog>
      )}
    </Frame>
  )
}

/** All, only the list, none. It holds with the press: each of them can be pressed again. */
/** On the page "Rule sets" it stands in a narrow column, drawn as the other cards there. */
function Frame({ isShort, which, children }: { isShort: boolean; which: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  const title = t('web.settings.plugins.cardTitle')
  if (!isShort) return <SettingsCard id="settings-plugins" icon={Blocks} title={title} subtitle={t('web.settings.plugins.cardHint')} toolbar={which}>{children}</SettingsCard>
  return (
    <section aria-labelledby="settings-plugins" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-4 shadow-lift-1">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><h2 id="settings-plugins" className="text-label-lg font-semibold">{title}</h2>{which}</div>
      {children}
    </section>
  )
}

function Which({ orgId, rules, here, onSaid }: { orgId: string; rules: OrgPluginRules; here: PluginRulesHere; onSaid(words: string): void }) {
  const { t } = useTranslation()
  const [sending, setSending] = useState<PluginsAllowed | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const isLate = useIsLate(sending !== null)
  async function pick(allowed: PluginsAllowed) {
    if (sending) return
    setSending(allowed)
    setProblem(null)
    onSaid('')
    try {
      here.set(await platform.call('orgPlugins.setRules', { params: { orgId }, body: { allowed, expectedVersion: rules.revision } }))
      onSaid(t('web.settings.plugins.said.which', { which: t(ALLOWED_KEYS[allowed].name) }))
    } catch (error) {
      if (isChangedMeanwhile(error)) here.refresh()
      setProblem(pluginProblem(error))
    } finally {
      setSending(null)
    }
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 lg:items-end">
      <Segments name="plugins" label={t('web.settings.plugins.which.label')} value={sending ?? rules.allowed} options={PLUGINS_ALLOWED.map((one) => [one, t(ALLOWED_KEYS[one].name)] as const)} onChange={(one) => void pick(one)} />
      <p role="status" className="text-label-sm text-secondary empty:hidden" data-plugins-saving="">{isLate ? t('web.settings.network.saving') : ''}</p>
      <ProblemNotice problem={problem} inline />
    </div>
  )
}

function Row({ plugin, locale, onOpen, onTake }: { plugin: OrgPlugin; locale: string; onOpen(): void; onTake(): void }) {
  const { t } = useTranslation()
  const { name, used, news, standing, problem, troubles } = plugin
  const isNew = news !== null && used === null
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3" data-plugin={name}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <p className="min-w-0 wrap-anywhere">
            <button type="button" className="rounded text-start text-label font-semibold underline decoration-transparent underline-offset-4 outline-none hover:decoration-current focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11" onClick={onOpen} aria-haspopup="dialog" data-plugin-open={name}>{name}</button>
            {(used ?? news) && <span className="text-label-sm text-secondary"> {versionWords((used ?? news)!, t)}</span>}
          </p>
          <StandingPill standing={standing} />
        </div>
        {plugin.description && <p dir="auto" className="line-clamp-2 text-label-sm text-secondary wrap-anywhere">{plugin.description}</p>}
        {isNew && <p className="text-label-sm text-secondary wrap-anywhere" data-plugin-whole="">{wholeWords(news.changes, t, locale)}</p>}
        {problem && <PlaceProblem problem={problem} />}
        {troubles > 0 && standing !== 'forbidden' && <Trouble name="workspaces">{t('web.settings.plugins.trouble.count', { count: troubles, number: formatNumber(troubles) })}</Trouble>}
      </div>
      {news && used && standing !== 'forbidden' && (
        <div className="flex min-w-0 items-center justify-between gap-3 border-t border-border pt-2" data-plugin-news={name}>
          <div className="min-w-0">
            <p className="text-label font-semibold wrap-anywhere">{name} {versionWords(news, t)}</p>
            <p className="text-label-sm text-secondary wrap-anywhere">{changesWords(news.changes, t, locale)}</p>
          </div>
          <SecondaryButton className={ROW_BUTTON} onClick={onTake} aria-label={t('web.settings.plugins.takeOverNamed', { name, version: versionWords(news, t) })} data-plugin-take-over={name}>{t('web.settings.plugins.takeOver')}</SecondaryButton>
        </div>
      )}
      {isNew && standing === null && <SecondaryButton className={`${ROW_BUTTON} self-start`} onClick={onOpen} aria-label={t('web.settings.plugins.decideNamed', { name })} data-plugin-decide={name}>{t('web.settings.plugins.decide')}</SecondaryButton>}
    </li>
  )
}

/** Workspaces that do not hold this yet, or cannot. */
function NotHeld({ workspaces: { running, behind }, locale }: { workspaces: OrgPluginRules['workspaces']; locale: string }) {
  const { t } = useTranslation()
  if (behind.length === 0) return null
  const about = (why: 'too_old' | 'not_yet') => {
    const names = behind.filter((one) => one.why === why).map(({ name }) => name)
    return { count: names.length, names: formatList(names, { locale }) }
  }
  return (
    <Notice tone="info">
      <span className="flex flex-col gap-1 wrap-anywhere" data-plugins-behind={behind.length} data-running={running}>
        {behind.some((one) => one.why === 'too_old') && <span>{t('web.settings.plugins.behind.tooOld', about('too_old'))} <ToWorkspaces /></span>}
        {behind.some((one) => one.why === 'not_yet') && <span>{t('web.settings.plugins.behind.notYet', about('not_yet'))}</span>}
      </span>
    </Notice>
  )
}
