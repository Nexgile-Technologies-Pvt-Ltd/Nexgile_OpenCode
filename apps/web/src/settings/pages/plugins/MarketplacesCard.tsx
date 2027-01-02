/** **Marketplaces** (CTL-14): where plugins are listed, what holds for all of one, what of it could not be read, and the way to its plugins. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Store } from 'lucide-react'
import type { OrgPluginMarketplace } from '@nexgile/platform-client'
import { formatNumber, formatRelative } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import type { SettingsProblem } from '../../settings-errors'
import { isChangedMeanwhile, pluginProblem, shortPlace } from './model'
import { LINK, PlaceProblem, ROW_BUTTON, StandingPill } from './parts'
import type { PluginRulesHere } from './use-plugins'
import { useDrawnEachMinute } from '../../../shell/use-now'

type Ask = { kind: 'allowed' | 'forbidden' | 'remove'; one: OrgPluginMarketplace }

export function MarketplacesCard({ orgId, marketplaces, here, onShow, onAdd }: { orgId: string; marketplaces: readonly OrgPluginMarketplace[]; here: PluginRulesHere; /** The plugins of one. */ onShow(one: { id: string; name: string }): void; onAdd(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const [ask, setAsk] = useState<Ask | null>(null)
  const [said, setSaid] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; what: SettingsProblem } | null>(null)
  const describe = (error: unknown): SettingsProblem => {
    if (isChangedMeanwhile(error)) here.refresh()
    return pluginProblem(error)
  }
  async function look(one: OrgPluginMarketplace) {
    if (busy) return
    setBusy(one.id)
    setProblem(null)
    setSaid('')
    try {
      here.onMarketplace(await platform.call('orgPlugins.lookMarketplace', { params: { orgId, marketplaceId: one.id } }))
      setSaid(t('web.settings.plugins.market.lookingAt', { name: one.name }))
    } catch (error) {
      setProblem({ id: one.id, what: describe(error) })
    } finally {
      setBusy(null)
    }
  }
  // what is shown may have changed since the press that opened the question
  const asked = ask && { ...ask, one: marketplaces.find(({ id }) => id === ask.one.id) ?? ask.one }
  return (
    <SettingsCard id="settings-marketplaces" icon={Store} title={t('web.settings.plugins.market.title')} subtitle={t('web.settings.plugins.market.hint')}>
      <span role="status" data-press-result="" className={said ? 'text-label-sm text-secondary wrap-anywhere' : 'sr-only'} data-markets-said="">{said}</span>
      {marketplaces.length === 0 && <p className="text-label-sm text-secondary" data-markets={0}>{t('web.settings.plugins.market.empty')}</p>}
      {marketplaces.length > 0 && (
        <ul aria-label={t('web.settings.plugins.market.title')} className="flex min-w-0 flex-col divide-y divide-border" data-markets={marketplaces.length}>
          {marketplaces.map((one) => (
            <li key={one.id} className="flex min-w-0 flex-col gap-2 py-3" data-market={one.name}>
              <div className="flex min-w-0 items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="text-label font-semibold wrap-anywhere"><bdi>{one.name}</bdi></p>
                  <p className="text-label-sm text-secondary wrap-anywhere" dir="ltr">{shortPlace(one.address)}</p>
                  {one.standing !== 'forbidden' && (
                    <p className="text-label-sm text-secondary" data-market-state={one.state}>
                      {one.state === 'reading'
                        ? t('web.settings.plugins.market.reading', { count: one.plugins, number: formatNumber(one.plugins) })
                        : (
                            <>
                              <button type="button" className={LINK} onClick={() => onShow(one)} data-market-show="">{t('web.settings.plugins.market.plugins', { count: one.plugins, number: formatNumber(one.plugins) })}</button>
                              {one.news > 0 && ` · ${t('web.settings.plugins.market.news', { count: one.news, number: formatNumber(one.news) })}`}
                              {one.readAt && ` · ${t('web.settings.plugins.market.readAt', { when: formatRelative(one.readAt) })}`}
                            </>
                          )}
                    </p>
                  )}
                </div>
                <StandingPill standing={one.standing} />
              </div>
              {one.problem && <PlaceProblem problem={one.problem} />}
              {one.leftOut.length > 0 && (
                <details className="min-w-0 text-label-sm" data-market-left-out={one.leftOut.length}>
                  <summary className="w-fit cursor-pointer rounded text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.settings.plugins.market.leftOut', { count: one.leftOut.length, number: formatNumber(one.leftOut.length) })}</summary>
                  <ul className="flex flex-col gap-1.5 pt-1.5">{one.leftOut.map(({ name, words }, i) => <li key={i} className="flex min-w-0 flex-col wrap-anywhere"><span className="font-medium"><bdi>{name}</bdi></span><span className="text-secondary">{words}</span></li>)}</ul>
                </details>
              )}
              {problem?.id === one.id && <ProblemNotice problem={problem.what} inline />}
              <div className="flex flex-wrap gap-2">
                {(one.standing !== 'allowed' || one.news > 0) && <SecondaryButton className={ROW_BUTTON} disabled={one.state === 'reading' && one.standing === null} onClick={() => { setSaid(''); setAsk({ kind: 'allowed', one }) }} aria-label={t('web.settings.plugins.market.allowNamed', { name: one.name })} data-market-allow="">{t('web.settings.plugins.market.allow')}</SecondaryButton>}
                {one.standing !== 'forbidden' && <SecondaryButton className={ROW_BUTTON} onClick={() => { setSaid(''); setAsk({ kind: 'forbidden', one }) }} aria-label={t('web.settings.plugins.market.forbidNamed', { name: one.name })} data-market-forbid="">{t('web.settings.plugins.standing.forbid')}</SecondaryButton>}
                {one.standing !== 'forbidden' && <SecondaryButton className={ROW_BUTTON} disabled={busy !== null || one.state === 'reading'} onClick={() => void look(one)} aria-label={t('web.settings.plugins.market.lookNamed', { name: one.name })} data-market-look="">{t('web.settings.plugins.look')}</SecondaryButton>}
                <SecondaryButton className={ROW_BUTTON} onClick={() => { setSaid(''); setAsk({ kind: 'remove', one }) }} aria-label={t('web.settings.plugins.market.removeNamed', { name: one.name })} data-market-remove="">{t('web.settings.plugins.market.remove')}</SecondaryButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      <SecondaryButton className="self-start max-sm:min-h-11 pointer-coarse:min-h-11" onClick={() => { setSaid(''); onAdd() }} data-market-add="">{t('web.settings.plugins.market.add')}</SecondaryButton>

      {asked && (
        <ConfirmDialog
          key={`${asked.kind}:${asked.one.id}`}
          name={`market-${asked.kind}`}
          danger={asked.kind !== 'allowed'}
          title={<span className="wrap-anywhere">{t(TITLES[asked.kind].title, { name: asked.one.name })}</span>}
          description={<p>{t(TITLES[asked.kind].text, { count: asked.one.plugins, number: formatNumber(asked.one.plugins) })}</p>}
          confirmLabel={t(TITLES[asked.kind].press)}
          busyLabel={t('web.settings.network.saving')}
          describe={describe}
          onClose={() => setAsk(null)}
          onConfirm={async () => {
            const { kind, one } = asked
            const params = { orgId, marketplaceId: one.id }
            if (kind === 'remove') {
              await platform.call('orgPlugins.removeMarketplace', { params, query: { expectedVersion: one.revision } })
              here.onMarketplaceGone(one.id)
            } else here.onMarketplace(await platform.call('orgPlugins.updateMarketplace', { params, body: { standing: kind, expectedVersion: one.revision } }))
            here.refresh()
            setAsk(null)
            setSaid(t(TITLES[kind].said, { name: one.name }))
          }}
        />
      )}
    </SettingsCard>
  )
}

const TITLES: Readonly<Record<Ask['kind'], { title: string; text: string; press: string; said: string }>> = {
  allowed: { title: 'web.settings.plugins.market.allowTitle', text: 'web.settings.plugins.market.allowText', press: 'web.settings.plugins.market.allow', said: 'web.settings.plugins.market.allowed' },
  forbidden: { title: 'web.settings.plugins.market.forbidTitle', text: 'web.settings.plugins.market.forbidText', press: 'web.settings.plugins.standing.forbid', said: 'web.settings.plugins.market.forbidden' },
  remove: { title: 'web.settings.plugins.market.removeTitle', text: 'web.settings.plugins.market.removeText', press: 'web.settings.plugins.market.remove', said: 'web.settings.plugins.market.removed' },
}
