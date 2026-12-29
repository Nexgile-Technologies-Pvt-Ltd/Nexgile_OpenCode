/** What people and the files call the list that a table gives, or the number of its rows that fit (FLW-4). */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usesOfRule } from '@nexgile/agent-spec/edit'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { fieldNameProblem, PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import type { Whole } from '@nexgile/agent-spec/tables'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { UsedBy } from '../edit/UsedBy'
import { eachOnce } from '../edit/uses'

export function WholeDialog({ rule, files, whole, isCount, onSay, onClose }: { rule: string; files: PackageFiles; whole: Whole; isCount: boolean; onSay(whole: Pick<Whole, 'name' | 'schema'>): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(whole.name)
  const [title, setTitle] = useState(whole.schema.title ?? '')
  const uses = useMemo(() => eachOnce(usesOfRule(files, rule, { kind: 'whole', name: whole.was ?? whole.name })), [files, rule, whole])
  const wrong = fieldNameProblem(name.trim())
  const say = () => {
    const { title: _title, ...schema } = whole.schema
    if (wrong === null) onSay({ name: name.trim(), schema: { ...schema, ...(title.trim() !== '' && { title: title.trim() }) } })
  }
  return (
    <SettingsDialog
      name="whole" title={t(isCount ? 'studio.tables.whole.count' : 'studio.tables.whole.list')} onClose={onClose} onSubmit={say} description={<p>{t(isCount ? 'studio.tables.whole.aboutCount' : 'studio.tables.whole.aboutList')}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={wrong !== null} data-whole-say="">{t('studio.tables.columns.doChange')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-title`} label={t('studio.tables.columns.title')} dir="auto" value={title} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={(event) => setTitle(event.target.value)} data-whole-title="" />
      <TextField id={`${id}-name`} label={t('studio.tables.columns.name')} dir="ltr" value={name} maxLength={PACKAGE_LIMITS.fieldName} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(event) => setName(event.target.value)} hint={t('studio.tables.columns.nameHint')} error={wrong} data-whole-name="" />
      {uses.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm">{t(name.trim() === whole.name ? 'studio.tables.whole.uses' : 'studio.tables.columns.follow', { count: uses.length })}</p>
          <UsedBy uses={uses} />
        </div>
      )}
    </SettingsDialog>
  )
}
