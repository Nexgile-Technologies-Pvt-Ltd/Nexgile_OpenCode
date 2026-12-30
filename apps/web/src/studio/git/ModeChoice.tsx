/** How versions get into Git (STU-11): at once, or with a pull request. `isProtected`: the host takes changes of this branch from pull requests only. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioGitMode } from '@nexgile/platform-client'
import { SaidHere } from '../changes/parts'

const MODES = [['branch', 'studio.git.form.modeBranch', 'studio.git.form.modeBranchHint'], ['pull_request', 'studio.git.form.modeRequest', 'studio.git.form.modeRequestHint']] as const

export function ModeChoice({ mode, branch, isProtected = false, disabled, onChoose }: { mode: StudioGitMode; branch?: string | null; isProtected?: boolean; disabled: boolean; onChoose(mode: StudioGitMode): void }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('studio.git.form.mode')}</legend>
      {MODES.map(([value, label, hint]) => (
        <label key={value} className="flex min-w-0 items-start gap-2 text-label-sm">
          <input type="radio" name={name} className="mt-0.5 shrink-0" checked={mode === value} onChange={() => onChoose(value)} data-git-mode={value} />
          <span className="min-w-0">{t(label)}<span className="block text-secondary">{t(hint)}</span></span>
        </label>
      ))}
      <SaidHere>{isProtected && mode === 'branch' && <p className="text-label-sm wrap-anywhere" data-protected-branch="">{t('studio.git.form.protected', { branch })}</p>}</SaidHere>
    </fieldset>
  )
}
