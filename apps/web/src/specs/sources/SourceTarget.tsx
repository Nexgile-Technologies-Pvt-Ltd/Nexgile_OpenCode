/**
 * What a sentence rests on, as a form asks for it (TRC-1.3): the kind, and for a file: the file, then the sentence in its
 * text, so the words are always the file's own; for a page its address, and its words as the person copied them; for a
 * frame in Figma its link, also when somebody pastes that link as the address of a page (DSI-5); for a cell of a
 * configuration table the table, then its row, then the column with its value (DBR-2); a work item, a comment of this document, what somebody said, or a document of the project with the sentence in it (the side
 * of an open point, REG-1). **Add source** and the form of an open point have these fields in common.
 *
 * All of it is native controls (a list, radio buttons, buttons, fields), so it works by keyboard and is read out as it
 * is. Enter in a search field searches. What is missing is said under its field.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecCommentThread } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { frameLinkOf, type AddFaults, type AddField, type AddValues, type TargetKind } from './add-source'
import { commentChoices, documentChoices, documentQuoteChoices, fileChoices, quoteChoices, rowChoices, tableChoices, workItemChoices, type Choice, type Choices, type RowChoice } from './choices'
import { shortened, sourceProblem, TARGET_KIND_KEYS } from './model'
import type { SourcesClient } from './store'

export const FIELD = 'min-h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** How long typing pauses before a list is read again. */
export const SEARCH_PAUSE_MS = 250

/** What a list shows for the search as it is typed. */
export interface ChoicesState<T extends Choice = Choice> {
  status: 'idle' | 'loading' | 'ready' | 'failed'
  items: readonly T[]
  more: boolean
  problem: SpecsProblem | null
}

const IDLE: ChoicesState<never> = { status: 'idle', items: [], more: false, problem: null }

/** Reads `load(query)` 250 ms after the last key; an answer to an older search never replaces a newer one. */
export function useChoices<R extends Choices>(load: ((query: string) => Promise<R>) | null, query: string): { state: ChoicesState<R['items'][number]>; answer: R | null; retry(): void } {
  const [answer, setAnswer] = useState<{ load: unknown; query: string; result: R | null; error: unknown } | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!load) return
    let current = true
    const timer = setTimeout(
      () => {
        load(query).then(
          (result) => current && setAnswer({ load, query, result, error: null }),
          (error: unknown) => current && setAnswer({ load, query, result: null, error }),
        )
      },
      query ? SEARCH_PAUSE_MS : 0,
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [load, query, round])
  const retry = () => {
    setAnswer(null)
    setRound((n) => n + 1)
  }
  if (!load) return { state: IDLE, answer: null, retry }
  // while a newer search is on its way the list of the last one stays
  const mine = answer?.load === load ? answer : null
  const status = !mine || mine.query !== query ? 'loading' : mine.result ? 'ready' : 'failed'
  return { state: { status, items: mine?.result?.items ?? [], more: status === 'ready' && mine!.result!.more, problem: status === 'failed' ? sourceProblem(mine!.error) : status === 'ready' && mine!.result!.unread ? { ...sourceProblem(mine!.result!.unread), key: 'specs.sources.add.partUnread', values: undefined } : null }, answer: mine?.result ?? null, retry }
}

export interface ChoiceListProps {
  /** The part of the form this is (an `AddField` here), for its ids and the tests. */
  name: string
  searchLabel: string
  listLabel: string
  query: string
  state: ChoicesState
  /** Radio buttons, one of which is chosen; else buttons that go on to the next step. */
  chosen?: string | null
  /** What to say when the search finds nothing, and when there is nothing to find. */
  empty: string
  fault: string | null
  onQuery(query: string): void
  onChoose(id: string): void
  onRetry(): void
}

/** Enter in a search field searches: it does not send the form. */
const keepEnter = (event: KeyboardEvent<HTMLInputElement>) => {
  if (event.key === 'Enter') event.preventDefault()
}

/** A search field and what it finds, as radio buttons or as buttons. */
export function ChoiceList(props: ChoiceListProps) {
  const { t } = useTranslation()
  const id = useId()
  const { name, state, fault } = props
  const said = state.status === 'loading' ? t('specs.project.loading') : state.status === 'ready' ? (state.items.length === 0 ? (state.more ? t('specs.sources.add.nothingYet') : props.empty) : state.more ? t('specs.sources.add.foundMore', { count: state.items.length }) : t('specs.sources.add.found', { count: state.items.length })) : ''
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-choices={name}>
      <label htmlFor={`${id}-q`} className="text-label-sm font-medium">
        {props.searchLabel}
      </label>
      <input
        id={`${id}-q`}
        type="search"
        autoComplete="off"
        dir="auto"
        maxLength={200}
        value={props.query}
        onChange={(event) => props.onQuery(event.target.value)}
        onKeyDown={keepEnter}
        aria-invalid={fault ? true : undefined}
        aria-describedby={fault ? `${id}-fault` : undefined}
        className={FIELD}
        data-add-field={name}
      />
      {fault && (
        <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">
          {fault}
        </p>
      )}
      <p role="status" data-press-result="" data-answer-waits={state.status === 'loading' ? '' : undefined} className="min-h-4 text-label-sm text-foreground/70" data-choices-status={state.status}>
        {said}
      </p>
      {state.problem && <SpecsProblemNotice problem={state.problem} onRetry={props.onRetry} />}
      {state.items.length > 0 && (
        <ul className="flex max-h-60 min-w-0 flex-col overflow-y-auto rounded-md border border-border" aria-label={props.listLabel} data-choices-list={state.items.length}>
          {state.items.map((item) => (
            <li key={item.id} className="min-w-0 border-b border-border last:border-b-0">
              {props.chosen === undefined ? (
                <button type="button" className="flex w-full min-w-0 flex-col px-2 py-1.5 text-left text-label-sm outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" onClick={() => props.onChoose(item.id)} data-choice={item.id}>
                  <ChoiceWords choice={item} />
                </button>
              ) : (
                <label className="flex min-w-0 cursor-pointer items-start gap-2 px-2 py-1.5 text-label-sm hover:bg-foreground/5">
                  <input type="radio" name={`${id}-choice`} className="mt-0.5 shrink-0" checked={props.chosen === item.id} onChange={() => props.onChoose(item.id)} onKeyDown={keepEnter} data-choice={item.id} />
                  <span className="flex min-w-0 flex-col">
                    <ChoiceWords choice={item} />
                  </span>
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ChoiceWords({ choice }: { choice: Choice }) {
  return (
    <>
      <span className="min-w-0 whitespace-pre-wrap break-words" dir="auto">
        {choice.text}
      </span>
      {choice.note && (
        <span className="min-w-0 break-words text-foreground/70" dir="auto">
          {choice.note}
        </span>
      )}
    </>
  )
}

export interface TargetFieldsProps {
  values: AddValues
  kinds: readonly TargetKind[]
  faults: AddFaults
  /** The lists of the kind that is chosen. */
  lists: ReactNode
  /** A page needs its words here: they are what the side of an open point says. */
  webQuoteNeeded?: boolean
  /** The link of a frame in Figma stands in the field of a page's address; null where a frame cannot be named. */
  onFrameLink?: ((link: string) => void) | null
  change(next: Partial<AddValues>): void
}

/** The kind and its own fields; the lists of files, sentences, items and comments are handed in. */
export function TargetFields({ values, kinds, faults, lists, webQuoteNeeded = false, onFrameLink = null, change }: TargetFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const fault = (field: AddField): string | null => (faults[field] ? t(faults[field].key, faults[field].values) : null)
  const field = (name: 'url' | 'title' | 'webQuote' | 'link' | 'ticket' | 'ticketQuote' | 'statement', label: string, hint: string | null, control: (props: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string; 'data-add-field': string }) => ReactNode) => {
    const error = fault(name)
    const said = [error ? `${id}-${name}-error` : '', hint ? `${id}-${name}-hint` : ''].filter(Boolean).join(' ')
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-${name}`} className="text-label-sm font-medium">
          {label}
        </label>
        {control({ id: `${id}-${name}`, 'data-add-field': name, ...(error ? { 'aria-invalid': true as const } : {}), ...(said ? { 'aria-describedby': said } : {}) })}
        {error && (
          <p id={`${id}-${name}-error`} role="alert" className="text-label-sm text-destructive">
            {error}
          </p>
        )}
        {hint && (
          <p id={`${id}-${name}-hint`} className="text-label-sm text-foreground/70">
            {hint}
          </p>
        )}
      </div>
    )
  }
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-label-sm font-medium">{t('specs.sources.add.kind')}</legend>
        {kinds.map((kind) => (
          <label key={kind} className="flex min-h-7 w-fit items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-kind`} value={kind} checked={values.kind === kind} onChange={() => change({ kind })} data-add-kind={kind} />
            {t(TARGET_KIND_KEYS[kind])}
          </label>
        ))}
      </fieldset>
      {lists}
      {values.kind === 'web' && (
        <>
          {field('url', t('specs.sources.add.url'), null, (props) => (
            <input {...props} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={values.url} onChange={(event) => (onFrameLink && frameLinkOf(event.target.value) ? onFrameLink(event.target.value) : change({ url: event.target.value }))} className={FIELD} />
          ))}
          {field('title', t('specs.sources.add.title'), t('specs.sources.add.optional'), (props) => (
            <input {...props} dir="auto" autoComplete="off" value={values.title} onChange={(event) => change({ title: event.target.value })} className={FIELD} />
          ))}
          {field('webQuote', t('specs.sources.add.webQuote'), t(webQuoteNeeded ? 'specs.openPoints.add.webQuoteHint' : 'specs.sources.add.webQuoteHint'), (props) => (
            <textarea {...props} rows={3} dir="auto" value={values.webQuote} onChange={(event) => change({ webQuote: event.target.value })} className={`${FIELD} py-1.5`} />
          ))}
        </>
      )}
      {values.kind === 'frame' &&
        field('link', t('specs.sources.add.link'), t('specs.sources.add.linkHint'), (props) => (
          <input {...props} type="url" inputMode="url" autoComplete="off" spellCheck={false} value={values.link} onChange={(event) => change({ link: event.target.value })} className={FIELD} />
        ))}
      {values.kind === 'ticket' && (
        <>
          {field('ticket', t('specs.sources.add.ticket'), t('specs.sources.add.ticketHint'), (props) => (
            <input {...props} dir="auto" autoComplete="off" spellCheck={false} value={values.ticket} onChange={(event) => change({ ticket: event.target.value })} className={FIELD} />
          ))}
          {field('ticketQuote', t('specs.sources.add.ticketQuote'), t('specs.sources.add.ticketQuoteHint'), (props) => (
            <textarea {...props} rows={3} dir="auto" value={values.ticketQuote} onChange={(event) => change({ ticketQuote: event.target.value })} className={`${FIELD} py-1.5`} />
          ))}
        </>
      )}
      {values.kind === 'statement' &&
        field('statement', t('specs.sources.add.statement'), t('specs.sources.add.statementHint'), (props) => (
          <textarea {...props} rows={3} dir="auto" value={values.statement} onChange={(event) => change({ statement: event.target.value })} className={`${FIELD} py-1.5`} />
        ))}
    </>
  )
}

/** The file or the document that was chosen, with a way to choose another. */
export function Chosen({ kind, choice, other, onOther }: { kind: 'knowledge' | 'document' | 'config_row'; choice: Choice; other: string; onOther(): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-add-file={choice.id}>
      <p className="text-label-sm font-medium">{t(TARGET_KIND_KEYS[kind])}</p>
      <p className="min-w-0 max-w-full break-words text-label-sm">
        <bdi>{choice.text}</bdi> <span className="text-foreground/70">{choice.note}</span>
      </p>
      <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onOther} data-add-other-file="">
        {other}
      </SecondaryButton>
    </div>
  )
}

/** The columns of a row, each with the value that would be the source. */
export function ColumnField({ row, column, fault, onColumn }: { row: RowChoice; column: string; fault: string | null; onColumn(column: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm font-medium">{t('specs.sources.add.column')}</label>
      <select id={id} value={column} onChange={(event) => onColumn(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={fault ? `${id}-fault` : undefined} className={FIELD} data-add-field="column">
        <option value="">{t('specs.sources.add.columnChoose')}</option>
        {row.cells.map((cell) => <option key={cell.column} value={cell.column}>{`${cell.column}: ${cell.value === '' ? t('specs.configTables.empty') : shortened(cell.value, 80)}`}</option>)}
      </select>
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
    </div>
  )
}

export interface SourceTargetProps extends Omit<TargetFieldsProps, 'lists'> {
  client: SourcesClient
  orgId: string
  projectId: string
  comments?: readonly SpecCommentThread[]
  /** Puts the focus on a field of this form: a step that takes the place of another keeps it in the form. */
  focusField(field: AddField): void
}

const NO_COMMENTS: readonly SpecCommentThread[] = []

/** The kind, its fields and the lists that a person finds a source in. */
export function SourceTarget({ client, orgId, projectId, comments = NO_COMMENTS, focusField, ...fields }: SourceTargetProps) {
  const { t } = useTranslation()
  const { values, faults, change } = fields
  const isGuest = useOptionalCurrentOrg()?.guest === true
  const [queries, setQueries] = useState({ file: '', quote: '', item: '', comment: '', document: '', table: '', row: '' })
  const fault = (field: AddField): string | null => (faults[field] ? t(faults[field].key, faults[field].values) : null)

  const loadFiles = useMemo(() => (values.kind === 'knowledge' && !values.file ? (q: string) => fileChoices(client, { orgId, projectId, isGuest }, q, t) : null), [client, isGuest, orgId, projectId, t, values.file, values.kind])
  const files = useChoices(loadFiles, queries.file)
  const fileId = values.kind === 'knowledge' ? (values.file?.id ?? null) : null
  const documentId = values.kind === 'document' ? (values.document?.id ?? null) : null
  const loadQuotes = useMemo(
    () => (fileId ? (q: string) => quoteChoices(client, orgId, fileId, q) : documentId ? (q: string) => documentQuoteChoices(client, orgId, documentId, q) : null),
    [client, documentId, fileId, orgId],
  )
  const quotes = useChoices(loadQuotes, queries.quote)
  const loadItems = useMemo(() => (values.kind === 'work_item' ? (q: string) => workItemChoices(client, { orgId, projectId }, q) : null), [client, orgId, projectId, values.kind])
  const items = useChoices(loadItems, queries.item)
  const loadDocuments = useMemo(() => (values.kind === 'document' && !values.document ? (q: string) => documentChoices(client, { orgId, projectId }, q) : null), [client, orgId, projectId, values.document, values.kind])
  const documents = useChoices(loadDocuments, queries.document)
  const loadTables = useMemo(() => (values.kind === 'config_row' && !values.table ? (q: string) => tableChoices(client, { orgId, projectId }, q, t) : null), [client, orgId, projectId, t, values.kind, values.table])
  const tables = useChoices(loadTables, queries.table)
  const tableId = values.kind === 'config_row' ? (values.table?.id ?? null) : null
  const loadRows = useMemo(() => (tableId ? (q: string) => rowChoices(client, { orgId, projectId, tableId }, q) : null), [client, orgId, projectId, tableId])
  const rows = useChoices(loadRows, queries.row)
  const ownComments = useMemo(() => commentChoices(comments, queries.comment, t), [comments, queries.comment, t])

  // a sentence chosen from the list of the search before goes with that list: what is not seen is not sent
  const chosenQuote = values.quote?.id
  const seenQuote = quotes.state.status !== 'ready' || quotes.state.items.some((q) => q.id === chosenQuote)
  const latestChange = useRef(change)
  latestChange.current = change
  useEffect(() => {
    if (chosenQuote && !seenQuote) latestChange.current({ quote: null })
  }, [chosenQuote, seenQuote])

  const quoteList = (
    <ChoiceList
      name="quote"
      searchLabel={t('specs.sources.add.quoteSearch')}
      listLabel={t('specs.sources.add.quoteList')}
      query={queries.quote}
      state={quotes.state}
      chosen={values.quote?.id ?? null}
      empty={quotes.answer?.version === null ? t('specs.sources.errors.noText') : t('specs.sources.add.nothing')}
      fault={fault('quote')}
      onQuery={(quote) => {
        setQueries((q) => ({ ...q, quote }))
        change({ quote: null })
      }}
      onChoose={(id) => change({ quote: quotes.state.items.find((q) => q.id === id) ?? null })}
      onRetry={quotes.retry}
    />
  )
  const lists =
    values.kind === 'knowledge' ? (
      values.file ? (
        <>
          <Chosen
            kind="knowledge"
            choice={values.file}
            other={t('specs.sources.add.otherFile')}
            onOther={() => {
              change({ file: null, quote: null })
              focusField('file')
            }}
          />
          {quoteList}
        </>
      ) : (
        <ChoiceList
          name="file"
          searchLabel={t('specs.sources.add.fileSearch')}
          listLabel={t('specs.sources.add.fileList')}
          query={queries.file}
          state={files.state}
          empty={queries.file.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.noFiles')}
          fault={fault('file')}
          onQuery={(file) => setQueries((q) => ({ ...q, file }))}
          onChoose={(id) => {
            const file = files.state.items.find((f) => f.id === id)
            if (!file) return
            setQueries((q) => ({ ...q, quote: '' }))
            change({ file, quote: null })
            focusField('quote')
          }}
          onRetry={files.retry}
        />
      )
    ) : values.kind === 'document' ? (
      values.document ? (
        <>
          <Chosen
            kind="document"
            choice={values.document}
            other={t('specs.openPoints.add.otherDocument')}
            onOther={() => {
              change({ document: null, quote: null })
              focusField('document')
            }}
          />
          {quoteList}
        </>
      ) : (
        <ChoiceList
          name="document"
          searchLabel={t('specs.openPoints.add.documentSearch')}
          listLabel={t('specs.openPoints.add.documentList')}
          query={queries.document}
          state={documents.state}
          empty={queries.document.trim() ? t('specs.sources.add.nothing') : t('specs.openPoints.add.documentHint')}
          fault={fault('document')}
          onQuery={(document) => setQueries((q) => ({ ...q, document }))}
          onChoose={(id) => {
            const document = documents.state.items.find((d) => d.id === id)
            if (!document) return
            setQueries((q) => ({ ...q, quote: '' }))
            change({ document, quote: null })
            focusField('quote')
          }}
          onRetry={documents.retry}
        />
      )
    ) : values.kind === 'config_row' ? (
      values.table ? (
        <>
          <Chosen
            kind="config_row"
            choice={values.table}
            other={t('specs.sources.add.otherTable')}
            onOther={() => {
              change({ table: null, row: null, column: '' })
              focusField('table')
            }}
          />
          <ChoiceList
            name="row"
            searchLabel={t('specs.sources.add.rowSearch')}
            listLabel={t('specs.sources.add.rowList')}
            query={queries.row}
            state={rows.state}
            chosen={values.row?.id ?? null}
            empty={t('specs.sources.add.nothing')}
            fault={fault('row')}
            onQuery={(row) => {
              setQueries((q) => ({ ...q, row }))
              change({ row: null })
            }}
            onChoose={(id) => {
              const row = rows.state.items.find((r) => r.id === id) ?? null
              // a table with one more column has one value to name
              change({ row, ...(row?.cells.length === 1 ? { column: row.cells[0]!.column } : {}) })
            }}
            onRetry={rows.retry}
          />
          {values.row && <ColumnField row={values.row} column={values.column} fault={fault('column')} onColumn={(column) => change({ column })} />}
        </>
      ) : (
        <ChoiceList
          name="table"
          searchLabel={t('specs.sources.add.tableSearch')}
          listLabel={t('specs.sources.add.tableList')}
          query={queries.table}
          state={tables.state}
          empty={queries.table.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.noTables')}
          fault={fault('table')}
          onQuery={(table) => setQueries((q) => ({ ...q, table }))}
          onChoose={(id) => {
            const table = tables.state.items.find((item) => item.id === id)
            if (!table) return
            setQueries((q) => ({ ...q, row: '' }))
            change({ table, row: null, column: '' })
            focusField('row')
          }}
          onRetry={tables.retry}
        />
      )
    ) : values.kind === 'work_item' ? (
      <ChoiceList
        name="item"
        searchLabel={t('specs.sources.add.itemSearch')}
        listLabel={t('specs.sources.add.itemList')}
        query={queries.item}
        state={items.state}
        chosen={values.item?.id ?? null}
        empty={queries.item.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.itemHint')}
        fault={fault('item')}
        onQuery={(item) => {
          setQueries((q) => ({ ...q, item }))
          change({ item: null })
        }}
        onChoose={(id) => change({ item: items.state.items.find((i) => i.id === id) ?? null })}
        onRetry={items.retry}
      />
    ) : values.kind === 'comment' ? (
      <ChoiceList
        name="comment"
        searchLabel={t('specs.sources.add.commentSearch')}
        listLabel={t('specs.sources.add.commentList')}
        query={queries.comment}
        state={{ status: 'ready', items: ownComments.items, more: ownComments.more, problem: null }}
        chosen={values.comment?.id ?? null}
        empty={queries.comment.trim() ? t('specs.sources.add.nothing') : t('specs.sources.add.noComments')}
        fault={fault('comment')}
        onQuery={(comment) => {
          setQueries((q) => ({ ...q, comment }))
          change({ comment: null })
        }}
        onChoose={(id) => change({ comment: ownComments.items.find((c) => c.id === id) ?? null })}
        onRetry={() => undefined}
      />
    ) : null

  const toFrame = (link: string) => {
    change({ kind: 'frame', link, url: '' })
    focusField('link')
  }
  return <TargetFields {...fields} lists={lists} onFrameLink={fields.kinds.includes('frame') ? toFrame : null} />
}
