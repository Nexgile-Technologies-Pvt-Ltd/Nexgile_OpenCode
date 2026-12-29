/** In the dialog that makes a test of a conversation (DAT-6): the rows that a question has to give, and those that the tables of a database hold in the test. */
import { type ReactNode, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TryTool } from '@nexgile/agent-spec/studio-link'
import { formatList } from '../../../format'
import { Notice } from '../../../pages/page-parts'
import { FIELD, LABEL } from '../../tests/parts'
import { type AskedDatabase, emptyRows, headsOf, type MadeUpTexts, problemOfMadeUp, problemOfWanted, type RowsWanted } from './test-rows'

/** Room for the rows of a spreadsheet, and no line is broken. */
const LINES = `${FIELD} w-full resize-y overflow-x-auto py-1.5 font-mono text-[0.8125rem] leading-5 whitespace-pre`

function Rows({ label, value, rows, disabled, problem, hint, name, onChange }: { label: string; value: string; rows: number; disabled: boolean; problem: string | null; hint: string; name: string; onChange(text: string): void }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={`${LABEL} wrap-anywhere`}>{label}</label>
      <textarea id={id} dir="auto" rows={rows} wrap="off" spellCheck={false} value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)} aria-invalid={problem !== null || undefined} aria-describedby={`${id}-hint`} className={LINES} data-rows={name} />
      <p id={`${id}-hint`} dir="auto" className={`text-label-sm wrap-anywhere ${problem === null ? 'text-secondary' : 'text-destructive'}`}>{problem ?? hint}</p>
    </div>
  )
}

/** `isMadeUp`: the tables behind the question are made up, and these are still the rows of the database. */
export function RowsBack({ model, tools, rows, isMadeUp, disabled, onChange }: { model: PackageModel; tools: readonly TryTool[]; rows: RowsWanted; isMadeUp: boolean; disabled: boolean; onChange(next: RowsWanted): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-rows-back="">
      <Tick checked={rows.isWanted} disabled={disabled} onChange={(isWanted) => onChange({ ...rows, isWanted })}>{t('studio.try.chat.test.rows')}</Tick>
      {rows.isWanted && (
        <>
          <Rows
            label={t('studio.try.chat.test.rows.label')} name="back" rows={4} value={rows.text} disabled={disabled} problem={problemOfWanted(t, rows)}
            hint={t('studio.try.chat.test.rows.about', { columns: formatList(headsOf(model, tools)) })} onChange={(text) => onChange({ ...rows, text })}
          />
          <Tick checked={rows.inOrder} disabled={disabled} onChange={(inOrder) => onChange({ ...rows, inOrder })}>{t('studio.try.chat.test.rows.inOrder')}</Tick>
          {isMadeUp && <Notice tone="info"><span data-of-database="">{t('studio.try.chat.test.rows.ofDatabase')}</span></Notice>}
        </>
      )}
    </div>
  )
}

function Tick({ checked, disabled, onChange, children }: { checked: boolean; disabled: boolean; onChange(next: boolean): void; children: ReactNode }) {
  return (
    <label className="flex min-h-7 min-w-0 items-center gap-2">
      <input type="checkbox" className="size-4 shrink-0 accent-accent" checked={checked} disabled={disabled} onChange={({ target }) => onChange(target.checked)} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </label>
  )
}

/** For each database that was asked: what it answered then, or rows of the test. */
export function MadeUpTables({ model, databases, texts, disabled, onChange }: { model: PackageModel; databases: readonly AskedDatabase[]; texts: MadeUpTexts; disabled: boolean; onChange(next: MadeUpTexts): void }) {
  const { t } = useTranslation()
  const group = useId()
  /** What was typed before somebody chose the other way: it stands there again when they come back. */
  const before = useRef(new Map<string, ReadonlyMap<string, string>>())
  return databases.map((database) => {
    const { connection, title, tables } = database
    const own = texts.get(connection)
    const choose = (isOwn: boolean) => {
      const next = new Map(texts)
      if (own) before.current.set(connection, own)
      if (isOwn) next.set(connection, own ?? before.current.get(connection) ?? emptyRows(database))
      else next.delete(connection)
      onChange(next)
    }
    return (
      <fieldset key={connection} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-3 text-label" data-made-up={connection}>
        <legend dir="auto" className="px-1 font-semibold wrap-anywhere">{t('studio.try.chat.test.tables', { database: title })}</legend>
        {[false, true].map((isOwn) => {
          const about = `${group}-${connection}-${isOwn}`
          return (
            <label key={String(isOwn)} className="flex min-w-0 items-start gap-2">
              <input type="radio" name={`${group}-${connection}`} className="mt-1 size-4 shrink-0 accent-accent" checked={(own !== undefined) === isOwn} disabled={disabled} aria-describedby={about} onChange={() => choose(isOwn)} />
              <span className="min-w-0 wrap-anywhere">
                {t(isOwn ? 'studio.try.chat.test.tables.made' : 'studio.try.chat.test.tables.kept')}
                <span id={about} className="block text-label-sm text-secondary">{t(isOwn ? 'studio.try.chat.test.tables.made.about' : 'studio.try.chat.test.tables.kept.about')}</span>
              </span>
            </label>
          )
        })}
        {own && tables.map(({ id, title: name }) => (
          <Rows
            key={id} label={t('studio.try.chat.test.tables.rows', { table: name })} name={id} rows={5} value={own.get(id) ?? ''} disabled={disabled} problem={problemOfMadeUp(t, model, id, own.get(id) ?? '')}
            hint={t('studio.try.chat.test.tables.rows.about')} onChange={(text) => onChange(new Map(texts).set(connection, new Map(own).set(id, text)))}
          />
        ))}
      </fieldset>
    )
  })
}
