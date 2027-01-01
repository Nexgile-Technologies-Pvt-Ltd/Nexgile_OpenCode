/**
 * Names the key (CTL-9): in which cloud, what to enter there, and the names that the cloud gave. The steps fill in by themselves with what is typed below them.
 * What was typed stays, for every cloud, whatever the platform answers.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type CustomerKeyPage, type CustomerKeySettings, KEY_CLOUDS, type KeyCloud } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import type { SettingsProblem } from '../../settings-errors'
import { KeySteps } from './KeySteps'
import { KEY_CLOUD_NAMES, KEY_FIELDS, type KeyForm, keyFaults, keyFormOf, settingsTyped } from './model'
import { isKeyChanged, keyFaultsSaid, keyProblem } from './problems'

const SELECT = 'h-10 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11 pointer-coarse:h-11'

export interface NameKeyDialogProps {
  orgId: string
  page: CustomerKeyPage
  onSaved(page: CustomerKeyPage): void
  /** Somebody else changed it: the card reads it again, and this dialog keeps what was typed. */
  onStale(): void
  onClose(): void
}

export function NameKeyDialog({ orgId, page, onSaved, onStale, onClose }: NameKeyDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<KeyForm>(() => keyFormOf(page.key?.settings ?? null))
  const [isTold, setTold] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const faults = useMemo(() => keyFaults(form, t), [form, t])
  const shown = isTold ? { ...said, ...faults } : said
  const isUsed = page.key !== null && page.key.state !== 'named'
  const change = (next: KeyForm) => {
    setProblem(null)
    setSaid({})
    setForm(next)
  }

  async function submit() {
    if (isBusy) return
    setTold(true)
    if (Object.keys(faults).length > 0) return
    setBusy(true)
    setProblem(null)
    setSaid({})
    try {
      onSaved(await platform.call('customerKey.set', { params: { orgId }, body: { settings: settingsTyped(form) as unknown as CustomerKeySettings, version: page.key?.version ?? null } }))
    } catch (error) {
      if (isKeyChanged(error)) onStale()
      const named = keyFaultsSaid(error, t)
      setSaid(named)
      if (Object.keys(named).length === 0) setProblem(keyProblem(error))
      setBusy(false)
    }
  }

  const values = form.values[form.cloud]
  return (
    <SettingsDialog
      name="own-key"
      wide="lg"
      scrollBody
      busy={isBusy}
      title={t(isUsed ? 'web.settings.ownKey.name.titleAnother' : 'web.settings.ownKey.name.title')}
      description={<p>{t(isUsed ? 'web.settings.ownKey.name.textAnother' : 'web.settings.ownKey.name.text')}</p>}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} data-key-save="">{t(isBusy ? 'web.settings.network.saving' : isUsed ? 'web.settings.ownKey.name.saveAnother' : 'web.settings.ownKey.name.save')}</PrimaryButton>
        </>
      }
    >
      {!page.isPublic && <Notice tone="info">{t('web.settings.ownKey.wrong.notPublic')}</Notice>}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-cloud`} className="text-label-sm font-medium">{t('web.settings.ownKey.name.cloud')}</label>
        <select id={`${id}-cloud`} value={form.cloud} disabled={isBusy} onChange={(event) => change({ ...form, cloud: event.target.value as KeyCloud })} className={SELECT} data-key-cloud="">
          {KEY_CLOUDS.map((cloud) => <option key={cloud} value={cloud}>{t(KEY_CLOUD_NAMES[cloud])}</option>)}
        </select>
      </div>
      <section aria-labelledby={`${id}-steps`} className="flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-steps`} className="text-label font-semibold">{t('web.settings.ownKey.steps.title', { cloud: t(KEY_CLOUD_NAMES[form.cloud]) })}</h3>
        <KeySteps cloud={form.cloud} values={Object.fromEntries(Object.entries(values).map(([field, value]) => [field, value.trim()]))} page={page} />
      </section>
      <fieldset className="flex min-w-0 flex-col gap-4 rounded-md border border-border p-4" disabled={isBusy}>
        <legend className="px-1 text-label-sm font-medium">{t('web.settings.ownKey.name.names')}</legend>
        {KEY_FIELDS[form.cloud].map(({ field, label, example }) => (
          <TextField
            key={`${form.cloud}-${field}`} id={`${id}-${field}`} label={t(label)} placeholder={example} disabled={isBusy} dir="ltr" className="w-full font-mono" autoComplete="off" spellCheck={false} autoCapitalize="none"
            data-key-value={field} error={shown[field] ?? null} value={values[field] ?? ''}
            onChange={(event) => change({ ...form, values: { ...form.values, [form.cloud]: { ...values, [field]: event.target.value } } })}
          />
        ))}
      </fieldset>
      <ProblemNotice problem={problem} inline />
    </SettingsDialog>
  )
}
