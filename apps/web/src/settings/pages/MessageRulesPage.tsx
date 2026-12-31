/**
 * `/o/<slug>/settings/message-rules` (CTL-13, docs/cloud/message-rules.md): what is looked for in every text before a model gets it, what happens then, a place to
 * try it, and the record of what was found (`?rule=<id>`: by this one). For whoever may set rules (`rules.manage`).
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MessageRuleList } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { LoadFailed } from '../components/LoadFailed'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { ForAllCard } from './message-rules/ForAllCard'
import { HitsCard } from './message-rules/HitsCard'
import { RulesCard } from './message-rules/RulesCard'
import { TryCard } from './message-rules/TryCard'
import { RULE_ASKED, useMessageRules } from './message-rules/use-message-rules'

export default function MessageRulesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const rules = useMessageRules(org.orgId)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.messages.title')}>{t('web.settings.messages.description')}</SettingsPageHeading>
      {rules.state.status === 'loading' && <SettingsLoading />}
      {rules.state.status === 'error' && <LoadFailed error={rules.state.error} onRetry={rules.reload} name="message-rules" />}
      {rules.list && <Cards orgId={org.orgId} list={rules.list} rules={rules} />}
    </SettingsColumn>
  )
}

function Cards({ orgId, list, rules }: { orgId: string; list: MessageRuleList; rules: ReturnType<typeof useMessageRules> }) {
  const [asked] = useState(() => {
    const id = new URLSearchParams(window.location.search).get(RULE_ASKED)
    return list.items.find((rule) => rule.id === id) ?? null
  })
  const [only, setOnly] = useState<{ id: string; name: string } | null>(asked)
  const record = useRef<HTMLDivElement>(null)
  const showRecord = () => {
    record.current?.scrollIntoView({ block: 'nearest' })
    record.current?.focus({ preventScroll: true })
  }
  // Asked for once: whoever looks at all of them afterwards and reads the page again gets all of them
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has(RULE_ASKED)) return
    url.searchParams.delete(RULE_ASKED)
    window.history.replaceState(window.history.state, '', url)
    if (asked) showRecord()
  }, [asked])
  return (
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <RulesCard
          orgId={orgId} list={list} onRefresh={rules.refresh} onRule={rules.onRule}
          onShowHits={({ id, name }) => {
            setOnly({ id, name })
            showRecord()
          }}
          onGone={(ruleId) => {
            rules.onGone(ruleId)
            setOnly((only) => (only?.id === ruleId ? null : only))
          }}
        />
        <div ref={record} tabIndex={-1} className="min-w-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-accent" data-message-record="">
          <HitsCard orgId={orgId} rule={only} onAllRules={() => setOnly(null)} rulesAre={rules.rulesAre} />
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-6">
        <TryCard orgId={orgId} sets={list.sets} rulesAre={rules.rulesAre} />
        <ForAllCard orgId={orgId} forAll={list.forAll} onSaved={rules.onForAll} onStale={rules.refresh} />
      </div>
    </div>
  )
}
