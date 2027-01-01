/** How far the people of an organisation may share a chat, for its administrators (SHW-4). A narrower rule ends what goes further, so it is asked first. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type SharedChatRule as Rule, SharedChatRule as RULES } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { useLoaded } from '../../settings/components/use-loaded'
import type { SettingsProblem } from '../../settings/settings-errors'
import { CARD, FIELD, LABEL } from '../looks'
import type { VisitClient } from '../published/visit'
import { RULE_KEYS, sharedProblem } from './shared-model'

const isNarrower = (now: Rule, next: Rule): boolean => RULES.options.indexOf(next) < RULES.options.indexOf(now)

export function SharedChatRule({ client }: { client: VisitClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const { state, reload, set } = useLoaded(`shared-chat-rules:${orgId}`, () => client.call('sharedChats.rules', { params: { orgId } }))
  const [asked, setAsked] = useState<Rule | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  const now = state.status === 'ready' ? state.data : null
  const save = async (most: Rule) => {
    if (!now) return
    setSaid('')
    setProblem(null)
    try {
      set(await client.call('sharedChats.saveRules', { params: { orgId }, body: { most, revision: now.revision } }))
      setAsked(null)
      setSaid(t('cloud.sharedChat.rule.saved'))
    } catch (error) {
      if (reasonOf(error) !== 'changed_meanwhile') throw error
      setAsked(null)
      setProblem({ key: 'cloud.sharedChat.problem.changed' })
      reload()
    }
  }
  const choose = async (most: Rule) => {
    if (!now || isBusy || most === now.most) return
    if (isNarrower(now.most, most)) return setAsked(most)
    setBusy(true)
    try {
      await save(most)
    } catch (error) {
      setProblem(sharedProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-labelledby={`${id}-label`} className={`${CARD} flex flex-col gap-2 p-4`} data-shared-chat-rule={now?.most ?? ''}>
      <label id={`${id}-label`} htmlFor={id} className={LABEL}>{t('cloud.sharedChat.rule.label')}</label>
      <select id={id} value={now?.most ?? 'write'} disabled={!now || isBusy} aria-describedby={`${id}-hint`} onChange={(event) => void choose(event.target.value as Rule)} className={`${FIELD} h-9 w-full sm:max-w-80 max-sm:h-11`}>
        {[...RULES.options].reverse().map((one) => <option key={one} value={one}>{t(RULE_KEYS[one])}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('cloud.sharedChat.rule.hint')}</p>
      <ProblemNotice problem={problem} />
      <span role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden">{said}</span>
      {asked && (
        <ConfirmDialog
          name="shared-chat-rule" title={t('cloud.sharedChat.rule.narrowTitle')} description={<p>{t(asked === 'nobody' ? 'cloud.sharedChat.rule.narrowNobody' : 'cloud.sharedChat.rule.narrowRead')}</p>}
          confirmLabel={t('cloud.sharedChat.rule.save')} busyLabel={t('cloud.sharedChat.rule.saving')} onClose={() => setAsked(null)} onConfirm={() => save(asked)} describe={sharedProblem}
        />
      )}
    </section>
  )
}
