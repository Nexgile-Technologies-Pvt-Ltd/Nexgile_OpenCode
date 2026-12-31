/**
 * `/o/<slug>/settings/message-rules` (CTL-13, docs/cloud/message-rules.md): what is looked for in every text before a model gets it, what happens then, a place to
 * try it, and the record of what was found. For whoever may set rules (`rules.manage`).
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MessageRule, MessageRuleList, MessageRuleMade } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { ForAllCard } from './message-rules/ForAllCard'
import { HitsCard } from './message-rules/HitsCard'
import { RulesCard } from './message-rules/RulesCard'
import { TryCard } from './message-rules/TryCard'

/** What somebody else changed, and the numbers of the week, show without a reload. */
const REFRESH_MS = 60_000

export default function MessageRulesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, refresh, set } = useLoaded<MessageRuleList>(`message-rules:${org.orgId}`, () => platform.call('messageRules.get', { params: { orgId: org.orgId } }))
  usePeriodicRefresh(refresh, REFRESH_MS)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.messages.title')}>{t('web.settings.messages.description')}</SettingsPageHeading>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="message-rules" />}
      {state.status === 'ready' && <Cards orgId={org.orgId} list={state.data} onList={set} onRefresh={refresh} />}
    </SettingsColumn>
  )
}

function Cards({ orgId, list, onList, onRefresh }: { orgId: string; list: MessageRuleList; onList(list: MessageRuleList): void; onRefresh(): void }) {
  const latest = useRef(list)
  latest.current = list
  const [only, setOnly] = useState<{ id: string; name: string } | null>(null)
  const record = useRef<HTMLDivElement>(null)
  /** `set` drops an answer that is still on its way: it may be older than what was saved. */
  const change = useCallback((next: (list: MessageRuleList) => MessageRuleList) => onList(next(latest.current)), [onList])
  const rulesAre = [list.forAll.version, ...list.items.map(({ id, version }) => `${id}:${version}`)].join()

  const showHits = ({ id, name }: MessageRule) => {
    setOnly({ id, name })
    record.current?.scrollIntoView({ block: 'nearest' })
    record.current?.focus({ preventScroll: true })
  }
  return (
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <RulesCard
          orgId={orgId} list={list} onRefresh={onRefresh} onShowHits={showHits}
          onRule={({ rule }: MessageRuleMade) => change((list) => ({ ...list, items: list.items.some(({ id }) => id === rule.id) ? list.items.map((one) => (one.id === rule.id ? rule : one)) : [...list.items, rule] }))}
          onGone={(ruleId) => {
            change((list) => ({ ...list, items: list.items.filter(({ id }) => id !== ruleId) }))
            setOnly((only) => (only?.id === ruleId ? null : only))
          }}
        />
        <div ref={record} tabIndex={-1} className="min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent" data-message-record="">
          <HitsCard orgId={orgId} rule={only} onAllRules={() => setOnly(null)} rulesAre={rulesAre} />
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <TryCard orgId={orgId} sets={list.sets} rulesAre={rulesAre} />
        <ForAllCard orgId={orgId} forAll={list.forAll} onSaved={(forAll) => change((list) => ({ ...list, forAll }))} onStale={onRefresh} />
      </div>
    </div>
  )
}
