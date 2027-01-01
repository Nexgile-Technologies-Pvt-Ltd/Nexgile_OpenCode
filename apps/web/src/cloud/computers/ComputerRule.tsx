/** How far the people of an organisation may let their chats go on their own computers, for its administrators (CLI-7). A narrower rule holds at once, so it is asked first. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMPUTER_REACHES, type ComputerReach } from '@nexgile/platform-client'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { useLoaded } from '../../settings/components/use-loaded'
import type { SettingsProblem } from '../../settings/settings-errors'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { CARD, FIELD, LABEL } from '../looks'
import type { VisitClient } from '../published/visit'
import { computersProblem, isNarrower, REACH_KEYS } from './computers-model'

export function ComputerRule({ client }: { client: VisitClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const { state, reload, set } = useLoaded(`computer-rules:${orgId}`, () => client.call('computers.rules', { params: { orgId } }))
  const [asked, setAsked] = useState<ComputerReach | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  if (state.status === 'error') return <LoadFailed error={state.error} onRetry={reload} />
  const now = state.status === 'ready' ? state.data : null
  const save = async (reach: ComputerReach) => {
    if (!now) return
    setSaid('')
    setProblem(null)
    try {
      set(await client.call('computers.saveRules', { params: { orgId }, body: { reach, revision: now.revision } }))
      setAsked(null)
      setSaid(t('cloud.computers.rule.saved'))
    } catch (error) {
      if (reasonOf(error) !== 'changed') throw error
      setAsked(null)
      setProblem(computersProblem(error))
      reload()
    }
  }
  const choose = async (reach: ComputerReach) => {
    if (!now || isBusy || reach === now.rules.reach) return
    // nobody shares anything: there is nothing that it takes away
    if (now.sharing > 0 && isNarrower(now.rules.reach, reach)) return setAsked(reach)
    setBusy(true)
    try {
      await save(reach)
    } catch (error) {
      setProblem(computersProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-labelledby={`${id}-label`} className={`${CARD} flex flex-col gap-2 p-4`} data-computer-rule={now?.rules.reach ?? ''}>
      <label id={`${id}-label`} htmlFor={id} className={LABEL}>{t('cloud.computers.rule.label')}</label>
      <select
        id={id} value={now?.rules.reach ?? 'off'} disabled={!now || isBusy} aria-describedby={`${id}-hint`} onChange={(event) => void choose(event.target.value as ComputerReach)}
        className={`${FIELD} h-9 w-full sm:max-w-96 max-sm:h-11`}
      >
        {COMPUTER_REACHES.map((one) => <option key={one} value={one}>{t(REACH_KEYS[one])}</option>)}
      </select>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('cloud.computers.rule.hint')}</p>
      {now && now.sharing > 0 && <p className="text-label-sm text-secondary" data-computers-sharing={now.sharing}>{t('cloud.computers.rule.sharing', { count: now.sharing })}</p>}
      <ProblemNotice problem={problem} />
      <span role="status" data-press-result="" className="text-label-sm text-secondary empty:hidden">{said}</span>
      {asked && (
        <ConfirmDialog
          name="computer-rule" title={t('cloud.computers.rule.narrowTitle')} description={<p>{t(asked === 'off' ? 'cloud.computers.rule.narrowOff' : 'cloud.computers.rule.narrowLess')}</p>}
          confirmLabel={t('cloud.computers.rule.save')} busyLabel={t('cloud.computers.rule.saving')} onClose={() => setAsked(null)} onConfirm={() => save(asked)} describe={computersProblem}
        />
      )}
    </section>
  )
}
