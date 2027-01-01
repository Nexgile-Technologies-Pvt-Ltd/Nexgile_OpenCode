/**
 * A dialog that asks before an action (WEB-07: remove a member, revoke an invitation, leave, transfer ownership).
 * `onConfirm` runs the action; when it throws, the dialog stays open and shows the refusal (`settingsProblem`, or the
 * page's own `describe`), so the person can read why (for example `last_owner`) and cancel or retry. The button sends
 * one request: a second press while it runs does nothing.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { ProblemNotice } from './ProblemNotice'
import { SettingsDialog, type SettingsDialogProps } from './SettingsDialog'

export interface ConfirmDialogProps {
  title: ReactNode
  description: ReactNode
  confirmLabel: string
  busyLabel: string
  /** A destructive action: the button is red. */
  danger?: boolean
  onConfirm(): Promise<void>
  onClose(): void
  describe?(error: unknown): SettingsProblem
  children?: ReactNode
  name?: string
  wide?: SettingsDialogProps['wide']
  scrollBody?: boolean
}

export function ConfirmDialog({ title, description, confirmLabel, busyLabel, danger = false, onConfirm, onClose, describe = settingsProblem, children, name, wide, scrollBody }: ConfirmDialogProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)

  async function confirm() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await onConfirm()
    } catch (error) {
      setProblem(describe(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const Button = danger ? DangerButton : PrimaryButton
  return (
    <SettingsDialog
      name={name}
      wide={wide}
      scrollBody={scrollBody}
      title={title}
      description={description}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void confirm()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <Button type="submit" disabled={busy} aria-disabled={busy}>{busy ? busyLabel : confirmLabel}</Button>
        </>
      }
    >
      {children}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
