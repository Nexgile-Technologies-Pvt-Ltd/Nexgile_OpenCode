/**
 * `/o/<slug>/settings/published-pages` (SHW-3, docs/cloud/published-creations.md): for owners and admins, whom people may publish creations for, how long
 * a page stays at most, and whether one may ask a model in the name of who published it. The pages themselves are listed on `/o/<slug>/agents/published`.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldCheck } from 'lucide-react'
import type { PublicationReach, PublicationRules, PublicationRulesResponse } from '@nexgile/platform-client'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsGuide } from '../components/SettingsGuide'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { useLoaded } from '../components/use-loaded'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { daysFor, isSameRules, isStricter, REACH_KEYS, reachesFor, rulesWithTheirs } from './published-pages-model'

const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm sm:max-w-80 max-sm:h-11'

export default function PublishedPagesPage() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { state, reload, set } = useLoaded<PublicationRulesResponse>(`publication-rules:${org.orgId}`, () => platform.call('publications.rules', { params: { orgId: org.orgId } }))
  const [said, setSaid] = useState<string | null>(null)
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.settings.publishedPages.title')}>{t('web.settings.publishedPages.description')} <SettingsGuide guide="show-others" section="put-a-page-online" /></SettingsPageHeading>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && (
        <RulesForm key={state.data.revision} orgId={org.orgId} orgName={org.name} isPersonal={org.personal} saved={state.data} said={said} onEdited={() => setSaid(null)} onSaved={(data) => { set(data); setSaid(t('web.settings.publishedPages.saved')) }} />
      )}
    </SettingsColumn>
  )
}

interface RulesFormProps {
  orgId: string
  orgName: string
  isPersonal: boolean
  saved: PublicationRulesResponse
  said: string | null
  onEdited(): void
  onSaved(data: PublicationRulesResponse): void
}

function RulesForm({ orgId, orgName, isPersonal, saved, said, onEdited, onSaved }: RulesFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [rules, setRules] = useState<PublicationRules>(saved.rules)
  const [isBusy, setBusy] = useState(false)
  const [isAsked, setAsked] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  /** What is saved: when somebody else saved others meanwhile, theirs. */
  const [base, setBase] = useState(saved)
  const isChanged = !isSameRules(rules, base.rules)

  const save = async () => {
    try {
      onSaved(await platform.call('publications.saveRules', { params: { orgId }, body: { ...rules, revision: base.revision } }))
    } catch (error) {
      if ((error as { details?: { reason?: unknown } } | null)?.details?.reason !== 'changed_meanwhile') throw error
      const theirs = await platform.call('publications.rules', { params: { orgId } })
      const both = rulesWithTheirs(base.rules, rules, theirs.rules)
      // They chose the same
      if (isSameRules(both, theirs.rules)) return onSaved(theirs)
      setRules(both)
      setBase(theirs)
      setAsked(false)
      setProblem({ key: 'web.settings.publishedPages.changedMeanwhile' })
    }
  }
  const submit = async () => {
    if (isBusy || !isChanged) return
    // Pages that are out open to fewer people with it, at once
    if (isStricter(base.rules, rules)) return setAsked(true)
    setBusy(true)
    setProblem(null)
    try {
      await save()
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  const change = (part: Partial<PublicationRules>) => {
    onEdited()
    setProblem(null)
    setRules((was) => ({ ...was, ...part }))
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void submit() }} data-publication-rules={saved.revision}>
      <SettingsCard id="settings-publication-rules" icon={ShieldCheck} title={t('web.settings.publishedPages.rules')} subtitle={t('web.settings.publishedPages.rulesHint')}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-reach`} className="text-label-sm font-medium">{t('web.settings.publishedPages.reachLabel')}</label>
          <select id={`${id}-reach`} value={rules.reach} disabled={isBusy} onChange={(event) => change({ reach: event.target.value as PublicationReach })} className={SELECT} data-publication-rule="reach">
            {reachesFor(isPersonal, rules.reach).map((one) => <option key={one} value={one}>{t(REACH_KEYS[one], { org: orgName })}</option>)}
          </select>
        </div>
        {rules.reach === 'link' && <Notice tone="info">{t('web.settings.publishedPages.linkHint')}</Notice>}
        {base.heldBack > 0 && <Notice tone="info">{t('web.settings.publishedPages.heldBack', { count: base.heldBack })}</Notice>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-days`} className="text-label-sm font-medium">{t('web.settings.publishedPages.days')}</label>
          <select id={`${id}-days`} value={rules.days} disabled={isBusy} onChange={(event) => change({ days: Number(event.target.value) })} className={SELECT} data-publication-rule="days">
            {daysFor(rules.days).map((days) => <option key={days} value={days}>{t('cloud.share.daysLong', { count: days })}</option>)}
          </select>
        </div>
        <label className="flex cursor-pointer items-start gap-3 text-label-sm">
          <SettingsSwitch checked={rules.asksModel} disabled={isBusy} onChange={(event) => change({ asksModel: event.target.checked })} aria-describedby={`${id}-model`} data-publication-rule="model" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{t('web.settings.publishedPages.model')}</span>
            <span id={`${id}-model`} className="text-secondary">{t('web.settings.publishedPages.modelHint')}</span>
          </span>
        </label>
        <ProblemNotice problem={problem} />
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" disabled={isBusy || !isChanged}>{t('web.settings.publishedPages.save')}</PrimaryButton>
          <span role="status" data-press-result="" data-publication-rules-said className="text-label-sm text-secondary">{said ?? ''}</span>
        </div>
      </SettingsCard>
      {isAsked && (
        <ConfirmDialog
          name="publication-rules"
          title={t('web.settings.publishedPages.strictTitle')}
          description={<p>{t('web.settings.publishedPages.strictText')}</p>}
          confirmLabel={t('web.settings.publishedPages.save')}
          busyLabel={t('web.settings.publishedPages.saving')}
          onClose={() => setAsked(false)}
          onConfirm={save}
        />
      )}
    </form>
  )
}
