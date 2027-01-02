/**
 * "AI in this organisation", the first section of `/o/<slug>/settings/ai`: some companies may not use AI at all, and say so here once
 * (`ai.use.put`, docs/cloud/organisation-ai.md, "An organisation that uses no AI"). Turning it off stops what runs, so it asks first;
 * turning it on brings back what was there. Every member reads it, owners and admins switch it.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import type { FlagKey } from '@nexgile/platform-client'
import { useCurrentOrg } from '../shell/OrgRoute'
import { flagsStore, followUntil } from '../shell/flags'
import { platform } from '../shell/platform'
import { OrgSwitchView, type OrgSwitchWords } from './OrgSwitchPanel'
import { ConfirmDialog } from './components/ConfirmDialog'
import { LoadFailed } from './components/LoadFailed'
import { SettingsCard } from './components/SettingsCard'
import { useLoaded } from './components/use-loaded'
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

/** Whether the organisation uses AI. Where that cannot be read, the page is as it always was, and says it in place of the switch. */
export function useUsesAi(orgId: string): { usesAi: boolean | null; isAsked: boolean; error: unknown; again(): void; put(usesAi: boolean): void } {
  const { state, reload, set } = useLoaded(orgId, async () => (await platform.call('ai.policy.get', { params: { orgId } })).usesAi !== false)
  return { usesAi: state.status === 'ready' ? state.data : null, isAsked: state.status === 'loading', error: state.status === 'error' ? state.error : null, again: reload, put: set }
}

/** In place of the switch when it cannot be read: nobody should think that there is none. */
export function UsesAiNotRead({ error, onRetry }: { error: unknown; onRetry(): void }) {
  const { t } = useTranslation()
  return <SettingsCard icon={Bot} id="settings-ai-use" title={t('web.settings.ai.use.title')}><LoadFailed error={error} onRetry={onRetry} name="uses-ai" /></SettingsCard>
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
