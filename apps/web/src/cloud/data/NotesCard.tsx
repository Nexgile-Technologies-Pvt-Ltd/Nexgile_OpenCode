/**
 * What people know about a database (WIS-5, docs/cloud/data-questions.md): a sentence about a table, or about a word that they use. Beside a chat and on the page of
 * the connection. What an agent proposes stands on top, and counts after somebody took it over.
 */
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot } from 'lucide-react'
import { DATA_NOTE_LIMITS, type DataConnection, type DataNote, type DataNoteBody, type DataTableEntry, type PlatformClient } from '@nexgile/platform-client'
import type { NotesClient } from '../../company-map/notes/words'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { InMapNotice, KnownWord, OnMap } from '../../shell/on-company-map'
import { ListSearch } from '../../settings/components/SettingsList'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { FIELD, LABEL } from '../looks'
import { useAnswer } from '../use-answer'
import { useRows } from '../use-rows'
import { useStep } from '../use-step'
import { Ask, Refusal } from './kept-parts'
import { NotRead } from './parts'
import { dataProblem, tableTitle } from './words'

const REREAD_MS = 15_000
const SEARCH_FROM = 8
/** Beside a chat there is room for a few. */
const FEW = 5
type Place = { client: Pick<PlatformClient, 'call'>; orgId: string; slug: string }

export const aboutOf = ({ about }: Pick<DataNote, 'about'>): string => ('term' in about ? about.term : tableTitle({ schema: about.schema, name: about.table }))

export function NotesCard({ place, place: { client, orgId }, connection, Frame, isShort = false }: {
  place: Place
  connection: DataConnection
  /** The card that it stands in, with its button. */
  Frame(props: { add: ReactNode; children: ReactNode }): ReactNode
  /** Beside a chat: the first ones, and all of them at a press. */
  isShort?: boolean
}) {
  const { t } = useTranslation()
  const connectionId = connection.id
  const params = { orgId, connectionId }
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [isAll, setAll] = useState(!isShort)
  const rows = useRows<DataNote>(JSON.stringify([connectionId, query]), (page, signal) => client.call('data.notes', { params, query: { ...page, ...(query && { query }) } }, { signal }), ({ id }) => id)
  usePeriodicRefresh(() => { if (!rows.reading) rows.again() }, REREAD_MS)
  const [dialog, setDialog] = useState<{ note: DataNote | null } | null>(null)
  const [leaving, setLeaving] = useState<DataNote | null>(null)
  const [said, setSaid] = useState('')
  const items = rows.items
  const proposed = items?.filter(({ state }) => state === 'proposed') ?? []
  const kept = items?.filter(({ state }) => state === 'kept') ?? []
  const shown = isAll ? kept : kept.slice(0, FEW)
  const done = (key: string) => { setSaid(t(key)); rows.again() }
  const canSearch = text !== '' || (isAll && (items?.length ?? 0) >= SEARCH_FROM)
  return (
    <Frame add={<SecondaryButton aria-haspopup="dialog" className="min-h-8 px-3 max-sm:min-h-11" onClick={() => setDialog({ note: null })} data-add-note="">{t('web.data.notes.add')}</SecondaryButton>}>
      <p role="status" className="sr-only">{said}</p>
      {canSearch && <ListSearch label={t('web.data.notes.search')} value={text} onChange={setText} />}
      {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} />}
      {items === null && rows.error === null && <p role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</p>}
      {items?.length === 0 && <p className="text-label-sm text-secondary" data-no-notes="">{t(query ? 'web.data.notes.noneFound' : 'web.data.notes.none')}</p>}
      {proposed.length > 0 && (
        <ul aria-label={t('web.data.notes.proposed')} className="flex min-w-0 flex-col gap-2" data-proposed={proposed.length}>
          {proposed.map((note) => <Proposed key={note.id} place={place} connectionId={connectionId} note={note} onDone={done} onOld={rows.again} onChange={() => setDialog({ note })} />)}
        </ul>
      )}
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border" data-notes={kept.length}>
          {shown.map((note) => (
            <li key={note.id} className="group/note flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2" data-note={note.id}>
              <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
                <p className="text-label wrap-anywhere"><bdi className="font-semibold">{aboutOf(note)}</bdi>: <bdi>{note.note}</bdi></p>
                <p className="text-caption text-secondary wrap-anywhere">{[note.person.name ?? t('web.data.record.gone'), note.isAway && t('web.data.notes.away'), note.others > 0 && t('web.data.notes.others', { count: note.others, number: formatNumber(note.others) })].filter(Boolean).join(' · ')}</p>
                {note.map && <OnMap map={note.map} orgSlug={place.slug} />}
              </div>
              {note.may.change && (
                <span className="flex shrink-0 gap-1">
                  <button type="button" className={SMALL} aria-haspopup="dialog" aria-label={t('web.data.notes.changeOf', { about: aboutOf(note) })} onClick={() => setDialog({ note })} data-change-note="">{t('web.data.change')}</button>
                  <button type="button" className={SMALL} aria-haspopup="dialog" aria-label={t('web.data.notes.deleteOf', { about: aboutOf(note) })} onClick={() => setLeaving(note)} data-delete-note="">{t('web.data.notes.delete')}</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {!isAll && kept.length > FEW && <SecondaryButton className="self-start" onClick={() => setAll(true)} data-all-notes="">{t('web.data.notes.all')}</SecondaryButton>}
      {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
      {isAll && rows.isMore && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more-notes="">{t('web.data.notes.more')}</SecondaryButton>}
      {dialog && <NoteDialog place={place} connection={connection} before={items?.find(({ id }) => id === dialog.note?.id) ?? dialog.note} onClose={() => setDialog(null)} onOld={rows.again} onSaved={(key) => { setDialog(null); done(key) }} />}
      {leaving && (
        <Ask
          name="data-note-delete" title={t('web.data.notes.remove.title', { about: aboutOf(leaving) })} about={t('web.data.notes.remove.about')} button={t('web.data.notes.delete')} onClose={() => setLeaving(null)}
          act={async () => { await client.call('data.deleteNote', { params: { ...params, noteId: leaving.id } }); setLeaving(null); done('web.data.notes.said.deleted') }}
        />
      )}
    </Frame>
  )
}
const SMALL = 'inline-flex min-h-7 items-center rounded-md px-2 text-label-sm font-medium text-accent outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11'

function Proposed({ place: { client, orgId, slug }, connectionId, note, onDone, onOld, onChange }: { place: Place; connectionId: string; note: DataNote; onDone(key: string): void; onOld(): void; onChange(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const params = { orgId, connectionId, noteId: note.id }
  const act = (key: string, step: () => Promise<unknown>) => run(async () => {
    try {
      await step()
      onDone(key)
    } catch (refused) {
      if (dataProblem(refused).isOld) onOld()
      throw refused
    }
  })
  const about = aboutOf(note)
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3" data-proposed-note={note.id}>
      <p className="flex items-center gap-1.5 text-caption text-secondary"><Bot aria-hidden="true" className="size-3.5 shrink-0" /><span className="min-w-0 wrap-anywhere">{t('web.data.notes.from', { name: note.person.name ?? t('web.data.record.gone') })}</span></p>
      <p className="text-label wrap-anywhere"><bdi className="font-semibold">{about}</bdi>: <bdi>{note.note}</bdi></p>
      {note.others > 0 && <p className="text-label-sm text-secondary">{t('web.data.notes.others', { count: note.others, number: formatNumber(note.others) })}</p>}
      {note.map && <OnMap map={note.map} orgSlug={slug} />}
      {note.may.keep && (
        <div className="flex flex-wrap gap-2">
          <PrimaryButton className="min-h-8 px-3 max-sm:min-h-11" disabled={busy} aria-label={t('web.data.notes.takeOf', { about })} onClick={() => act('web.data.notes.said.kept', () => client.call('data.updateNote', { params, body: { expectedVersion: note.version, keep: true } }))} data-take-note="">{t('web.data.notes.take')}</PrimaryButton>
          <SecondaryButton className="min-h-8 px-3 max-sm:min-h-11" disabled={busy} aria-haspopup="dialog" aria-label={t('web.data.notes.changeOf', { about })} onClick={onChange} data-change-note="">{t('web.data.change')}</SecondaryButton>
          <SecondaryButton className="min-h-8 px-3 max-sm:min-h-11" disabled={busy} aria-label={t('web.data.notes.noOf', { about })} onClick={() => act('web.data.notes.said.no', () => client.call('data.deleteNote', { params }))} data-no-note="">{t('web.data.notes.no')}</SecondaryButton>
        </div>
      )}
      <Refusal error={error} />
    </li>
  )
}

/** The tables that this person may see, by what is typed. */
function TableField({ place: { client, orgId }, connectionId, id, value, onChange }: { place: Place; connectionId: string; id: string; value: string; onChange(value: string): void }) {
  const { t } = useTranslation()
  const words = useSettled(value.trim(), 200)
  const read = useAnswer(`${connectionId}|${words}`, (signal) => client.call('data.tables', { params: { orgId, connectionId }, query: { limit: 50, ...(words && { query: words }) } }, { signal }))
  const found: readonly DataTableEntry[] = read.value?.items ?? []
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-table`} className={LABEL}>{t('web.data.notes.table')}</label>
      <input id={`${id}-table`} list={`${id}-tables`} value={value} maxLength={601} dir="ltr" autoComplete="off" spellCheck={false} aria-describedby={`${id}-table-hint`} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 font-mono max-sm:h-11`} data-note-table="" />
      <datalist id={`${id}-tables`}>{found.map((table) => <option key={tableTitle(table)} value={tableTitle(table)} />)}</datalist>
      <span id={`${id}-table-hint`} className="text-label-sm text-secondary">{t('web.data.notes.tableHint')}</span>
    </span>
  )
}

export function NoteDialog({ place, connection, before, start = null, title, about: said, onClose, onSaved, onOld }: {
  place: Place
  connection: Pick<DataConnection, 'id'>
  before: DataNote | null
  /** The table that a new one begins with. */
  start?: { schema: string; table: string } | null
  /** In the place of its own words, where it is opened from an answer. */
  title?: string
  about?: string
  onClose(): void
  onSaved(key: string): void
  onOld(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { client, orgId, slug } = place
  const params = { orgId, connectionId: connection.id }
  const [of, setOf] = useState<'table' | 'term'>(before && 'term' in before.about ? 'term' : 'table')
  const [table, setTable] = useState(before && 'table' in before.about ? tableTitle({ schema: before.about.schema, name: before.about.table }) : start ? tableTitle({ schema: start.schema, name: start.table }) : '')
  const [term, setTerm] = useState(before && 'term' in before.about ? before.about.term : '')
  const [note, setNote] = useState(before?.note ?? '')
  const { busy, error, run } = useStep()
  const isProposed = before?.state === 'proposed'
  /** Its text is the one of the company map, and is changed there. What it is about stays a matter of the note. */
  const inMap = before?.map?.state === 'taken_over' ? before.map : null
  const isSameTerm = before !== null && 'term' in before.about && before.about.term === term.trim()
  const about = of === 'term' ? (term.trim() === '' ? null : { term: term.trim() }) : tableFrom(table)
  const isWhole = about !== null && note.trim() !== ''
  const save = () => {
    if (!isWhole) return
    run(async () => {
      const body: DataNoteBody = { about, note: note.trim() }
      try {
        if (before) await client.call('data.updateNote', { params: { ...params, noteId: before.id }, body: { ...body, expectedVersion: before.version, ...(isProposed && { keep: true as const }) } })
        else await client.call('data.addNote', { params, body })
      } catch (refused) {
        if (dataProblem(refused).isOld) onOld()
        throw refused
      }
      onSaved(isProposed ? 'web.data.notes.said.kept' : 'web.data.notes.said.saved')
    })
  }
  return (
    <SettingsDialog
      name="data-note" wide title={title ?? t(before ? 'web.data.notes.changeTitle' : 'web.data.notes.addTitle')} description={<p>{said ?? t('web.data.notes.about')}</p>} busy={busy} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || !isWhole} data-save-note="">{t(busy ? 'web.data.clock.saving' : isProposed ? 'web.data.notes.take' : 'web.data.clock.save')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <fieldset className="m-0 flex min-w-0 flex-wrap gap-x-4 gap-y-2 border-0 p-0">
          <legend className="mb-2 p-0 text-label font-semibold">{t('web.data.notes.what')}</legend>
          {(['table', 'term'] as const).map((one) => (
            <label key={one} className="flex cursor-pointer items-center gap-2 text-label max-sm:min-h-11"><input type="radio" name={`${id}-of`} value={one} checked={of === one} onChange={() => setOf(one)} className="size-4 shrink-0 accent-[var(--accent)]" data-choice={one} />{t(`web.data.notes.of.${one}`)}</label>
          ))}
        </fieldset>
        {of === 'table' ? <TableField place={place} connectionId={connection.id} id={id} value={table} onChange={setTable} /> : <TextField id={`${id}-term`} label={t('web.data.notes.term')} hint={t('web.data.notes.termHint')} value={term} maxLength={DATA_NOTE_LIMITS.termChars} dir="auto" onChange={({ target }) => setTerm(target.value)} data-note-term="" />}
        {of === 'term' && !isSameTerm && <KnownWord client={client as NotesClient} orgId={orgId} orgSlug={slug} word={term} />}
        <span className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-note`} className={LABEL}>{t('web.data.notes.note')}</label>
          <textarea
            id={`${id}-note`} rows={3} value={note} readOnly={inMap !== null} maxLength={DATA_NOTE_LIMITS.noteChars} dir="auto" aria-describedby={`${id}-note-hint`} className={`${FIELD} resize-y py-2 read-only:bg-sunken`} data-note-text=""
            onChange={({ target }) => setNote(target.value.replace(/\s*\n\s*/g, ' '))} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); save() } }}
          />
          {inMap ? <InMapNotice id={`${id}-note-hint`} map={inMap} orgSlug={slug} /> : <span id={`${id}-note-hint`} className="text-label-sm text-secondary">{t(of === 'table' ? 'web.data.notes.noteHintTable' : 'web.data.notes.noteHintTerm')}</span>}
        </span>
        <Refusal error={error} />
      </div>
    </SettingsDialog>
  )
}

/** "sales.orders", and a name with a dot in it behind the first one. Null: it is no table. */
export function tableFrom(typed: string): { schema: string; table: string } | null {
  const [, schema, table] = /^([^.]+)\.(.+)$/s.exec(typed.trim()) ?? []
  return schema && table ? { schema: schema.trim(), table: table.trim() } : null
}
