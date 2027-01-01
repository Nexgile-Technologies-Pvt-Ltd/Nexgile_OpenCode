/**
 * "This is wrong" (USE-10): whoever knows better says what is right, as a note about the source, which is what people know about it (docs/cloud/data-questions.md). It
 * counts for everybody who may ask the source, and the question is counted again with it.
 */
import { useTranslation } from 'react-i18next'
import { NoteDialog, tableFrom } from '../../cloud/data/NotesCard'
import { platform } from '../../shell/platform'

export default function WrongDialog({ orgId, slug, connection, tables, onClose, onSaved }: { orgId: string; slug: string; connection: { id: string; name: string }; tables: readonly string[]; onClose(): void; onSaved(): void }) {
  const { t } = useTranslation()
  const table = tables.map(tableFrom).find((one) => one !== null)
  return (
    <NoteDialog
      place={{ client: platform, orgId, slug }} connection={connection} before={null} start={table ?? null} title={t('companyMap.ask.wrongTitle')} about={t('companyMap.ask.wrongAbout', { source: connection.name })}
      onClose={onClose} onSaved={onSaved} onOld={() => {}}
    />
  )
}
