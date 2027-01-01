/**
 * "AI in this organisation", the first section of `/o/<slug>/settings/ai`: some companies may not use AI at all, and say so here once
 * (`ai.use.put`, docs/cloud/organisation-ai.md, "An organisation that uses no AI"). Turning it off stops what runs, so it asks first;
 * turning it on brings back what was there. Every member reads it, owners and admins switch it.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import type { FlagKey } from '@nexgile/platform-client'
import { useCurrentOrg } from '../shell/OrgRoute'
import { flagsStore, followUntil } from '../shell/flags'
import { platform } from '../shell/platform'
import { OrgSwitchView, type OrgSwitchWords } from './OrgSwitchPanel'
import { ConfirmDialog } from './components/ConfirmDialog'
import { SettingsCard } from './components/SettingsCard'
import { settingsProblem, type SettingsProblem } from './settings-errors'

export const USES_AI_WORDS: OrgSwitchWords = {
  help: 'web.settings.ai.use.help',
  label: 'web.settings.ai.use.label',
  onReadOnly: 'web.settings.ai.use.onReadOnly',
  offReadOnly: 'web.settings.ai.use.offReadOnly',
  savedOn: 'web.settings.ai.use.savedOn',
  savedOff: 'web.settings.ai.use.savedOff',
}
const AI: FlagKey = 'cloud.ai'

export const followFlags = (orgId: string, usesAi: boolean, store: Pick<typeof flagsStore, 'load' | 'isOn'> = flagsStore, pause?: number): Promise<void> =>
  followUntil(orgId, () => store.isOn(orgId, AI) === usesAi, store, pause)

/** Whether the organisation uses AI; null until it is read (and where it cannot be read, the page is as it always was), and whether it is still asked. */
export function useUsesAi(orgId: string): [boolean | null, (usesAi: boolean) => void, boolean] {
  const [usesAi, setUsesAi] = useState<boolean | null>(null)
  const [isFailed, setFailed] = useState(false)
  useEffect(() => {
    let isCurrent = true
    platform.call('ai.policy.get', { params: { orgId } }).then(
      answer => { if (isCurrent) setUsesAi(answer.usesAi !== false) },
      () => { if (isCurrent) setFailed(true) },
    )
    return () => { isCurrent = false }
  }, [orgId])
  return [usesAi, setUsesAi, usesAi === null && !isFailed]
}

export function UsesAiPanel({ canEdit, usesAi, onChanged }: { canEdit: boolean; usesAi: boolean; onChanged(usesAi: boolean): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [isAsking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)

  async function write(next: boolean) {
    const answer = await platform.call('ai.use.put', { params: { orgId: org.orgId }, body: { usesAi: next } })
    const now = answer.usesAi !== false
    onChanged(now)
    setSaved(true)
    void followFlags(org.orgId, now)
  }
  function change(next: boolean) {
    setSaved(false)
    setProblem(null)
    if (!next) return setAsking(true)
    setBusy(true)
    void write(true).catch((error: unknown) => setProblem(settingsProblem(error))).finally(() => setBusy(false))
  }

  return (
    <SettingsCard icon={Bot} id="settings-ai-use" title={t('web.settings.ai.use.title')}>
      <OrgSwitchView name="uses-ai" words={USES_AI_WORDS} enabled={usesAi} canEdit={canEdit} busy={busy} saved={saved} problem={problem} onChange={change} />
      {isAsking && (
        <ConfirmDialog
          name="uses-ai-off"
          title={t('web.settings.ai.use.confirmTitle')}
          description={t('web.settings.ai.use.confirmText')}
          confirmLabel={t('web.settings.ai.use.confirm')}
          busyLabel={t('web.settings.ai.use.confirming')}
          danger
          onConfirm={async () => {
            await write(false)
            setAsking(false)
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </SettingsCard>
  )
}
