/** The notes of one agent (BLD-3): what every agent has, what somebody noted about this one alone, and what stood there before. */
import { useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Pencil, Plus } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioAgentNotes, StudioNotePast, StudioRegistryItem } from '@nexgile/platform-client'
import { formatDate, formatDateTime, formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { Problem, SaidHere } from '../../changes/parts'
import { useKeptAnswer, useReadBack } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, SUMMARY } from '../../layout'
import { MARK } from './marks'
import { noteValueWords } from './filter-words'
import { problemWords, refOfItem, valueWords, type NoteOfAgent } from './note-words'
import type { NoteDef } from './NoteFields'
import { nameOfItem } from './registry-words'
import { ValueDialog, type NoteTarget } from './ValueDialog'
import { SMALL_TABLE } from './small-table'

/** Changes that stand under the notes at first. */
const MOST = 10
export const defOf = ({ field, name, kind, choices, several, isRequired }: NoteOfAgent): NoteDef => ({ note: field ?? name, name, kind, choices, several, isRequired })
export const targetOf = (item: StudioRegistryItem, { notes }: Pick<StudioAgentNotes, 'notes'>): NoteTarget => ({
  of: refOfItem(item), name: nameOfItem(item), now: Object.fromEntries(notes.flatMap(({ field, name, value, revision }) => [[name, { value, revision }], ...(field ? [[field, { value, revision }]] : [])])),
})

export function NoteValue({ note: { value, kind }, isRequired }: { note: Pick<NoteOfAgent, 'value' | 'kind'>; isRequired: boolean }) {
  const { t } = useTranslation()
  if (!value) return isRequired ? <span className={`${MARK} bg-destructive-tint text-destructive`} data-note-empty="required">{t('studio.registry.value.emptyRequired')}</span> : <span className="text-secondary" data-note-empty=""><span aria-hidden="true">–</span><span className="sr-only">{t('studio.registry.ask.empty')}</span></span>
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      <span dir="auto" className="min-w-0 max-w-full whitespace-pre-line wrap-anywhere">{valueWords(t, value, kind)}</span>
      {value.problem && <span className={`${MARK} bg-info-tint text-info`} data-note-misfit={value.problem}>{problemWords(t, value.problem)}</span>}
    </span>
  )
}

function Past({ history }: { history: readonly StudioNotePast[] }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useState(false)
  const shown = showsAll ? history : history.slice(0, MOST)
  const words = ({ kind, values, person }: StudioNotePast): string => (person ? written(person.name ?? t('studio.registry.unnamed')) : values.map((value) => noteValueWords(value, kind)).join(', '))
  return (
    <details className="group min-w-0" data-notes-history={history.length}>
      <summary className={SUMMARY}>{t('studio.registry.notes.history')}</summary>
      <ol role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {shown.map((past, index) => (
          <li key={`${past.at} ${past.name} ${index}`} className="min-w-0 py-2 text-label-sm wrap-anywhere" data-note-past={past.name}>
            <p dir="auto">{past.values.length === 0 && !past.person ? t('studio.registry.notes.taken', { name: written(past.name) }) : t('studio.registry.notes.was', { name: written(past.name), value: words(past) })}</p>
            <p dir="auto" className="text-secondary">{t(past.byFile ? 'studio.registry.notes.byFile' : 'studio.registry.notes.by', { who: written(past.by?.name ?? t('studio.registry.somebody')), when: formatDateTime(past.at) })}</p>
          </li>
        ))}
      </ol>
      {history.length > MOST && <SecondaryButton onClick={() => setShowsAll(!showsAll)} className="mt-2 px-3 text-label-sm max-sm:min-h-11">{showsAll ? t('studio.registry.notes.fewer') : t('studio.registry.notes.all', { number: formatNumber(history.length) })}</SecondaryButton>}
    </details>
  )
}

export interface AgentNotesProps {
  client: StudioClient
  orgId: string
  item: StudioRegistryItem
  title: ReactNode
  /** Names that agents of the organisation have already, to choose from for a new note. */
  names?: readonly string[]
  /** For whoever leads to these notes from another place of the page. */
  headingId?: string
  /** What else is known of these notes, such as how many agents have one: when it changes, they are read again. */
  version?: string
  /** Something was written: whatever else shows these notes reads again. */
  onChanged(): void
}

export function AgentNotes({ client, orgId, item, title, names, headingId, version = '', onChanged }: AgentNotesProps) {
  const { t } = useTranslation()
  const of = JSON.stringify(refOfItem(item))
  const answer = useReadBack(useCallback((signal: AbortSignal) => {
    void version
    const ref = JSON.parse(of) as ReturnType<typeof refOfItem>
    return 'outsideId' in ref ? client.call('studio.registry.outsideNotes', { params: { orgId, outsideId: ref.outsideId } }, { signal }) : client.call('studio.registry.agentNotes', { params: { orgId, ...ref } }, { signal })
  }, [client, orgId, of, version]))
  const { value, error } = useKeptAnswer(answer)
  const [open, setOpen] = useState<string | null>(null)
  const [isDone, setDone] = useState(false)
  const target = useMemo(() => (value ? targetOf(item, value) : null), [item, value])
  const changed = () => { answer.again(); onChanged() }
  const def = value?.notes.find(({ field, name }) => (field ?? name) === open)
  const ownId = useId()
  const id = headingId ?? ownId
  return (
    <section aria-labelledby={id} className={`@container ${CARD}`} data-agent-part="notes" data-notes-of={nameOfItem(item)} data-ready={value && !answer.reading ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} tabIndex={-1} dir="auto" className={`${SECTION_TITLE} min-w-0 flex-1`}>{title}</h2>
        {value?.mayAdd && <SecondaryButton onClick={() => { setDone(false); setOpen('') }} className="gap-1 px-3 text-label-sm max-sm:min-h-11" data-add-note=""><Plus aria-hidden="true" className="size-3.5" />{t('studio.registry.notes.add')}</SecondaryButton>}
      </div>
      {error !== null && <Problem error={error} reading={answer.reading} onRetry={answer.again} />}
      {!value && error === null && <LoadingRows label={t('studio.registry.notes.loading')} />}
      {value && (
        <>
          {value.notes.length === 0 ? <p className="text-label-sm text-secondary" data-notes-none="">{t(value.mayAdd ? 'studio.registry.notes.none' : 'studio.registry.notes.noneYet')}</p> : (
            <table role="table" aria-labelledby={id} className={SMALL_TABLE.table} data-notes={value.notes.length}>
              <thead role="rowgroup" className={SMALL_TABLE.head}>
                <tr role="row">
                  {['studio.registry.notes.name', 'studio.registry.notes.value', 'studio.registry.notes.changed'].map((one) => <th key={one} role="columnheader" scope="col" className={SMALL_TABLE.column}>{t(one)}</th>)}
                  <th role="columnheader" scope="col" className="@min-[22rem]:w-10 @min-[22rem]:border-b @min-[22rem]:border-border"><span className="sr-only">{t('studio.registry.note.change')}</span></th>
                </tr>
              </thead>
              <tbody role="rowgroup" className={SMALL_TABLE.body}>
                {value.notes.map((note) => (
                  <tr key={note.field ?? note.name} role="row" className={SMALL_TABLE.row} data-note-name={note.name}>
                    <th role="rowheader" scope="row" className={SMALL_TABLE.cell}>
                      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1"><span dir="auto" className="min-w-0 wrap-anywhere">{written(note.name)}</span>{note.field && <span className={`${MARK} bg-sunken text-secondary`} data-note-fixed="">{t('studio.registry.notes.fixed')}</span>}</span>
                    </th>
                    <td role="cell" className={SMALL_TABLE.cell} data-note-value=""><NoteValue note={note} isRequired={note.isRequired} /></td>
                    <td role="cell" className={`${SMALL_TABLE.cell} text-secondary`}>{note.value && t('studio.registry.notes.changedBy', { when: formatDate(note.value.changedAt), who: written(note.value.changedBy?.name ?? t('studio.registry.somebody')) })}</td>
                    <td role="cell" className={SMALL_TABLE.buttons}>
                      {note.mayChange && (
                        <button type="button" onClick={() => { setDone(false); setOpen(note.field ?? note.name) }} aria-label={t('studio.registry.notes.changeOf', { name: written(note.name) })} title={t('studio.registry.notes.changeOf', { name: written(note.name) })} className="inline-grid size-8 place-items-center rounded-md text-accent outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:size-10" data-change-note="">
                          <Pencil aria-hidden="true" className="size-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <SaidHere isResult>{isDone && <p className="text-label-sm" data-notes-done="">{t('studio.registry.note.doneHere')}</p>}</SaidHere>
          <p className="text-label-sm text-secondary">{t('studio.registry.notes.belong')}</p>
          {value.history.length > 0 && <Past history={value.history} />}
        </>
      )}
      {target && open !== null && (open === '' || def) && (
        <ValueDialog
          client={client} orgId={orgId} targets={[target]} defs={def ? [defOf(def)] : []} names={names} title={def ? t('studio.registry.notes.changeOf', { name: written(def.name) }) : t('studio.registry.notes.new')}
          onChanged={changed} onDone={() => setDone(true)} onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}
