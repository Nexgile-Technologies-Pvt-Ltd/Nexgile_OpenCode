/** The part of the form of an entry that is about questions (DAT-4): the columns and roles of a table, or what a number is. */
import type { StudioAsked } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import type { MapCalls } from '../map-calls'
import type { MapKind } from '../map-entry'
import { useMapText } from '../map-text'
import { fieldsOf, textOf, TEXT_BUTTON, withField, type Fields } from './form-parts'
import { NumberFields } from './NumberFields'
import { useTableFields } from './table-fields'
import { TableFields } from './TableFields'

const OF_NUMBER = new Set(['object', 'formula', 'where', 'unit', 'day', 'also', 'known'])
const OF_TABLE = new Set(['questions', 'fields'])
const NOTHING: ReadonlySet<string> = new Set()
const isAskedTable = (content: Fields): boolean => content.questions !== undefined

/** The fields that have their place in `AskedForm`, and so none among the single values. */
export const drawnFields = (kind: MapKind, content: Fields, hasForm: boolean): ReadonlySet<string> =>
  (!hasForm ? NOTHING : kind === 'number' ? OF_NUMBER : kind === 'object' && isAskedTable(content) ? OF_TABLE : NOTHING)

export interface AskedFormProps {
  kind: MapKind
  content: Fields
  disabled: boolean
  asked: StudioAsked | null
  calls: Pick<MapCalls, 'get'>
  aboutColumn?: string | null
  onChange(content: Record<string, unknown>): void
}

export function AskedForm({ kind, content, disabled, asked, calls, aboutColumn, onChange }: AskedFormProps) {
  const t = useMapText()
  const ofNumber = kind === 'number' ? textOf(content.object) || null : null
  const fields = useTableFields(calls, ofNumber)
  if (kind === 'number') return <NumberFields content={content} disabled={disabled} asked={asked} fields={fields} onChange={onChange} />
  if (kind !== 'object' || textOf(content.table) === '') return null
  if (!isAskedTable(content)) {
    // the database that the other tables are in is the likely one
    const connection = asked?.tables.find((one) => one.connection !== null)?.connection ?? ''
    return (
      <div className="flex min-w-0 flex-col items-start gap-1">
        <SecondaryButton disabled={disabled} onClick={() => onChange({ ...content, questions: { connection, rows: [] } })} data-let-ask="">{t('studio.map.questions.form.letAsk')}</SecondaryButton>
        <p className="text-label-sm text-secondary">{t('studio.map.questions.form.letAskHint')}</p>
      </div>
    )
  }
  return (
    <>
      <TableFields content={content} disabled={disabled} aboutColumn={aboutColumn} onChange={onChange} />
      <button type="button" disabled={disabled} onClick={() => onChange(withoutRights(content))} className={TEXT_BUTTON} data-stop-ask="">{t('studio.map.questions.form.stopAsk')}</button>
    </>
  )
}

/** No agent asks it any more. What its columns mean stays. */
function withoutRights(content: Fields): Record<string, unknown> {
  return { ...withField(content, 'questions', undefined), fields: Object.fromEntries(Object.entries(fieldsOf(content.fields)).map(([name, field]) => [name, withField(fieldsOf(field), 'agents_may', undefined)])) }
}
