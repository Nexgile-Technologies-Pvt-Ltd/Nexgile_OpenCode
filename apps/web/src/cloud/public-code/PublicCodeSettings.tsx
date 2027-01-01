/** What happens with new code that is like public code: for each kind of licence, while nobody can compare, and the projects that may be used (SCN-7). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LICENCE_KINDS, PUBLIC_CODE_ACTIONS, PUBLIC_CODE_LIMITS as L, type PublicCodeAction, type PublicCodeOverview, type PublicCodeRules, type PublicCodeSettings as Settings } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { useUnsentFields } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { SwitchLine } from '../SwitchLine'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { publicCodeProblem } from './problems'
import type { PublicCodeClient } from './use-public-code'
import { ACTION_KEYS, KIND_KEYS } from './words'

/** One name on a line, or with commas between them; the same one twice counts once. */
export const namesIn = (typed: string): string[] => [...new Map(typed.split(/[\n,]/).map((one) => one.trim()).filter(Boolean).map((one) => [one.toLowerCase(), one])).values()]
export const areNamesWrong = (names: readonly string[]): boolean => names.length > L.allowed || names.some((one) => /\s/.test(one) || one.length > L.allowedChars)

export function PublicCodeSettings({ client, orgId, settings, onClose, onSaved, onOld }: { client: Pick<PublicCodeClient, 'call'>; orgId: string; settings: Settings; onClose(): void; onSaved(overview: PublicCodeOverview): void; onOld(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<{ isOn?: boolean; waitsForCheck?: boolean; rules: Partial<PublicCodeRules> }>({ rules: {} })
  const { fields, type, forget } = useUnsentFields('publicCode.allowed', { allowed: settings.allowed.join('\n') })
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run, clear } = useStep()
  const now = { isOn: typed.isOn ?? settings.isOn, waitsForCheck: typed.waitsForCheck ?? settings.waitsForCheck, rules: { ...settings.rules, ...typed.rules } }
  const change = (next: Partial<typeof typed>) => { setTyped((last) => ({ ...last, ...next })); clear() }
  const allowed = namesIn(fields.allowed)
  const isWrong = areNamesWrong(allowed)
  const refusal = error === null ? null : publicCodeProblem(error)
  const problem = (isPressed && isWrong) || refusal?.field === 'allowed' ? t('web.publicCode.refused.allowed', { number: formatNumber(L.allowed) }) : null
  const save = () => {
    setPressed(true)
    if (isWrong) return
    run(async () => {
      try {
        const next = await client.call('publicCode.settings', { params: { orgId }, body: { ...now, allowed, version: settings.version } })
        forget()
        onSaved(next)
      } catch (error) {
        // what somebody else said meanwhile is read, and what was typed here stays
        if (publicCodeProblem(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="public-code-settings" wide="lg" scrollBody busy={busy} title={t('web.publicCode.settings.title')} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.publicCode.settings.save')}</PrimaryButton></>}
    >
      <KeptInCode page="security" kinds={['public-code']} />
      <SwitchLine name="on" label={t('web.publicCode.settings.on')} hint={t('web.publicCode.settings.onHint')} checked={now.isOn} disabled={busy} onChange={(isOn) => change({ isOn })} />
      <fieldset className="flex min-w-0 flex-col gap-3" disabled={busy}>
        <legend className="mb-2 text-label font-medium">{t('web.publicCode.settings.rules')}</legend>
        {LICENCE_KINDS.map((kind) => (
          <div key={kind} className="grid min-w-0 items-start gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <label htmlFor={`${id}-${kind}`} className="min-w-0 text-label">{t(KIND_KEYS[kind].name)}<span className="block text-label-sm text-secondary">{t(KIND_KEYS[kind].about)}</span></label>
            <select id={`${id}-${kind}`} value={now.rules[kind]} onChange={({ target }) => change({ rules: { ...typed.rules, [kind]: target.value as PublicCodeAction } })} className={`${FIELD} h-9 w-full`} data-rule-of={kind}>
              {PUBLIC_CODE_ACTIONS.map((action) => <option key={action} value={action}>{t(ACTION_KEYS[action])}</option>)}
            </select>
          </div>
        ))}
      </fieldset>
      <SwitchLine name="waits" label={t('web.publicCode.settings.waits')} hint={t('web.publicCode.settings.waitsHint')} checked={now.waitsForCheck} disabled={busy} onChange={(waitsForCheck) => change({ waitsForCheck })} />
      <Labelled id={`${id}-allowed`} label={t('web.publicCode.settings.allowed')} hint={t('web.publicCode.settings.allowedHint')} problem={problem}>
        <textarea {...saidOf(`${id}-allowed`, true, problem)} rows={4} dir="ltr" spellCheck={false} autoCapitalize="off" value={fields.allowed} readOnly={busy} onChange={({ target }) => { type('allowed', target.value); clear() }} className={`${FIELD} w-full py-1.5 font-mono`} data-allowed="" />
      </Labelled>
      {refusal?.field !== 'allowed' && <Refused error={error} />}
    </SettingsDialog>
  )
}
