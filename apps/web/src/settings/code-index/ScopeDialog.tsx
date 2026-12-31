/** WIS-1: whether every connected repository is in the index of the code, or only those that somebody adds. It says what goes with the change before it is made. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HostedCodeSettings } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ChoiceCards } from '../components/ChoiceCards'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import type { SettingsProblem } from '../settings-errors'

type Scope = HostedCodeSettings['scope']

export function ScopeDialog({ scope, describe, onSave, onClose }: { scope: Scope; describe(error: unknown): SettingsProblem; onSave(scope: Scope): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [next, setNext] = useState(scope)
  const [isBusy, setIsBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)

  async function save() {
    if (isBusy) return
    if (next === scope) return onClose()
    setIsBusy(true)
    setProblem(null)
    try {
      await onSave(next)
    } catch (error) {
      setProblem(describe(error))
      setIsBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="code-index-scope"
      title={<span id={`${id}-asks`}>{t('web.settings.git.codeIndex.scope.title')}</span>}
      busy={isBusy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={(
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy}>{t(isBusy ? 'web.settings.git.codeIndex.scope.saving' : 'web.settings.git.codeIndex.scope.save')}</PrimaryButton>
        </>
      )}
    >
      <ChoiceCards<Scope>
        name="code-index-scope"
        labelledBy={`${id}-asks`}
        value={next}
        disabled={isBusy}
        choices={[
          { value: 'all', name: t('web.settings.git.codeIndex.scope.all'), hint: t('web.settings.git.codeIndex.scope.allHint') },
          { value: 'picked', name: t('web.settings.git.codeIndex.scope.picked'), hint: t('web.settings.git.codeIndex.scope.pickedHint') },
        ]}
        onPick={setNext}
      />
      {scope === 'all' && next === 'picked' && <Notice tone="info"><span data-code-index-scope-warning="">{t('web.settings.git.codeIndex.scope.warning')}</span></Notice>}
      <ProblemNotice problem={problem} inline />
    </SettingsDialog>
  )
}
