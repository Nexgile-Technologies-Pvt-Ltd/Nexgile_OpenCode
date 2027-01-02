/**
 * A dialog that asks before an action (WEB-07: remove a member, revoke an invitation, leave, transfer ownership).
 * `onConfirm` runs the action; when it throws, the dialog stays open and shows the refusal (`settingsProblem`, or the
 * page's own `describe`), so the person can read why (for example `last_owner`) and cancel or retry. Whoever is on another
 * page by then reads it there. The button sends one request: a second press while it runs does nothing.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { pressedHere, tellMissed } from '../../notifications/left-behind'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf, wasDoneUnread } from '../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../settings-errors'
import { ProblemNotice } from './ProblemNotice'
import { SettingsDialog, type SettingsDialogProps } from './SettingsDialog'

/** Where the dialog says why it was not done: for the `aria-describedby` of a field in it that is wrong. */
export const CONFIRM_PROBLEM = 'confirm-problem'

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
    const { to, isMissed } = pressedHere()
    setBusy(true)
    setProblem(null)
    try {
      await onConfirm()
    } catch (error) {
      const found = describe(error)
      setProblem(found)
      setBusy(false)
      // what was deleted by somebody else meanwhile is deleted
      if (found.silent || (danger && found.gone) || !isMissed(error)) return
      const isUnanswered = ['network', 'timeout'].includes(codeOf(error) ?? '') || wasDoneUnread(error)
      tellMissed({
        title: t(isUnanswered ? 'web.common.leftBehind.noAnswer' : 'web.common.leftBehind.refused', { action: confirmLabel }),
        why: isUnanswered ? t('web.common.leftBehind.noAnswerHint') : t(found.key, found.values),
        open: t('web.common.leftBehind.open'),
        to,
      })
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
      <div id={CONFIRM_PROBLEM} className="empty:hidden"><ProblemNotice problem={problem} /></div>
    </SettingsDialog>
  )
}
