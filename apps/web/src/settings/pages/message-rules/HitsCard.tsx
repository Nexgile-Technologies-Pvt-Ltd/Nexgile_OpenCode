/** The record of what the rules found (CTL-13): which rule, how much, what came of it, where, in whose work and when. The words themselves only where the page says that some are kept. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollText, X } from 'lucide-react'
import { type MessageOutcome, type MessagePlace, MESSAGE_RULE_LIMITS, type MessageRuleHit } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { shortName } from '../../../shell/display'
import { platform } from '../../../shell/platform'
import { ListSearch } from '../../components/SettingsList'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { usePagedList, useSaidBeside } from '../../components/use-paged-list'
import { usePeriodicRefresh } from '../../components/use-periodic-refresh'
import { useSettled } from '../../components/use-settled'
import { formatShortDateTime } from '../../format'
import { foundWords } from './model'

const SEARCH_MS = 300
/** Whoever writes a rule looks here for what it finds. */
const REFRESH_MS = 30_000
const DAYS = [1, 7, 30, MESSAGE_RULE_LIMITS.hitDays] as const

const OUTCOME_KEYS: Record<MessageOutcome, string> = {
  noted: 'web.settings.messages.outcome.noted',
  hidden: 'web.settings.messages.outcome.hidden',
  let_through: 'web.settings.messages.outcome.letThrough',
  hidden_asked: 'web.settings.messages.outcome.hiddenAsked',
  refused: 'web.settings.messages.outcome.refused',
}
const PLACE_KEYS: Record<MessagePlace, string> = {
  message: 'web.settings.messages.place.message',
  attachment: 'web.settings.messages.place.attachment',
  file: 'web.settings.messages.place.file',
  command: 'web.settings.messages.place.command',
  source: 'web.settings.messages.place.source',
  quick_chat: 'web.settings.messages.place.quickChat',
  platform: 'web.settings.messages.place.platform',
  other: 'web.settings.messages.place.other',
}

type Page = { items: MessageRuleHit[]; nextCursor: string | null; total: number }

/** `rule`: only what this one found, chosen in the table of the rules. `rulesAre`: another one for each change of the rules. */
export function HitsCard({ orgId, rule, onAllRules, rulesAre }: { orgId: string; rule: { id: string; name: string } | null; onAllRules(): void; rulesAre: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [days, setDays] = useState<number>(7)
  const [text, setText] = useState('')
  const q = useSettled(text.trim(), SEARCH_MS)
  const [found, paged] = usePagedList<MessageRuleHit, Page>(`message-rule-hits:${orgId}:${rule?.id ?? ''}:${days}:${q}`, (cursor) =>
    platform.call('messageRules.hits', { params: { orgId }, query: { days, ...(rule && { ruleId: rule.id }), ...(q && { q: q.slice(0, 200) }), ...(cursor && { cursor }) } }), { quiet: true, keyOf: (one) => one.id })
  usePeriodicRefresh(() => void paged.refresh(), REFRESH_MS)
  // a rule that has another name now is written with it
  const seen = useRef(rulesAre)
  useEffect(() => {
    if (seen.current === rulesAre) return
    seen.current = rulesAre
    void paged.refresh()
  }, [rulesAre, paged])
  const total = useSaidBeside(found)?.total ?? null

  const columns = useMemo<SettingsColumn<MessageRuleHit>[]>(() => [
    {
      key: 'rule',
      header: t('web.settings.messages.record.rule'),
      className: 'align-top max-sm:w-[42%] max-[16rem]:w-full',
      cell: (one) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <bdi className="font-medium wrap-anywhere">{one.rule.name}</bdi>
          <span className="text-secondary">{t('web.settings.messages.try.times', { what: foundWords(one.kind, t), number: formatNumber(one.count), count: one.count })}</span>
          {one.excerpt && <q dir="auto" className="wrap-anywhere" data-hit-excerpt="">{one.excerpt}</q>}
          <span className="@lg:hidden">{t(OUTCOME_KEYS[one.outcome])}</span>
        </span>
      ),
    },
    { key: 'outcome', header: t('web.settings.messages.record.outcome'), className: 'align-top', wideOnly: 'small-table', cell: (one) => <span data-hit-outcome={one.outcome}>{t(OUTCOME_KEYS[one.outcome])}</span> },
    {
      key: 'where',
      header: t('web.settings.messages.record.where'),
      className: 'align-top',
      cell: (one) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>{t(PLACE_KEYS[one.place])}</span>
          {one.workspace && <bdi className="text-secondary wrap-anywhere">{shortName(one.workspace.name, 60)}</bdi>}
        </span>
      ),
    },
    {
      key: 'who',
      header: t('web.settings.messages.record.who'),
      className: 'align-top',
      cell: (one) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          {one.person ? <bdi className="wrap-anywhere">{shortName(one.person.name, 60)}</bdi> : <span className="text-secondary">{t('web.settings.messages.record.nobody')}</span>}
          <time dateTime={one.at} className="text-secondary">{formatShortDateTime(one.at, locale)}</time>
        </span>
      ),
    },
  ], [locale, t])

  return (
    <SettingsCard
      id="settings-messages-record" icon={ScrollText} title={t('web.settings.messages.record.title')} subtitle={t('web.settings.messages.record.hint', { count: MESSAGE_RULE_LIMITS.hitDays, number: formatNumber(MESSAGE_RULE_LIMITS.hitDays) })}
      toolbar={(
        <label className="flex items-center gap-2 text-label-sm">
          <span className="sr-only">{t('web.settings.messages.record.daysLabel')}</span>
          <select value={days} onChange={(event) => setDays(Number(event.target.value))} className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm max-sm:h-11 pointer-coarse:h-11" data-hits-days="">
            {DAYS.map((one) => <option key={one} value={one}>{t('web.settings.messages.record.days', { count: one, number: formatNumber(one) })}</option>)}
          </select>
        </label>
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <ListSearch label={t('web.settings.messages.record.search')} value={text} onChange={setText} />
        {rule && (
          <SecondaryButton className="gap-1.5 max-sm:min-h-11 pointer-coarse:min-h-11" onClick={onAllRules} aria-label={t('web.settings.messages.record.allRules', { name: rule.name })} data-hits-rule={rule.name}>
            <bdi className="min-w-0 wrap-anywhere">{shortName(rule.name, 40)}</bdi><X aria-hidden="true" className="size-3.5 shrink-0" />
          </SecondaryButton>
        )}
        <span role="status" className="text-label-sm text-secondary" data-hits-total={total ?? undefined}>{total === null ? '' : t('web.settings.messages.record.count', { count: total, number: formatNumber(total) })}</span>
      </div>
      <SettingsTable
        name="message-rule-hits"
        className="@container"
        caption={t('web.settings.messages.record.title')}
        columns={columns}
        snapshot={found}
        rowKey={(one: MessageRuleHit) => one.id}
        rowLabel={(one) => [one.rule.name, t(OUTCOME_KEYS[one.outcome]), one.person?.name].filter(Boolean).join(', ')}
        emptyText={t(q || rule ? 'web.settings.table.noMatch' : 'web.settings.messages.record.none')}
        onLoadMore={() => void paged.loadMore()}
        onRetry={() => void (found.status === 'error' ? paged.load() : paged.loadMore())}
      />
    </SettingsCard>
  )
}
