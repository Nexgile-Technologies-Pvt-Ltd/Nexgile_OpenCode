/**
 * A dialog whose button is enabled only when the typed text matches (WEB-07 step 1): deleting the organisation (its
 * slug), removing a Git installation (the account login), deleting a secret (its name). `onConfirm` runs the action;
 * when it throws, the dialog stays open with the typed text and shows the problem (`settingsProblem`, or the page's
 * own `describe`), so the person can retry or correct it.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DangerButton, Notice, SecondaryButton } from '../../pages/page-parts'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { confirmMatches } from './confirm-by-typing'
import { SettingsDialog } from './SettingsDialog'

export interface ConfirmByTypingProps {
  title: ReactNode
  description: ReactNode
  /** The text to type. */
  expected: string
  /** The label before the expected text: "Type the URL name to confirm". */
  typeLabel: string
  confirmLabel: string
  busyLabel: string
  onConfirm(typed: string): Promise<void>
  onClose(): void
  /** The words for a failure (default `settingsProblem`). */
  describe?(error: unknown): SettingsProblem
  name?: string
}

export function ConfirmByTyping({ title, description, expected, typeLabel, confirmLabel, busyLabel, onConfirm, onClose, describe = settingsProblem, name }: ConfirmByTypingProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const ready = confirmMatches(typed, expected) && !busy

  async function submit() {
    if (!ready) return
    setBusy(true)
    setProblem(null)
    try {
      await onConfirm(typed)
    } catch (error) {
      const found = describe(error)
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name={name}
      title={title}
      description={description}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={!ready} aria-disabled={!ready}>{busy ? busyLabel : confirmLabel}</DangerButton>
        </>
      }
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-typed`} className="text-label-sm font-medium">
          {typeLabel} <span translate="no" className="inline-block max-w-full font-mono wrap-anywhere" data-confirm-expected="">{expected}</span>
        </label>
        <input
          id={`${id}-typed`}
          data-is-confirming=""
          value={typed}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          onChange={(event) => {
            setTyped(event.target.value)
            if (problem) setProblem(null)
          }}
          className="h-9 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
      </div>
      {problem && <Notice id={`${id}-problem`}>{t(problem.key, problem.values)}</Notice>}
    </SettingsDialog>
  )
}
