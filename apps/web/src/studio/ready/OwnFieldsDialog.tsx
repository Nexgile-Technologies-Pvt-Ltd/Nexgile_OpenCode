/** The fields of the company of a read or an action that is there already (CNX-8): one more, or one less, and everything else stays as it is. */
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Command } from '@nexgile/agent-spec/edit'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { Company } from './company-fields'
import { changeOwn, choiceIn, lacksOwn, type OwnOf } from './own-choice'
import { OwnFields } from './OwnFields'

export interface OwnFieldsDialogProps {
  company: Company
  file: string
  /** What stands in the file, and what people call it. */
  value: unknown
  title: string
  about: OwnOf
  problem: string | null
  onChange(commands: Command[]): void
  onClose(): void
}

export function OwnFieldsDialog({ company, file, value, title, about, problem, onChange, onClose }: OwnFieldsDialogProps) {
  const { t } = useTranslation()
  const { action, own, system, app } = about
  const [choice, setChoice] = useState(() => choiceIn(value, own))
  const [isAsked, setIsAsked] = useState(false)
  const takes = useMemo(() => new Set(Object.keys((value as { input?: { properties?: object } } | null)?.input?.properties ?? {})), [value])
  const wrong = lacksOwn(choice, own, action) ? t('studio.ready.own.lacks') : null
  const save = useCallback(() => {
    if (wrong !== null) return setIsAsked(true)
    const commands = changeOwn(file, value, { own, action }, choice)
    if (commands.length === 0) onClose()
    else onChange(commands)
  }, [wrong, file, value, own, action, choice, onChange, onClose])
  return (
    <SettingsDialog
      name="own-fields" title={t('studio.ready.own.of', { title })} wide="lg" scrollBody onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" data-own-save="">{t('common.save')}</PrimaryButton></>}
    >
      <OwnFields company={company} app={app} system={system.name} action={action} own={own} choice={choice} onChange={setChoice} takes={takes} problem={isAsked ? wrong : null} />
      <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{problem ?? ''}</p>
    </SettingsDialog>
  )
}
