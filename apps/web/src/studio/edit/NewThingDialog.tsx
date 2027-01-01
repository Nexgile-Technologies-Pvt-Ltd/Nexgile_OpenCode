/** The name of a new thing. The person writes what people call it, and the name in the files comes from it. */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS, type PartName } from '@nexgile/agent-spec/schema'
import { whyNoNewFile } from '@nexgile/agent-spec/starters'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { idOf, idsOf } from './new-things'
import { partWord } from './things'

export interface NewThingDialogProps {
  part: PartName
  files: PackageFiles
  problem: string | null
  /** Instead of "Add: rule". */
  heading?: string
  /** Instead of the sentence about this kind of thing. */
  about?: string
  /** What else a person has to say about it. `isAsked`: they wanted to go on, so what is missing is said now. */
  more?: { fields(isAsked: boolean): ReactNode; isMissing: boolean }
  /** Another way to one, below the fields: who only gives it a name begins with the title. */
  instead?: ReactNode
  onMake(id: string, title: string): void
  onClose(): void
}

export function NewThingDialog({ part, files, problem, heading, about, more, instead, onMake, onClose }: NewThingDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [title, setTitle] = useState('')
  const [own, setOwn] = useState<string | null>(null)
  const [isAsked, setIsAsked] = useState(false)
  const name = own ?? (title.trim() === '' ? '' : idOf(title, part, new Set(idsOf(files, part))))
  const isEntry = part === 'connections' || part === 'models'
  const why = isEntry ? null : whyNoNewFile(part, part === 'manifest' ? '' : name || 'x', files.keys())
  const full = why && 'most' in why ? t(why.why === 'most' ? 'studio.code.newFile.most' : 'studio.code.newFile.mostFiles', { most: formatNumber(why.most) }) : null
  const wrongName = why?.why === 'id' ? why.message : why?.why === 'exists' || (isEntry && idsOf(files, part).includes(name)) ? t('studio.form.nameTaken', { name }) : null
  const noTitle = isAsked && title.trim() === ''
  const make = () => {
    if (title.trim() === '' || name === '' || full || wrongName || more?.isMissing) return setIsAsked(true)
    onMake(part === 'manifest' ? idOf(title, part, new Set()) : name, title.trim())
  }
  return (
    <SettingsDialog
      name="new-thing" title={heading ?? t('studio.edit.parts.add', { what: partWord(t, part) })} onClose={onClose} onSubmit={make} description={<p>{about ?? t(`studio.code.newFile.about.${part}`)}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={full !== null}>{t('studio.edit.newThing.make')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-title`} label={t('studio.edit.newThing.title')} dir="auto" value={title} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={(event) => setTitle(event.target.value)} error={noTitle ? t('studio.edit.newThing.noTitle') : null} data-new-thing-title="" />
      {part !== 'manifest' && (
        <TextField
          id={`${id}-name`} label={t('studio.canvas.row.id')} dir="ltr" value={name} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setOwn(event.target.value)}
          hint={t('studio.edit.newThing.nameHint')} error={name === '' ? null : wrongName} data-new-thing-id=""
        />
      )}
      {more?.fields(isAsked)}
      {instead}
      <p role="alert" dir="auto" className="text-label-sm text-destructive wrap-anywhere empty:hidden">{full ?? problem ?? ''}</p>
    </SettingsDialog>
  )
}
