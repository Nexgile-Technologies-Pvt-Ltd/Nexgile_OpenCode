/** The first description of the tables that somebody has chosen: what the program found, the words that a person gives, and the file for Studio. */
import { useEffect, useId, useState } from 'react'
import type { TextKey } from '../../i18n/index.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { saveText } from '../../ui/save-text.ts'
import { Said } from '../../ui/Voice.tsx'
import { type CollectionDrafted, collectionsOf, fileNameOf, fileOf, keyOf, LONGEST, type Repairs, repaired, type Words } from '../drafts.ts'
import { type Drafted, type Line, linesOf } from '../fields.ts'
import { FieldTable } from './FieldTable.tsx'

interface DraftCardsProps {
  connection: string
  drafted: Drafted
  isOfDocuments: boolean
  studio: string | null
  /** Back to the tables that are there. */
  onBack(): void
}

export function DraftCards({ connection, drafted, isOfDocuments, studio, onBack }: DraftCardsProps) {
  const { t } = useTexts()
  const { voice } = useConsole()
  const [repairs, setRepairs] = useState<Repairs>({})
  /** What was written since the file was saved last goes with the page. */
  const [isUnsaved, setUnsaved] = useState(false)
  const [isWarned, setWarned] = useState(false)
  useEffect(() => {
    if (!isUnsaved) return
    const ask = (event: BeforeUnloadEvent): void => event.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [isUnsaved])
  const collections = collectionsOf(drafted)
  const write = (key: string, words: Words): void => {
    setRepairs({ ...repairs, [key]: { ...repairs[key], ...words } })
    setUnsaved(true)
  }
  const save = (): void => {
    saveText(fileNameOf(connection), fileOf(repaired(drafted, repairs)))
    setUnsaved(false)
    setWarned(false)
    voice.say(t('asking.file.said', { file: fileNameOf(connection) }))
  }
  return (
    <div className="space-y-4">
      <p className="text-label text-secondary">{t('asking.draft.what')}</p>
      {drafted.broke !== null && <Notice kind="bad" title={t('asking.draft.broke', { tables: drafted.missed.map(visible).join(', ') })}>{visible(drafted.broke)}</Notice>}
      {drafted.leftOut.length > 0 && (
        <Notice title={t('asking.draft.leftOut')}>
          <ul>
            {drafted.leftOut.map(({ place, why, message }) => (
              <li key={place} className="wrap-anywhere">
                <bdi className="font-medium">{visible(place)}</bdi>: {message === null ? t(WHY[why] ?? 'asking.leftOut.other') : visible(message)}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {collections.length === 0 && drafted.broke === null && <Notice>{t('asking.draft.nothing')}</Notice>}
      {collections.map((one) => (
        <DraftCard key={one.place} collection={one} name={isOfDocuments ? one.place.slice(one.place.indexOf('.') + 1) : one.place} repairs={repairs} onWrite={write} />
      ))}
      {collections.length > 0 && (
        <p className="text-label text-secondary">
          {t('asking.file.what')}{' '}
          {studio !== null && (
            <a href={studio} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {t('asking.toStudio')}
            </a>
          )}
        </p>
      )}
      <Said className="empty:hidden">{isWarned && <Notice>{t('asking.file.unsaved')}</Notice>}</Said>
      <div className="flex flex-wrap gap-2">
        {collections.length > 0 && <Button look="main" onClick={save}>{t('asking.file')}</Button>}
        <Button onClick={() => (isUnsaved && !isWarned ? setWarned(true) : onBack())}>{t(isWarned ? 'asking.draft.back.without' : 'asking.draft.back')}</Button>
      </div>
    </div>
  )
}

/** Why a table has no description, by the reasons of the program. */
const WHY: Readonly<Record<string, TextKey>> = {
  technical: 'asking.leftOut.technical', copy: 'asking.leftOut.copy', throwaway: 'asking.leftOut.throwaway', no_columns: 'asking.leftOut.noColumns', odd_name: 'asking.leftOut.oddName',
  unreadable: 'asking.leftOut.unreadable', no_right: 'asking.leftOut.unreadable', too_slow: 'asking.leftOut.slow', gone: 'asking.leftOut.gone',
}

function DraftCard({ collection: { place, documents, tables, open }, name, repairs, onWrite }: { collection: CollectionDrafted; /** As people call it: a collection without its database. */ name: string; repairs: Repairs; onWrite(key: string, words: Words): void }) {
  const { t, language } = useTexts()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [first] = tables
  const wordsAt = (key: string, now: { title: string | null; description: string | null }) => ({ title: repairs[key]?.title ?? now.title ?? '', description: repairs[key]?.description ?? now.description ?? '' })
  const own = wordsAt(keyOf(place, null), first!)
  const lines = linesOf(tables)
  const inWords = lines.map((line): Line => {
    const { title, description } = wordsAt(keyOf(place, line.column), line)
    return { ...line, title: title.trim() || null, description: description.trim() || null }
  })
  const inputs = (key: string, label: string, now: { title: string | null; description: string | null }) => {
    const { title, description } = wordsAt(key, now)
    return (
      <span className="block space-y-1">
        <input aria-label={t('asking.repair.title', { field: label })} placeholder={t('asking.repair.title.example')} maxLength={LONGEST.title} autoComplete="off" value={title} onChange={(event) => onWrite(key, { title: event.target.value })} className={FIELD} />
        <textarea aria-label={t('asking.repair.meaning', { field: label })} placeholder={t('asking.repair.meaning.example')} rows={1} maxLength={LONGEST.description} value={description} onChange={(event) => onWrite(key, { description: event.target.value })} className={`${FIELD} field-sizing-content resize-none`} />
      </span>
    )
  }
  return (
    <article aria-labelledby={id} data-drafted={place} className="min-w-0 space-y-3 border-t border-subtle pt-3">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <h3 id={id} className="min-w-0 text-title wrap-anywhere">
          <bdi>{visible(name)}</bdi>
        </h3>
        <Pill tone="info">{documents === null ? t('asking.draft.pill') : t('asking.draft.pill.documents', { count: documents, shown: new Intl.NumberFormat(language).format(documents) })}</Pill>
      </div>
      {isOpen ? inputs(keyOf(place, null), name, first!) : (
        <p className="break-words">
          <span className="font-medium">{visible(own.title.trim() || first!.title)}</span>
          {own.description.trim() !== '' && <span className="text-secondary">: {visible(own.description)}</span>}
        </p>
      )}
      <FieldTable label={t('asking.fields', { table: visible(name) })} lines={inWords} {...(isOpen && { wordsOf: (line: Line) => inputs(keyOf(place, line.column), line.column, lines.find(({ column, isList }) => column === line.column && isList === line.isList)!) })} />
      <Button aria-pressed={isOpen} onClick={() => setOpen(!isOpen)}>{t(isOpen ? 'asking.repair.done' : 'asking.repair')}</Button>
      {open.length > 0 && (
        <details className="text-label">
          <summary className="min-h-6 text-secondary pointer-coarse:min-h-11">{t('asking.open', { count: open.length })}</summary>
          <ul className="mt-1 list-disc space-y-1 ps-5" lang="en">
            {open.map((text) => (
              <li key={text} className="break-words">{visible(text)}</li>
            ))}
          </ul>
        </details>
      )}
    </article>
  )
}
