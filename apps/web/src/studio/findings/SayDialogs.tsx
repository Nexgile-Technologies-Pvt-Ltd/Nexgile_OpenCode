/** What a person says about a finding when a word is not enough (EVA-7): since which version it is repaired, or why it does not matter. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_FINDING_LIMITS as L, type StudioAgentFinding, type StudioFindingSay } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Refused } from '../improve/parts'
import { improveProblem } from '../improve/words'
import { FIELD, Labelled, saidOf, Segments } from '../judges/parts'
import { useStep } from '../release/parts'
import { useUnsentText } from '../unsent'

export type Said = Omit<StudioFindingSay, 'version'>
interface SayProps {
  finding: StudioAgentFinding
  onClose(): void
  onSay(said: Said): Promise<void>
}
/** Versions that somebody can choose from, the newest first. */
const VERSIONS = 50

export function SayRepaired({ finding, newestVersion, onClose, onSay }: SayProps & { newestVersion: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [where, setWhere] = useState<'here' | 'elsewhere'>('here')
  const [version, setVersion] = useState(newestVersion)
  const [why, setWhy] = useUnsentText(`finding.repaired.${finding.id}`)
  const { busy, error, run } = useStep(undefined, improveProblem)
  const isBusy = busy !== null
  return (
    <SettingsDialog
      name="finding-repaired" wide busy={isBusy} title={t('studio.findings.repaired.title')} description={<p>{t('studio.findings.repaired.about')}</p>} onClose={onClose}
      onSubmit={() => void run('say', () => onSay({ state: 'repaired', ...(where === 'here' && { repairedIn: version }), ...(why.trim() !== '' && { why: why.trim() }) }).then(() => setWhy('')))}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} data-save-repaired="">{t('studio.findings.repaired.save')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-label-sm font-medium">{t('studio.findings.repaired.where')}</p>
        <Segments label={t('studio.findings.repaired.where')} name="repaired-where" value={where} disabled={isBusy} onChange={(next) => setWhere(next as typeof where)} options={[['here', t('studio.findings.repaired.here')], ['elsewhere', t('studio.findings.repaired.elsewhere')]]} />
      </div>
      {where === 'here' ? (
        <Labelled id={`${id}-version`} label={t('studio.findings.repaired.version')} hint={t('studio.findings.repaired.versionHint')}>
          <select id={`${id}-version`} aria-describedby={`${id}-version-hint`} value={version} disabled={isBusy} onChange={({ target }) => setVersion(Number(target.value))} className={`${FIELD} h-9 w-full`} data-repaired-in="">
            {Array.from({ length: Math.min(VERSIONS, newestVersion) }, (_, back) => newestVersion - back).map((one) => <option key={one} value={one}>{t('studio.improve.compared.before', { version: formatNumber(one) })}</option>)}
          </select>
        </Labelled>
      ) : <p className="text-label-sm text-secondary">{t('studio.findings.repaired.elsewhereHint')}</p>}
      <Labelled id={`${id}-why`} label={t('studio.findings.repaired.how')}>
        <textarea id={`${id}-why`} rows={2} dir="auto" maxLength={L.why} value={why} disabled={isBusy} onChange={({ target }) => setWhy(target.value)} className={`${FIELD} w-full py-1.5`} data-repaired-how="" />
      </Labelled>
      <Refused error={error} />
    </SettingsDialog>
  )
}

export function SayDismissed({ finding, onClose, onSay }: SayProps) {
  const { t } = useTranslation()
  const id = useId()
  const [why, setWhy] = useUnsentText(`finding.dismissed.${finding.id}`)
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep(undefined, improveProblem)
  const isBusy = busy !== null
  const problem = isTouched && why.trim() === '' ? t('studio.findings.dismissed.missing') : undefined
  return (
    <SettingsDialog
      name="finding-dismissed" wide busy={isBusy} title={t('studio.findings.dismissed.title')} description={<p>{t('studio.findings.dismissed.about')}</p>} onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (why.trim() !== '') void run('say', () => onSay({ state: 'dismissed', why: why.trim() }).then(() => setWhy('')))
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} data-save-dismissed="">{t('studio.findings.dismissed.save')}</PrimaryButton>
        </>
      }
    >
      <Labelled id={`${id}-why`} label={t('studio.findings.dismissed.why')} hint={t('studio.improve.no.whyHint')} problem={problem}>
        <textarea {...saidOf(`${id}-why`, 'x', problem)} rows={3} dir="auto" maxLength={L.why} value={why} disabled={isBusy} onChange={({ target }) => setWhy(target.value)} className={`${FIELD} w-full py-1.5`} data-dismissed-why="" />
      </Labelled>
      <Refused error={error} />
    </SettingsDialog>
  )
}
