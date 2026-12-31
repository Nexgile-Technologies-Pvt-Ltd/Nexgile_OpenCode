/** What an organisation says about its findings (SCN-1): who accepts one, and from when on owners and admins get a message. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_TELL_FROM, FINDING_SOURCE_LIMITS, type CodeFindingSettings } from '@nexgile/platform-client'
import { formatNumber, typedNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { FIELD, Refused } from './parts'
import { securityProblem } from './problems'
import { Labelled, saidOf } from '../Labelled'
import { useStep } from '../use-step'
import { useAnswer } from '../use-answer'
import type { SecurityClient } from './use-findings'
import { severityWord } from './words'

export function FindingSettings({ client, orgId, isPersonal, onClose, onSaved }: { client: SecurityClient; orgId: string; isPersonal: boolean; onClose(): void; onSaved(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { value: kept, error: notRead, again } = useAnswer(orgId, (signal) => client.call('security.settings.get', { params: { orgId } }, { signal }))
  const [typed, setTyped] = useState<Partial<Pick<CodeFindingSettings, 'acceptNeedsAdmin' | 'tellFrom'>> & { atOnce?: string }>({})
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run } = useStep()
  const isLocked = busy || kept === null
  const { acceptNeedsAdmin, tellFrom, atOnce } = { acceptNeedsAdmin: false, tellFrom: 'high' as const, ...kept, atOnce: String(kept?.repairsAtOnce ?? ''), ...typed }
  const repairsAtOnce = Number(typedNumber(atOnce))
  const isWrong = !Number.isSafeInteger(repairsAtOnce) || repairsAtOnce < 1 || repairsAtOnce > FINDING_SOURCE_LIMITS.repairsAtOnce
  const problem = isPressed && isWrong ? t('web.security.settings.atOnceWrong', { max: formatNumber(FINDING_SOURCE_LIMITS.repairsAtOnce) }) : null
  return (
    <SettingsDialog
      name="finding-settings" wide busy={busy} title={t('web.security.settings.title')} onClose={onClose}
      onSubmit={() => {
        setPressed(true)
        if (!kept || isWrong) return
        run(async () => {
          try {
            await client.call('security.settings.set', { params: { orgId }, body: { acceptNeedsAdmin, tellFrom, repairsAtOnce, version: kept.version } })
          } catch (error) {
            // what somebody else said meanwhile is read, and what was chosen here stays chosen
            if (securityProblem(error).isOld) again()
            throw error
          }
          onSaved()
          onClose()
        })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={isLocked} data-save="">{t('web.security.say.save')}</PrimaryButton></>}
    >
      <KeptInCode page="security" kinds={['security']} />
      {!isPersonal && <label className="flex cursor-pointer items-start justify-between gap-4 text-label">
        <span className="min-w-0">{t('web.security.settings.acceptNeedsAdmin')}<span className="block text-label-sm text-secondary">{t('web.security.settings.acceptNeedsAdminHint')}</span></span>
        <SettingsSwitch checked={acceptNeedsAdmin} disabled={isLocked} onChange={({ target }) => setTyped({ ...typed, acceptNeedsAdmin: target.checked })} data-accept-needs-admin="" />
      </label>}
      <Labelled id={`${id}-tell`} label={t('web.security.settings.tellFrom')} hint={t('web.security.settings.tellFromHint')}>
        <select id={`${id}-tell`} aria-describedby={`${id}-tell-hint`} value={tellFrom} disabled={isLocked} onChange={({ target }) => setTyped({ ...typed, tellFrom: target.value as CodeFindingSettings['tellFrom'] })} className={`${FIELD} h-9 w-full`} data-tell-from="">
          {CODE_FINDING_TELL_FROM.map((one) => <option key={one} value={one}>{one === 'nothing' ? t('web.security.settings.nothing') : one === 'low' ? t('web.security.settings.everything') : one === 'critical' ? severityWord(t, one) : t('web.security.settings.from', { severity: severityWord(t, one) })}</option>)}
        </select>
      </Labelled>
      <Labelled id={`${id}-at-once`} label={t('web.security.settings.atOnce')} hint={t('web.security.settings.atOnceHint')} problem={problem}>
        <input {...saidOf(`${id}-at-once`, true, problem)} type="text" inputMode="numeric" autoComplete="off" maxLength={3} value={atOnce} disabled={isLocked} onChange={({ target }) => setTyped({ ...typed, atOnce: target.value })} className={`${FIELD} h-9 w-full tabular-nums sm:w-32`} data-repairs-at-once="" />
      </Labelled>
      <Refused error={error ?? notRead} />
    </SettingsDialog>
  )
}
